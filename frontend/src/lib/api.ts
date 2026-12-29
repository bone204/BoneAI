export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export interface PublicBotConfig {
  simapBaseUrl: string;
  authBaseUrl: string;
  simapAccountId: string;
  simapOrgId: string;
  geminiModel: string;
  botEnabled: boolean;
  enabledRoomIds: string[];
  replyToAllMessages: boolean;
  triggerOnMention: boolean;
  triggerKeywords: string[];
  replyMentionAuthor: boolean;
  botReplyPrefix: string;
  systemPrompt: string;
  contextWindowSize: number;
  cooldownSeconds: number;
  maxReplyLength: number;
  temperature: number;
  hasSimapAccessToken: boolean;
  simapAccessTokenPreview: string;
  hasSimapDeviceCookie: boolean;
  simapDeviceCookiePreview: string;
  hasGeminiApiKey: boolean;
  geminiApiKeyPreview: string;
}

export interface RoomStreamState {
  roomId: string;
  roomName: string;
  connected: boolean;
  lastEventAt: string | null;
  lastMessageId: string | null;
  lastError: string | null;
}

export interface BotStatusSnapshot {
  running: boolean;
  botEnabled: boolean;
  simapConnected: boolean;
  simapUser: {
    memberId: string;
    displayName: string;
    email?: string;
    org?: string;
  } | null;
  tokenStatus: {
    valid: boolean;
    expiresAt: number | null;
    secondsRemaining: number | null;
    canAutoRefresh: boolean;
  };
  roomsWatched: RoomStreamState[];
  stats: {
    messagesSeen: number;
    repliesSent: number;
    errorsCount: number;
    startedAt: string;
  };
}

export interface SimapRoom {
  id: string;
  code?: string;
  name: string;
  floor?: string | number | null;
  lobby?: boolean;
  musicLounge?: boolean;
  occupancy?: number;
}

export interface SimapMention {
  memberId: string;
  displayName: string;
  start: number;
  end: number;
}

export interface SimapChatMessage {
  id: string;
  author: {
    memberId: string;
    displayName: string;
    hasPhoto?: boolean;
    hasSeat?: boolean;
  };
  createdAt: string;
  body: string;
  deleted: boolean;
  mentions: SimapMention[];
  image?: { width: number; height: number } | null;
}

export type ActivityLevel = 'info' | 'incoming' | 'reply' | 'warning' | 'error';

export interface BotActivityEntry {
  id: string;
  timestamp: string;
  level: ActivityLevel;
  roomId?: string;
  roomName?: string;
  authorName?: string;
  triggerReason?: string;
  incomingText?: string;
  replyText?: string;
  message: string;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init?.headers || {}),
    },
    cache: 'no-store',
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      (data as { message?: string | string[] })?.message ||
      `HTTP ${res.status}`;
    throw new Error(Array.isArray(msg) ? msg.join(', ') : msg);
  }
  return data as T;
}

export const botApi = {
  getStatus: () => request<BotStatusSnapshot>('/api/bot/status'),
  getConfig: () => request<PublicBotConfig>('/api/bot/config'),
  updateConfig: (patch: Record<string, unknown>) =>
    request<{ config: PublicBotConfig; status: BotStatusSnapshot }>(
      '/api/bot/config',
      {
        method: 'PUT',
        body: JSON.stringify(patch),
      },
    ),
  toggleBot: (enabled: boolean) =>
    request<BotStatusSnapshot>('/api/bot/toggle', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    }),
  testSimap: () =>
    request<{
      ok: boolean;
      rooms?: SimapRoom[];
      error?: string;
      me?: { member?: { id: string; displayName: string }; email?: string };
    }>('/api/bot/simap/test', { method: 'POST' }),
  refreshSimapToken: () =>
    request<{ ok: boolean; error?: string }>('/api/bot/simap/refresh-token', {
      method: 'POST',
    }),
  getRooms: () => request<SimapRoom[]>('/api/bot/simap/rooms'),
  getRoomMessages: (
    roomId: string,
    opts?: { limit?: number; after?: string },
  ) => {
    const params = new URLSearchParams();
    if (opts?.limit) params.set('limit', String(opts.limit));
    if (opts?.after) params.set('after', opts.after);
    const qs = params.toString();
    return request<SimapChatMessage[]>(
      `/api/bot/simap/rooms/${encodeURIComponent(roomId)}/messages${qs ? `?${qs}` : ''}`,
    );
  },
  searchMentionable: (q = '') =>
    request<Array<{ id: string; displayName: string }>>(
      `/api/bot/simap/mentionable${q ? `?q=${encodeURIComponent(q)}` : ''}`,
    ),
  testGemini: () =>
    request<{ ok: boolean; reply?: string; model: string; error?: string }>(
      '/api/bot/gemini/test',
      { method: 'POST' },
    ),
  runPlayground: (payload: {
    prompt: string;
    roomId?: string;
    authorName?: string;
  }) =>
    request<{ reply: string; model: string; usedRoomContext: number }>(
      '/api/bot/playground',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  sendManualMessage: (
    roomId: string,
    body: string,
    mentions: Array<{ memberId: string; displayName: string }> = [],
  ) =>
    request<SimapChatMessage>(
      `/api/bot/rooms/${encodeURIComponent(roomId)}/send`,
      {
        method: 'POST',
        body: JSON.stringify({ body, mentions }),
      },
    ),
  getActivities: () => request<BotActivityEntry[]>('/api/bot/activities'),
  clearActivities: () =>
    request<{ ok: boolean }>('/api/bot/activities', { method: 'DELETE' }),
};
