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
