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

export interface SimapXidachRoomResponse {
  serverNow: string;
  hasTable: boolean;
  enabled: boolean;
  round: SimapXidachRound | null;
}

export interface SimapXidachMeResponse {
  serverNow: string;
  enabled: boolean;
  balance: number | null;
  round: SimapXidachRound | null;
  last?: SimapXidachRound | null;
}

export interface SimapXidachSettingsResponse {
  enabled: boolean;
  pointsOn: boolean;
  eventRunning: boolean;
  tables: Array<{
    roomCode: string;
    roomName: string;
    roomDisabled: boolean;
    small: boolean;
  }>;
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
