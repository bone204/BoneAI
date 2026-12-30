import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import * as crypto from 'node:crypto';
import { AppConfigService } from '../config/config.service';
import { SimapService } from '../simap/simap.service';
import { SimapEmoteKey } from '../world/world.types';
import {
  SimapXidachMeResponse,
  SimapXidachRoomResponse,
  SimapXidachRound,
  XidachLogEntry,
  XidachStatusSnapshot,
  XidachTableRoom,
} from './xidach.types';
import {
  evaluateXidachHand,
  formatHandKindLabel,
  XidachBrain,
} from './xidach-brain';

@Injectable()
export class XidachService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(XidachService.name);
  private schedulerTimer: NodeJS.Timeout | null = null;
  private activePollTimer: NodeJS.Timeout | null = null;
  private ticking = false;
  private actionInFlight = false;
  private spectating = false;

  private selfMemberId = '';
  private cachedTableRoomId = '';
  private lastMe: SimapXidachMeResponse | null = null;
  private lastRoomState: SimapXidachRoomResponse | null = null;
  private activeRound: SimapXidachRound | null = null;
  private lastFinishedRound: SimapXidachRound | null = null;

  private lastOpenActionAt = 0;
  private lastBetAttemptAt = 0;
  private lastPositionBlockedAt = 0;
  private lastSpectateAt = 0;
  private lastEmoteAt = 0;
  private bankerBetWaitState = new Map<
    string,
    { playerCount: number; lastJoinAt: number }
  >();
  private lastError: string | null = null;

  private readonly logs: XidachLogEntry[] = [];
  private readonly brain = new XidachBrain();

  constructor(
    private readonly configService: AppConfigService,
    private readonly simapService: SimapService,
  ) {}

  onModuleInit(): void {
    // Periodic check every 8s (handles auto-play AND passive spectator data collection!)
    this.schedulerTimer = setInterval(() => {
      void this.tick(false);
      void this.collectSpectatorData();
    }, 8_000);

    // Fast 1.2s loop ONLY while actively participating in an open/running round
    this.activePollTimer = setInterval(() => {
      if (this.isRoundLive(this.activeRound)) {
        void this.processActiveRound();
      }
    }, 1_200);
  }

  onModuleDestroy(): void {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    if (this.activePollTimer) {
      clearInterval(this.activePollTimer);
      this.activePollTimer = null;
    }
  }

  private isRoundLive(round: SimapXidachRound | null | undefined): boolean {
    return Boolean(
      round &&
        (round.status === 'betting' ||
          round.status === 'players' ||
          round.status === 'banker'),
    );
  }

  /**
   * Called by BotService when a room SSE emits `{"kind": "xidach"}`.
   */
  onXidachSignal(): void {
    const cfg = this.configService.get();
    // Always passively collect revealed hands when rounds finish in the room!
    void this.collectSpectatorData(true);
    if (!cfg.xidachEnabled && !this.isRoundLive(this.activeRound)) {
      return;
    }
    if (this.isRoundLive(this.activeRound)) {
      void this.processActiveRound();
    } else if (cfg.xidachEnabled) {
      void this.tick(false);
    }
  }

  /**
   * Passively inspects the Xì Dách table to harvest revealed Banker & Player hands
   * from every finished round (even while Auto-Play is OFF!) to train opponent profiles.
   */
  async collectSpectatorData(force = false): Promise<void> {
    if (this.spectating) return;
    if (!this.simapService.getTokenStatus().valid) return;
    if (!force && Date.now() - this.lastSpectateAt < 10_000) return;

    this.spectating = true;
    this.lastSpectateAt = Date.now();
    try {
      const cfg = this.configService.get();
      if (!this.selfMemberId) {
        const meInfo = await this.simapService.getMe().catch(() => null);
        if (meInfo?.member?.id) this.selfMemberId = meInfo.member.id;
      }

      const roomId = await this.resolveTableRoomId(cfg.xidachRoomId);
      if (!roomId) return;

      const roomState = await this.simapService
        .getXidachRoom(roomId)
        .catch(() => null);
      if (!roomState) return;
      this.lastRoomState = roomState;

      if (roomState.round && roomState.round.status === 'finished') {
        const newlyObserved = this.brain.observeFinishedRound(
          roomState.round,
          this.selfMemberId,
        );
        if (newlyObserved) {
          this.addLog(
            'info',
            `👁️ Thu thập data ván của Cái ${roomState.round.banker.name} (${roomState.round.players.length} tụ con) để học thói quen rút/dằn.`,
          );
        }
      }
    } catch {
      // Non-fatal passive observer
    } finally {
      this.spectating = false;
    }
  }

  onConfigUpdated(): void {
    const cfg = this.configService.get();
    if (cfg.xidachEnabled) {
      this.lastPositionBlockedAt = 0;
      void this.tick(false);
    }
  }

  clearLogs(): void {
    this.logs.length = 0;
  }

  async refreshState(): Promise<XidachStatusSnapshot> {
    if (!this.simapService.getTokenStatus().valid) {
      return this.getStatus();
    }

    try {
      const cfg = this.configService.get();
      const targetRoomId = await this.resolveTableRoomId(cfg.xidachRoomId);
      const [me, roomState] = await Promise.all([
        this.simapService.getXidachMe(),
        targetRoomId
          ? this.simapService.getXidachRoom(targetRoomId).catch(() => null)
          : Promise.resolve(null),
      ]);

      this.syncFromMe(me);
      if (roomState) {
        this.lastRoomState = roomState;
        if (roomState.round && roomState.round.status === 'finished') {
          this.brain.observeFinishedRound(roomState.round, this.selfMemberId);
        }
      }
      this.lastError = null;
    } catch (err) {
      this.lastError = this.errMsg(err);
    }

    return this.getStatus();
  }

  getStatus(): XidachStatusSnapshot {
    const cfg = this.configService.get();
    const intervalMs = cfg.xidachIntervalMinutes * 60_000;
    let nextAutoCheckAt: string | null = null;
    if (cfg.xidachEnabled) {
      const nextTs =
        this.lastOpenActionAt > 0
          ? Math.max(Date.now(), this.lastOpenActionAt + intervalMs)
          : Date.now() + 8_000;
      nextAutoCheckAt = new Date(nextTs).toISOString();
    }

    const myCards = this.getMyCards(this.activeRound);
    const myHand =
      myCards && myCards.length > 0 ? evaluateXidachHand(myCards) : null;
    const activeRole =
      this.activeRound?.you === 'banker'
        ? 'banker'
        : this.activeRound?.you === 'player'
          ? 'player'
          : null;
    const roleStrategy =
      activeRole === 'banker'
        ? cfg.xidachBankerStrategy || cfg.xidachStrategy
        : cfg.xidachPlayerStrategy || cfg.xidachStrategy;
    const advice =
      this.activeRound &&
      myCards &&
      myCards.length > 0 &&
      activeRole &&
      (this.activeRound.status === 'players' ||
        this.activeRound.status === 'banker')
        ? this.brain.adviseMove({
            cards: myCards,
            role: activeRole,
            strategy: roleStrategy,
            round: this.activeRound,
          })
        : null;

    return {
      enabled: cfg.xidachEnabled,
      inRound: this.isRoundLive(this.activeRound),
      serverEnabled: this.lastMe ? this.lastMe.enabled : null,
      balance: this.lastMe?.balance ?? null,
      activeRound: this.activeRound,
      roomRound: this.lastRoomState?.round ?? null,
      lastRound: this.lastFinishedRound,
      myHand,
      advice,
      nextAutoCheckAt,
      lastError: this.lastError,
      stats: this.brain.getStats(),
      opponentInsights: this.brain.getOpponentInsights(),
      logs: [...this.logs],
    };
  }

  async detectTableRooms(): Promise<XidachTableRoom[]> {
    const rooms = await this.simapService.listRooms();
    const out: XidachTableRoom[] = [];
    for (const r of rooms) {
      try {
        const st = await this.simapService.getXidachRoom(r.id);
        out.push({
          roomId: r.id,
          roomName: r.name || r.code || r.id,
          hasTable: Boolean(st.hasTable),
          enabled: Boolean(st.enabled),
          roundStatus: st.round?.status ?? null,
          bankerName: st.round?.banker?.name ?? null,
          minBet: st.round?.minBet ?? null,
          maxBet: st.round?.maxBet ?? null,
          betCap: st.round?.betCap ?? null,
          playerCount: st.round?.players?.length ?? 0,
        });
      } catch {
        out.push({
          roomId: r.id,
          roomName: r.name || r.code || r.id,
          hasTable: false,
          enabled: false,
          roundStatus: null,
          bankerName: null,
          minBet: null,
          maxBet: null,
          betCap: null,
          playerCount: 0,
        });
      }
    }
    return out;
  }

  // --- Manual Actions ---

  async triggerNow(): Promise<XidachStatusSnapshot> {
    this.lastPositionBlockedAt = 0;
    await this.tick(true);
    return this.getStatus();
  }

  async manualBet(bet: number): Promise<XidachStatusSnapshot> {
    const cfg = this.configService.get();
    const roomId = await this.resolveTableRoomId(cfg.xidachRoomId);
    if (!roomId) throw new Error('Không tìm thấy phòng có bàn Xì Dách.');

    const roomState = await this.simapService.getXidachRoom(roomId);
    this.lastRoomState = roomState;
    if (!roomState.round || roomState.round.status !== 'betting') {
      throw new Error('Hiện không có bàn Xì Dách nào đang mở nhận cược.');
    }

    const walk = await this.simapService.ensureNearGameFixture(roomId, 'xidach');
    if (walk.moved || walk.switchedRoom) {
      this.addLog(
        'action',
        `🚶 Tự động chạy tới gần ${walk.fixtureName} (${walk.x}, ${walk.y})`,
      );
    }

    const res = await this.simapService.betXidachRound(
      roomState.round.id,
      Math.max(1, Math.round(bet)),
      crypto.randomUUID(),
    );
    this.activeRound = res.round;
    this.simapService.setGameActive('xidach', this.isRoundLive(res.round));
    this.addLog(
      'action',
      `🃏 Đã vào cược ${Math.round(bet)} 🍪 tại bàn của ${res.round.banker.name}.`,
    );
    await this.refreshState();
    return this.getStatus();
  }

  async manualOpen(params?: {
    minBet?: number;
    maxBet?: number;
    bank?: number;
  }): Promise<XidachStatusSnapshot> {
    const cfg = this.configService.get();
    const roomId = await this.resolveTableRoomId(cfg.xidachRoomId);
    if (!roomId) throw new Error('Không tìm thấy phòng có bàn Xì Dách.');

    const minBet = Math.max(1, Math.round(params?.minBet ?? cfg.xidachBankerMinBet));
    const maxBet = Math.max(
      minBet,
      Math.round(params?.maxBet ?? cfg.xidachBankerMaxBet),
    );
    const bank = Math.max(
      maxBet * 2,
      Math.round(params?.bank ?? cfg.xidachBankerBank),
    );

    const walk = await this.simapService.ensureNearGameFixture(roomId, 'xidach');
    if (walk.moved || walk.switchedRoom) {
      this.addLog(
        'action',
        `🚶 Tự động chạy tới gần ${walk.fixtureName} (${walk.x}, ${walk.y})`,
      );
    }

    const res = await this.simapService.openXidachRound({
      requestId: crypto.randomUUID(),
      roomId,
      minBet,
      maxBet,
      bank,
    });
    this.activeRound = res.round;
    this.simapService.setGameActive('xidach', this.isRoundLive(res.round));
    this.lastOpenActionAt = Date.now();
    this.addLog(
      'action',
      `👑 Đã mở bàn làm Nhà cái (cược ${minBet}–${maxBet} 🍪, vốn ${bank} 🍪).`,
    );
    void this.reactWithEmote(roomId, 'wave', 'vẫy tay rủ vào bàn');
    await this.refreshState();
    return this.getStatus();
  }

  async manualDeal(): Promise<XidachStatusSnapshot> {
    await this.refreshState();
    if (!this.activeRound || this.activeRound.status !== 'betting') {
      throw new Error('Không có bàn đang chờ chia bài.');
    }
    if (this.activeRound.you !== 'banker') {
      throw new Error('Chỉ Nhà cái mới có thể bấm chia bài.');
    }
    const res = await this.simapService.dealXidachRound(this.activeRound.id);
    this.activeRound = res.round;
    this.addLog(
      'action',
      `🎴 Đã chia bài cho ${res.round.players.length} nhà con!`,
    );
    await this.refreshState();
    return this.getStatus();
  }

  async manualCancel(): Promise<XidachStatusSnapshot> {
    await this.refreshState();
    if (!this.activeRound || this.activeRound.status !== 'betting') {
      throw new Error('Không có bàn đang chờ để hủy.');
    }
    if (this.activeRound.you !== 'banker') {
      throw new Error('Chỉ Nhà cái mới có thể hủy bàn.');
    }
    const res = await this.simapService.cancelXidachRound(this.activeRound.id);
    this.activeRound = this.isRoundLive(res.round) ? res.round : null;
    this.addLog('info', 'Đã hủy bàn Xì Dách (hoàn nguyên vốn cái).');
    await this.refreshState();
    return this.getStatus();
  }

  async manualDraw(): Promise<XidachStatusSnapshot> {
    await this.refreshState();
    if (!this.activeRound || !this.isMyTurnToAct(this.activeRound)) {
      throw new Error('Hiện chưa tới lượt bạn rút bài.');
    }
    const cards = this.getMyCards(this.activeRound) || [];
    const res = await this.simapService.drawXidachCard(
      this.activeRound.id,
      cards.length,
    );
    this.activeRound = res.round;
    const nextCards = this.getMyCards(res.round) || [];
    const ev = nextCards.length > 0 ? evaluateXidachHand(nextCards) : null;
    this.addLog(
      'action',
      `🃏 Rút bài → [${nextCards.join(' ')}]${ev ? ` (${formatHandKindLabel(ev)})` : ''}`,
    );
    if (res.round.status === 'finished') {
      this.recordIfFinished(res.round);
    }
    return this.getStatus();
  }

  async manualStand(): Promise<XidachStatusSnapshot> {
    await this.refreshState();
    if (!this.activeRound || !this.isMyTurnToAct(this.activeRound)) {
      throw new Error('Hiện chưa tới lượt bạn dằn bài.');
    }
    const cards = this.getMyCards(this.activeRound) || [];
    const ev = cards.length > 0 ? evaluateXidachHand(cards) : null;
    const res = await this.simapService.standXidachHand(this.activeRound.id);
    this.activeRound = res.round;
    this.addLog(
      'action',
      `✋ Dằn bài [${cards.join(' ')}]${ev ? ` (${formatHandKindLabel(ev)})` : ''}`,
    );
    if (res.round.status === 'finished') {
      this.recordIfFinished(res.round);
    }
    return this.getStatus();
  }

  // --- Automated Loop ---

  private async tick(forceNow: boolean): Promise<void> {
    if (this.ticking) return;
    const cfg = this.configService.get();
    if (!forceNow && !cfg.xidachEnabled) return;
    if (!this.simapService.getTokenStatus().valid) return;

    // Cooldown if user isn't standing near the table yet (avoid spamming API)
    if (
      !forceNow &&
      this.lastPositionBlockedAt > 0 &&
      Date.now() - this.lastPositionBlockedAt < 60_000
    ) {
      return;
    }

    this.ticking = true;
    try {
      const me = await this.simapService.getXidachMe();
      this.syncFromMe(me);

      if (!me.enabled) {
        if (forceNow) {
          throw new Error('Xì Dách hiện đang tắt trên tổ chức Simap.');
        }
        return;
      }

      // If already in an active round, process it immediately
      if (this.isRoundLive(this.activeRound)) {
        await this.processActiveRound();
        return;
      }

      // If another game (e.g. RPS Pet Battles) is actively running, don't walk away mid-match!
      if (!forceNow && this.simapService.getActiveOtherGame('xidach')) {
        return;
      }

      const roomId = await this.resolveTableRoomId(cfg.xidachRoomId);
      if (!roomId) {
        if (forceNow) {
          throw new Error('Không tìm thấy phòng nào có bàn Xì Dách.');
        }
        return;
      }

      const roomState = await this.simapService.getXidachRoom(roomId);
      this.lastRoomState = roomState;
      if (!roomState.hasTable || !roomState.enabled) {
        if (forceNow) {
          throw new Error('Phòng đã chọn không có bàn Xì Dách đang mở.');
        }
        return;
      }

      const balance = me.balance ?? 0;

      // 1) Try joining an open betting table as Player (when mode allows)
      if (
        (cfg.xidachMode === 'join_only' || cfg.xidachMode === 'join_or_open') &&
        roomState.round &&
        roomState.round.status === 'betting' &&
        roomState.round.you === 'spectator'
      ) {
        const rd = roomState.round;
        if (rd.players.length >= 6) {
          if (forceNow) throw new Error('Bàn Xì Dách hiện đã đủ 6 tụ con.');
          return;
        }
        if (rd.betCap === 0) {
          if (forceNow) throw new Error('Vốn Nhà cái đã kín, không nhận thêm cược.');
          return;
        }

        const effectiveMax = Math.min(
          rd.maxBet,
          typeof rd.betCap === 'number' ? rd.betCap : rd.maxBet,
          cfg.xidachMaxBet,
        );

        if (rd.minBet > effectiveMax) {
          if (forceNow) {
            throw new Error(
              `Bàn của ${rd.banker.name} yêu cầu cược tối thiểu ${rd.minBet} 🍪 (> trần tự động ${cfg.xidachMaxBet} 🍪).`,
            );
          }
          return;
        }

        const desiredBet = Math.max(
          rd.minBet,
          Math.min(cfg.xidachBet, effectiveMax),
        );
        const holdAmount = desiredBet * 2;

        if (balance < holdAmount) {
          if (forceNow) {
            throw new Error(
              `Không đủ bánh quy (cần tạm giữ ${holdAmount} 🍪 = 2× cược, hiện có ${balance} 🍪).`,
            );
          }
          return;
        }

        if (
          cfg.xidachStopBelowBalance > 0 &&
          balance - holdAmount < cfg.xidachStopBelowBalance
        ) {
          if (forceNow) {
            throw new Error(
              `Đạt ngưỡng dừng lỗ an toàn (${cfg.xidachStopBelowBalance} 🍪).`,
            );
          }
          return;
        }

        // Prevent rapid retry spam on same table
        if (!forceNow && Date.now() - this.lastBetAttemptAt < 10_000) {
          return;
        }
        this.lastBetAttemptAt = Date.now();

        const walk = await this.simapService.ensureNearGameFixture(
          roomId,
          'xidach',
        );
        if (walk.moved || walk.switchedRoom) {
          this.addLog(
            'action',
            `🚶 Tự động chạy tới gần ${walk.fixtureName} (${walk.x}, ${walk.y}) để vào cược!`,
          );
        }

        const betRes = await this.simapService.betXidachRound(
          rd.id,
          desiredBet,
          crypto.randomUUID(),
        );
        this.activeRound = betRes.round;
        this.simapService.setGameActive('xidach', this.isRoundLive(betRes.round));
        this.lastError = null;
        this.addLog(
          'action',
          `🃏 Tự động vào bàn của ${rd.banker.name} — đặt cược ${desiredBet} 🍪 (tạm giữ ${holdAmount} 🍪).`,
        );
        return;
      }

      // 2) If table is empty & mode allows Banker, open a round on schedule (or forceNow)
      if (
        (cfg.xidachMode === 'open_only' || cfg.xidachMode === 'join_or_open') &&
        !roomState.round
      ) {
        const intervalMs = cfg.xidachIntervalMinutes * 60_000;
        if (
          !forceNow &&
          this.lastOpenActionAt > 0 &&
          Date.now() - this.lastOpenActionAt < intervalMs
        ) {
          return;
        }

        const minBet = Math.max(1, cfg.xidachBankerMinBet);
        const maxBet = Math.max(minBet, cfg.xidachBankerMaxBet);
        const bank = Math.max(maxBet * 2, cfg.xidachBankerBank);

        if (balance < bank) {
          if (forceNow) {
            throw new Error(
              `Không đủ bánh quy để mở bàn làm Cái (cần vốn ${bank} 🍪, hiện có ${balance} 🍪).`,
            );
          }
          return;
        }
        if (
          cfg.xidachStopBelowBalance > 0 &&
          balance - bank < cfg.xidachStopBelowBalance
        ) {
          if (forceNow) {
            throw new Error(
              `Mở bàn sẽ chạm ngưỡng dừng lỗ (${cfg.xidachStopBelowBalance} 🍪).`,
            );
          }
          return;
        }

        this.lastOpenActionAt = Date.now();
        const walk = await this.simapService.ensureNearGameFixture(
          roomId,
          'xidach',
        );
        if (walk.moved || walk.switchedRoom) {
          this.addLog(
            'action',
            `🚶 Tự động chạy tới gần ${walk.fixtureName} (${walk.x}, ${walk.y}) để mở bàn!`,
          );
        }

        const openRes = await this.simapService.openXidachRound({
          requestId: crypto.randomUUID(),
          roomId,
          minBet,
          maxBet,
          bank,
        });
        this.activeRound = openRes.round;
        this.simapService.setGameActive('xidach', this.isRoundLive(openRes.round));
        this.lastError = null;
        this.addLog(
          'action',
          `👑 Tự mở bàn làm Nhà cái (cược ${minBet}–${maxBet} 🍪, vốn ${bank} 🍪). Đang chờ nhà con...`,
        );
        void this.reactWithEmote(roomId, 'wave', 'vẫy tay rủ vào bàn');
        return;
      }

      if (forceNow && roomState.round) {
        this.addLog(
          'info',
          `Bàn hiện đang ở trạng thái "${roomState.round.status}" (Nhà cái: ${roomState.round.banker.name}).`,
        );
      }
    } catch (err) {
      const msg = this.errMsg(err);
      const isBenignRace =
        /round_started|round_gone|table_full|table_busy|bank_limit/i.test(msg);

      if (isBenignRace) {
        const friendlyRace = /round_started/i.test(msg)
          ? 'Nhà cái vừa bấm chia bài trước khi kịp vào cược — chờ ván kế tiếp.'
          : /table_full/i.test(msg)
            ? 'Bàn vừa kín 6 tụ trước khi kịp đặt cược — chờ ván kế tiếp.'
            : /bank_limit/i.test(msg)
              ? 'Vốn Nhà cái vừa hết mức đỡ — chờ ván kế tiếp.'
              : 'Ván vừa đóng/đã bắt đầu — chờ ván kế tiếp.';
        this.addLog('info', `⏳ ${friendlyRace}`);
        if (forceNow) throw new Error(friendlyRace);
        return;
      }

      this.lastError = msg;
      if (/too_far|not_checked_in/i.test(msg)) {
        this.lastPositionBlockedAt = Date.now();
        this.addLog(
          'warning',
          `⚠️ Chưa tới sát bàn Xì Dách (${msg}). Tạm nghỉ quét 60s.`,
        );
      } else {
        this.addLog('error', `Lỗi Xì Dách: ${msg}`);
      }
      if (forceNow) throw err;
    } finally {
      this.ticking = false;
    }
  }

  private async processActiveRound(): Promise<void> {
    if (this.actionInFlight) return;
    if (!this.simapService.getTokenStatus().valid) return;

    this.actionInFlight = true;
    try {
      const me = await this.simapService.getXidachMe();
      this.syncFromMe(me);

      const round = this.activeRound;
      if (!round || !this.isRoundLive(round)) {
        return;
      }

      const cfg = this.configService.get();

      // If we are Banker in betting phase & auto-play is enabled:
      // Wait generously for players to join (reset idle timer on every new player!).
      // Only deal immediately if table is full (6/6) or banker's bank cap is reached.
      if (
        cfg.xidachEnabled &&
        round.status === 'betting' &&
        round.you === 'banker' &&
        round.players.length > 0
      ) {
        const isFull = round.players.length >= 6;
        const bankFull =
          typeof round.betCap === 'number' && round.betCap < round.minBet;
        const waitSec = cfg.xidachAutoDealSeconds;

        const prev = this.bankerBetWaitState.get(round.id);
        if (!prev || round.players.length > prev.playerCount) {
          this.bankerBetWaitState.set(round.id, {
            playerCount: round.players.length,
            lastJoinAt: Date.now(),
          });
          if (!isFull && !bankFull) {
            this.addLog(
              'info',
              waitSec > 0
                ? `👥 Đã có ${round.players.length}/6 tụ đặt cược — chờ thêm ${waitSec}s cho mọi người vào đủ...`
                : `👥 Đã có ${round.players.length}/6 tụ đặt cược — đợi hết giờ cược để tự chia bài.`,
            );
          }
        }

        const state = this.bankerBetWaitState.get(round.id)!;
        const idleSec = (Date.now() - state.lastJoinAt) / 1000;
        const shouldDeal =
          isFull || bankFull || (waitSec > 0 && idleSec >= waitSec);

        if (shouldDeal) {
          const dealRes = await this.simapService.dealXidachRound(round.id);
          this.activeRound = dealRes.round;
          this.bankerBetWaitState.delete(round.id);
          const why = isFull
            ? 'đủ 6/6 tụ'
            : bankFull
              ? 'đã kín vốn Cái'
              : `không thêm người sau ${waitSec}s`;
          this.addLog(
            'action',
            `🎴 Tự chia bài cho ${dealRes.round.players.length} nhà con (${why})!`,
          );
        }
        return;
      }

      // Only auto-draw / auto-stand when Auto-Play is enabled AND it's our turn!
      if (!cfg.xidachEnabled) return;
      if (!this.isMyTurnToAct(round)) return;

      const myCards = this.getMyCards(round);
      if (!myCards || myCards.length === 0) return;

      const ev = evaluateXidachHand(myCards);
      const role: 'banker' | 'player' =
        round.you === 'banker' ? 'banker' : 'player';
      const roleStrategy =
        role === 'banker'
          ? cfg.xidachBankerStrategy || cfg.xidachStrategy
          : cfg.xidachPlayerStrategy || cfg.xidachStrategy;
      const advice = this.brain.adviseMove({
        cards: myCards,
        role,
        strategy: roleStrategy,
        round,
      });

      // Small natural think delay (500ms) so animations/state settle cleanly
      await new Promise((r) => setTimeout(r, 500));

      if (advice.action === 'draw' && ev.canDraw) {
        const res = await this.simapService.drawXidachCard(
          round.id,
          myCards.length,
        );
        this.activeRound = res.round;
        const afterCards = this.getMyCards(res.round) || [];
        const afterEv =
          afterCards.length > 0 ? evaluateXidachHand(afterCards) : null;
        this.addLog(
          'action',
          `🃏 AI Rút bài (${advice.reason}) → [${afterCards.join(' ')}]${afterEv ? ` (${formatHandKindLabel(afterEv)})` : ''}`,
        );
        if (res.round.status === 'finished') {
          this.recordIfFinished(res.round);
        }
      } else if (ev.canStand) {
        const res = await this.simapService.standXidachHand(round.id);
        this.activeRound = res.round;
        this.addLog(
          'action',
          `✋ AI Dằn bài [${myCards.join(' ')}] (${formatHandKindLabel(ev)}) — ${advice.reason}`,
        );
        if (res.round.status === 'finished') {
          this.recordIfFinished(res.round);
        }
      }
    } catch (err) {
      const msg = this.errMsg(err);
      // Benign race errors when round just advanced
      if (!/hand_ended|not_your_turn|round_gone/i.test(msg)) {
        this.lastError = msg;
        this.addLog('warning', `Lỗi xử lý lượt Xì Dách: ${msg}`);
      }
    } finally {
      this.actionInFlight = false;
    }
  }

  private isMyTurnToAct(round: SimapXidachRound): boolean {
    if (round.you === 'player') {
      return round.status === 'players' && !round.handEnded;
    }
    if (round.you === 'banker') {
      return round.status === 'banker' && !round.handEnded;
    }
    return false;
  }

  private getMyCards(round: SimapXidachRound | null): string[] | null {
    if (!round) return null;
    if (round.you === 'banker') {
      return round.banker.cards ?? null;
    }
    if (round.you === 'player') {
      const mePlayer = round.players.find(
        (p) => Array.isArray(p.cards) && p.cards.length > 0 && typeof p.bet === 'number',
      ) ?? round.players.find((p) => typeof p.bet === 'number');
      return mePlayer?.cards ?? null;
    }
    return null;
  }

  private syncFromMe(me: SimapXidachMeResponse): void {
    this.lastMe = me;
    if (me.round && this.isRoundLive(me.round)) {
      this.activeRound = me.round;
    } else {
      if (me.round && me.round.status === 'finished') {
        this.recordIfFinished(me.round);
      }
      this.activeRound = null;
    }
    this.simapService.setGameActive('xidach', this.isRoundLive(this.activeRound));
    if (me.last && me.last.status === 'finished') {
      this.lastFinishedRound = me.last;
      this.recordIfFinished(me.last);
    }
  }

  private recordIfFinished(round: SimapXidachRound): void {
    if (round.status !== 'finished') return;
    this.lastFinishedRound = round;

    // Always harvest opponent data from revealed cards!
    this.brain.observeFinishedRound(round, this.selfMemberId);

    if (this.brain.hasRecordedMyRound(round.id)) return;
    if (round.you === 'spectator') return;

    let net = 0;
    let outcome: 'win' | 'lose' | 'tie' = 'tie';
    let cards: string[] = [];

    if (round.you === 'banker') {
      net = round.banker.amount ?? 0;
      outcome = net > 0 ? 'win' : net < 0 ? 'lose' : 'tie';
      cards = round.banker.cards ?? [];
    } else {
      const mePlayer = round.players.find((p) => typeof p.bet === 'number');
      net = mePlayer?.amount ?? 0;
      outcome =
        mePlayer?.result ?? (net > 0 ? 'win' : net < 0 ? 'lose' : 'tie');
      cards = mePlayer?.cards ?? [];
    }

    const ev = cards.length > 0 ? evaluateXidachHand(cards) : null;
    const role: 'banker' | 'player' =
      round.you === 'banker' ? 'banker' : 'player';
    const saved = this.brain.recordMyFinishedRound({
      roundId: round.id,
      role,
      outcome,
      netCookies: net,
      handKind: ev?.kind ?? null,
    });

    if (saved) {
      const sign = net > 0 ? `+${net}` : `${net}`;
      const roleLabel = round.you === 'banker' ? 'Nhà cái' : 'Nhà con';
      const handLabel = ev
        ? `[${cards.join(' ')}] ${formatHandKindLabel(ev)}`
        : '';
      const level =
        outcome === 'win' ? 'win' : outcome === 'lose' ? 'lose' : 'tie';
      const icon = outcome === 'win' ? '🏆' : outcome === 'lose' ? '💸' : '🤝';
      this.addLog(
        level,
        `${icon} Kết thúc ván (${roleLabel}): ${outcome.toUpperCase()} (${sign} 🍪) ${handLabel}`,
      );

      // Lively map emote reaction (no Turnstile needed!)
      const isSpecial =
        ev?.kind === 'xi_bang' ||
        ev?.kind === 'xi_dach' ||
        ev?.kind === 'ngu_linh';
      if (outcome === 'win') {
        const emote: SimapEmoteKey = isSpecial || net >= 200
          ? 'heart'
          : Math.random() < 0.55
            ? 'laugh'
            : 'thumbs_up';
        void this.reactWithEmote(
          round.roomId,
          emote,
          isSpecial ? `ăn mừng ${ev?.kind}` : 'ăn mừng thắng ván',
        );
      } else if (outcome === 'lose') {
        void this.reactWithEmote(round.roomId, 'coffee', 'lấy lại bình tĩnh');
      } else {
        void this.reactWithEmote(round.roomId, 'thumbs_up', 'hòa ván');
      }
    }
  }

  private async reactWithEmote(
    roomId: string,
    emote: SimapEmoteKey,
    reason: string,
  ): Promise<void> {
    if (!roomId) return;
    if (Date.now() - this.lastEmoteAt < 8_000) return;
    this.lastEmoteAt = Date.now();
    try {
      await this.simapService.sendRoomEmote(roomId, emote);
      const icons: Record<SimapEmoteKey, string> = {
        wave: '👋',
        thumbs_up: '👍',
        heart: '❤️',
        laugh: '😂',
        coffee: '☕',
      };
      this.addLog('info', `${icons[emote]} Thả emote (${reason})`);
    } catch {
      // Non-fatal cosmetic reaction
    }
  }

  private async resolveTableRoomId(preferredId?: string): Promise<string | null> {
    if (preferredId?.trim()) return preferredId.trim();
    if (this.cachedTableRoomId) return this.cachedTableRoomId;
    const rooms = await this.simapService.listRooms();
    for (const r of rooms) {
      try {
        const st = await this.simapService.getXidachRoom(r.id);
        if (st.hasTable && st.enabled) {
          this.cachedTableRoomId = r.id;
          return r.id;
        }
      } catch {
        // continue
      }
    }
    const lobby = rooms.find((r) => r.lobby);
    return lobby?.id ?? rooms[0]?.id ?? null;
  }

  private addLog(level: XidachLogEntry['level'], message: string): void {
    this.logs.unshift({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level,
      message,
    });
    if (this.logs.length > 80) {
      this.logs.length = 80;
    }
    this.logger.log(`[Xì Dách/${level}] ${message}`);
  }

  private errMsg(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
  }
}
