export type SimapEmoteKey = 'wave' | 'thumbs_up' | 'heart' | 'laugh' | 'coffee';

export interface SimapKudosBudget {
  weeklyBudget: number;
  used: number;
  remaining: number;
  points: number;
  weekStart: string;
  resetsAt: string;
}

export interface SimapRoomEmote {
  memberId: string;
  emote: SimapEmoteKey;
  seq: number;
  remainingMs: number;
}

export interface SimapRoomEmotesResponse {
  roomId: string;
  emotes: SimapRoomEmote[];
}

export interface SimapRoomPosition {
  memberId: string;
  x: number;
  y: number;
  sit?: boolean;
}

export interface SimapRoomPositionsResponse {
  roomId: string;
  positions: SimapRoomPosition[];
}

export interface SimapPresenceMember {
  memberId?: string;
  id?: string;
  displayName?: string;
  name?: string;
  status?: string | null;
}

export interface SimapRoomPresenceResponse {
  members: SimapPresenceMember[];
}

export interface SimapLook {
  skin?: string | null;
  hair?: string | null;
  style?: string | null;
  shirt?: string | null;
  pants?: string | null;
  top?: string | null;
  headwear?: string | null;
  pet?: string | null;
  [key: string]: string | null | undefined;
}

export interface SimapWardrobeItem {
  id: string;
  slot?: string;
  category?: string;
  name?: string;
  key?: string;
  builtinKey?: string;
  price?: number | null;
  hidden?: boolean;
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

export interface SimapPointsMeResponse {
  balance?: number;
  points?: number;
  [key: string]: unknown;
}

export interface RoomMusicSnapshot {
  state: SimapRoomMusicState;
  settings: SimapPointsSettings | null;
  balance: number | null;
  fetchedAtMs: number;
}

export interface SimapPointsSettings {
  enabled: boolean;
  musicUploadPrice?: number;
  musicQueuePrice?: number;
  musicSkipPrice?: number;
}

export interface SimapRankingItem {
  rank: number;
  memberId: string;
  displayName: string;
  points: number;
  isMe?: boolean;
}

export interface SimapPointsRankingResponse {
  board: string;
  weekStart?: string | null;
  items: SimapRankingItem[];
  own?: SimapRankingItem | null;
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
  currentLook: SimapLook | null;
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
