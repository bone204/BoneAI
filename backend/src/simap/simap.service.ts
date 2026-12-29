import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../config/config.service';
import {
  SimapChatListResponse,
  SimapMeResponse,
  SimapNotificationsResponse,
  SimapPostMention,
  SimapPostMessageResponse,
  SimapRoom,
  SimapTokenStatus,
} from './simap.types';
import {
  RpsMove,
  SimapMyBattleResponse,
  SimapRoomBattleResponse,
  SimapSingleBattleResponse,
} from '../battle/battle.types';
import {
  SimapEmoteKey,
  SimapKudosBudget,
  SimapLook,
  SimapPointsRankingResponse,
  SimapPointsSettings,
  SimapRoomEmotesResponse,
  SimapRoomMusicState,
  SimapRoomPositionsResponse,
  SimapRoomPresenceResponse,
  SimapWardrobeItem,
} from '../world/world.types';

interface DecodedJwtClaims {
  sub?: string;
  email?: string;
  org?: string;
  exp?: number;
  iat?: number;
}

export interface SimapSseHandlers {
  onReady: () => void;
  onSignal: (kind: string) => void;
  onError: (error: Error) => void;
}

@Injectable()
export class SimapService {
  private readonly logger = new Logger(SimapService.name);
  private refreshInFlight: Promise<string> | null = null;

  constructor(private readonly configService: AppConfigService) {}

  decodeJwt(token: string): DecodedJwtClaims | null {
    try {
      const cleaned = token.trim().replace(/^Bearer\s+/i, '');
      const parts = cleaned.split('.');
      if (parts.length !== 3) return null;
      const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
      const json = Buffer.from(padded, 'base64').toString('utf8');
      return JSON.parse(json) as DecodedJwtClaims;
    } catch {
      return null;
    }
  }

  getTokenStatus(): SimapTokenStatus {
    const cfg = this.configService.get();
    const token = cfg.simapAccessToken.trim();
    const claims = token ? this.decodeJwt(token) : null;
    const nowSec = Math.floor(Date.now() / 1000);
    const expiresAt = typeof claims?.exp === 'number' ? claims.exp * 1000 : null;
    const secondsRemaining =
      typeof claims?.exp === 'number' ? claims.exp - nowSec : null;

    const accountId = cfg.simapAccountId || claims?.sub || null;
    const orgId = cfg.simapOrgId || claims?.org || null;
    const canAutoRefresh = Boolean(cfg.simapDeviceCookie.trim() && accountId);

    return {
      valid: Boolean(token) && (secondsRemaining === null || secondsRemaining > 10),
      expiresAt,
      secondsRemaining,
      sub: accountId,
      org: orgId,
      email: claims?.email || null,
      canAutoRefresh,
    };
  }

  async refreshToken(): Promise<string> {
    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }

