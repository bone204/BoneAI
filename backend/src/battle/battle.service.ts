import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import * as crypto from 'node:crypto';
import { AppConfigService } from '../config/config.service';
import { SimapService } from '../simap/simap.service';
import {
  RpsLogEntry,
  RpsMove,
  RpsStatusSnapshot,
  RpsStrategy,
  SimapBattle,
  SimapMyBattleResponse,
} from './battle.types';
import { RpsBrain } from './rps-brain';

const ALL_MOVES: RpsMove[] = ['attack', 'guard', 'special'];

// What beats what:
// attack (Rock/Búa) beats special (Scissors/Kéo)
// guard (Paper/Bao) beats attack (Rock/Búa)
// special (Scissors/Kéo) beats guard (Paper/Bao)
const BEATS: Record<RpsMove, RpsMove> = {
  attack: 'special',
  guard: 'attack',
  special: 'guard',
};

const COUNTER_OF: Record<RpsMove, RpsMove> = {
  attack: 'guard', // Paper beats Rock
  guard: 'special', // Scissors beats Paper
  special: 'attack', // Rock beats Scissors
};

const MOVE_LABEL: Record<RpsMove, string> = {
  attack: '✊ Búa (Rock)',
  guard: '✋ Bao (Paper)',
  special: '✌️ Kéo (Scissors)',
};

