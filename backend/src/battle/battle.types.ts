export type RpsMove = 'attack' | 'guard' | 'special';

export type RpsMode = 'join_or_open' | 'join_only' | 'open_only';

export type RpsStrategy =
  | 'psychology'
  | 'win_stay_lose_shift'
  | 'counter_last'
  | 'copy_last'
  | 'random';

export interface SimapPetInfo {
  key: string;
  name: string;
}

export interface SimapBattleFighter {
  memberId: string;
  name: string;
  hp: number;
  pet: SimapPetInfo;
}

export interface SimapBattlePastRound {
  no: number;
  moves: {
    challenger: RpsMove | null;
    opponent: RpsMove | null;
  };
  resolvedAt: string;
}

export interface SimapBattleRound {
  no: number;
  opensAt: string;
  deadlineAt: string;
}

export interface SimapBattle {
  id: string;
  roomId: string;
  status: 'open' | 'running' | 'finished' | 'ended' | 'cancelled' | 'expired';
  you: 'challenger' | 'opponent' | 'spectator';
  stake: number | null;
  pot?: number | null;
  cookies?: number | null;
  expiresAt: string | null;
  challenger: SimapBattleFighter;
  opponent: SimapBattleFighter | null;
  round: SimapBattleRound | null;
  yourMove?: RpsMove | null;
  opponentReady?: boolean;
  past: SimapBattlePastRound[];
  result: {
    outcome?: string;
    winner?: string | null;
    endedAt?: string;
  } | null;
}

export interface SimapRoomBattleResponse {
  serverNow: string;
  arena: boolean;
  enabled: boolean;
  battle: SimapBattle | null;
}

export interface SimapMyBattleResponse {
  serverNow: string;
  enabled: boolean;
  maxStake: number;
  dailyLeft: number;
  balance: number | null;
  pet: SimapPetInfo | null;
  battle: SimapBattle | null;
}

export interface SimapSingleBattleResponse {
  serverNow: string;
  battle: SimapBattle;
}

export interface RpsLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'move' | 'win' | 'lose' | 'draw' | 'warning' | 'error';
  message: string;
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
  pet: SimapPetInfo | null;
  activeBattle: SimapBattle | null;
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
