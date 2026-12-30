import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Observable, Subject } from 'rxjs';
import * as crypto from 'node:crypto';
import { AppConfigService, UpdateBotConfigDto } from '../config/config.service';
import { BattleService } from '../battle/battle.service';
import { GeminiService } from '../gemini/gemini.service';
import { SimapService } from '../simap/simap.service';
import { WorldService } from '../world/world.service';
import { XidachService } from '../xidach/xidach.service';
import {
  SimapChatMessage,
  SimapMeResponse,
  SimapNotification,
  SimapPostMention,
  SimapRoom,
} from '../simap/simap.types';
import {
  ActivityLevel,
  BotActivityEntry,
  BotStatusSnapshot,
  RoomStreamState,
} from './bot.types';
import {
  RoomMusicSnapshot,
  SimapMusicLibraryResponse,
  SimapRoomMusicState,
} from '../world/world.types';

interface RoomWatcher {
  roomId: string;
  roomName: string;
  abort: AbortController;
  reconnectTimer: NodeJS.Timeout | null;
  fallbackTimer: NodeJS.Timeout | null;
  lastMessageId: string | null;
  deletedCursor: string | null;
  connected: boolean;
  lastEventAt: string | null;
  lastError: string | null;
  backoffAttempt: number;
  syncing: boolean;
  pendingResync: boolean;
  replyChain: Promise<void>;
}

export interface DashboardStreamEvent {
  type: 'status' | 'activity' | 'chat' | 'music' | 'xidach' | 'ping';
  payload: unknown;
}

