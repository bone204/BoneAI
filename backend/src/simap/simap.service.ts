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
  SimapXidachMeResponse,
  SimapXidachRoomResponse,
  SimapXidachRound,
  SimapXidachSettingsResponse,
} from '../xidach/xidach.types';
import {
  SimapEmoteKey,
  SimapKudosBudget,
  SimapLook,
  SimapMusicLibraryResponse,
  SimapMusicTrack,
  SimapPointsMeResponse,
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
  private cachedSelfMemberId = '';
  private readonly activeGames = new Set<'rps' | 'xidach'>();
  private readonly audioCache = new Map<
    string,
    { buffer: Buffer; contentType: string; cachedAt: number }
  >();
  private readonly audioInFlight = new Map<
    string,
    Promise<{ buffer: Buffer; contentType: string } | null>
  >();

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

  // --- Xì Dách (Vietnamese Blackjack) API ---

  async getXidachSettings(): Promise<SimapXidachSettingsResponse> {
    return this.apiRequest<SimapXidachSettingsResponse>(
      '/api/xidach/settings',
      { method: 'GET' },
    );
  }

  async getXidachRoom(roomId: string): Promise<SimapXidachRoomResponse> {
    return this.apiRequest<SimapXidachRoomResponse>(
      `/api/xidach?roomId=${encodeURIComponent(roomId)}`,
      { method: 'GET' },
    );
  }

  async getXidachMe(): Promise<SimapXidachMeResponse> {
    return this.apiRequest<SimapXidachMeResponse>('/api/xidach/me', {
      method: 'GET',
    });
  }

  async openXidachRound(params: {
    requestId: string;
    roomId: string;
    minBet: number;
    maxBet: number;
    bank: number;
  }): Promise<{ serverNow: string; round: SimapXidachRound }> {
    return this.apiRequest<{ serverNow: string; round: SimapXidachRound }>(
      '/api/xidach/rounds',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(params),
      },
    );
  }

  async betXidachRound(
    roundId: string,
    bet: number,
    requestId: string,
  ): Promise<{ serverNow: string; round: SimapXidachRound }> {
    return this.apiRequest<{ serverNow: string; round: SimapXidachRound }>(
      `/api/xidach/rounds/${encodeURIComponent(roundId)}/bets`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId, bet }),
      },
    );
  }

  async cancelXidachRound(
    roundId: string,
  ): Promise<{ serverNow: string; round: SimapXidachRound }> {
    return this.apiRequest<{ serverNow: string; round: SimapXidachRound }>(
      `/api/xidach/rounds/${encodeURIComponent(roundId)}/cancel`,
      { method: 'POST' },
    );
  }

  async dealXidachRound(
    roundId: string,
  ): Promise<{ serverNow: string; round: SimapXidachRound }> {
    return this.apiRequest<{ serverNow: string; round: SimapXidachRound }>(
      `/api/xidach/rounds/${encodeURIComponent(roundId)}/deal`,
      { method: 'POST' },
    );
  }

  async drawXidachCard(
    roundId: string,
    cardCount: number,
  ): Promise<{ serverNow: string; round: SimapXidachRound }> {
    return this.apiRequest<{ serverNow: string; round: SimapXidachRound }>(
      `/api/xidach/rounds/${encodeURIComponent(roundId)}/draw`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ cardCount }),
      },
    );
  }

  async standXidachHand(
    roundId: string,
  ): Promise<{ serverNow: string; round: SimapXidachRound }> {
    return this.apiRequest<{ serverNow: string; round: SimapXidachRound }>(
      `/api/xidach/rounds/${encodeURIComponent(roundId)}/stand`,
      { method: 'POST' },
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

  setGameActive(game: 'rps' | 'xidach', active: boolean): void {
    if (active) {
      this.activeGames.add(game);
    } else {
      this.activeGames.delete(game);
    }
  }

  getActiveOtherGame(game: 'rps' | 'xidach'): 'rps' | 'xidach' | null {
    for (const g of this.activeGames) {
      if (g !== game) return g;
    }
    return null;
  }

  async getMyPresence(): Promise<{
    presence: {
      roomId: string;
      roomCode?: string;
      seatId?: string | null;
    } | null;
  }> {
    return this.apiRequest('/api/me/presence', { method: 'GET' });
  }

  async checkInRoom(roomId: string): Promise<unknown> {
    return this.apiRequest('/api/me/presence', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ roomId }),
    });
  }

  async movePresenceRoom(roomId: string): Promise<unknown> {
    return this.apiRequest('/api/me/presence/room', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ roomId }),
    });
  }

  async getRoomLayout(roomId: string): Promise<{
    layout: {
      w: number;
      h: number;
      fixtures?: Array<{
        id: string;
        sprite: string;
        x: number;
        y: number;
        rotation?: number;
      }>;
      seats?: Array<{
        id?: string;
        x: number;
        y: number;
        w?: number;
        h?: number;
      }>;
    };
    items?: Array<{
      builtinKey: string;
      w: number;
      h: number;
      group?: string;
    }>;
  }> {
    return this.apiRequest(`/api/rooms/${encodeURIComponent(roomId)}/layout`, {
      method: 'GET',
    });
  }

  async moveRoomPosition(
    roomId: string,
    x: number,
    y: number,
    opts: { sit?: boolean; anySpot?: boolean } = {},
  ): Promise<{ position?: { x: number; y: number } | null }> {
    const body: Record<string, unknown> = {
      x,
      y,
      sit: Boolean(opts.sit),
    };
    if (opts.sit && opts.anySpot) {
      body.anySpot = true;
    }
    return this.apiRequest(
      `/api/rooms/${encodeURIComponent(roomId)}/position`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
  }

  /**
   * Ensures our character is checked into `roomId` and standing within Chebyshev distance <= 2
   * of the requested game fixture (`arena` = RPS Pet Battle Arena, `xidach` = Xì Dách Table).
   */
  async ensureNearGameFixture(
    roomId: string,
    target: 'arena' | 'xidach',
  ): Promise<{
    moved: boolean;
    alreadyNear: boolean;
    switchedRoom: boolean;
    x: number;
    y: number;
    fixtureName: string;
  }> {
    // 1. Resolve our memberId (cached)
    if (!this.cachedSelfMemberId) {
      const me = await this.getMe();
      if (me?.member?.id) {
        this.cachedSelfMemberId = me.member.id;
      }
    }

    // 2. Ensure we are checked into `roomId`
    let switchedRoom = false;
    const myPres = await this.getMyPresence().catch(() => null);
    if (!myPres?.presence) {
      await this.checkInRoom(roomId);
      switchedRoom = true;
    } else if (myPres.presence.roomId !== roomId) {
      await this.movePresenceRoom(roomId);
      switchedRoom = true;
    }

    // 3. Read room layout & locate target fixture
    const [layoutRes, posRes] = await Promise.all([
      this.getRoomLayout(roomId),
      this.getRoomPositions(roomId).catch(() => ({ roomId, positions: [] })),
    ]);

    const fixtures = layoutRes?.layout?.fixtures || [];
    const itemsByKey = new Map(
      (layoutRes?.items || []).map((it) => [it.builtinKey, it]),
    );

    const fixture = fixtures.find((f) => {
      const sp = (f.sprite || '').toLowerCase();
      if (target === 'arena') {
        return sp === 'arena.pet' || sp.startsWith('arena.');
      }
      return sp === 'table.xidach.large' || sp === 'table.xidach' || sp.startsWith('table.xidach');
    });

    if (!fixture) {
      throw new Error(
        target === 'arena'
          ? 'Không tìm thấy sàn đấu Kéo Búa Bao (arena.pet) trong bản đồ phòng.'
          : 'Không tìm thấy bàn Xì Dách (table.xidach) trong bản đồ phòng.',
      );
    }

    const getFixtureDims = (sp: string, rot?: number): [number, number] => {
      const item = itemsByKey.get(sp);
      let w = item?.w ?? (sp === 'table.xidach.large' ? 7 : sp.startsWith('arena') || sp.startsWith('table.xidach') ? 3 : 1);
      let h = item?.h ?? (sp === 'table.xidach.large' ? 5 : sp.startsWith('arena') || sp.startsWith('table.xidach') ? 2 : 1);
      if (rot === 90 || rot === 270) {
        [w, h] = [h, w];
      }
      return [w, h];
    };

    const [fw, fh] = getFixtureDims(fixture.sprite, fixture.rotation);
    const fx = fixture.x;
    const fy = fixture.y;
    const fixtureName =
      target === 'arena' ? 'Sàn đấu Kéo Búa Bao' : 'Bàn Xì Dách';

    const chebyshevToFixture = (px: number, py: number): number =>
      Math.max(
        Math.max(fx - px, 0, px - (fx + fw - 1)),
        Math.max(fy - py, 0, py - (fy + fh - 1)),
      );

    // 4. Check if already standing/sitting within distance <= 2 of the fixture!
    const myPos = (posRes.positions || []).find(
      (p) => p.memberId === this.cachedSelfMemberId,
    );
    if (!switchedRoom && myPos && chebyshevToFixture(myPos.x, myPos.y) <= 2) {
      return {
        moved: false,
        alreadyNear: true,
        switchedRoom: false,
        x: myPos.x,
        y: myPos.y,
        fixtureName,
      };
    }

    // 5. Build obstacle + occupied tile sets
    const mapW = layoutRes?.layout?.w || 30;
    const mapH = layoutRes?.layout?.h || 15;
    const blocked = new Set<string>();

    for (const f of fixtures) {
      const sp = (f.sprite || '').toLowerCase();
      // Floor rugs / mats are walkable
      if (sp === 'rug' || sp.startsWith('rug.') || sp.startsWith('floor.')) {
        continue;
      }
      const [w, h] = getFixtureDims(f.sprite, f.rotation);
      for (let dx = 0; dx < w; dx++) {
        for (let dy = 0; dy < h; dy++) {
          blocked.add(`${f.x + dx},${f.y + dy}`);
        }
      }
    }

    for (const seat of layoutRes?.layout?.seats || []) {
      const sw = seat.w ?? 1;
      const sh = seat.h ?? 1;
      for (let dx = 0; dx < sw; dx++) {
        for (let dy = 0; dy < sh; dy++) {
          blocked.add(`${seat.x + dx},${seat.y + dy}`);
        }
      }
    }

    const occupied = new Set<string>();
    for (const p of posRes.positions || []) {
      if (p.memberId !== this.cachedSelfMemberId) {
        occupied.add(`${p.x},${p.y}`);
      }
    }

    // 6. Gather candidate tiles at distance 1..2 around the fixture, preferring unblocked & unoccupied
    const curX = myPos?.x ?? Math.floor(mapW / 2);
    const curY = myPos?.y ?? Math.floor(mapH / 2);
    const candidates: Array<{
      x: number;
      y: number;
      ring: number;
      occ: number;
      travel: number;
    }> = [];

    for (let x = Math.max(0, fx - 2); x <= Math.min(mapW - 1, fx + fw + 1); x++) {
      for (let y = Math.max(0, fy - 2); y <= Math.min(mapH - 1, fy + fh + 1); y++) {
        const ring = chebyshevToFixture(x, y);
        if (ring < 1 || ring > 2) continue;
        const key = `${x},${y}`;
        if (blocked.has(key)) continue;
        const occ = occupied.has(key) ? 1 : 0;
        const travel = Math.hypot(x - curX, y - curY);
        candidates.push({ x, y, ring, occ, travel });
      }
    }

    candidates.sort(
      (a, b) => a.occ - b.occ || a.ring - b.ring || a.travel - b.travel,
    );

    if (candidates.length === 0) {
      throw new Error(`Không tìm được ô trống nào quanh ${fixtureName}.`);
    }

    // 7. Try walking to the best candidate tile (up to 8 attempts if a tile is blocked server-side)
    let lastErr = '';
    for (const cand of candidates.slice(0, 8)) {
      try {
        const res = await this.moveRoomPosition(roomId, cand.x, cand.y, {
          sit: false,
        });
        const finalX = res?.position?.x ?? cand.x;
        const finalY = res?.position?.y ?? cand.y;
        if (chebyshevToFixture(finalX, finalY) <= 2) {
          this.logger.log(
            `Auto-walked near ${fixtureName} in room ${roomId} -> (${finalX}, ${finalY})`,
          );
          return {
            moved: true,
            alreadyNear: false,
            switchedRoom,
            x: finalX,
            y: finalY,
            fixtureName,
          };
        }
      } catch (err) {
        lastErr = err instanceof Error ? err.message : String(err);
      }
    }

    throw new Error(
      `Không thể chạy lại gần ${fixtureName}${lastErr ? `: ${lastErr}` : ''}.`,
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

  async getMusicTracks(): Promise<SimapMusicLibraryResponse> {
    return this.apiRequest<SimapMusicLibraryResponse>('/api/music/tracks', {
      method: 'GET',
    });
  }

  async getMusicTrackAudio(
    trackId: string,
  ): Promise<{ buffer: Buffer; contentType: string } | null> {
    const now = Date.now();
    const cached = this.audioCache.get(trackId);
    if (cached && now - cached.cachedAt < 15 * 60_000) {
      // Refresh LRU order
      this.audioCache.delete(trackId);
      this.audioCache.set(trackId, cached);
      return { buffer: cached.buffer, contentType: cached.contentType };
    }

    const existing = this.audioInFlight.get(trackId);
    if (existing) {
      return existing;
    }

    const promise = (async () => {
      const cfg = this.configService.get();
      const token = await this.getValidAccessToken();
      const url = `${cfg.simapBaseUrl}/api/music/tracks/${encodeURIComponent(trackId)}/audio`;

      const res = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
        signal: AbortSignal.timeout(45_000),
      });

      if (!res.ok) return null;
      const arrayBuf = await res.arrayBuffer();
      const entry = {
        buffer: Buffer.from(arrayBuf),
        contentType: res.headers.get('content-type') || 'audio/mpeg',
        cachedAt: Date.now(),
      };

      this.audioCache.set(trackId, entry);
      if (this.audioCache.size > 8) {
        const oldestKey = this.audioCache.keys().next().value;
        if (oldestKey) this.audioCache.delete(oldestKey);
      }
      return { buffer: entry.buffer, contentType: entry.contentType };
    })().finally(() => {
      this.audioInFlight.delete(trackId);
    });

    this.audioInFlight.set(trackId, promise);
    return promise;
  }

  async getMyPoints(): Promise<SimapPointsMeResponse> {
    return this.apiRequest<SimapPointsMeResponse>('/api/points/me', {
      method: 'GET',
    });
  }

  async addRoomMusicQueue(
    roomId: string,
    trackId: string,
    opts: { requestId: string; expectedPrice?: number | null },
  ): Promise<SimapRoomMusicState> {
    const body: Record<string, unknown> = {
      trackId,
      requestId: opts.requestId,
    };
    if (typeof opts.expectedPrice === 'number') {
      body.expectedPrice = opts.expectedPrice;
    }
    return this.apiRequest<SimapRoomMusicState>(
      `/api/rooms/${encodeURIComponent(roomId)}/music/queue`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
  }

  async skipRoomMusicQueue(
    roomId: string,
    queueItemId: string,
    opts: { expectedPrice?: number | null } = {},
  ): Promise<SimapRoomMusicState & { skipped?: boolean }> {
    const body: Record<string, unknown> = {};
    if (typeof opts.expectedPrice === 'number') {
      body.expectedPrice = opts.expectedPrice;
    }
    return this.apiRequest<SimapRoomMusicState & { skipped?: boolean }>(
      `/api/rooms/${encodeURIComponent(roomId)}/music/queue/${encodeURIComponent(queueItemId)}/skip`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
  }

  async removeRoomMusicQueue(
    roomId: string,
    queueItemId: string,
  ): Promise<SimapRoomMusicState> {
    return this.apiRequest<SimapRoomMusicState>(
      `/api/rooms/${encodeURIComponent(roomId)}/music/queue/${encodeURIComponent(queueItemId)}`,
      { method: 'DELETE' },
    );
  }

  async uploadRoomMusicQueue(
    roomId: string,
    fileBuffer: Buffer,
    opts: {
      title: string;
      artist?: string;
      licence?: string;
      requestId: string;
      expectedPrice?: number | null;
    },
  ): Promise<{ track: SimapMusicTrack; state?: SimapRoomMusicState | null }> {
    const headerHex = fileBuffer.subarray(0, 12).toString('hex');
    const detectedFormat = this.detectAudioContainer(fileBuffer);
    const id3Info = this.inspectId3v2Tag(fileBuffer);

    this.logger.log(
      `Uploading music track "${opts.title}" (${fileBuffer.length} bytes, detected=${detectedFormat}, id3Bytes=${id3Info?.totalTagBytes ?? 0}, magic=${headerHex})`,
    );

    // Simap's server-side MP3 parser can reject MP3s with oversized ID3v2 tags (e.g. > 64KB cover art).
    // Stripping the ID3v2 metadata/cover-art prefix leaves pure lossless MPEG audio frames untouched.
    let payloadToSend = fileBuffer;
    if (id3Info && id3Info.totalTagBytes > 32_768 && id3Info.audioOffset > 0) {
      payloadToSend = fileBuffer.subarray(id3Info.audioOffset);
      this.logger.log(
        `Stripped large ID3v2 tag (${id3Info.audioOffset} bytes) before upload -> pure MP3 ${payloadToSend.length} bytes (magic=${payloadToSend.subarray(0, 8).toString('hex')})`,
      );
    }

    const attempt = await this.postRoomMusicUpload(roomId, payloadToSend, opts);
    if (attempt.ok) {
      return attempt.data;
    }

    // Fallback: if Simap still returned audio_invalid and we haven't stripped a smaller ID3v2 tag yet, retry stripped
    if (
      attempt.rawCode === 'audio_invalid' &&
      payloadToSend === fileBuffer &&
      id3Info &&
      id3Info.audioOffset > 0
    ) {
      const stripped = fileBuffer.subarray(id3Info.audioOffset);
      this.logger.log(
        `Simap returned audio_invalid; retrying after stripping ID3v2 tag (${id3Info.audioOffset} bytes) -> ${stripped.length} bytes (magic=${stripped.subarray(0, 8).toString('hex')})`,
      );
      const retry = await this.postRoomMusicUpload(roomId, stripped, opts);
      if (retry.ok) {
        return retry.data;
      }
      this.throwFriendlyUploadError(
        retry.rawCode,
        retry.rawMsg,
        this.detectAudioContainer(stripped),
      );
    }

    this.throwFriendlyUploadError(
      attempt.rawCode,
      attempt.rawMsg,
      detectedFormat,
    );
  }

  private async postRoomMusicUpload(
    roomId: string,
    payload: Buffer,
    opts: {
      title: string;
      artist?: string;
      licence?: string;
      requestId: string;
      expectedPrice?: number | null;
    },
  ): Promise<
    | {
        ok: true;
        data: { track: SimapMusicTrack; state?: SimapRoomMusicState | null };
      }
    | { ok: false; status: number; rawCode: string; rawMsg: string }
  > {
    const params = new URLSearchParams();
    params.set('title', opts.title.trim());
    if (opts.artist?.trim()) {
      params.set('artist', opts.artist.trim());
    }
    if (opts.licence?.trim()) {
      params.set('licence', opts.licence.trim());
    }
    params.set('requestId', opts.requestId);
    if (typeof opts.expectedPrice === 'number') {
      params.set('expectedPrice', String(opts.expectedPrice));
    }

    const cfg = this.configService.get();
    const token = await this.getValidAccessToken();
    const url = `${cfg.simapBaseUrl}/api/rooms/${encodeURIComponent(roomId)}/music/queue/upload?${params.toString()}`;

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'content-type': 'audio/mpeg',
      },
      body: new Uint8Array(payload),
      signal: AbortSignal.timeout(60_000),
    });

    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }

    if (!res.ok) {
      this.logger.warn(
        `Simap upload failed HTTP ${res.status}: ${text.slice(0, 300)}`,
      );
      const errObj = parsed as {
        error?: string | { code?: string; message?: string };
        message?: string;
        code?: string;
      } | null;
      const nested =
        errObj?.error && typeof errObj.error === 'object' ? errObj.error : null;
      const rawCode =
        nested?.code ||
        errObj?.code ||
        (typeof errObj?.error === 'string' ? errObj.error : '') ||
        '';
      const rawMsg =
        nested?.message ||
        errObj?.message ||
        rawCode ||
        `Upload nhạc thất bại HTTP ${res.status}`;
      return { ok: false, status: res.status, rawCode, rawMsg };
    }

    return {
      ok: true,
      data: parsed as {
        track: SimapMusicTrack;
        state?: SimapRoomMusicState | null;
      },
    };
  }

  private throwFriendlyUploadError(
    rawCode: string,
    rawMsg: string,
    detectedFormat: string,
  ): never {
    if (rawCode === 'audio_invalid') {
      const formatHint =
        detectedFormat !== 'mp3'
          ? ` (File của bạn thực chất là định dạng ${detectedFormat.toUpperCase()}, không phải MP3 chuẩn!)`
          : ' (File MP3 bị lỗi header hoặc codec không được Simap hỗ trợ.)';
      throw new Error(
        `File không phải MP3 hợp lệ${formatHint} Hãy convert sang MP3 chuẩn (CBR/VBR) rồi thử lại.`,
      );
    }

    const friendlyMap: Record<string, string> = {
      audio_too_large: 'File nhạc vượt quá giới hạn dung lượng (tối đa 15 MB).',
      audio_too_long: 'Bài hát dài quá giới hạn cho phép (tối đa 10 phút).',
      licence_not_confirmed: 'Chưa xác nhận bản quyền sử dụng file nhạc.',
      not_enough_points: 'Không đủ bánh quy 🍪 để upload & thêm bài vào hàng đợi.',
      queue_full: 'Hàng đợi nhạc đang đầy, hãy đợi bớt bài rồi thử lại.',
      queue_limit: 'Bạn đã đạt giới hạn số bài chờ trong hàng đợi.',
      already_queued: 'Bài hát này đã có trong hàng đợi rồi.',
      library_full: 'Thư viện nhạc văn phòng đã đầy dung lượng.',
      member_quota: 'Bạn đã dùng hết hạn mức upload nhạc cá nhân.',
      not_checked_in_here:
        'Bạn cần check-in vào phòng này trên Simap trước khi upload/thêm nhạc.',
      not_checked_in: 'Bạn cần check-in trên Simap trước khi thực hiện thao tác này.',
    };

    throw new Error(friendlyMap[rawCode] || rawMsg);
  }

  private inspectId3v2Tag(
    buf: Buffer,
  ): { totalTagBytes: number; audioOffset: number } | null {
    if (buf.length < 10) return null;
    if (buf[0] !== 0x49 || buf[1] !== 0x44 || buf[2] !== 0x33) return null; // "ID3"
    if (
      (buf[6] & 0x80) !== 0 ||
      (buf[7] & 0x80) !== 0 ||
      (buf[8] & 0x80) !== 0 ||
      (buf[9] & 0x80) !== 0
    ) {
      return null;
    }
    const flags = buf[5];
    const hasFooter = (flags & 0x10) !== 0;
    const bodySize =
      (buf[6] << 21) | (buf[7] << 14) | (buf[8] << 7) | buf[9];
    const totalTagBytes = 10 + bodySize + (hasFooter ? 10 : 0);
    if (totalTagBytes >= buf.length - 4) return null;

    // Skip optional null padding right after ID3v2 tag to find first MPEG frame sync
    let offset = totalTagBytes;
    const maxScan = Math.min(buf.length - 2, totalTagBytes + 4096);
    while (offset < maxScan && buf[offset] === 0x00) {
      offset++;
    }
    // If not yet at 0xFF 0xE0..0xFF sync, scan briefly for first valid frame sync
    while (
      offset < maxScan &&
      !(buf[offset] === 0xff && (buf[offset + 1] & 0xe0) === 0xe0)
    ) {
      offset++;
    }
    if (
      offset >= buf.length - 4 ||
      !(buf[offset] === 0xff && (buf[offset + 1] & 0xe0) === 0xe0)
    ) {
      return { totalTagBytes, audioOffset: totalTagBytes };
    }
    return { totalTagBytes, audioOffset: offset };
  }

  private detectAudioContainer(buf: Buffer): string {
    if (buf.length < 12) return 'empty/too-small';
    // ID3v2 tag header ("ID3")
    if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return 'mp3';
    // Raw MPEG Audio frame sync (0xFF 0xE0..0xFF)
    if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return 'mp3';
    // MP4 / M4A ("....ftyp")
    if (buf.subarray(4, 8).toString('ascii') === 'ftyp') return 'm4a/mp4';
    // WebM / Matroska (EBML)
    if (
      buf[0] === 0x1a &&
      buf[1] === 0x45 &&
      buf[2] === 0xdf &&
      buf[3] === 0xa3
    ) {
      return 'webm/mkv';
    }
    // WAV / AVI ("RIFF")
    if (buf.subarray(0, 4).toString('ascii') === 'RIFF') return 'wav';
    // OGG / Opus ("OggS")
    if (buf.subarray(0, 4).toString('ascii') === 'OggS') return 'ogg/opus';
    // FLAC ("fLaC")
    if (buf.subarray(0, 4).toString('ascii') === 'fLaC') return 'flac';
    return 'unknown';
  }

  async deleteMusicTrack(trackId: string): Promise<{ id: string }> {
    return this.apiRequest<{ id: string }>(
      `/api/music/tracks/${encodeURIComponent(trackId)}`,
      { method: 'DELETE' },
    );
  }

  async jukeboxPlay(roomId: string): Promise<SimapRoomMusicState> {
    return this.apiRequest<SimapRoomMusicState>(
      `/api/rooms/${encodeURIComponent(roomId)}/music/play`,
      { method: 'POST' },
    );
  }

  async jukeboxPause(roomId: string): Promise<SimapRoomMusicState> {
    return this.apiRequest<SimapRoomMusicState>(
      `/api/rooms/${encodeURIComponent(roomId)}/music/pause`,
      { method: 'POST' },
    );
  }

  async jukeboxSkip(
    roomId: string,
    trackId: string,
  ): Promise<SimapRoomMusicState> {
    return this.apiRequest<SimapRoomMusicState>(
      `/api/rooms/${encodeURIComponent(roomId)}/music/skip`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ trackId }),
      },
    );
  }

  async jukeboxPick(
    roomId: string,
    currentTrackId: string | null,
    trackId: string,
  ): Promise<SimapRoomMusicState> {
    return this.apiRequest<SimapRoomMusicState>(
      `/api/rooms/${encodeURIComponent(roomId)}/music/pick`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ currentTrackId, trackId }),
      },
    );
  }

  async jukeboxAddPlaylist(
    roomId: string,
    trackId: string,
  ): Promise<SimapRoomMusicState> {
    return this.apiRequest<SimapRoomMusicState>(
      `/api/rooms/${encodeURIComponent(roomId)}/music/playlist`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ trackId }),
      },
    );
  }

  async jukeboxRemovePlaylist(
    roomId: string,
    trackId: string,
  ): Promise<SimapRoomMusicState> {
    return this.apiRequest<SimapRoomMusicState>(
      `/api/rooms/${encodeURIComponent(roomId)}/music/playlist/${encodeURIComponent(trackId)}`,
      { method: 'DELETE' },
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
