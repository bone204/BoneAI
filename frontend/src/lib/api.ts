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
  requireBotAfterMention: boolean;
  triggerKeywords: string[];
  replyMentionAuthor: boolean;
  autoThankCookies: boolean;
  cookieThankTemplate: string;
  botReplyPrefix: string;
  systemPrompt: string;
  contextWindowSize: number;
  cooldownSeconds: number;
  maxReplyLength: number;
  temperature: number;
  rpsEnabled: boolean;
  rpsRoomId: string;
  rpsStake: number;
  rpsMaxAcceptStake: number;
  rpsIntervalMinutes: number;
  rpsMode: 'join_or_open' | 'join_only' | 'open_only';
  rpsStrategy:
    | 'psychology'
    | 'win_stay_lose_shift'
    | 'counter_last'
    | 'copy_last'
    | 'random';
  rpsStopBelowBalance: number;
  xidachEnabled: boolean;
  xidachRoomId: string;
  xidachMode: 'join_only' | 'join_or_open' | 'open_only';
  xidachBet: number;
  xidachMaxBet: number;
  xidachBankerMinBet: number;
  xidachBankerMaxBet: number;
  xidachBankerBank: number;
  xidachIntervalMinutes: number;
  xidachAutoDealSeconds: number;
  xidachStrategy: 'optimal_ev' | 'balanced' | 'safe' | 'ngu_linh_hunter';
  xidachPlayerStrategy: 'optimal_ev' | 'balanced' | 'safe' | 'ngu_linh_hunter';
  xidachBankerStrategy: 'optimal_ev' | 'balanced' | 'safe' | 'ngu_linh_hunter';
  xidachStopBelowBalance: number;
  npcMirrorEmotes: boolean;
  npcGreetArrivals: boolean;
  npcCelebrateRps: boolean;
  npcAutoOutfit: boolean;
  npcOutfitIntervalMinutes: number;
  npcSkipDetectiveEnabled: boolean;
  npcSkipDetectiveAnnounceChat: boolean;
  npcSkipDetectiveOnlyWhenSuspectFound: boolean;
  kudosAutoReturn: boolean;
  kudosReturnReason: string;
  kudosDailyDistributeEnabled: boolean;
  kudosDailyDistributeHour: number;
  kudosDailyDistributeMaxPerDay: number;
  kudosFavoriteMemberIds: string[];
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

export type RpsMove = 'attack' | 'guard' | 'special';

export interface RpsLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'move' | 'win' | 'lose' | 'draw' | 'warning' | 'error';
  message: string;
}

export interface RpsBattleSummary {
  id: string;
  roomId: string;
  status: 'open' | 'running' | 'finished' | 'ended' | 'cancelled' | 'expired';
  you: 'challenger' | 'opponent' | 'spectator';
  stake: number | null;
  challenger: { memberId: string; name: string; hp: number };
  opponent: { memberId: string; name: string; hp: number } | null;
  round: { no: number; opensAt: string; deadlineAt: string } | null;
  yourMove?: RpsMove | null;
  opponentReady?: boolean;
  past: Array<{
    no: number;
    moves: { challenger: RpsMove | null; opponent: RpsMove | null };
  }>;
}

export interface OpponentInsight {
  memberId: string;
  name: string;
  roundsSeen: number;
  attackPct: number;
  guardPct: number;
  specialPct: number;
  repeatPct: number;
  ourRoundWins: number;
  ourRoundLosses: number;
}

export interface RpsStatusSnapshot {
  enabled: boolean;
  inBattle: boolean;
  serverEnabled: boolean | null;
  balance: number | null;
  maxStake: number | null;
  dailyLeft: number | null;
  pet: { key: string; name: string } | null;
  activeBattle: RpsBattleSummary | null;
  nextAutoCheckAt: string | null;
  lastError: string | null;
  stats: {
    wins: number;
    losses: number;
    draws: number;
    matchesPlayed: number;
    netCookies: number;
  };
  opponentInsights: OpponentInsight[];
  logs: RpsLogEntry[];
}

export interface RpsArenaRoom {
  roomId: string;
  roomName: string;
  arena: boolean;
  hasOpenBattle: boolean;
  openStake: number | null;
}

export type XidachMode = 'join_only' | 'join_or_open' | 'open_only';
export type XidachStrategy =
  | 'optimal_ev'
  | 'balanced'
  | 'safe'
  | 'ngu_linh_hunter';
export type XidachHandKind =
  | 'xi_bang'
  | 'xi_dach'
  | 'ngu_linh'
  | 'quac'
  | 'points';
export type XidachRoundStatus =
  | 'betting'
  | 'players'
  | 'banker'
  | 'finished'
  | 'cancelled';

export interface SimapXidachBanker {
  memberId: string;
  name: string;
  cardCount: number;
  cards: string[] | null;
  bank?: number;
  amount?: number;
}

