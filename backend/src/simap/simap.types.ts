export interface SimapMember {
  id: string;
  displayName: string;
  status?: string | null;
  needsProfile?: boolean;
}

export interface SimapMeResponse {
  sub?: string;
  email?: string;
  org?: string;
  tier?: string;
  access?: string;
  member: SimapMember | null;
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

export interface SimapPostMention {
  memberId: string;
  start: number;
  end: number;
}

export interface SimapChatAuthor {
  memberId: string;
  displayName: string;
  hasPhoto?: boolean;
  hasSeat?: boolean;
}

export interface SimapChatMessage {
  id: string;
  author: SimapChatAuthor;
  createdAt: string;
  body: string;
  deleted: boolean;
  mentions: SimapMention[];
  image?: { width: number; height: number } | null;
}

export interface SimapChatListResponse {
  roomId: string;
  messages: SimapChatMessage[];
  hasMore: boolean;
  canPost: boolean;
  deletedIds: string[];
  deletedCursor: string | null;
  unread: number;
  lastReadId: string | null;
}

export interface SimapPostMessageResponse {
  message: SimapChatMessage;
}

export interface SimapTokenStatus {
  valid: boolean;
  expiresAt: number | null;
  secondsRemaining: number | null;
  sub: string | null;
  org: string | null;
  email: string | null;
  canAutoRefresh: boolean;
}

export interface SimapNotification {
  id: string;
  kind: string;
  createdAt: string;
  readAt: string | null;
  entity: {
    type: string;
    id: string;
  };
  payload: {
    sender?: string;
    senderMemberId?: string;
    fromMemberId?: string;
    actorId?: string;
    amount?: number;
    excerpt?: string;
    room?: string;
    roomId?: string;
    [key: string]: unknown;
  };
}

export interface SimapNotificationsResponse {
  items: SimapNotification[];
  nextCursor: string | null;
}