@Injectable()
export class BotService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BotService.name);
  private readonly startedAt = new Date().toISOString();
  private readonly watchers = new Map<string, RoomWatcher>();
  private readonly roomNames = new Map<string, string>();
  private readonly roomsCache = new Map<string, SimapRoom>();
  private readonly processedMessageIds = new Set<string>();
  private readonly processedNotificationIds = new Set<string>();
  private readonly roomCooldowns = new Map<string, number>();
  private readonly activities: BotActivityEntry[] = [];
  private readonly events$ = new Subject<DashboardStreamEvent>();

  private userAbort: AbortController | null = null;
  private userReconnectTimer: NodeJS.Timeout | null = null;
  private userFallbackTimer: NodeJS.Timeout | null = null;
  private userBackoffAttempt = 0;
  private userCheckingNotifications = false;
  private notificationsSeeded = false;

  private simapMe: SimapMeResponse | null = null;
  private messagesSeen = 0;
  private repliesSent = 0;
  private errorsCount = 0;
  private pingTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly configService: AppConfigService,
    private readonly simapService: SimapService,
    private readonly geminiService: GeminiService,
    private readonly battleService: BattleService,
    private readonly worldService: WorldService,
    private readonly xidachService: XidachService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.worldService.setRoomChatPoster(async (roomId, body, mentions = []) => {
      const postMentions: SimapPostMention[] = [];
      for (const m of mentions) {
        if (!m.memberId || !m.displayName) continue;
        const needle = `@${m.displayName}`;
        const idx = body.indexOf(needle);
        if (idx !== -1) {
          const start = [...body.slice(0, idx)].length;
          const end = start + [...needle].length;
          postMentions.push({ memberId: m.memberId, start, end });
        }
      }
      const posted = await this.sendRoomMessageWithRetry(
        roomId,
        body,
        postMentions,
      );
      if (posted.message?.id) {
        this.rememberMessageId(posted.message.id);
        this.events$.next({
          type: 'chat',
          payload: { roomId, messages: [posted.message] },
        });
      }
    });

    this.pingTimer = setInterval(() => {
      this.events$.next({ type: 'ping', payload: { ts: Date.now() } });
    }, 25_000);

    const cfg = this.configService.get();
    if (cfg.botEnabled && cfg.enabledRoomIds.length > 0) {
      this.addActivity('info', 'Khởi động BoneAI — đang tự động kết nối lại các phòng đã bật...');
      await this.syncWatchers().catch((err) => {
        this.addActivity('error', `Không thể tự khởi động bot: ${this.errMsg(err)}`);
      });
    }
  }

  onModuleDestroy(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    this.stopAllWatchers();
    this.stopUserEventWatcher();
  }

  getStream(): Observable<DashboardStreamEvent> {
    return this.events$.asObservable();
  }

  getActivities(): BotActivityEntry[] {
    return [...this.activities];
  }

  clearActivities(): void {
    this.activities.length = 0;
    this.emitStatus();
  }

  getStatus(): BotStatusSnapshot {
    const cfg = this.configService.get();
    const tokenStatus = this.simapService.getTokenStatus();

    const roomsWatched: RoomStreamState[] = Array.from(this.watchers.values()).map(
      (w) => ({
        roomId: w.roomId,
        roomName: w.roomName,
        connected: w.connected,
        lastEventAt: w.lastEventAt,
        lastMessageId: w.lastMessageId,
        lastError: w.lastError,
      }),
    );

    return {
      running: cfg.botEnabled && roomsWatched.length > 0,
      botEnabled: cfg.botEnabled,
      simapConnected: Boolean(this.simapMe?.member?.id) && tokenStatus.valid,
      simapUser: this.simapMe?.member
        ? {
            memberId: this.simapMe.member.id,
            displayName: this.simapMe.member.displayName,
            email: this.simapMe.email,
            org: this.simapMe.org,
          }
        : null,
      tokenStatus: {
        valid: tokenStatus.valid,
        expiresAt: tokenStatus.expiresAt,
        secondsRemaining: tokenStatus.secondsRemaining,
        canAutoRefresh: tokenStatus.canAutoRefresh,
      },
      roomsWatched,
      stats: {
        messagesSeen: this.messagesSeen,
        repliesSent: this.repliesSent,
        errorsCount: this.errorsCount,
        startedAt: this.startedAt,
      },
    };
  }

  async updateConfig(patch: UpdateBotConfigDto): Promise<{
    config: ReturnType<AppConfigService['getPublic']>;
    status: BotStatusSnapshot;
  }> {
    this.configService.update(patch);
    await this.syncWatchers();
    this.battleService.onConfigUpdated();
    this.xidachService.onConfigUpdated();
    this.emitStatus();
    return {
      config: this.configService.getPublic(),
      status: this.getStatus(),
    };
  }

  async setBotEnabled(enabled: boolean): Promise<BotStatusSnapshot> {
    this.configService.update({ botEnabled: enabled });
    if (enabled) {
      this.addActivity('info', 'Đã BẬT BoneAI auto-reply.');
    } else {
      this.addActivity('info', 'Đã TẮT BoneAI auto-reply.');
    }
    await this.syncWatchers();
    this.emitStatus();
    return this.getStatus();
  }

  async testSimapConnection(): Promise<{
    ok: boolean;
    me?: SimapMeResponse;
    rooms?: SimapRoom[];
    tokenStatus: ReturnType<SimapService['getTokenStatus']>;
    error?: string;
  }> {
    try {
      const me = await this.simapService.getMe();
      const rooms = await this.simapService.listRooms();
      this.simapMe = me;
      if (me?.member?.id) this.worldService.setSelfMemberId(me.member.id);
      for (const room of rooms) {
        this.roomNames.set(room.id, room.name || room.code || room.id);
        this.roomsCache.set(room.id, room);
      }
      this.addActivity(
        'info',
        `Kết nối Simap thành công: ${me.member?.displayName || me.email || 'Unknown'} (${rooms.length} phòng).`,
      );
      this.emitStatus();
      return {
        ok: true,
        me,
        rooms,
        tokenStatus: this.simapService.getTokenStatus(),
      };
    } catch (error) {
      const msg = this.errMsg(error);
      this.addActivity('error', `Kiểm tra kết nối Simap thất bại: ${msg}`);
      return {
        ok: false,
        tokenStatus: this.simapService.getTokenStatus(),
        error: msg,
      };
    }
  }

  async refreshSimapToken(): Promise<{
    ok: boolean;
    tokenStatus: ReturnType<SimapService['getTokenStatus']>;
    error?: string;
  }> {
    try {
      await this.simapService.refreshToken();
      const me = await this.simapService.getMe();
      this.simapMe = me;
      this.addActivity('info', 'Đã gia hạn Bearer JWT từ DaSSO thành công.');
      this.emitStatus();
      return {
        ok: true,
        tokenStatus: this.simapService.getTokenStatus(),
      };
    } catch (error) {
      const msg = this.errMsg(error);
      this.addActivity('error', `Gia hạn token thất bại: ${msg}`);
      return {
        ok: false,
        tokenStatus: this.simapService.getTokenStatus(),
        error: msg,
      };
    }
  }

  async getRooms(): Promise<SimapRoom[]> {
    const rooms = await this.simapService.listRooms();
    for (const room of rooms) {
      this.roomNames.set(room.id, room.name || room.code || room.id);
      this.roomsCache.set(room.id, room);
    }
    return rooms;
  }

  async getRoomMessages(
    roomId: string,
    opts: { limit?: number; after?: string } = {},
  ): Promise<SimapChatMessage[]> {
    const res = await this.simapService.getRoomChat(roomId, {
      ...(opts.after ? { after: opts.after } : { limit: opts.limit ?? 35 }),
    });
    return (res.messages || []).filter((m) => !m.deleted);
  }

  async searchMentionable(query = '') {
    return this.simapService.searchMentionable(query);
  }

  async getChatImage(roomId: string, messageId: string) {
    return this.simapService.getChatImage(roomId, messageId);
  }

  async sendManualMessage(
    roomId: string,
    body: string,
    mentions: Array<{ memberId: string; displayName: string }> = [],
  ): Promise<SimapChatMessage> {
    const trimmed = body.trim();
    if (!trimmed) {
      throw new Error('Nội dung tin nhắn không được để trống.');
    }

    const postMentions: SimapPostMention[] = [];
    for (const m of mentions) {
      if (!m.memberId || !m.displayName) continue;
      const needle = `@${m.displayName}`;
      const idx = trimmed.indexOf(needle);
      if (idx !== -1) {
        const start = [...trimmed.slice(0, idx)].length;
        const end = start + [...needle].length;
        postMentions.push({ memberId: m.memberId, start, end });
      }
    }

    const res = await this.simapService.sendRoomMessage(
      roomId,
      trimmed,
      postMentions,
    );
    const roomName = this.roomNames.get(roomId) || roomId;
    if (res.message?.id) {
      const isSelfTest = /^!test(\s|$)/i.test(trimmed);
      if (!isSelfTest) {
        this.rememberMessageId(res.message.id);
        const watcher = this.watchers.get(roomId);
        if (watcher) {
          watcher.lastMessageId = res.message.id;
        }
      }
      this.events$.next({
        type: 'chat',
        payload: { roomId, messages: [res.message] },
      });
    }
    this.addActivity('reply', `Bạn đã gửi tin nhắn vào ${roomName}`, {
      roomId,
      roomName,
      replyText: trimmed,
    });
    return res.message;
  }

  async testGeminiConnection(): Promise<{
    ok: boolean;
    reply?: string;
    model: string;
    error?: string;
  }> {
    const cfg = this.configService.get();
    const res = await this.geminiService.testConnection(
      cfg.geminiApiKey,
      cfg.geminiModel,
    );
    if (res.ok) {
      this.addActivity('info', `Kết nối Gemini (${res.model}) thành công.`);
    } else {
      this.addActivity('error', `Kết nối Gemini thất bại: ${res.error}`);
    }
    return res;
  }

  async runPlayground(params: {
    prompt: string;
    roomId?: string;
    authorName?: string;
  }): Promise<{ reply: string; model: string; usedRoomContext: number }> {
    const cfg = this.configService.get();
    const roomId = params.roomId?.trim();
    const roomName = roomId ? this.roomNames.get(roomId) || roomId : 'Playground';
    const selfMemberId = this.simapMe?.member?.id || '';
    const botDisplayName = this.simapMe?.member?.displayName || 'BoneAI';

    let history: Array<{
      authorName: string;
      body: string;
      isBot: boolean;
      createdAt?: string;
    }> = [];

    if (roomId && cfg.contextWindowSize > 0 && this.simapService.getTokenStatus().valid) {
      try {
        const chat = await this.simapService.getRoomChat(roomId, {
          limit: cfg.contextWindowSize,
        });
        history = (chat.messages || [])
          .filter((m) => !m.deleted && Boolean(m.body?.trim()))
          .slice(-cfg.contextWindowSize)
          .map((m) => ({
            authorName: m.author.displayName,
            body: m.body,
            isBot: Boolean(selfMemberId) && m.author.memberId === selfMemberId,
            createdAt: m.createdAt,
          }));
      } catch {
        // Fallback to empty room history in playground
      }
    }

    const reply = await this.geminiService.generateReply({
      apiKey: cfg.geminiApiKey,
      model: cfg.geminiModel,
      systemPrompt: cfg.systemPrompt,
      roomName,
      botDisplayName,
      history,
      triggerAuthor: params.authorName?.trim() || 'Đồng nghiệp',
      triggerBody: params.prompt.trim(),
      source: 'playground',
      temperature: cfg.temperature,
      maxReplyLength: cfg.maxReplyLength,
    });

    return {
      reply,
      model: cfg.geminiModel,
      usedRoomContext: history.length,
    };
  }

  private async syncWatchers(): Promise<void> {
    const cfg = this.configService.get();

    if (!cfg.botEnabled || cfg.enabledRoomIds.length === 0) {
      this.stopAllWatchers();
      if (!cfg.botEnabled || (!cfg.autoThankCookies && !cfg.kudosAutoReturn)) {
        this.stopUserEventWatcher();
      }
      this.emitStatus();
      return;
    }

    // Ensure we know our own memberId to prevent infinite self-reply loops
    if (!this.simapMe?.member?.id) {
      try {
        this.simapMe = await this.simapService.getMe();
        if (this.simapMe?.member?.id) {
          this.worldService.setSelfMemberId(this.simapMe.member.id);
        }
      } catch (error) {
        this.errorsCount++;
        this.addActivity(
          'error',
          `Không thể xác thực Simap (/api/me) để bật bot: ${this.errMsg(error)}`,
        );
        this.stopAllWatchers();
        this.emitStatus();
        return;
      }
    }

    // Refresh room names once if needed
    if (this.roomsCache.size === 0) {
      try {
        const rooms = await this.simapService.listRooms();
        for (const r of rooms) {
          this.roomNames.set(r.id, r.name || r.code || r.id);
          this.roomsCache.set(r.id, r);
        }
      } catch {
        // Non-fatal
      }
    }

    const desired = new Set(cfg.enabledRoomIds);

    // Stop watchers for disabled rooms
    for (const [roomId] of this.watchers) {
      if (!desired.has(roomId)) {
        this.stopWatcher(roomId);
      }
    }

    // Start watchers for newly enabled rooms
    for (const roomId of desired) {
      if (!this.watchers.has(roomId)) {
        await this.startWatcher(roomId);
      }
    }

    // Start/stop user notification watcher for cookie gifts & kudos auto-return
    if (cfg.botEnabled && (cfg.autoThankCookies || cfg.kudosAutoReturn)) {
      await this.startUserEventWatcher();
    } else {
      this.stopUserEventWatcher();
    }

    this.emitStatus();
  }

  private stopAllWatchers(): void {
    for (const roomId of Array.from(this.watchers.keys())) {
      this.stopWatcher(roomId);
    }
  }

  private stopWatcher(roomId: string): void {
    const watcher = this.watchers.get(roomId);
    if (!watcher) return;
    watcher.abort.abort();
    if (watcher.reconnectTimer) clearTimeout(watcher.reconnectTimer);
    if (watcher.fallbackTimer) clearInterval(watcher.fallbackTimer);
    this.watchers.delete(roomId);
    this.addActivity('info', `Đã ngừng theo dõi phòng ${watcher.roomName}`, {
      roomId,
      roomName: watcher.roomName,
    });
  }

  private async startWatcher(roomId: string): Promise<void> {
    const roomName = this.roomNames.get(roomId) || roomId;
    const watcher: RoomWatcher = {
      roomId,
      roomName,
      abort: new AbortController(),
      reconnectTimer: null,
      fallbackTimer: null,
      lastMessageId: null,
      deletedCursor: null,
      connected: false,
      lastEventAt: null,
      lastError: null,
      backoffAttempt: 0,
      syncing: false,
      pendingResync: false,
      replyChain: Promise.resolve(),
    };

    this.watchers.set(roomId, watcher);

    // Seed cursor to latest existing message so we don't reply to historical chat!
    try {
      const initial = await this.simapService.getRoomChat(roomId, { limit: 1 });
      const latest = initial.messages?.[initial.messages.length - 1];
      watcher.lastMessageId = latest?.id || initial.lastReadId || null;
      watcher.deletedCursor = initial.deletedCursor || null;
      if (latest?.id) {
        this.rememberMessageId(latest.id);
      }
    } catch (error) {
      watcher.lastError = this.errMsg(error);
      this.errorsCount++;
      this.addActivity(
        'warning',
        `Không thể đọc cursor ban đầu phòng ${roomName}: ${watcher.lastError}`,
        { roomId, roomName },
      );
    }

    // Periodic safety poll every 10s so transient SSE blips never miss a mention
    watcher.fallbackTimer = setInterval(() => {
      if (!watcher.abort.signal.aborted) {
        void this.pullNewMessages(watcher);
      }
    }, 10_000);

    this.connectRoomSse(watcher);
  }

  private connectRoomSse(watcher: RoomWatcher): void {
    if (watcher.abort.signal.aborted || !this.watchers.has(watcher.roomId)) {
      return;
    }

    const streamAbort = new AbortController();
    const onParentAbort = () => streamAbort.abort();
    watcher.abort.signal.addEventListener('abort', onParentAbort, { once: true });

    void this.simapService
      .subscribeRoomEvents(
        watcher.roomId,
        {
          onReady: () => {
            watcher.connected = true;
            watcher.backoffAttempt = 0;
            watcher.lastError = null;
            watcher.lastEventAt = new Date().toISOString();
            this.addActivity(
              'info',
              `SSE kết nối thành công tới phòng ${watcher.roomName}`,
              { roomId: watcher.roomId, roomName: watcher.roomName },
            );
            void this.worldService.seedRoomMusic(
              watcher.roomId,
              watcher.roomName,
            );
            this.emitStatus();
          },
          onSignal: (kind) => {
            watcher.lastEventAt = new Date().toISOString();
            if (kind === 'chat') {
              void this.pullNewMessages(watcher);
            } else if (kind === 'battle') {
              this.battleService.onBattleSignal();
            } else if (kind === 'xidach') {
              this.xidachService.onXidachSignal();
              this.events$.next({
                type: 'xidach',
                payload: { roomId: watcher.roomId, timestamp: Date.now() },
              });
            } else if (kind === 'emotes') {
              void this.worldService.onRoomEmotesSignal(
                watcher.roomId,
                watcher.roomName,
              );
            } else if (kind === 'presence') {
              void this.worldService.onRoomPresenceSignal(
                watcher.roomId,
                watcher.roomName,
              );
            } else if (kind === 'music') {
              void this.worldService.onRoomMusicSignal(
                watcher.roomId,
                watcher.roomName,
              );
              this.events$.next({
                type: 'music',
                payload: { roomId: watcher.roomId, timestamp: Date.now() },
              });
            }
          },
          onError: (err) => {
            watcher.lastError = err.message;
          },
        },
        streamAbort.signal,
      )
      .catch((err) => {
        if (!watcher.abort.signal.aborted) {
          watcher.lastError = this.errMsg(err);
        }
      })
      .finally(() => {
        watcher.abort.signal.removeEventListener('abort', onParentAbort);
        watcher.connected = false;
        this.emitStatus();

        if (!watcher.abort.signal.aborted && this.watchers.has(watcher.roomId)) {
          const delayMs = Math.min(
            30_000,
            1_500 * Math.pow(2, watcher.backoffAttempt),
          );
          watcher.backoffAttempt++;
          this.logger.warn(
            `SSE disconnected for room ${watcher.roomName} (${watcher.lastError || 'closed'}). Reconnecting in ${delayMs}ms...`,
          );
          watcher.reconnectTimer = setTimeout(() => {
            watcher.reconnectTimer = null;
            this.connectRoomSse(watcher);
          }, delayMs);
        }
      });
  }

  private async pullNewMessages(watcher: RoomWatcher): Promise<void> {
    if (watcher.abort.signal.aborted) return;
    if (watcher.syncing) {
      // Mark that another chat signal arrived mid-fetch so we re-fetch right after!
      watcher.pendingResync = true;
      return;
    }

    watcher.syncing = true;
    try {
      do {
        watcher.pendingResync = false;
        const res = await this.simapService.getRoomChat(watcher.roomId, {
          ...(watcher.lastMessageId
            ? { after: watcher.lastMessageId }
            : { limit: 5 }),
          ...(watcher.deletedCursor
            ? { deletedAfter: watcher.deletedCursor }
            : {}),
        });

        if (res.deletedCursor) {
          watcher.deletedCursor = res.deletedCursor;
        }

        const allFetched = res.messages || [];
        // Advance cursor strictly from ordered GET /chat responses (never from our own POST!)
        if (allFetched.length > 0) {
          watcher.lastMessageId = allFetched[allFetched.length - 1].id;
        }

        const incoming = allFetched.filter(
          (m) => Boolean(m?.id) && !this.processedMessageIds.has(m.id),
        );

        if (incoming.length > 0) {
          this.events$.next({
            type: 'chat',
            payload: { roomId: watcher.roomId, messages: incoming },
          });
        }

        for (const msg of incoming) {
          this.rememberMessageId(msg.id);
          // Enqueue onto per-room sequential replyChain WITHOUT blocking pullNewMessages!
          watcher.replyChain = watcher.replyChain
            .then(() => this.handleIncomingMessage(watcher, msg))
            .catch((err) => {
              this.logger.warn(
                `Queued handleIncomingMessage error in ${watcher.roomName}: ${this.errMsg(err)}`,
              );
            });
        }
      } while (watcher.pendingResync && !watcher.abort.signal.aborted);
    } catch (error) {
      watcher.lastError = this.errMsg(error);
      this.logger.warn(
        `pullNewMessages failed for ${watcher.roomName}: ${watcher.lastError}`,
      );
    } finally {
      watcher.syncing = false;
    }
  }

  private async handleIncomingMessage(
    watcher: RoomWatcher,
    msg: SimapChatMessage,
  ): Promise<void> {
    const cfg = this.configService.get();
    if (!cfg.botEnabled) return;
    if (msg.deleted || (!msg.body?.trim() && !msg.image)) return;

    const selfMemberId = this.simapMe?.member?.id || '';
    const selfDisplayName = this.simapMe?.member?.displayName || '';
    const isSelfMessage =
      Boolean(selfMemberId) && msg.author.memberId === selfMemberId;

    // Allow self-testing via "!test <message>" while strictly preventing infinite self-loops
    const isSelfTestCommand =
      isSelfMessage && /^!test(\s|$)/i.test((msg.body || '').trim());

    if (isSelfMessage && !isSelfTestCommand) {
      return;
    }

    this.messagesSeen++;

    const triggerReason = isSelfTestCommand
      ? 'lệnh tự test (!test)'
      : cfg.replyToAllMessages
        ? msg.image && !msg.body?.trim()
          ? 'ảnh mới trong phòng'
          : 'mọi tin nhắn'
        : this.matchTrigger(
            msg,
            selfMemberId,
            selfDisplayName,
            cfg.triggerOnMention,
            cfg.requireBotAfterMention,
            cfg.triggerKeywords,
          );

    if (!triggerReason) {
      return;
    }

    const effectiveBody = isSelfTestCommand
      ? (msg.body || '').trim().replace(/^!test\s*/i, '') ||
        'Chào bạn, hãy giới thiệu ngắn về bạn!'
      : (msg.body || '').trim();
    const displayIncoming =
      effectiveBody || (msg.image ? '[Đã gửi 1 hình ảnh]' : '');

    // Smart cooldown: wait out remaining cooldown instead of DROPPING an explicit @mention!
    const now = Date.now();
    const lastReplyAt = this.roomCooldowns.get(watcher.roomId) || 0;
    const cooldownMs = cfg.cooldownSeconds * 1000;
    if (cooldownMs > 0 && now - lastReplyAt < cooldownMs) {
      const waitMs = cooldownMs - (now - lastReplyAt);
      if (triggerReason === 'mọi tin nhắn' || triggerReason === 'ảnh mới trong phòng') {
        this.addActivity(
          'warning',
          `Bỏ qua tin nhắn từ ${msg.author.displayName} do đang trong thời gian cooldown (${cfg.cooldownSeconds}s).`,
          {
            roomId: watcher.roomId,
            roomName: watcher.roomName,
            authorName: msg.author.displayName,
            triggerReason,
            incomingText: msg.body,
          },
        );
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }

    this.roomCooldowns.set(watcher.roomId, Date.now());

    this.addActivity(
      'incoming',
      `${msg.author.displayName} gọi AI trong ${watcher.roomName} (${triggerReason})`,
      {
        roomId: watcher.roomId,
        roomName: watcher.roomName,
        authorName: msg.author.displayName,
        triggerReason,
        incomingText: displayIncoming,
      },
    );

    try {
      // Only fetch prior conversation history if contextWindowSize > 0.
      // At 0 (default), the AI responds strictly to the single triggering message.
      let history: Array<{
        authorName: string;
        body: string;
        isBot: boolean;
        createdAt?: string;
      }> = [];
      let recentImageMsg: SimapChatMessage | null = null;

      if (cfg.contextWindowSize > 0) {
        const historyResp = await this.simapService.getRoomChat(watcher.roomId, {
          limit: Math.max(cfg.contextWindowSize + 4, 15),
        });

        const tenMinAgo = Date.now() - 10 * 60 * 1000;
        const fiveMinAgo = Date.now() - 5 * 60 * 1000;
        const eligible = (historyResp.messages || [])
          .filter(
            (m) =>
              !m.deleted &&
              (Boolean(m.body?.trim()) || Boolean(m.image)) &&
              m.id !== msg.id &&
              Number(m.id) < Number(msg.id) &&
              new Date(m.createdAt).getTime() >= tenMinAgo,
          )
          .slice(-cfg.contextWindowSize);

        history = eligible.map((m) => ({
          authorName: m.author.displayName,
          body: m.body?.trim()
            ? m.image
              ? `${m.body.trim()} [kèm 1 hình ảnh]`
              : m.body.trim()
            : '[Đã gửi 1 hình ảnh]',
          isBot: Boolean(selfMemberId) && m.author.memberId === selfMemberId,
          createdAt: m.createdAt,
        }));

        // Pick the most recent image within the last 5 minutes for context vision
        if (!msg.image) {
          for (let i = eligible.length - 1; i >= 0; i--) {
            const candidate = eligible[i];
            if (
              candidate.image &&
              new Date(candidate.createdAt).getTime() >= fiveMinAgo
            ) {
              recentImageMsg = candidate;
              break;
            }
          }
        }
      }

      // Strip leading @SelfDisplayName tag so Gemini focuses purely on the question text
      let cleanedTriggerBody = effectiveBody;
      if (selfDisplayName && cleanedTriggerBody) {
        const escapedSelf = selfDisplayName.replace(
          /[.*+?^${}()|[\]\\]/g,
          '\\$&',
        );
        const stripped = cleanedTriggerBody
          .replace(new RegExp(`@${escapedSelf}(?:[,:;\\s-]+|$)`, 'gi'), '')
          .trim();
        if (stripped) {
          cleanedTriggerBody = stripped;
        }
      }

      let triggerImage: { mimeType: string; base64: string } | null = null;
      if (msg.image) {
        try {
          const img = await this.simapService.getChatImage(watcher.roomId, msg.id);
          if (img) {
            triggerImage = {
              mimeType: img.mimeType,
              base64: img.buffer.toString('base64'),
            };
          }
        } catch (imgErr) {
          this.logger.warn(
            `Could not download chat image ${msg.id}: ${this.errMsg(imgErr)}`,
          );
        }
      }

      let contextImage: {
        authorName: string;
        mimeType: string;
        base64: string;
        createdAt?: string;
      } | null = null;
      if (!triggerImage && recentImageMsg) {
        try {
          const img = await this.simapService.getChatImage(
            watcher.roomId,
            recentImageMsg.id,
          );
          if (img) {
            contextImage = {
              authorName: recentImageMsg.author.displayName,
              mimeType: img.mimeType,
              base64: img.buffer.toString('base64'),
              createdAt: recentImageMsg.createdAt,
            };
          }
        } catch {
          // Non-fatal
        }
      }

      // Live lightweight summary of BoneAI's own data (RPS + Xì Dách + skip detective)
      const rpsSnap = this.battleService.getStatus();
      const xdSnap = this.xidachService.getStatus();
      const worldSnap = this.worldService.getStatus();
      const totalRoundsCollected = rpsSnap.opponentInsights.reduce(
        (sum, o) => sum + o.roundsSeen,
        0,
      );
      const botRuntimeInfo =
        `Kéo Búa Bao đã collect ${totalRoundsCollected} lượt từ ${rpsSnap.opponentInsights.length} đối thủ (${rpsSnap.stats.wins}T/${rpsSnap.stats.losses}B/${rpsSnap.stats.draws}H, ${rpsSnap.stats.netCookies >= 0 ? '+' : ''}${rpsSnap.stats.netCookies} 🍪); ` +
        `Xì Dách (Auto-Play ${xdSnap.enabled ? 'ĐANG BẬT' : 'ĐANG TẮT'}, chế độ ${cfg.xidachMode}, chờ thêm ${cfg.xidachAutoDealSeconds}s sau tụ cuối): đã đánh ${xdSnap.stats.roundsPlayed} ván (${xdSnap.stats.wins}T/${xdSnap.stats.losses}B/${xdSnap.stats.ties}H, lãi ${xdSnap.stats.netCookies >= 0 ? '+' : ''}${xdSnap.stats.netCookies} 🍪; đã thu data của ${xdSnap.opponentInsights.length} người chơi); ` +
        `Thám tử skip nhạc đã bắt ${worldSnap.stats.skipsDetected} ca.`;

      const willPrefixMention = Boolean(
        !isSelfTestCommand &&
          cfg.replyMentionAuthor &&
          msg.author.memberId &&
          msg.author.displayName,
      );

      const replyRaw = await this.geminiService.generateReply({
        apiKey: cfg.geminiApiKey,
        model: cfg.geminiModel,
        systemPrompt: cfg.systemPrompt,
        roomName: watcher.roomName,
        botDisplayName: selfDisplayName || 'BoneAI',
        history,
        triggerAuthor: msg.author.displayName,
        triggerBody: cleanedTriggerBody || '[Người dùng vừa gửi một hình ảnh]',
        triggerImage,
        contextImage,
        botRuntimeInfo,
        willPrefixMention,
        source: 'bot_reply',
        temperature: cfg.temperature,
        maxReplyLength: cfg.maxReplyLength,
      });

      const botPrefix = cfg.botReplyPrefix?.trim() || '';
      const leadingBotTag = botPrefix ? `${botPrefix} ` : '';
      let finalBody = `${leadingBotTag}${replyRaw}`;
      let mentions: SimapPostMention[] = [];

      if (willPrefixMention) {
        const mentionTag = `@${msg.author.displayName}`;
        // Strip accidental duplicate greeting/name at the start if model still echoes it
        const escapedName = msg.author.displayName.replace(
          /[.*+?^${}()|[\]\\]/g,
          '\\$&',
        );
        const cleanedReply = replyRaw
          .replace(new RegExp(`^@?${escapedName}[,!:;\\s-]+`, 'i'), '')
          .trim();
        finalBody = `${leadingBotTag}${mentionTag} ${cleanedReply || replyRaw}`;
        // Simap uses Unicode code-point offsets ([...str].length)
        const start = [...leadingBotTag].length;
        const end = start + [...mentionTag].length;
        mentions = [
          {
            memberId: msg.author.memberId,
            start,
            end,
          },
        ];
      }

      const posted = await this.sendRoomMessageWithRetry(
        watcher.roomId,
        finalBody,
        mentions,
      );

      if (posted.message?.id) {
        this.rememberMessageId(posted.message.id);
        this.events$.next({
          type: 'chat',
          payload: { roomId: watcher.roomId, messages: [posted.message] },
        });
      }

      this.repliesSent++;
      this.addActivity(
        'reply',
        `Đã trả lời ${msg.author.displayName} trong ${watcher.roomName}`,
        {
          roomId: watcher.roomId,
          roomName: watcher.roomName,
          authorName: msg.author.displayName,
          triggerReason,
          incomingText: msg.body,
          replyText: finalBody,
        },
      );
      this.emitStatus();
    } catch (error) {
      this.errorsCount++;
      const errText = this.errMsg(error);
      this.addActivity(
        'error',
        `Lỗi khi trả lời tin nhắn trong ${watcher.roomName}: ${errText}`,
        {
          roomId: watcher.roomId,
          roomName: watcher.roomName,
          authorName: msg.author.displayName,
          incomingText: msg.body,
        },
      );
      this.emitStatus();
    }
  }

  private normalizeVietnamese(text: string): string {
    return text
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  private matchesWordPhrase(normalizedBody: string, rawPhrase: string): boolean {
    const normalizedPhrase = this.normalizeVietnamese(rawPhrase);
    if (!normalizedPhrase) return false;
    const escaped = normalizedPhrase
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\s+/g, '\\s+');
    const regex = new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i');
    return regex.test(normalizedBody);
  }

  private hasBotWordRightAfter(afterText: string): boolean {
    const norm = this.normalizeVietnamese(afterText);
    return /^[\s,:;.\-–—]*bot(?=$|[^a-z0-9])/.test(norm);
  }

  private matchTrigger(
    msg: SimapChatMessage,
    selfMemberId: string,
    selfDisplayName: string,
    triggerOnMention: boolean,
    requireBotAfterMention: boolean,
    triggerKeywords: string[],
  ): string | null {
    const bodyRaw = msg.body || '';
    const bodyLower = bodyRaw.toLowerCase();
    const bodyNorm = this.normalizeVietnamese(bodyRaw);
    const codepoints = [...bodyRaw];

    if (triggerOnMention) {
      if (selfMemberId && Array.isArray(msg.mentions)) {
        const selfMentions = msg.mentions.filter(
          (m) => m.memberId === selfMemberId,
        );
        if (selfMentions.length > 0) {
          if (!requireBotAfterMention) {
            return '@mention';
          }
          for (const m of selfMentions) {
            const after = codepoints.slice(m.end).join('');
            if (this.hasBotWordRightAfter(after)) {
              return '@mention + bot';
            }
          }
        }
      }

      if (selfDisplayName) {
        const cleanSelf = selfDisplayName.replace(/[`'"]+$/g, '').trim();
        const patterns = [
          `@${selfDisplayName.toLowerCase()}`,
          ...(cleanSelf ? [`@${this.normalizeVietnamese(cleanSelf)}`] : []),
        ];

        for (const pat of patterns) {
          const hay = pat === patterns[0] ? bodyLower : bodyNorm;
          let idx = hay.indexOf(pat);
          while (idx !== -1) {
            if (!requireBotAfterMention) {
              return `@${selfDisplayName}`;
            }
            const after = hay.slice(idx + pat.length);
            if (this.hasBotWordRightAfter(after)) {
              return `@${selfDisplayName} + bot`;
            }
            idx = hay.indexOf(pat, idx + pat.length);
          }
        }
      }
    }

    for (const kw of triggerKeywords) {
      const trimmed = kw.trim();
      if (!trimmed) continue;
      if (this.matchesWordPhrase(bodyNorm, trimmed)) {
        return `từ khóa "${trimmed}"`;
      }
    }

    return null;
  }

  private rememberMessageId(id: string): void {
    this.processedMessageIds.add(id);
    if (this.processedMessageIds.size > 600) {
      const first = this.processedMessageIds.values().next().value;
      if (first) this.processedMessageIds.delete(first);
    }
  }

  private rememberNotificationId(id: string): void {
    this.processedNotificationIds.add(id);
    if (this.processedNotificationIds.size > 600) {
      const first = this.processedNotificationIds.values().next().value;
      if (first) this.processedNotificationIds.delete(first);
    }
  }

  private async startUserEventWatcher(): Promise<void> {
    if (this.userAbort && !this.userAbort.signal.aborted) {
      return;
    }

    this.userAbort = new AbortController();
    this.userBackoffAttempt = 0;

    // Seed existing notifications so we never thank old historical cookies
    if (!this.notificationsSeeded) {
      try {
        const existing = await this.simapService.listNotifications();
        for (const item of existing.items || []) {
          if (item?.id) this.rememberNotificationId(item.id);
        }
        this.notificationsSeeded = true;
      } catch (err) {
        this.logger.warn(`Failed to seed notifications: ${this.errMsg(err)}`);
      }
    }

    // Fallback poll every 20s in case /api/me/events temporarily drops
    this.userFallbackTimer = setInterval(() => {
      if (this.userAbort && !this.userAbort.signal.aborted) {
        void this.checkCookieNotifications();
      }
    }, 20_000);

    this.connectUserSse();
  }

  private stopUserEventWatcher(): void {
    if (this.userAbort) {
      this.userAbort.abort();
      this.userAbort = null;
    }
    if (this.userReconnectTimer) {
      clearTimeout(this.userReconnectTimer);
      this.userReconnectTimer = null;
    }
    if (this.userFallbackTimer) {
      clearInterval(this.userFallbackTimer);
      this.userFallbackTimer = null;
    }
  }

  private connectUserSse(): void {
    const parentAbort = this.userAbort;
    if (!parentAbort || parentAbort.signal.aborted) return;

    const streamAbort = new AbortController();
    const onParentAbort = () => streamAbort.abort();
    parentAbort.signal.addEventListener('abort', onParentAbort, { once: true });

    void this.simapService
      .subscribeUserEvents(
        {
          onReady: () => {
            this.userBackoffAttempt = 0;
            this.addActivity(
              'info',
              '🍪 Đã bật lắng nghe thông báo tặng bánh quy (/api/me/events)',
            );
          },
          onSignal: () => {
            void this.checkCookieNotifications();
          },
          onError: (err) => {
            this.logger.warn(`User SSE error: ${err.message}`);
          },
        },
        streamAbort.signal,
      )
      .catch((err) => {
        if (!parentAbort.signal.aborted) {
          this.logger.warn(`User SSE disconnected: ${this.errMsg(err)}`);
        }
      })
      .finally(() => {
        parentAbort.signal.removeEventListener('abort', onParentAbort);
        if (this.userAbort === parentAbort && !parentAbort.signal.aborted) {
          const delayMs = Math.min(
            30_000,
            2_000 * Math.pow(2, this.userBackoffAttempt),
          );
          this.userBackoffAttempt++;
          this.userReconnectTimer = setTimeout(() => {
            this.userReconnectTimer = null;
            this.connectUserSse();
          }, delayMs);
        }
      });
  }

  private async checkCookieNotifications(): Promise<void> {
    if (this.userCheckingNotifications) return;
    const cfg = this.configService.get();
    if (!cfg.botEnabled || (!cfg.autoThankCookies && !cfg.kudosAutoReturn)) return;

    this.userCheckingNotifications = true;
    try {
      const res = await this.simapService.listNotifications();
      const items = res.items || [];

      if (!this.notificationsSeeded) {
        for (const item of items) {
          if (item?.id) this.rememberNotificationId(item.id);
        }
        this.notificationsSeeded = true;
        return;
      }

      // Process oldest-first among newly arrived cookie gifts/kudos
      const freshCookies = items
        .filter(
          (item) =>
            item?.id &&
            !this.processedNotificationIds.has(item.id) &&
            (item.kind === 'gift_received' || item.kind === 'kudos_received'),
        )
        .reverse();

      // Mark all seen notifications so non-cookie notifications aren't re-checked
      for (const item of items) {
        if (item?.id && !freshCookies.some((f) => f.id === item.id)) {
          this.rememberNotificationId(item.id);
        }
      }

      for (const notif of freshCookies) {
        this.rememberNotificationId(notif.id);
        await this.handleCookieGift(notif);
      }
    } catch (err) {
      this.logger.warn(`checkCookieNotifications failed: ${this.errMsg(err)}`);
    } finally {
      this.userCheckingNotifications = false;
    }
  }

  private async handleCookieGift(notif: SimapNotification): Promise<void> {
    const cfg = this.configService.get();
    if (!cfg.botEnabled) return;

    const senderName = (notif.payload?.sender || '').trim();
    const amount =
      typeof notif.payload?.amount === 'number' && notif.payload.amount > 0
        ? notif.payload.amount
        : 1;
    const excerpt =
      typeof notif.payload?.excerpt === 'string'
        ? notif.payload.excerpt.trim()
        : '';

    // Resolve sender memberId for native Simap @mention AND free kudos auto-return
    let senderMemberId =
      (typeof notif.payload?.senderMemberId === 'string' &&
        notif.payload.senderMemberId) ||
      (typeof notif.payload?.fromMemberId === 'string' &&
        notif.payload.fromMemberId) ||
      (typeof notif.payload?.actorId === 'string' && notif.payload.actorId) ||
      '';

    if (!senderMemberId && senderName) {
      try {
        const candidates = await this.simapService.searchMentionable(senderName);
        const exact =
          candidates.find(
            (m) => m.displayName.toLowerCase() === senderName.toLowerCase(),
          ) || candidates[0];
        if (exact?.id) {
          senderMemberId = exact.id;
        }
      } catch {
        // Fallback to plain @senderName text
      }
    }

    // Automatically return 1 FREE kudos when someone sends us kudos!
    if (notif.kind === 'kudos_received' && cfg.kudosAutoReturn && senderMemberId) {
      void this.worldService.onKudosReceived(
        senderMemberId,
        senderName || 'đồng nghiệp',
      );
    }

    if (!cfg.autoThankCookies) return;

    const targetRoomId = this.resolveCookieThankRoomId(notif, cfg.enabledRoomIds);
    if (!targetRoomId) {
      this.addActivity(
        'warning',
        `Nhận được ${amount} bánh quy từ ${senderName || 'ai đó'} nhưng chưa có phòng nào để gửi lời cảm ơn.`,
      );
      return;
    }

    const roomName = this.roomNames.get(targetRoomId) || targetRoomId;

    const unit = amount === 1 ? 'cookie' : 'cookies';
    const template =
      cfg.cookieThankTemplate?.trim() ||
      'Nom nom! Thank you for the {amount} sweet {unit}! 🍪💕 May your day be just as sweet! ✨';
    const thankText = template
      .replace(/\{amount\}/g, String(amount))
      .replace(/\{unit\}/g, unit);

    const botPrefix = cfg.botReplyPrefix?.trim() || '';
    const leadingBotTag = botPrefix ? `${botPrefix} ` : '';
    let finalBody = `${leadingBotTag}${thankText}`;
    let mentions: SimapPostMention[] = [];

    if (senderName) {
      const mentionTag = `@${senderName}`;
      finalBody = `${leadingBotTag}${mentionTag} ${thankText}`;

      if (senderMemberId) {
        const start = [...leadingBotTag].length;
        const end = start + [...mentionTag].length;
        mentions = [{ memberId: senderMemberId, start, end }];
      }
    }

    try {
      const posted = await this.sendRoomMessageWithRetry(
        targetRoomId,
        finalBody,
        mentions,
      );
      if (posted.message?.id) {
        this.rememberMessageId(posted.message.id);
        this.events$.next({
          type: 'chat',
          payload: { roomId: targetRoomId, messages: [posted.message] },
        });
      }
      this.repliesSent++;
      this.addActivity(
        'reply',
        `🍪 Đã cảm ơn ${senderName || 'đồng nghiệp'} vì ${amount} bánh quy trong ${roomName}`,
        {
          roomId: targetRoomId,
          roomName,
          authorName: senderName || undefined,
          triggerReason: `tặng ${amount} bánh quy`,
          incomingText: excerpt
            ? `Tặng ${amount} bánh quy: "${excerpt}"`
            : `Tặng ${amount} bánh quy 🍪`,
          replyText: finalBody,
        },
      );
      this.emitStatus();
    } catch (err) {
      this.errorsCount++;
      this.addActivity(
        'error',
        `Lỗi gửi lời cảm ơn bánh quy vào ${roomName}: ${this.errMsg(err)}`,
        { roomId: targetRoomId, roomName },
      );
      this.emitStatus();
    }
  }

  private async sendRoomMessageWithRetry(
    roomId: string,
    body: string,
    mentions: SimapPostMention[] = [],
  ) {
    const delaysMs = [4_000, 8_000, 14_000];
    let lastError: unknown;

    for (let attempt = 0; attempt <= delaysMs.length; attempt++) {
      try {
        return await this.simapService.sendRoomMessage(roomId, body, mentions);
      } catch (err) {
        lastError = err;
        const msg = this.errMsg(err).toLowerCase();
        const isRateLimit =
          msg.includes('too_many_messages') ||
          msg.includes('rate_limit') ||
          msg.includes('429');

        if (!isRateLimit || attempt >= delaysMs.length) {
          throw err;
        }

        const waitMs = delaysMs[attempt];
        this.logger.warn(
          `Simap chat rate-limited (${this.errMsg(err)}), retrying in ${waitMs}ms (attempt ${attempt + 1}/${delaysMs.length})...`,
        );
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
    }

    throw lastError;
  }

  private resolveCookieThankRoomId(
    notif: SimapNotification,
    enabledRoomIds: string[],
  ): string | null {
    if (
      typeof notif.payload?.roomId === 'string' &&
      notif.payload.roomId.trim()
    ) {
      return notif.payload.roomId.trim();
    }
    if (notif.entity?.type === 'room' && notif.entity.id) {
      return notif.entity.id;
    }
    if (typeof notif.payload?.room === 'string' && notif.payload.room.trim()) {
      const needle = notif.payload.room.trim().toLowerCase();
      for (const room of this.roomsCache.values()) {
        if (
          room.name?.toLowerCase() === needle ||
          room.code?.toLowerCase() === needle
        ) {
          return room.id;
        }
      }
    }
    if (enabledRoomIds.length > 0) {
      return enabledRoomIds[0];
    }
    for (const room of this.roomsCache.values()) {
      if (room.lobby) return room.id;
    }
    const first = this.roomsCache.keys().next().value;
    return first || null;
  }

  // --- Simap Room Music Lounge & Jukebox Proxy ---

  async getRoomMusicSnapshot(roomId: string): Promise<RoomMusicSnapshot> {
    const [state, settings, pointsMe, kudosBudget] = await Promise.all([
      this.simapService.getRoomMusic(roomId),
      this.simapService.getPointsSettings().catch(() => null),
      this.simapService.getMyPoints().catch(() => null),
      this.simapService.getKudosBudget().catch(() => null),
    ]);

    const balance =
      typeof pointsMe?.balance === 'number'
        ? pointsMe.balance
        : typeof pointsMe?.points === 'number'
          ? pointsMe.points
          : typeof kudosBudget?.points === 'number'
            ? kudosBudget.points
            : null;

    return {
      state,
      settings,
      balance,
      fetchedAtMs: Date.now(),
    };
  }

  async getMusicLibrary(): Promise<SimapMusicLibraryResponse> {
    return this.simapService.getMusicTracks();
  }

  async getMusicTrackAudio(trackId: string) {
    return this.simapService.getMusicTrackAudio(trackId);
  }

  async addTrackToQueue(
    roomId: string,
    trackId: string,
    expectedPrice?: number | null,
  ): Promise<RoomMusicSnapshot> {
    const state = await this.simapService.addRoomMusicQueue(roomId, trackId, {
      requestId: crypto.randomUUID(),
      expectedPrice:
        typeof expectedPrice === 'number' ? expectedPrice : undefined,
    });
    this.events$.next({
      type: 'music',
      payload: { roomId, timestamp: Date.now() },
    });
    const [settings, pointsMe, kudosBudget] = await Promise.all([
      this.simapService.getPointsSettings().catch(() => null),
      this.simapService.getMyPoints().catch(() => null),
      this.simapService.getKudosBudget().catch(() => null),
    ]);
    const balance =
      typeof pointsMe?.balance === 'number'
        ? pointsMe.balance
        : typeof pointsMe?.points === 'number'
          ? pointsMe.points
          : typeof kudosBudget?.points === 'number'
            ? kudosBudget.points
            : null;
    return { state, settings, balance, fetchedAtMs: Date.now() };
  }

  async skipCurrentQueueTrack(
    roomId: string,
    queueItemId: string,
    expectedPrice?: number | null,
  ): Promise<RoomMusicSnapshot & { skipped: boolean }> {
    const res = await this.simapService.skipRoomMusicQueue(roomId, queueItemId, {
      expectedPrice:
        typeof expectedPrice === 'number' ? expectedPrice : undefined,
    });
    this.events$.next({
      type: 'music',
      payload: { roomId, timestamp: Date.now() },
    });
    const [settings, pointsMe, kudosBudget] = await Promise.all([
      this.simapService.getPointsSettings().catch(() => null),
      this.simapService.getMyPoints().catch(() => null),
      this.simapService.getKudosBudget().catch(() => null),
    ]);
    const balance =
      typeof pointsMe?.balance === 'number'
        ? pointsMe.balance
        : typeof pointsMe?.points === 'number'
          ? pointsMe.points
          : typeof kudosBudget?.points === 'number'
            ? kudosBudget.points
            : null;
    return {
      state: res,
      skipped: Boolean(res.skipped),
      settings,
      balance,
      fetchedAtMs: Date.now(),
    };
  }

  async removeQueueTrack(
    roomId: string,
    queueItemId: string,
  ): Promise<RoomMusicSnapshot> {
    const state = await this.simapService.removeRoomMusicQueue(
      roomId,
      queueItemId,
    );
    this.events$.next({
      type: 'music',
      payload: { roomId, timestamp: Date.now() },
    });
    const [settings, pointsMe, kudosBudget] = await Promise.all([
      this.simapService.getPointsSettings().catch(() => null),
      this.simapService.getMyPoints().catch(() => null),
      this.simapService.getKudosBudget().catch(() => null),
    ]);
    const balance =
      typeof pointsMe?.balance === 'number'
        ? pointsMe.balance
        : typeof pointsMe?.points === 'number'
          ? pointsMe.points
          : typeof kudosBudget?.points === 'number'
            ? kudosBudget.points
            : null;
    return { state, settings, balance, fetchedAtMs: Date.now() };
  }

  async uploadTrackToQueue(
    roomId: string,
    fileBuffer: Buffer,
    opts: {
      title: string;
      artist?: string;
      licence?: string;
      expectedPrice?: number | null;
    },
  ): Promise<{
    track: { id: string; title: string; artist?: string | null; durationMs: number };
    snapshot: RoomMusicSnapshot;
  }> {
    const uploaded = await this.simapService.uploadRoomMusicQueue(
      roomId,
      fileBuffer,
      {
        title: opts.title,
        artist: opts.artist,
        licence: opts.licence,
        requestId: crypto.randomUUID(),
        expectedPrice:
          typeof opts.expectedPrice === 'number' ? opts.expectedPrice : undefined,
      },
    );
    this.events$.next({
      type: 'music',
      payload: { roomId, timestamp: Date.now() },
    });
    const snapshot = uploaded.state
      ? {
          state: uploaded.state,
          settings: await this.simapService.getPointsSettings().catch(() => null),
          balance: await this.simapService
            .getMyPoints()
            .then((p) =>
              typeof p?.balance === 'number'
                ? p.balance
                : typeof p?.points === 'number'
                  ? p.points
                  : null,
            )
            .catch(() => null),
          fetchedAtMs: Date.now(),
        }
      : await this.getRoomMusicSnapshot(roomId);
    return { track: uploaded.track, snapshot };
  }

  async deleteOwnTrack(trackId: string): Promise<{ id: string }> {
    return this.simapService.deleteMusicTrack(trackId);
  }

  async controlJukebox(
    roomId: string,
    action: 'play' | 'pause' | 'skip' | 'pick' | 'add' | 'remove',
    params: { trackId?: string; currentTrackId?: string | null } = {},
  ): Promise<RoomMusicSnapshot> {
    let state: SimapRoomMusicState;
    switch (action) {
      case 'play':
        state = await this.simapService.jukeboxPlay(roomId);
        break;
      case 'pause':
        state = await this.simapService.jukeboxPause(roomId);
        break;
      case 'skip':
        if (!params.trackId) throw new Error('Thiếu trackId để skip.');
        state = await this.simapService.jukeboxSkip(roomId, params.trackId);
        break;
      case 'pick':
        if (!params.trackId) throw new Error('Thiếu trackId để phát.');
        state = await this.simapService.jukeboxPick(
          roomId,
          params.currentTrackId ?? null,
          params.trackId,
        );
        break;
      case 'add':
        if (!params.trackId) throw new Error('Thiếu trackId để thêm.');
        state = await this.simapService.jukeboxAddPlaylist(
          roomId,
          params.trackId,
        );
        break;
      case 'remove':
        if (!params.trackId) throw new Error('Thiếu trackId để xóa.');
        state = await this.simapService.jukeboxRemovePlaylist(
          roomId,
          params.trackId,
        );
        break;
    }
    this.events$.next({
      type: 'music',
      payload: { roomId, timestamp: Date.now() },
    });
    const [settings, pointsMe] = await Promise.all([
      this.simapService.getPointsSettings().catch(() => null),
      this.simapService.getMyPoints().catch(() => null),
    ]);
    const balance =
      typeof pointsMe?.balance === 'number'
        ? pointsMe.balance
        : typeof pointsMe?.points === 'number'
          ? pointsMe.points
          : null;
    return { state, settings, balance, fetchedAtMs: Date.now() };
  }

  private addActivity(
    level: ActivityLevel,
    message: string,
    extra: Partial<BotActivityEntry> = {},
  ): void {
    const entry: BotActivityEntry = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level,
      message,
      ...extra,
    };
    this.activities.unshift(entry);
    if (this.activities.length > 150) {
      this.activities.length = 150;
    }
    this.events$.next({ type: 'activity', payload: entry });
  }

  private emitStatus(): void {
    this.events$.next({ type: 'status', payload: this.getStatus() });
  }

  private errMsg(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
