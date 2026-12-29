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

export interface WorldLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'emote' | 'outfit' | 'kudos' | 'warning' | 'error';
  message: string;
}

export interface WorldStatusSnapshot {
  kudosBudget: SimapKudosBudget | null;
  unlockedItemsCount: number;
  currentLook: SimapLook | null;
  stats: {
    emotesSent: number;
    outfitsSwapped: number;
    kudosReturned: number;
    kudosAutoShared: number;
  };
  logs: WorldLogEntry[];
}