export interface SimapXidachPlayer {
  memberId: string;
  name: string;
  cardCount: number;
  cards: string[] | null;
  seat: number;
  bet?: number;
  result?: 'win' | 'lose' | 'tie';
  amount?: number;
}

export interface SimapXidachRound {
  id: string;
  roomId: string;
  status: XidachRoundStatus;
  you: 'banker' | 'player' | 'spectator';
  minBet: number;
  maxBet: number;
  deadlineAt?: string | null;
  betCap?: number | null;
  handEnded?: boolean;
  banker: SimapXidachBanker;
  players: SimapXidachPlayer[];
}

export interface XidachHandEval {
  kind: XidachHandKind;
  total: number;
  canDraw: boolean;
  canStand: boolean;
  isSoft: boolean;
}

export interface XidachAdvice {
  action: 'draw' | 'stand';
  role: 'banker' | 'player';
  reason: string;
  bustProb: number;
  improveProb: number;
  nguLinhProb: number;
  evStand: number;
  evDraw: number;
  evUnit: 'bet' | 'cookies';
  usedOpponentData: boolean;
}

export interface XidachLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'action' | 'win' | 'lose' | 'tie' | 'warning' | 'error';
  message: string;
}

export interface XidachTableRoom {
  roomId: string;
  roomName: string;
  hasTable: boolean;
  enabled: boolean;
  roundStatus: XidachRoundStatus | null;
  bankerName: string | null;
  minBet: number | null;
  maxBet: number | null;
  betCap: number | null;
  playerCount: number;
}

export interface XidachRoleStats {
  wins: number;
  losses: number;
  ties: number;
  roundsPlayed: number;
  netCookies: number;
}

export interface XidachStats {
  wins: number;
  losses: number;
  ties: number;
  roundsPlayed: number;
  netCookies: number;
  xiBangCount: number;
  xiDachCount: number;
  nguLinhCount: number;
  quacCount: number;
  asPlayer: XidachRoleStats;
  asBanker: XidachRoleStats;
  spectatedRounds: number;
}

export interface XidachOpponentInsight {
  memberId: string;
  name: string;
  bankerRounds: number;
  bankerBustPct: number | null;
  bankerAvgCards: number | null;
  bankerAvgScore: number | null;
  bankerStyle: string | null;
  playerRounds: number;
  playerBustPct: number | null;
  playerAvgCards: number | null;
  playerStand16Pct: number | null;
  playerStyle: string | null;
}

export interface XidachStatusSnapshot {
  enabled: boolean;
  inRound: boolean;
  serverEnabled: boolean | null;
  balance: number | null;
  activeRound: SimapXidachRound | null;
  roomRound: SimapXidachRound | null;
  lastRound: SimapXidachRound | null;
  myHand: XidachHandEval | null;
  advice: XidachAdvice | null;
  nextAutoCheckAt: string | null;
  lastError: string | null;
  stats: XidachStats;
  opponentInsights: XidachOpponentInsight[];
  logs: XidachLogEntry[];
}

export interface TokenCounters {
  requests: number;
  promptTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
  remainingTokens: number;
  usedPercent: number;
}

export interface TokenCallRecord {
  id: string;
  timestamp: string;
  model: string;
  source: 'bot_reply' | 'playground' | 'test';
  promptTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
}

export interface GeminiUsageSnapshot {
  dailyDate: string;
  dailyTokenLimit: number;
  totalTokenLimit: number;
  today: TokenCounters;
  allTime: TokenCounters;
  recentCalls: TokenCallRecord[];
}

export type SimapEmoteKey = 'wave' | 'thumbs_up' | 'heart' | 'laugh' | 'coffee';

export interface SimapKudosBudget {
  weeklyBudget: number;
  used: number;
  remaining: number;
  points: number;
  weekStart: string;
  resetsAt: string;
}

export interface WorldLogEntry {
  id: string;
  timestamp: string;
  level:
    | 'info'
    | 'emote'
    | 'outfit'
    | 'kudos'
    | 'detective'
    | 'warning'
    | 'error';
  message: string;
}

export interface WorldNowPlayingSummary {
  roomId: string;
  roomName: string;
  title: string;
  artist: string | null;
  addedByName: string | null;
  startedAtMs: number;
  durationMs: number;
}

export interface WorldStatusSnapshot {
  kudosBudget: SimapKudosBudget | null;
  unlockedItemsCount: number;
  currentLook: Record<string, string | null | undefined> | null;
  nowPlaying: WorldNowPlayingSummary | null;
  skipPrice: number;
  stats: {
    emotesSent: number;
    outfitsSwapped: number;
    kudosReturned: number;
    kudosAutoShared: number;
    skipsDetected: number;
  };
  logs: WorldLogEntry[];
}