@Injectable()
export class BattleService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BattleService.name);
  private schedulerTimer: NodeJS.Timeout | null = null;
  private activePollTimer: NodeJS.Timeout | null = null;
  private ticking = false;

  private lastMyState: SimapMyBattleResponse | null = null;
  private activeBattle: SimapBattle | null = null;
  private lastTrackedBattleId: string | null = null;
  private lastOpenActionAt = 0;
  private lastJoinAttemptAt = 0;
  private lastSpectateAt = 0;
  private lastError: string | null = null;

  private readonly submittedRounds = new Set<string>();
  private readonly recordedEndedBattles = new Set<string>();
  private readonly logs: RpsLogEntry[] = [];
  private readonly brain = new RpsBrain();

  private wins = 0;
  private losses = 0;
  private draws = 0;
  private netCookies = 0;

  constructor(
    private readonly configService: AppConfigService,
    private readonly simapService: SimapService,
  ) {}

  onModuleInit(): void {
    // Lightweight scheduler checks every 10s (handles auto-play AND passive spectator data collection)
    this.schedulerTimer = setInterval(() => {
      void this.tick(false);
      void this.collectSpectatorData();
    }, 10_000);

    // Fast loop (1.5s) ONLY active when currently inside an open/running battle
    this.activePollTimer = setInterval(() => {
      if (this.activeBattle && this.activeBattle.status !== 'ended') {
        void this.processActiveBattle();
      }
    }, 1_500);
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

  /**
   * Called by BotService when a room SSE emits `{"kind": "battle"}`
   */
  onBattleSignal(): void {
    const cfg = this.configService.get();
    void this.collectSpectatorData();
    if (!cfg.rpsEnabled && !this.activeBattle) return;
    if (this.activeBattle && this.activeBattle.status !== 'ended') {
      void this.processActiveBattle();
    } else if (cfg.rpsEnabled) {
      void this.tick(false);
    }
  }

  async refreshState(): Promise<RpsStatusSnapshot> {
    if (this.simapService.getTokenStatus().valid) {
      try {
        const mine = await this.simapService.getMyBattleState();
        this.lastMyState = mine;
        this.activeBattle = mine.battle;
        this.lastError = null;
        if (mine.battle?.status === 'ended') {
          this.recordBattleEnd(mine.battle);
        }
      } catch (err) {
        this.lastError = this.errMsg(err);
      }
    }
    return this.getStatus();
  }

  onConfigUpdated(): void {
    const cfg = this.configService.get();
    if (cfg.rpsEnabled) {
      void this.tick(false);
    }
  }

  getStatus(): RpsStatusSnapshot {
    const cfg = this.configService.get();
    const intervalMs = cfg.rpsIntervalMinutes * 60_000;
    let nextAutoCheckAt: string | null = null;
    if (cfg.rpsEnabled) {
      const nextTs =
        this.lastOpenActionAt > 0
          ? Math.max(Date.now(), this.lastOpenActionAt + intervalMs)
          : Date.now() + 10_000;
      nextAutoCheckAt = new Date(nextTs).toISOString();
    }

    return {
      enabled: cfg.rpsEnabled,
      inBattle: Boolean(
        this.activeBattle && this.activeBattle.status !== 'ended',
      ),
      serverEnabled: this.lastMyState ? this.lastMyState.enabled : null,
      balance: this.lastMyState?.balance ?? null,
      maxStake: this.lastMyState?.maxStake ?? null,
      dailyLeft: this.lastMyState?.dailyLeft ?? null,
      pet: this.lastMyState?.pet ?? null,
      activeBattle: this.activeBattle,
      nextAutoCheckAt,
      lastError: this.lastError,
      stats: {
        wins: this.wins,
        losses: this.losses,
        draws: this.draws,
        matchesPlayed: this.wins + this.losses + this.draws,
        netCookies: this.netCookies,
      },
      opponentInsights: this.brain.getOpponentInsights(),
      logs: [...this.logs],
    };
  }

  clearLogs(): void {
    this.logs.length = 0;
  }

  async triggerMatchNow(): Promise<RpsStatusSnapshot> {
    await this.tick(true);
    return this.getStatus();
  }

  async cancelOpenBattle(): Promise<RpsStatusSnapshot> {
    const mine = await this.simapService.getMyBattleState();
    this.lastMyState = mine;
    this.activeBattle = mine.battle;

    if (!mine.battle || mine.battle.status !== 'open') {
      throw new Error('Hiện không có bàn chờ nào của bạn để hủy.');
    }
    if (mine.battle.you !== 'challenger') {
      throw new Error('Bạn chỉ có thể hủy bàn do chính bạn mở.');
    }

    const res = await this.simapService.cancelBattle(mine.battle.id);
    this.activeBattle = res.battle;
    this.addLog('info', `Đã hủy bàn chờ cược ${mine.battle.stake ?? '?'} cookie.`);
    return this.getStatus();
  }

  async detectArenaRooms(): Promise<
    Array<{ roomId: string; roomName: string; arena: boolean; hasOpenBattle: boolean; openStake: number | null }>
  > {
    const rooms = await this.simapService.listRooms();
    const results: Array<{
      roomId: string;
      roomName: string;
      arena: boolean;
      hasOpenBattle: boolean;
      openStake: number | null;
    }> = [];

    for (const r of rooms) {
      try {
        const state = await this.simapService.getRoomBattleState(r.id);
        results.push({
          roomId: r.id,
          roomName: r.name || r.code || r.id,
          arena: state.arena,
          hasOpenBattle: state.battle?.status === 'open',
          openStake:
            state.battle?.status === 'open' ? state.battle.stake : null,
        });
      } catch {
        results.push({
          roomId: r.id,
          roomName: r.name || r.code || r.id,
          arena: false,
          hasOpenBattle: false,
          openStake: null,
        });
      }
    }

    return results;
  }

  private async tick(forceNow: boolean): Promise<void> {
    if (this.ticking) return;
    const cfg = this.configService.get();
    if (!forceNow && !cfg.rpsEnabled) return;
    if (!this.simapService.getTokenStatus().valid) return;

    this.ticking = true;
    try {
      const mine = await this.simapService.getMyBattleState();
      await this.finalizePreviousBattleIfCleared(mine.battle);
      this.lastMyState = mine;
      this.activeBattle = mine.battle;
      if (mine.battle && mine.battle.status !== 'ended') {
        this.lastTrackedBattleId = mine.battle.id;
      }
      this.lastError = null;

      if (!mine.enabled) {
        this.addLog('warning', 'Tính năng Pet Battles trên Simap hiện đang tắt.');
        return;
      }

      if (!mine.pet) {
        this.addLog(
          'warning',
          'Tài khoản của bạn chưa chọn Pet trong Simap (/portal) nên chưa thể đấu.',
        );
        return;
      }

      // If we are already in a battle, handle its rounds!
      if (mine.battle && mine.battle.status !== 'ended') {
        await this.handleBattleObject(mine.battle, mine.serverNow);
        return;
      }

      if (mine.battle && mine.battle.status === 'ended') {
        this.recordBattleEnd(mine.battle);
      }

      // Check balance & daily limits before opening/joining
      const balance = mine.balance ?? Number.POSITIVE_INFINITY;
      if (balance <= cfg.rpsStopBelowBalance) {
        if (forceNow) {
          this.addLog(
            'warning',
            `Ví còn ${mine.balance ?? 0} cookie (<= ngưỡng dừng ${cfg.rpsStopBelowBalance}), tạm ngưng đấu.`,
          );
        }
        return;
      }

      if (mine.dailyLeft <= 0) {
        if (forceNow) {
          this.addLog(
            'warning',
            'Đã hết hạn mức cược cookie trong ngày (dailyLeft = 0).',
          );
        }
        return;
      }

      const targetRoomId = await this.resolveArenaRoomId(cfg.rpsRoomId);
      if (!targetRoomId) {
        this.addLog(
          'warning',
          'Không tìm thấy phòng nào có sàn đấu Pet Battles (arena).',
        );
        return;
      }

      const roomState = await this.simapService.getRoomBattleState(targetRoomId);
      if (!roomState.arena) {
        this.addLog(
          'warning',
          'Phòng đã chọn không có sàn đấu (arena). Hãy chọn phòng khác trong tab Solo RPS.',
        );
        return;
      }

      const roomBattle = roomState.battle;

      // Case 1: Someone already opened a challenge -> JOIN IMMEDIATELY (does NOT wait for open interval!)
      if (roomBattle && roomBattle.status === 'open') {
        if (cfg.rpsMode === 'open_only') {
          return;
        }
        if (!forceNow && Date.now() - this.lastJoinAttemptAt < 4_000) {
          return;
        }
        const openStake = roomBattle.stake ?? 0;
        if (openStake > cfg.rpsMaxAcceptStake) {
          if (forceNow || Date.now() - this.lastJoinAttemptAt > 30_000) {
            this.lastJoinAttemptAt = Date.now();
            this.addLog(
              'info',
              `Bỏ qua bàn của ${roomBattle.challenger.name} vì cược ${openStake} 🍪 > giới hạn tối đa tự Join (${cfg.rpsMaxAcceptStake} 🍪).`,
            );
          }
          return;
        }
        if (openStake > mine.dailyLeft || openStake > balance) {
          this.lastJoinAttemptAt = Date.now();
          this.addLog(
            'warning',
            `Không đủ cookie/hạn mức để join bàn ${openStake} 🍪 của ${roomBattle.challenger.name}.`,
          );
          return;
        }

        this.lastJoinAttemptAt = Date.now();
        const accepted = await this.simapService.acceptBattle(
          roomBattle.id,
          crypto.randomUUID(),
        );
        this.activeBattle = accepted.battle;
        this.lastOpenActionAt = Date.now();
        this.addLog(
          'info',
          `⚔️ Đã NHẬN thách đấu ${openStake} 🍪 từ ${roomBattle.challenger.name}!`,
        );
        await this.handleBattleObject(accepted.battle, accepted.serverNow);
        return;
      }

      // Case 2: Arena is busy with someone else's running match
      if (roomBattle && roomBattle.status === 'running') {
        if (forceNow) {
          this.addLog(
            'info',
            `Sàn đấu đang có cặp ${roomBattle.challenger.name} vs ${roomBattle.opponent?.name || '...'} thi đấu, sẽ tự thử lại sau.`,
          );
        }
        return;
      }

      // Case 3: Arena is free -> enforce rpsIntervalMinutes ONLY for auto-opening new tables
      const intervalMs = cfg.rpsIntervalMinutes * 60_000;
      if (
        !forceNow &&
        this.lastOpenActionAt > 0 &&
        Date.now() - this.lastOpenActionAt < intervalMs
      ) {
        return;
      }

      if (cfg.rpsMode === 'join_only') {
        if (forceNow) {
          this.addLog(
            'info',
            'Hiện chưa có bàn nào đang mở (chế độ hiện tại là Chỉ Join).',
          );
        }
        return;
      }

      const effectiveStake = Math.min(
        cfg.rpsStake,
        mine.maxStake,
        mine.dailyLeft,
        Math.max(0, Math.floor(balance - cfg.rpsStopBelowBalance)),
      );

      if (effectiveStake < 1) {
        this.addLog(
          'warning',
          `Không thể mở bàn vì mức cược khả dụng < 1 (balance=${mine.balance}, dailyLeft=${mine.dailyLeft}, maxStake=${mine.maxStake}).`,
        );
        this.lastOpenActionAt = Date.now();
        return;
      }

      const opened = await this.simapService.openBattle({
        requestId: crypto.randomUUID(),
        roomId: targetRoomId,
        stake: effectiveStake,
      });
      this.activeBattle = opened.battle;
      this.lastOpenActionAt = Date.now();
      this.addLog(
        'info',
        `🍪 Đã MỞ bàn solo ${effectiveStake} 🍪 — đang đợi đối thủ vào thách đấu!`,
      );
    } catch (err) {
      this.lastError = this.formatSimapBattleError(err);
      // Avoid spamming identical 'too_far' / 'not_checked_in' log every 10s
      const latestLog = this.logs[0];
      if (
        !latestLog ||
        latestLog.message !== `Lỗi Pet Battles: ${this.lastError}` ||
        Date.now() - Date.parse(latestLog.timestamp) > 45_000
      ) {
        this.addLog('error', `Lỗi Pet Battles: ${this.lastError}`);
      }
    } finally {
      this.ticking = false;
    }
  }

  private async processActiveBattle(): Promise<void> {
    if (this.ticking) return;
    if (!this.simapService.getTokenStatus().valid) return;

    this.ticking = true;
    try {
      const mine = await this.simapService.getMyBattleState();
      await this.finalizePreviousBattleIfCleared(mine.battle);
      this.lastMyState = mine;
      this.activeBattle = mine.battle;

      if (!mine.battle) return;
      this.lastTrackedBattleId = mine.battle.id;
      if (mine.battle.status === 'ended') {
        this.recordBattleEnd(mine.battle);
        this.lastOpenActionAt = Date.now();
        return;
      }

      await this.handleBattleObject(mine.battle, mine.serverNow);
    } catch (err) {
      this.lastError = this.errMsg(err);
    } finally {
      this.ticking = false;
    }
  }

  private syncPastRoundsToBrain(battle: SimapBattle): void {
    if (battle.you === 'spectator' || !battle.opponent) return;
    const myRole = battle.you === 'challenger' ? 'challenger' : 'opponent';
    const oppRole = myRole === 'challenger' ? 'opponent' : 'challenger';
    const oppFighter = battle[oppRole];
    if (!oppFighter?.memberId) return;

    for (const r of battle.past || []) {
      this.brain.recordRound(
        oppFighter.memberId,
        oppFighter.name,
        battle.id,
        r.no,
        r.moves?.[myRole] ?? null,
        r.moves?.[oppRole] ?? null,
      );
    }
  }

  private async handleBattleObject(
    battle: SimapBattle,
    serverNowIso: string,
  ): Promise<void> {
    this.syncPastRoundsToBrain(battle);
    if (battle.status !== 'running' || battle.you === 'spectator') return;
    if (!battle.round) return;
    if (battle.yourMove) return; // Already submitted for this round

    const serverMs = Date.parse(serverNowIso) || Date.now();
    const opensMs = Date.parse(battle.round.opensAt);
    const deadlineMs = Date.parse(battle.round.deadlineAt);

    // Wait until round choose window opens (and don't submit after deadline)
    if (Number.isFinite(opensMs) && serverMs < opensMs) {
      return;
    }
    if (Number.isFinite(deadlineMs) && serverMs >= deadlineMs) {
      return;
    }

    const roundKey = `${battle.id}:${battle.round.no}`;
    if (this.submittedRounds.has(roundKey)) return;
    this.submittedRounds.add(roundKey);
    if (this.submittedRounds.size > 300) {
      const first = this.submittedRounds.values().next().value;
      if (first) this.submittedRounds.delete(first);
    }

    const cfg = this.configService.get();
    const decision = this.chooseStrategicMove(battle, cfg.rpsStrategy);

    try {
      const res = await this.simapService.submitBattleMove(
        battle.id,
        battle.round.no,
        decision.move,
      );
      this.activeBattle = res.battle;
      this.addLog(
        'move',
        `Vòng ${battle.round.no}: Ra ${MOVE_LABEL[decision.move]} — ${decision.reason}`,
      );
    } catch (err) {
      this.submittedRounds.delete(roundKey);
      this.lastError = this.errMsg(err);
      this.addLog(
        'error',
        `Gửi nước đi vòng ${battle.round.no} thất bại: ${this.lastError}`,
      );
    }
  }

  /**
   * Fair psychological / game-theory RPS move selector using ONLY publicly
   * revealed past rounds (`battle.past`).
   */
  private chooseStrategicMove(
    battle: SimapBattle,
    strategy: RpsStrategy,
  ): { move: RpsMove; reason: string } {
    const myRole = battle.you === 'challenger' ? 'challenger' : 'opponent';
    const oppRole = myRole === 'challenger' ? 'opponent' : 'challenger';

    if (strategy === 'psychology') {
      const oppFighter = battle[oppRole];
      const decision = this.brain.decide({
        opponentId: oppFighter?.memberId || 'unknown',
        opponentName: oppFighter?.name || 'đối thủ',
        currentRoundNo: battle.round?.no ?? (battle.past?.length ?? 0) + 1,
        currentMatchRounds: (battle.past || []).map((r) => ({
          roundNo: r.no,
          myMove: r.moves?.[myRole] ?? null,
          oppMove: r.moves?.[oppRole] ?? null,
        })),
      });
      return { move: decision.move, reason: decision.reason };
    }

    const past = (battle.past || []).filter(
      (r) => r.moves?.[oppRole] !== null || r.moves?.[myRole] !== null,
    );

    if (strategy === 'random' || past.length === 0) {
      const pick = ALL_MOVES[Math.floor(Math.random() * ALL_MOVES.length)];
      return {
        move: pick,
        reason:
          past.length === 0
            ? 'Vòng 1: chọn mở màn ngẫu nhiên'
            : 'Chiến thuật ngẫu nhiên cân bằng',
      };
    }

    const last = past[past.length - 1];
    const oppLast = last.moves[oppRole];
    const myLast = last.moves[myRole];

    if (!oppLast) {
      const pick = ALL_MOVES[Math.floor(Math.random() * ALL_MOVES.length)];
      return {
        move: pick,
        reason: 'Vòng trước đối thủ bỏ lượt → chọn ngẫu nhiên',
      };
    }

    if (strategy === 'counter_last') {
      const move = COUNTER_OF[oppLast];
      return {
        move,
        reason: `Đối thủ vừa ra ${MOVE_LABEL[oppLast]} → đánh khắc bằng ${MOVE_LABEL[move]}`,
      };
    }

    if (strategy === 'copy_last') {
      // Second-order mind game: expect opponent to counter our last move, so beat that counter
      if (myLast) {
        const expectedOpp = COUNTER_OF[myLast];
        const move = COUNTER_OF[expectedOpp];
        return {
          move,
          reason: `Bắt bài tầng 2: đoán đối thủ sẽ khắc ${MOVE_LABEL[myLast]} bằng ${MOVE_LABEL[expectedOpp]} → chặn bằng ${MOVE_LABEL[move]}`,
        };
      }
      return {
        move: oppLast,
        reason: `Bắt bài theo nước cũ của đối thủ (${MOVE_LABEL[oppLast]})`,
      };
    }

    const oppWonLast = Boolean(myLast && BEATS[oppLast] === myLast);
    const oppLostLast = Boolean(myLast && BEATS[myLast] === oppLast);

    if (strategy === 'win_stay_lose_shift') {
      if (oppWonLast) {
        // Opponent won -> likely repeats oppLast -> counter oppLast
        const move = COUNTER_OF[oppLast];
        return {
          move,
          reason: `Đối thủ vừa thắng bằng ${MOVE_LABEL[oppLast]} → đoán giữ nguyên (Win-Stay) → khắc bằng ${MOVE_LABEL[move]}`,
        };
      }
      if (oppLostLast && myLast) {
        // Opponent lost -> likely shifts to beat our last move (myLast) -> counter COUNTER_OF[myLast]
        const predictedOpp = COUNTER_OF[myLast];
        const move = COUNTER_OF[predictedOpp];
        return {
          move,
          reason: `Đối thủ vừa thua ${MOVE_LABEL[myLast]} → đoán đổi sang ${MOVE_LABEL[predictedOpp]} (Lose-Shift) → chặn bằng ${MOVE_LABEL[move]}`,
        };
      }
      const move = COUNTER_OF[oppLast];
      return {
        move,
        reason: `Vòng trước hòa ${MOVE_LABEL[oppLast]} → đổi sang ${MOVE_LABEL[move]}`,
      };
    }

    // Default: 'psychology' — combines streak avoidance + Win-Stay/Lose-Shift + frequency bias
    if (past.length >= 2) {
      const prevOpp = past[past.length - 2].moves[oppRole];
      if (prevOpp && prevOpp === oppLast) {
        // Humans rarely throw the exact same move 3 times in a row!
        // Remaining 2 likely moves are the other two; the move that beats one and ties the other
        // is `BEATS[oppLast]` (i.e. loses ONLY to oppLast which they likely won't repeat 3x!)
        const safeCounter = BEATS[oppLast];
        return {
          move: safeCounter,
          reason: `Đối thủ ra ${MOVE_LABEL[oppLast]} 2 lần liền → ít ai ra 3 lần giống nhau → chọn ${MOVE_LABEL[safeCounter]} (thắng/hòa 2 cửa còn lại)`,
        };
      }
    }

    if (oppWonLast) {
      const move = COUNTER_OF[oppLast];
      return {
        move,
        reason: `Tâm lý Win-Stay: đối thủ vừa thắng bằng ${MOVE_LABEL[oppLast]} → chặn bằng ${MOVE_LABEL[move]}`,
      };
    }

    if (oppLostLast && myLast) {
      const predictedOpp = COUNTER_OF[myLast];
      const move = COUNTER_OF[predictedOpp];
      return {
        move,
        reason: `Tâm lý Lose-Shift: đối thủ vừa thua ${MOVE_LABEL[myLast]} → đoán đổi sang ${MOVE_LABEL[predictedOpp]} → khắc bằng ${MOVE_LABEL[move]}`,
      };
    }

    // On draw: count opponent's most frequent move across the match and counter it
    const counts: Record<RpsMove, number> = { attack: 0, guard: 0, special: 0 };
    for (const r of past) {
      const m = r.moves[oppRole];
      if (m) counts[m]++;
    }
    const favorite = ALL_MOVES.reduce((best, cur) =>
      counts[cur] > counts[best] ? cur : best,
    );
    const move = COUNTER_OF[favorite];
    return {
      move,
      reason: `Vòng trước hòa → bắt thói quen đối thủ hay ra ${MOVE_LABEL[favorite]} (${counts[favorite]} lần) → chọn ${MOVE_LABEL[move]}`,
    };
  }

  /**
   * When Simap finishes a battle, /api/pet-battles/me immediately clears `battle` to null.
   * Fetch the completed battle by ID so we record the final round & exact W/L/D + net cookies!
   */
  private async finalizePreviousBattleIfCleared(
    currentBattle: SimapBattle | null,
  ): Promise<void> {
    if (!this.lastTrackedBattleId) return;
    if (currentBattle && currentBattle.id === this.lastTrackedBattleId) return;

    const finishedId = this.lastTrackedBattleId;
    this.lastTrackedBattleId = null;

    if (this.recordedEndedBattles.has(finishedId)) return;
    try {
      const detail = await this.simapService.getBattleById(finishedId);
      if (detail?.battle) {
        this.syncPastRoundsToBrain(detail.battle);
        if (detail.battle.status === 'ended') {
          this.recordBattleEnd(detail.battle);
        }
      }
    } catch {
      // Non-fatal if battle expired or was cancelled
    }
  }

  /**
   * Passively observes publicly revealed past rounds of ANY match on the Arena
   * (zero cookies risked!) so RpsBrain learns every colleague's tendencies 24/7.
   */
  private async collectSpectatorData(): Promise<void> {
    if (!this.simapService.getTokenStatus().valid) return;
    if (Date.now() - this.lastSpectateAt < 6_000) return;
    this.lastSpectateAt = Date.now();

    try {
      const cfg = this.configService.get();
      const roomId = await this.resolveArenaRoomId(cfg.rpsRoomId);
      if (!roomId) return;
      const roomState = await this.simapService.getRoomBattleState(roomId);
      const b = roomState.battle;
      if (!b || !b.opponent || !Array.isArray(b.past) || b.past.length === 0) {
        return;
      }

      if (b.you !== 'spectator') {
        this.syncPastRoundsToBrain(b);
        return;
      }

      // Public spectator match between two colleagues: learn BOTH players' tendencies!
      for (const r of b.past) {
        const cm = r.moves?.challenger ?? null;
        const om = r.moves?.opponent ?? null;
        if (!cm || !om) continue;
        this.brain.recordRound(
          b.challenger.memberId,
          b.challenger.name,
          b.id,
          r.no,
          om,
          cm,
          true,
        );
        this.brain.recordRound(
          b.opponent.memberId,
          b.opponent.name,
          b.id,
          r.no,
          cm,
          om,
          true,
        );
      }
    } catch {
      // Silent background data collection
    }
  }

  private recordBattleEnd(battle: SimapBattle): void {
    this.syncPastRoundsToBrain(battle);
    if (this.recordedEndedBattles.has(battle.id)) return;
    this.recordedEndedBattles.add(battle.id);
    if (this.recordedEndedBattles.size > 200) {
      const first = this.recordedEndedBattles.values().next().value;
      if (first) this.recordedEndedBattles.delete(first);
    }

    const oppName =
      battle.you === 'challenger'
        ? battle.opponent?.name || 'đối thủ'
        : battle.challenger.name;

    const stake = battle.stake ?? 0;
    const winner = battle.result?.winner;
    const outcome = battle.result?.outcome;

    if (
      outcome === 'draw' ||
      outcome === 'tie' ||
      winner === null ||
      winner === undefined
    ) {
      const myHp =
        battle.you === 'challenger'
          ? battle.challenger.hp
          : (battle.opponent?.hp ?? 0);
      const oppHp =
        battle.you === 'challenger'
          ? (battle.opponent?.hp ?? 0)
          : battle.challenger.hp;

      if (myHp > oppHp) {
        this.wins++;
        this.netCookies += stake;
        this.addLog('win', `🏆 THẮNG ${oppName} (+${stake} 🍪)!`);
      } else if (myHp < oppHp) {
        this.losses++;
        this.netCookies -= stake;
        this.addLog('lose', `😢 THUA ${oppName} (-${stake} 🍪).`);
      } else {
        this.draws++;
        this.addLog('draw', `🤝 HÒA hoặc hủy trận với ${oppName}.`);
      }
      return;
    }

    if (winner === battle.you) {
      this.wins++;
      this.netCookies += stake;
      this.addLog('win', `🏆 THẮNG ${oppName} (+${stake} 🍪)!`);
    } else {
      this.losses++;
      this.netCookies -= stake;
      this.addLog('lose', `😢 THUA ${oppName} (-${stake} 🍪).`);
    }
  }

  private async resolveArenaRoomId(configuredRoomId: string): Promise<string | null> {
    if (configuredRoomId) return configuredRoomId;
    const cfg = this.configService.get();
    for (const rid of cfg.enabledRoomIds) {
      try {
        const st = await this.simapService.getRoomBattleState(rid);
        if (st.arena) return rid;
      } catch {
        // continue
      }
    }
    const rooms = await this.simapService.listRooms();
    for (const r of rooms) {
      try {
        const st = await this.simapService.getRoomBattleState(r.id);
        if (st.arena) return r.id;
      } catch {
        // continue
      }
    }
    return null;
  }

  private addLog(level: RpsLogEntry['level'], message: string): void {
    this.logs.unshift({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level,
      message,
    });
    if (this.logs.length > 80) {
      this.logs.length = 80;
    }
  }

  private formatSimapBattleError(err: unknown): string {
    const raw = this.errMsg(err);
    if (raw.includes('too_far')) {
      return 'Nhân vật đang đứng quá xa sàn đấu (too_far) — hãy vào Simap cho nhân vật đi tới đứng sát sàn Pet Battles!';
    }
    if (raw.includes('not_checked_in')) {
      return 'Bạn chưa check-in vào phòng có sàn đấu (not_checked_in) — hãy check-in vào phòng Sảnh trên Simap!';
    }
    if (raw.includes('not_enough_points')) {
      return 'Không đủ cookie trong ví để cược mức này.';
    }
    if (raw.includes('daily_stake_limit')) {
      return 'Đã đạt giới hạn tổng cookie cược trong ngày.';
    }
    return raw;
  }

  private errMsg(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
  }
}
