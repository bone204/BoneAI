import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Observable, Subject } from 'rxjs';
import * as crypto from 'node:crypto';
import { AppConfigService, UpdateBotConfigDto } from '../config/config.service';
import { GeminiService } from '../gemini/gemini.service';
import { SimapService } from '../simap/simap.service';
import {
  SimapChatMessage,
  SimapMeResponse,
  SimapPostMention,
  SimapRoom,
} from '../simap/simap.types';
import {
  ActivityLevel,
  BotActivityEntry,
  BotStatusSnapshot,
  RoomStreamState,
} from './bot.types';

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
}

export interface DashboardStreamEvent {
  type: 'status' | 'activity' | 'chat' | 'ping';
  payload: unknown;
}

@Injectable()
export class BotService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BotService.name);
  private readonly startedAt = new Date().toISOString();
  private readonly watchers = new Map<string, RoomWatcher>();
  private readonly roomNames = new Map<string, string>();
  private readonly processedMessageIds = new Set<string>();
  private readonly roomCooldowns = new Map<string, number>();
  private readonly activities: BotActivityEntry[] = [];
  private readonly events$ = new Subject<DashboardStreamEvent>();

  private simapMe: SimapMeResponse | null = null;
  private messagesSeen = 0;
  private repliesSent = 0;
  private errorsCount = 0;
  private pingTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly configService: AppConfigService,
    private readonly simapService: SimapService,
    private readonly geminiService: GeminiService,
  ) {}

  async onModuleInit(): Promise<void> {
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
      for (const room of rooms) {
        this.roomNames.set(room.id, room.name || room.code || room.id);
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
      this.emitStatus();
      return;
    }

    // Ensure we know our own memberId to prevent infinite self-reply loops
    if (!this.simapMe?.member?.id) {
      try {
        this.simapMe = await this.simapService.getMe();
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
    if (this.roomNames.size === 0) {
      try {
        const rooms = await this.simapService.listRooms();
        for (const r of rooms) {
          this.roomNames.set(r.id, r.name || r.code || r.id);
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

    // Periodic safety poll every 30s in case SSE misses an event
    watcher.fallbackTimer = setInterval(() => {
      if (!watcher.abort.signal.aborted) {
        void this.pullNewMessages(watcher);
      }
    }, 30_000);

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
            this.emitStatus();
          },
          onSignal: (kind) => {
            watcher.lastEventAt = new Date().toISOString();
            if (kind === 'chat') {
              void this.pullNewMessages(watcher);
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
    if (watcher.syncing || watcher.abort.signal.aborted) return;
    watcher.syncing = true;

    try {
      const res = await this.simapService.getRoomChat(watcher.roomId, {
        ...(watcher.lastMessageId ? { after: watcher.lastMessageId } : { limit: 5 }),
        ...(watcher.deletedCursor ? { deletedAfter: watcher.deletedCursor } : {}),
      });

      if (res.deletedCursor) {
        watcher.deletedCursor = res.deletedCursor;
      }

      const incoming = (res.messages || []).filter((m) => {
        if (!m?.id) return false;
        if (this.processedMessageIds.has(m.id)) return false;
        return true;
      });

      if (incoming.length > 0) {
        this.events$.next({
          type: 'chat',
          payload: { roomId: watcher.roomId, messages: incoming },
        });
      }

      for (const msg of incoming) {
        this.rememberMessageId(msg.id);
        watcher.lastMessageId = msg.id;
        await this.handleIncomingMessage(watcher, msg);
      }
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

    // Check cooldown per room
    const now = Date.now();
    const lastReplyAt = this.roomCooldowns.get(watcher.roomId) || 0;
    const cooldownMs = cfg.cooldownSeconds * 1000;
    if (cooldownMs > 0 && now - lastReplyAt < cooldownMs) {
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

    this.roomCooldowns.set(watcher.roomId, now);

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

      if (cfg.contextWindowSize > 0) {
        const historyResp = await this.simapService.getRoomChat(watcher.roomId, {
          limit: Math.max(cfg.contextWindowSize, 6),
        });

        const threeMinAgo = Date.now() - 3 * 60 * 1000;
        history = (historyResp.messages || [])
          .filter(
            (m) =>
              !m.deleted &&
              Boolean(m.body?.trim()) &&
              m.id !== msg.id &&
              new Date(m.createdAt).getTime() >= threeMinAgo &&
              (m.author.memberId === msg.author.memberId ||
                (Boolean(selfMemberId) && m.author.memberId === selfMemberId)),
          )
          .slice(-Math.min(cfg.contextWindowSize, 6))
          .map((m) => ({
            authorName: m.author.displayName,
            body: m.body,
            isBot: Boolean(selfMemberId) && m.author.memberId === selfMemberId,
            createdAt: m.createdAt,
          }));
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
        willPrefixMention,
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

      const posted = await this.simapService.sendRoomMessage(
        watcher.roomId,
        finalBody,
        mentions,
      );

      if (posted.message?.id) {
        this.rememberMessageId(posted.message.id);
        watcher.lastMessageId = posted.message.id;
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

  private matchTrigger(
    msg: SimapChatMessage,
    selfMemberId: string,
    selfDisplayName: string,
    triggerOnMention: boolean,
    triggerKeywords: string[],
  ): string | null {
    const bodyLower = msg.body.toLowerCase();

    if (triggerOnMention) {
      if (
        selfMemberId &&
        Array.isArray(msg.mentions) &&
        msg.mentions.some((m) => m.memberId === selfMemberId)
      ) {
        return '@mention';
      }
      if (
        selfDisplayName &&
        bodyLower.includes(`@${selfDisplayName.toLowerCase()}`)
      ) {
        return `@${selfDisplayName}`;
      }
    }

    for (const kw of triggerKeywords) {
      const normalized = kw.trim().toLowerCase();
      if (!normalized) continue;
      if (bodyLower.includes(normalized)) {
        return `từ khóa "${kw}"`;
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