export interface SimapMusicTrack {
  id: string;
  title: string;
  artist?: string | null;
  durationMs: number;
}

export interface SimapMusicLibraryTrack extends SimapMusicTrack {
  hidden?: boolean;
  own?: boolean;
  uploadedByMe?: boolean;
  canDelete?: boolean;
  licence?: string | null;
  sizeBytes?: number;
  uploadedAt?: string;
  uploadedByName?: string | null;
  uploadedByDeactivated?: boolean;
  uploadedBy?: {
    memberId?: string;
    name: string;
    deactivated?: boolean;
  } | null;
}

export interface SimapMusicLibraryResponse {
  tracks: SimapMusicLibraryTrack[];
  usedBytes: number;
  limitBytes: number;
  memberQuota?: {
    used?: number;
    limit?: number;
    usedBytes?: number;
    limitBytes?: number;
  } | null;
}

export interface SimapMusicQueueItem {
  id: string;
  track: SimapMusicTrack;
  addedBy?: {
    memberId: string;
    name: string;
  } | null;
  uploadedBy?: {
    name: string;
    deactivated?: boolean;
  } | null;
  uploadedAt?: string;
}

export interface SimapRoomMusicState {
  roomId: string;
  source?: string;
  hasJukebox?: boolean;
  status: 'stopped' | 'playing' | 'paused';
  track: SimapMusicTrack | null;
  startedAtMs?: number | null;
  pausedOffsetMs?: number | null;
  serverTimeMs?: number;
  playlist?: SimapMusicTrack[];
  queue?: SimapMusicQueueItem[];
}

export interface SimapPointsSettings {
  enabled: boolean;
  musicUploadPrice?: number;
  musicQueuePrice?: number;
  musicSkipPrice?: number;
}