    const promise = this.doRefreshToken().finally(() => {
      this.refreshInFlight = null;
    });
    this.refreshInFlight = promise;
    return promise;
  }

  private async doRefreshToken(): Promise<string> {
    const cfg = this.configService.get();
    const deviceCookie = cfg.simapDeviceCookie.trim();
    if (!deviceCookie) {
      throw new Error(
        'Chưa cấu hình __Host-mm_device cookie nên không thể tự gia hạn token.',
      );
    }

    const claims = cfg.simapAccessToken
      ? this.decodeJwt(cfg.simapAccessToken)
      : null;
    const accountId = cfg.simapAccountId.trim() || claims?.sub || '';
    if (!accountId) {
      throw new Error(
        'Thiếu account_id để gọi DaSSO /api/v1/auth/token (hãy nhập account_id hoặc dán kèm 1 Bearer JWT để tự tách).',
      );
    }

    let orgId = cfg.simapOrgId.trim() || claims?.org || '';
    if (!orgId) {
      orgId = await this.discoverOrgId(accountId, deviceCookie);
    }

    const url = `${cfg.authBaseUrl}/api/v1/auth/token`;
    const body: Record<string, string> = {
      audience: 'simap',
      account_id: accountId,
    };
    if (orgId) {
      body.org_id = orgId;
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-mm-app': 'simap',
        origin: cfg.simapBaseUrl,
        cookie: `__Host-mm_device=${deviceCookie}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });

    // Update device cookie if DaSSO rotates it via Set-Cookie
    const setCookies =
      typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : [];
    let rotatedCookie: string | undefined;
    for (const c of setCookies) {
      const m = c.match(/__Host-mm_device=([^;]+)/);
      if (m?.[1]) {
        rotatedCookie = m[1];
      }
    }

    const data = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      token_type?: string;
      expires_in?: number;
      error?: string;
      message?: string;
      code?: string;
    };

    if (!res.ok || !data.access_token) {
      const detail = data.message || data.error || data.code || `HTTP ${res.status}`;
      throw new Error(`Gia hạn token DaSSO thất bại: ${detail}`);
    }

    this.configService.update({
      simapAccessToken: data.access_token,
      simapAccountId: accountId,
      ...(orgId ? { simapOrgId: orgId } : {}),
      ...(rotatedCookie ? { simapDeviceCookie: rotatedCookie } : {}),
    });

    this.logger.log(
      `Refreshed Simap Bearer JWT (expires_in=${data.expires_in ?? '?'}s)`,
    );
    return data.access_token;
  }

  private async discoverOrgId(
    accountId: string,
    deviceCookie: string,
  ): Promise<string> {
    const cfg = this.configService.get();
    const url = `${cfg.authBaseUrl}/api/v1/auth/orgs?account_id=${encodeURIComponent(accountId)}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'x-mm-app': 'simap',
        origin: cfg.simapBaseUrl,
        cookie: `__Host-mm_device=${deviceCookie}`,
      },
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) return '';
    const data = (await res.json().catch(() => ({}))) as {
      items?: Array<{ id?: string; status?: string }>;
    };
    const active = data.items?.find((item) => item.status === 'active') || data.items?.[0];
    return active?.id || '';
  }

  async getValidAccessToken(): Promise<string> {
    const cfg = this.configService.get();
    const status = this.getTokenStatus();

    const needsRefresh =
      !cfg.simapAccessToken.trim() ||
      (status.secondsRemaining !== null && status.secondsRemaining < 90);

    if (needsRefresh && status.canAutoRefresh) {
      return this.refreshToken();
    }

    if (!cfg.simapAccessToken.trim()) {
      throw new Error(
        'Chưa có Simap Bearer Token. Hãy dán Access Token (hoặc cấu hình DaSSO cookie) trong phần Kết nối.',
      );
    }

    if (status.secondsRemaining !== null && status.secondsRemaining <= 0) {
      throw new Error(
        'Simap Bearer Token đã hết hạn (quá 12 giờ). Hãy lấy token mới hoặc thêm __Host-mm_device cookie để tự gia hạn.',
      );
    }

    return cfg.simapAccessToken.trim();
  }

  private async apiRequest<T>(
    path: string,
    init: RequestInit = {},
    allowRetry = true,
  ): Promise<T> {
    const cfg = this.configService.get();
    const token = await this.getValidAccessToken();
    const url = `${cfg.simapBaseUrl}${path}`;

    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (init.body && !headers.has('content-type')) {
      headers.set('content-type', 'application/json');
    }

    const res = await fetch(url, {
      ...init,
      headers,
      signal: init.signal || AbortSignal.timeout(20_000),
    });

    if (res.status === 401 && allowRetry && this.getTokenStatus().canAutoRefresh) {
      await this.refreshToken();
      return this.apiRequest<T>(path, init, false);
    }

    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }

    if (!res.ok) {
      const errObj = parsed as {
        error?: string | { code?: string; message?: string };
        message?: string;
        code?: string;
      } | null;
      const nestedErr =
        errObj?.error && typeof errObj.error === 'object' ? errObj.error : null;
      const msg =
        nestedErr?.message ||
        nestedErr?.code ||
        errObj?.message ||
        (typeof errObj?.error === 'string' ? errObj.error : null) ||
        errObj?.code ||
        `Simap API lỗi HTTP ${res.status}`;
      throw new Error(`${msg} (${path})`);
    }

    return parsed as T;
  }

  async getMe(): Promise<SimapMeResponse> {
    return this.apiRequest<SimapMeResponse>('/api/me', { method: 'GET' });
  }

  async listRooms(): Promise<SimapRoom[]> {
    const data = await this.apiRequest<SimapRoom[] | { rooms?: SimapRoom[]; items?: SimapRoom[] }>(
      '/api/rooms',
      { method: 'GET' },
    );
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.rooms)) return data.rooms;
    if (Array.isArray(data?.items)) return data.items;
    return [];
  }

  async getRoomChat(
    roomId: string,
    opts: {
      after?: string;
      before?: string;
      deletedAfter?: string;
      limit?: number;
    } = {},
  ): Promise<SimapChatListResponse> {
    const params = new URLSearchParams();
    if (opts.after) params.set('after', opts.after);
    if (opts.before) params.set('before', opts.before);
    if (opts.deletedAfter) params.set('deletedAfter', opts.deletedAfter);
    if (typeof opts.limit === 'number') params.set('limit', String(opts.limit));
    const qs = params.toString();
    return this.apiRequest<SimapChatListResponse>(
      `/api/rooms/${encodeURIComponent(roomId)}/chat${qs ? `?${qs}` : ''}`,
      { method: 'GET' },
    );
  }

  async sendRoomMessage(
    roomId: string,
    body: string,
    mentions: SimapPostMention[] = [],
  ): Promise<SimapPostMessageResponse> {
    const payload = mentions.length > 0 ? { body, mentions } : { body };
    return this.apiRequest<SimapPostMessageResponse>(
      `/api/rooms/${encodeURIComponent(roomId)}/chat`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      },
    );
  }

  async searchMentionable(
    query = '',
  ): Promise<Array<{ id: string; displayName: string }>> {
    const qs = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
    const data = await this.apiRequest<{
      members?: Array<{ id: string; displayName: string }>;
    }>(`/api/chat/mentionable${qs}`, { method: 'GET' });
    return Array.isArray(data?.members) ? data.members : [];
  }

  async getChatImage(
    roomId: string,
    messageId: string,
  ): Promise<{ buffer: Buffer; mimeType: string } | null> {
    const cfg = this.configService.get();
    const token = await this.getValidAccessToken();
    const url = `${cfg.simapBaseUrl}/api/rooms/${encodeURIComponent(roomId)}/chat/images/${encodeURIComponent(messageId)}`;

    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || 'image/jpeg';
    const mimeType = contentType.split(';')[0].trim();
    const arrayBuf = await res.arrayBuffer();
    return {
      buffer: Buffer.from(arrayBuf),
      mimeType: mimeType.startsWith('image/') ? mimeType : 'image/jpeg',
    };
  }

  async markRoomRead(roomId: string, lastReadId: string): Promise<void> {
    await this.apiRequest<unknown>(
      `/api/rooms/${encodeURIComponent(roomId)}/chat/read`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ lastReadId }),
      },
    );
  }

  async listNotifications(before?: string): Promise<SimapNotificationsResponse> {
    const qs = before ? `?before=${encodeURIComponent(before)}` : '';
    return this.apiRequest<SimapNotificationsResponse>(
      `/api/me/notifications${qs}`,
      { method: 'GET' },
    );
  }

  // --- Pet Battles (Rock-Paper-Scissors) API ---

  async getMyBattleState(): Promise<SimapMyBattleResponse> {
    return this.apiRequest<SimapMyBattleResponse>('/api/pet-battles/me', {
      method: 'GET',
    });
  }

  async getRoomBattleState(roomId: string): Promise<SimapRoomBattleResponse> {
    return this.apiRequest<SimapRoomBattleResponse>(
      `/api/pet-battles?roomId=${encodeURIComponent(roomId)}`,
      { method: 'GET' },
    );
  }

  async getBattleById(battleId: string): Promise<SimapSingleBattleResponse> {
    return this.apiRequest<SimapSingleBattleResponse>(
      `/api/pet-battles/${encodeURIComponent(battleId)}`,
      { method: 'GET' },
    );
  }

  async openBattle(params: {
    requestId: string;
    roomId: string;
    stake: number;
  }): Promise<SimapSingleBattleResponse> {
    return this.apiRequest<SimapSingleBattleResponse>('/api/pet-battles', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(params),
    });
  }

  async acceptBattle(
    battleId: string,
    requestId: string,
  ): Promise<SimapSingleBattleResponse> {
    return this.apiRequest<SimapSingleBattleResponse>(
      `/api/pet-battles/${encodeURIComponent(battleId)}/accept`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId }),
      },
    );
  }

  async cancelBattle(battleId: string): Promise<SimapSingleBattleResponse> {
    return this.apiRequest<SimapSingleBattleResponse>(
      `/api/pet-battles/${encodeURIComponent(battleId)}/cancel`,
      { method: 'POST' },
    );
  }

  async submitBattleMove(
    battleId: string,
    round: number,
    move: RpsMove,
  ): Promise<SimapSingleBattleResponse> {
    return this.apiRequest<SimapSingleBattleResponse>(
      `/api/pet-battles/${encodeURIComponent(battleId)}/moves`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ round, move }),
      },
    );
  }

  // --- World / NPC / Emotes / Look / Kudos APIs ---

  async getKudosBudget(): Promise<SimapKudosBudget> {
    return this.apiRequest<SimapKudosBudget>('/api/kudos/budget', {
      method: 'GET',
    });
  }

  async sendKudos(params: {
    memberId: string;
    reason: string;
    requestId: string;
  }): Promise<unknown> {
    return this.apiRequest<unknown>('/api/kudos', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(params),
    });
  }

  async getRoomEmotes(roomId: string): Promise<SimapRoomEmotesResponse> {
    return this.apiRequest<SimapRoomEmotesResponse>(
      `/api/rooms/${encodeURIComponent(roomId)}/emotes`,
      { method: 'GET' },
    );
  }

  async sendRoomEmote(roomId: string, emote: SimapEmoteKey): Promise<unknown> {
    return this.apiRequest<unknown>(
      `/api/rooms/${encodeURIComponent(roomId)}/emote`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ emote }),
      },
    );
  }

  async getRoomPositions(roomId: string): Promise<SimapRoomPositionsResponse> {
    return this.apiRequest<SimapRoomPositionsResponse>(
      `/api/rooms/${encodeURIComponent(roomId)}/positions`,
      { method: 'GET' },
    );
  }

  async getRoomPresence(roomId: string): Promise<SimapRoomPresenceResponse> {
    return this.apiRequest<SimapRoomPresenceResponse>(
      `/api/rooms/${encodeURIComponent(roomId)}/presence`,
      { method: 'GET' },
    );
  }

  async setPresenceStatus(status: string | null): Promise<unknown> {
    return this.apiRequest<unknown>('/api/me/presence/status', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status }),
    });
  }

  async getMyLook(): Promise<{ look: SimapLook }> {
    return this.apiRequest<{ look: SimapLook }>('/api/me/look', {
      method: 'GET',
    });
  }

  async saveMyLook(look: SimapLook): Promise<{ look: SimapLook }> {
    return this.apiRequest<{ look: SimapLook }>('/api/me/look', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(look),
    });
  }

  async getWardrobeUnlocks(): Promise<{ itemIds: string[] }> {
    return this.apiRequest<{ itemIds: string[] }>('/api/me/wardrobe-unlocks', {
      method: 'GET',
    });
  }

  async getWardrobeItems(): Promise<SimapWardrobeItem[]> {
    const data = await this.apiRequest<
      | SimapWardrobeItem[]
      | { items?: SimapWardrobeItem[] | Record<string, SimapWardrobeItem[]> }
    >('/api/wardrobe-items', { method: 'GET' });
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.items)) return data.items;
    if (data?.items && typeof data.items === 'object') {
      const flat: SimapWardrobeItem[] = [];
      for (const [slotKey, list] of Object.entries(data.items)) {
        if (!Array.isArray(list)) continue;
        for (const item of list) {
          flat.push({ ...item, slot: item.slot || slotKey });
        }
      }
      return flat;
    }
    return [];
  }

  async getRoomMusic(roomId: string): Promise<SimapRoomMusicState> {
    return this.apiRequest<SimapRoomMusicState>(
      `/api/rooms/${encodeURIComponent(roomId)}/music`,
      { method: 'GET' },
    );
  }

  async getPointsSettings(): Promise<SimapPointsSettings> {
    return this.apiRequest<SimapPointsSettings>('/api/points/settings', {
      method: 'GET',
    });
  }

  async getPointsRanking(
    board: 'richest' | 'earners' | 'spenders',
  ): Promise<SimapPointsRankingResponse> {
    return this.apiRequest<SimapPointsRankingResponse>(
      `/api/points/ranking?board=${encodeURIComponent(board)}`,
      { method: 'GET' },
    );
  }

  /**
   * Opens a Simap room SSE stream (`GET /api/rooms/{roomId}/events`)
   * using fetch() streaming with Bearer auth (matching Simap's exact client protocol).
   */
  async subscribeRoomEvents(
    roomId: string,
    handlers: SimapSseHandlers,
    signal: AbortSignal,
  ): Promise<void> {
    return this.subscribeSseStream(
      `/api/rooms/${encodeURIComponent(roomId)}/events`,
      handlers,
      signal,
    );
  }

  /**
   * Opens the user-level SSE stream (`GET /api/me/events`) for realtime
   * notifications (such as cookie gifts / kudos).
   */
  async subscribeUserEvents(
    handlers: SimapSseHandlers,
    signal: AbortSignal,
  ): Promise<void> {
    return this.subscribeSseStream('/api/me/events', handlers, signal);
  }

  private async subscribeSseStream(
    path: string,
    handlers: SimapSseHandlers,
    signal: AbortSignal,
  ): Promise<void> {
    const cfg = this.configService.get();
    const token = await this.getValidAccessToken();
    const url = `${cfg.simapBaseUrl}${path}`;

    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'text/event-stream',
      },
      signal,
    });

    if (!res.ok || !res.body) {
      throw new Error(`SSE stream ${path} HTTP ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let eventName = '';
    let dataLines: string[] = [];

    const dispatch = () => {
      if (dataLines.length === 0 && !eventName) return;
      const evt = eventName || 'message';
      const data = dataLines.join('\n');
      eventName = '';
      dataLines = [];

      if (evt === 'ready') {
        handlers.onReady();
      } else if (evt === 'signal') {
        try {
          const parsed = JSON.parse(data) as { kind?: string };
          if (typeof parsed?.kind === 'string') {
            handlers.onSignal(parsed.kind);
          }
        } catch {
          if (data.trim()) {
            handlers.onSignal(data.trim());
          }
        }
      }
    };

    try {
      while (!signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let newlineIdx = buffer.indexOf('\n');
        while (newlineIdx !== -1) {
          const rawLine = buffer.slice(0, newlineIdx);
          buffer = buffer.slice(newlineIdx + 1);
          const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;

          if (line === '') {
            dispatch();
          } else if (!line.startsWith(':')) {
            const colonIdx = line.indexOf(':');
            const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
            let val = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
            if (val.startsWith(' ')) val = val.slice(1);

            if (field === 'event') {
              eventName = val;
            } else if (field === 'data') {
              dataLines.push(val);
            }
          }

          newlineIdx = buffer.indexOf('\n');
        }
      }
    } catch (error) {
      if (!signal.aborted) {
        handlers.onError(
          error instanceof Error ? error : new Error(String(error)),
        );
      }
    } finally {
      reader.cancel().catch(() => {});
    }
  }
}