export interface RoomMusicSnapshot {
  state: SimapRoomMusicState;
  settings: SimapPointsSettings | null;
  balance: number | null;
  fetchedAtMs: number;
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
  getRpsStatus: (refresh = false) =>
    request<RpsStatusSnapshot>(
      `/api/bot/rps/status${refresh ? '?refresh=1' : ''}`,
    ),
  getRpsArenas: () => request<RpsArenaRoom[]>('/api/bot/rps/arenas'),
  triggerRpsNow: () =>
    request<RpsStatusSnapshot>('/api/bot/rps/trigger-now', { method: 'POST' }),
  cancelRpsBattle: () =>
    request<RpsStatusSnapshot>('/api/bot/rps/cancel', { method: 'POST' }),
  clearRpsLogs: () =>
    request<{ ok: boolean }>('/api/bot/rps/logs', { method: 'DELETE' }),
  getXidachStatus: (refresh = false) =>
    request<XidachStatusSnapshot>(
      `/api/bot/xidach/status${refresh ? '?refresh=1' : ''}`,
    ),
  getXidachTables: () => request<XidachTableRoom[]>('/api/bot/xidach/tables'),
  triggerXidachNow: () =>
    request<XidachStatusSnapshot>('/api/bot/xidach/trigger-now', {
      method: 'POST',
    }),
  manualXidachBet: (bet: number) =>
    request<XidachStatusSnapshot>('/api/bot/xidach/bet', {
      method: 'POST',
      body: JSON.stringify({ bet }),
    }),
  manualXidachOpen: (payload?: {
    minBet?: number;
    maxBet?: number;
    bank?: number;
  }) =>
    request<XidachStatusSnapshot>('/api/bot/xidach/open', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  manualXidachDeal: () =>
    request<XidachStatusSnapshot>('/api/bot/xidach/deal', { method: 'POST' }),
  manualXidachCancel: () =>
    request<XidachStatusSnapshot>('/api/bot/xidach/cancel', { method: 'POST' }),
  manualXidachDraw: () =>
    request<XidachStatusSnapshot>('/api/bot/xidach/draw', { method: 'POST' }),
  manualXidachStand: () =>
    request<XidachStatusSnapshot>('/api/bot/xidach/stand', { method: 'POST' }),
  clearXidachLogs: () =>
    request<{ ok: boolean }>('/api/bot/xidach/logs', { method: 'DELETE' }),
  getGeminiUsage: () => request<GeminiUsageSnapshot>('/api/bot/gemini/usage'),
  updateGeminiUsageLimits: (patch: {
    dailyTokenLimit?: number;
    totalTokenLimit?: number;
  }) =>
    request<GeminiUsageSnapshot>('/api/bot/gemini/usage/limits', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  resetGeminiUsage: (scope: 'today' | 'all' = 'today') =>
    request<GeminiUsageSnapshot>('/api/bot/gemini/usage/reset', {
      method: 'POST',
      body: JSON.stringify({ scope }),
    }),
  getWorldStatus: (refresh = false) =>
    request<WorldStatusSnapshot>(
      `/api/bot/world/status${refresh ? '?refresh=1' : ''}`,
    ),
  sendWorldEmote: (roomId: string, emote: SimapEmoteKey) =>
    request<WorldStatusSnapshot>('/api/bot/world/emote', {
      method: 'POST',
      body: JSON.stringify({ roomId, emote }),
    }),
  setStatusBubble: (status: string | null) =>
    request<WorldStatusSnapshot>('/api/bot/world/status-bubble', {
      method: 'POST',
      body: JSON.stringify({ status }),
    }),
  rotateOutfitNow: () =>
    request<WorldStatusSnapshot>('/api/bot/world/rotate-outfit', {
      method: 'POST',
    }),
  sendManualKudos: (payload: {
    memberId: string;
    displayName: string;
    reason?: string;
  }) =>
    request<WorldStatusSnapshot>('/api/bot/world/kudos/send', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  distributeKudosNow: () =>
    request<WorldStatusSnapshot>('/api/bot/world/kudos/distribute', {
      method: 'POST',
    }),
  clearWorldLogs: () =>
    request<{ ok: boolean }>('/api/bot/world/logs', { method: 'DELETE' }),
  getRoomMusic: (roomId: string) =>
    request<RoomMusicSnapshot>(
      `/api/bot/music/rooms/${encodeURIComponent(roomId)}`,
    ),
  getMusicTracks: () =>
    request<SimapMusicLibraryResponse>('/api/bot/music/tracks'),
  getMusicTrackAudioUrl: (trackId: string) =>
    `${API_BASE_URL}/api/bot/music/tracks/${encodeURIComponent(trackId)}/audio`,
  addMusicQueueTrack: (
    roomId: string,
    trackId: string,
    expectedPrice?: number | null,
  ) =>
    request<RoomMusicSnapshot>(
      `/api/bot/music/rooms/${encodeURIComponent(roomId)}/queue`,
      {
        method: 'POST',
        body: JSON.stringify({
          trackId,
          ...(typeof expectedPrice === 'number' ? { expectedPrice } : {}),
        }),
      },
    ),
  skipMusicQueueTrack: (
    roomId: string,
    itemId: string,
    expectedPrice?: number | null,
  ) =>
    request<RoomMusicSnapshot & { skipped: boolean }>(
      `/api/bot/music/rooms/${encodeURIComponent(roomId)}/queue/${encodeURIComponent(itemId)}/skip`,
      {
        method: 'POST',
        body: JSON.stringify({
          ...(typeof expectedPrice === 'number' ? { expectedPrice } : {}),
        }),
      },
    ),
  removeMusicQueueTrack: (roomId: string, itemId: string) =>
    request<RoomMusicSnapshot>(
      `/api/bot/music/rooms/${encodeURIComponent(roomId)}/queue/${encodeURIComponent(itemId)}`,
      { method: 'DELETE' },
    ),
  uploadMusicQueueTrack: async (
    roomId: string,
    file: File,
    opts: {
      title: string;
      artist?: string;
      licence?: string;
      expectedPrice?: number | null;
    },
  ): Promise<{ track: SimapMusicTrack; snapshot: RoomMusicSnapshot }> => {
    const params = new URLSearchParams();
    params.set('title', opts.title.trim());
    if (opts.artist?.trim()) params.set('artist', opts.artist.trim());
    if (opts.licence?.trim()) params.set('licence', opts.licence.trim());
    if (typeof opts.expectedPrice === 'number') {
      params.set('expectedPrice', String(opts.expectedPrice));
    }
    const rawBytes = await file.arrayBuffer();
    const res = await fetch(
      `${API_BASE_URL}/api/bot/music/rooms/${encodeURIComponent(roomId)}/queue/upload?${params.toString()}`,
      {
        method: 'POST',
        headers: { 'content-type': 'audio/mpeg' },
        body: rawBytes,
        cache: 'no-store',
      },
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg =
        (data as { message?: string | string[] })?.message ||
        `HTTP ${res.status}`;
      throw new Error(Array.isArray(msg) ? msg.join(', ') : msg);
    }
    return data as { track: SimapMusicTrack; snapshot: RoomMusicSnapshot };
  },
  deleteOwnMusicTrack: (trackId: string) =>
    request<{ id: string }>(
      `/api/bot/music/tracks/${encodeURIComponent(trackId)}`,
      { method: 'DELETE' },
    ),
  controlJukebox: (
    roomId: string,
    action: 'play' | 'pause' | 'skip' | 'pick' | 'add' | 'remove',
    body: { trackId?: string; currentTrackId?: string | null } = {},
  ) =>
    request<RoomMusicSnapshot>(
      `/api/bot/music/rooms/${encodeURIComponent(roomId)}/jukebox/${action}`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    ),
};
