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
  SimapEmoteKey,
  SimapKudosBudget,
  SimapLook,
  SimapWardrobeItem,
  WorldLogEntry,
  WorldStatusSnapshot,
} from './world.types';

const EMOTE_LABEL: Record<SimapEmoteKey, string> = {
  wave: '👋 Vẫy tay',
  thumbs_up: '👍 Like',
  heart: '❤️ Thả tim',
  laugh: '😂 Cười',
  coffee: '☕ Cà phê',
};

const VALID_EMOTES = new Set<SimapEmoteKey>([
  'wave',
  'thumbs_up',
  'heart',
  'laugh',
  'coffee',
]);

@Injectable()
export class WorldService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WorldService.name);
  private schedulerTimer: NodeJS.Timeout | null = null;

  private selfMemberId = '';
  private kudosBudget: SimapKudosBudget | null = null;
  private currentLook: SimapLook | null = null;
  private unlockedItems: SimapWardrobeItem[] = [];

  private readonly seenEmoteSeq = new Map<string, number>();
  private readonly roomPresenceKnown = new Map<string, Set<string>>();
  private readonly kudosReturnCooldowns = new Map<string, number>();

  private lastEmoteSentAt = 0;
  private lastOutfitSwapAt = 0;
  private lastDailyDistributeDate = '';

  private emotesSent = 0;
  private outfitsSwapped = 0;
  private kudosReturned = 0;
  private kudosAutoShared = 0;

  private readonly logs: WorldLogEntry[] = [];

  constructor(
    private readonly configService: AppConfigService,
    private readonly simapService: SimapService,
  ) {}

  onModuleInit(): void {
    // Periodic scheduler every 60s for auto-outfit rotation & end-of-day free kudos distribution
    this.schedulerTimer = setInterval(() => {
      void this.runPeriodicJobs();
    }, 60_000);
  }

  onModuleDestroy(): void {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  setSelfMemberId(memberId: string): void {
    this.selfMemberId = memberId;
  }

  getStatus(): WorldStatusSnapshot {
    return {
      kudosBudget: this.kudosBudget,
      unlockedItemsCount: this.unlockedItems.length,
      currentLook: this.currentLook,
      stats: {
        emotesSent: this.emotesSent,
        outfitsSwapped: this.outfitsSwapped,
        kudosReturned: this.kudosReturned,
        kudosAutoShared: this.kudosAutoShared,
      },
      logs: [...this.logs],
    };
  }

  clearLogs(): void {
    this.logs.length = 0;
  }

  async refreshState(): Promise<WorldStatusSnapshot> {
    if (!this.simapService.getTokenStatus().valid) {
      return this.getStatus();
    }

    try {
      const [budget, lookRes] = await Promise.all([
        this.simapService.getKudosBudget().catch(() => null),
        this.simapService.getMyLook().catch(() => null),
      ]);
      if (budget) this.kudosBudget = budget;
      if (lookRes?.look) this.currentLook = lookRes.look;

      if (!this.selfMemberId) {
        const me = await this.simapService.getMe().catch(() => null);
        if (me?.member?.id) this.selfMemberId = me.member.id;
      }

      await this.loadUnlockedWardrobe();
    } catch (err) {
      this.logger.warn(`World refresh failed: ${this.errMsg(err)}`);
    }

    return this.getStatus();
  }

  private async loadUnlockedWardrobe(): Promise<void> {
    try {
      const [unlocks, allItems] = await Promise.all([
        this.simapService.getWardrobeUnlocks(),
        this.simapService.getWardrobeItems().catch(() => []),
      ]);
      const ownedSet = new Set(unlocks.itemIds || []);
      if (allItems.length > 0) {
        // Include both explicitly unlocked items AND free built-in items (price === null)
        this.unlockedItems = allItems.filter(
          (it) => !it.hidden && (it.price === null || ownedSet.has(it.id)),
        );
      } else {
        this.unlockedItems = (unlocks.itemIds || []).map((id) => ({ id }));
      }
    } catch {
      // Non-fatal
    }
  }

  /**
   * Called by BotService when a room SSE emits `{"kind": "emotes"}`
   */
  async onRoomEmotesSignal(roomId: string, roomName: string): Promise<void> {
    const cfg = this.configService.get();
    if (!cfg.npcMirrorEmotes) return;
    if (!this.simapService.getTokenStatus().valid) return;

    // Anti-spam & anti-bot-mirror-loop cooldown (8 seconds)
    if (Date.now() - this.lastEmoteSentAt < 8_000) return;

    try {
      const data = await this.simapService.getRoomEmotes(roomId);
      const emotes = data.emotes || [];

      for (const item of emotes) {
        if (!item.memberId || item.memberId === this.selfMemberId) continue;
        if (!VALID_EMOTES.has(item.emote)) continue;
        if (item.remainingMs < 1_000) continue;

        const key = `${roomId}:${item.memberId}`;
        const prevSeq = this.seenEmoteSeq.get(key) ?? -1;
        if (item.seq <= prevSeq) continue;

        this.seenEmoteSeq.set(key, item.seq);

        // Slight natural delay (1s) so the mirror feels alive
        this.lastEmoteSentAt = Date.now();
        setTimeout(() => {
          void this.simapService
            .sendRoomEmote(roomId, item.emote)
            .then(() => {
              this.emotesSent++;
              this.addLog(
                'emote',
                `🪞 Gương soi emote trong #${roomName}: đáp lại ${EMOTE_LABEL[item.emote]}!`,
              );
            })
            .catch(() => {});
        }, 1_000);
        break;
      }
    } catch {
      // Non-fatal
    }
  }

  /**
   * Called by BotService when a room SSE emits `{"kind": "presence"}`
   */
  async onRoomPresenceSignal(roomId: string, roomName: string): Promise<void> {
    const cfg = this.configService.get();
    if (!cfg.npcGreetArrivals) return;
    if (!this.simapService.getTokenStatus().valid) return;

    try {
      const data = await this.simapService.getRoomPresence(roomId);
      const members = data.members || [];
      const currentIds = new Set<string>();
      const namesById = new Map<string, string>();

      for (const m of members) {
        const id = m.memberId || m.id || '';
        if (!id) continue;
        currentIds.add(id);
        namesById.set(id, m.displayName || m.name || 'đồng nghiệp');
      }

      const prev = this.roomPresenceKnown.get(roomId);
      this.roomPresenceKnown.set(roomId, currentIds);

      // First load only seeds the room so we don't wave at people already there
      if (!prev) return;

      const newcomers = Array.from(currentIds).filter(
        (id) => id !== this.selfMemberId && !prev.has(id),
      );
      if (newcomers.length === 0) return;

      if (Date.now() - this.lastEmoteSentAt < 10_000) return;
      this.lastEmoteSentAt = Date.now();

      await this.simapService.sendRoomEmote(roomId, 'wave');
      this.emotesSent++;
      const newcomerName = namesById.get(newcomers[0]) || 'đồng nghiệp mới';
      this.addLog(
        'emote',
        `👋 Vừa vẫy tay chào ${newcomerName} mới vào #${roomName} trên bản đồ!`,
      );
    } catch {
      // Non-fatal
    }
  }

  /**
   * Called by BattleService when user wins an RPS match
   */
  async onRpsWin(roomId: string, opponentName: string, winCount: number): Promise<void> {
    const cfg = this.configService.get();
    if (!cfg.npcCelebrateRps) return;
    if (!this.simapService.getTokenStatus().valid) return;

    try {
      const emote: SimapEmoteKey = winCount % 2 === 0 ? 'heart' : 'thumbs_up';
      this.lastEmoteSentAt = Date.now();
      await this.simapService.sendRoomEmote(roomId, emote);
      this.emotesSent++;
      this.addLog(
        'emote',
        `🎉 Ăn mừng thắng ${opponentName} trên map bằng ${EMOTE_LABEL[emote]}!`,
      );
    } catch {
      // Non-fatal
    }
  }

  async sendManualEmote(
    roomId: string,
    emote: SimapEmoteKey,
  ): Promise<WorldStatusSnapshot> {
    if (!VALID_EMOTES.has(emote)) {
      throw new Error(`Emote không hợp lệ: ${emote}`);
    }
    this.lastEmoteSentAt = Date.now();
    await this.simapService.sendRoomEmote(roomId, emote);
    this.emotesSent++;
    this.addLog('emote', `Đã thả ${EMOTE_LABEL[emote]} lên bản đồ!`);
    return this.getStatus();
  }

  async updateStatusBubble(
    statusKey: string | null,
  ): Promise<WorldStatusSnapshot> {
    const allowed = new Set(['busy', 'in_call', 'chill', 'need_help']);
    const normalized =
      statusKey && allowed.has(statusKey.trim()) ? statusKey.trim() : null;
    await this.simapService.setPresenceStatus(normalized);
    const labels: Record<string, string> = {
      busy: '🔴 Busy',
      in_call: '🎙️ In call',
      chill: '😎 Chill',
      need_help: '🆘 Need help',
    };
    this.addLog(
      'info',
      normalized
        ? `💬 Đã đổi status nhân vật: ${labels[normalized]}`
        : '💬 Đã xóa status nhân vật.',
    );
    return this.getStatus();
  }

  async rotateOutfitNow(): Promise<WorldStatusSnapshot> {
    if (!this.simapService.getTokenStatus().valid) {
      throw new Error('Chưa kết nối Simap.');
    }

    if (this.unlockedItems.length === 0) {
      await this.loadUnlockedWardrobe();
    }
    const lookRes = await this.simapService.getMyLook();
    const cur = { ...(lookRes.look || {}) };

    // Map Simap wardrobe slots to /api/me/look fields
    const mapSlotToLookField = (slot?: string): string | null => {
      if (!slot) return null;
      if (slot === 'outfit' || slot === 'top') return 'top';
      if (slot === 'headwear') return 'headwear';
      if (slot === 'pet') return 'pet';
      return null;
    };

    const byField = new Map<string, SimapWardrobeItem[]>();
    for (const item of this.unlockedItems) {
      const field = mapSlotToLookField(item.slot || item.category);
      if (!field) continue;
      if (!byField.has(field)) byField.set(field, []);
      byField.get(field)!.push(item);
    }

    const changeableSlots: Array<{
      field: string;
      options: SimapWardrobeItem[];
    }> = [];
    for (const [field, items] of byField.entries()) {
      const others = items.filter((it) => it.id !== cur[field]);
      if (others.length > 0) {
        changeableSlots.push({ field, options: others });
      }
    }

    if (changeableSlots.length === 0) {
      this.addLog(
        'warning',
        'Tủ đồ hiện chưa có thêm món khác cùng loại để xoay vòng (hãy mở khóa thêm ở /portal!).',
      );
      return this.getStatus();
    }

    const picked =
      changeableSlots[Math.floor(Math.random() * changeableSlots.length)];
    const chosenItem =
      picked.options[Math.floor(Math.random() * picked.options.length)];

    cur[picked.field] = chosenItem.id;
    const saved = await this.simapService.saveMyLook(cur);
    this.currentLook = saved.look || cur;
    this.lastOutfitSwapAt = Date.now();
    this.outfitsSwapped++;

    const slotLabel: Record<string, string> = {
      top: 'trang phục',
      headwear: 'mũ/nón',
      pet: 'thú cưng',
    };

    this.addLog(
      'outfit',
      `👗 Đã đổi ${slotLabel[picked.field] || picked.field}: "${chosenItem.name || chosenItem.builtinKey || chosenItem.id}"!`,
    );
    return this.getStatus();
  }

  /**
   * Called by BotService when a fresh `kudos_received` notification arrives.
   * Automatically sends 1 FREE kudos back (0 cost to main cookie wallet!).
   */
  async onKudosReceived(
    senderMemberId: string,
    senderName: string,
  ): Promise<void> {
    const cfg = this.configService.get();
    if (!cfg.kudosAutoReturn) return;
    if (!senderMemberId || senderMemberId === this.selfMemberId) return;

    // Prevent rapid back-and-forth loop (max 1 auto-return per person per 10 minutes)
    const lastToPerson = this.kudosReturnCooldowns.get(senderMemberId) || 0;
    if (Date.now() - lastToPerson < 10 * 60_000) return;

    try {
      const budget = await this.simapService.getKudosBudget();
      this.kudosBudget = budget;
      if (budget.remaining <= 0) {
        this.addLog(
          'warning',
          `Muốn trả lễ kudos cho ${senderName} nhưng quỹ Kudos miễn phí tuần này đã hết (0/${budget.weeklyBudget}).`,
        );
        return;
      }

      this.kudosReturnCooldowns.set(senderMemberId, Date.now());
      await this.simapService.sendKudos({
        memberId: senderMemberId,
        reason:
          cfg.kudosReturnReason ||
          'Thanks for the cookie! Sending kudos right back 🍪✨',
        requestId: crypto.randomUUID(),
      });

      this.kudosReturned++;
      this.kudosBudget = await this.simapService
        .getKudosBudget()
        .catch(() => ({ ...budget, remaining: Math.max(0, budget.remaining - 1), used: budget.used + 1 }));

      this.addLog(
        'kudos',
        `🤝 Đã tự trả lễ 1 Kudos miễn phí (+${budget.points} 🍪) cho ${senderName} (còn ${this.kudosBudget.remaining}/${this.kudosBudget.weeklyBudget})!`,
      );
    } catch (err) {
      this.addLog(
        'warning',
        `Không thể trả lễ kudos cho ${senderName}: ${this.errMsg(err)}`,
      );
    }
  }

  async sendManualKudos(
    memberId: string,
    displayName: string,
    reason?: string,
  ): Promise<WorldStatusSnapshot> {
    const cfg = this.configService.get();
    const budget = await this.simapService.getKudosBudget();
    this.kudosBudget = budget;
    if (budget.remaining <= 0) {
      throw new Error(
        `Đã hết quỹ Kudos miễn phí tuần này (0/${budget.weeklyBudget}).`,
      );
    }

    await this.simapService.sendKudos({
      memberId,
      reason:
        reason?.trim() ||
        cfg.kudosReturnReason ||
        'Sending free daily kudos cookie! 🍪✨',
      requestId: crypto.randomUUID(),
    });

    this.kudosBudget = await this.simapService
      .getKudosBudget()
      .catch(() => ({ ...budget, remaining: Math.max(0, budget.remaining - 1), used: budget.used + 1 }));

    this.addLog(
      'kudos',
      `🎁 Đã tặng 1 Kudos miễn phí (+${budget.points} 🍪) cho ${displayName} (còn ${this.kudosBudget.remaining}/${this.kudosBudget.weeklyBudget}).`,
    );
    return this.getStatus();
  }

  async distributeKudosNow(): Promise<WorldStatusSnapshot> {
    const cfg = this.configService.get();
    const targets = cfg.kudosFavoriteMemberIds.filter(
      (id) => id && id !== this.selfMemberId,
    );
    if (targets.length === 0) {
      throw new Error(
        'Chưa chọn đồng nghiệp nào trong danh sách "Bạn thân nhận Kudos"!',
      );
    }

    const budget = await this.simapService.getKudosBudget();
    this.kudosBudget = budget;
    if (budget.remaining <= 0) {
      throw new Error('Quỹ Kudos miễn phí tuần này đã hết (0).');
    }

    const limit = Math.min(budget.remaining, cfg.kudosDailyDistributeMaxPerDay);
    let sentCount = 0;

    for (let i = 0; i < limit; i++) {
      const targetId = targets[i % targets.length];
      try {
        await this.simapService.sendKudos({
          memberId: targetId,
          reason:
            cfg.kudosReturnReason ||
            'Sharing free weekly kudos cookies! 🍪✨',
          requestId: crypto.randomUUID(),
        });
        sentCount++;
        this.kudosAutoShared++;
      } catch (err) {
        this.addLog(
          'warning',
          `Dừng chia Kudos ở lượt #${i + 1}: ${this.errMsg(err)}`,
        );
        break;
      }
    }

    this.kudosBudget = await this.simapService.getKudosBudget().catch(() => budget);
    if (sentCount > 0) {
      this.addLog(
        'kudos',
        `🎉 Đã chia xong ${sentCount} Kudos miễn phí (+${sentCount * budget.points} 🍪) cho danh sách bạn thân!`,
      );
    }
    return this.getStatus();
  }

  private async runPeriodicJobs(): Promise<void> {
    if (!this.simapService.getTokenStatus().valid) return;
    const cfg = this.configService.get();

    // 1. Auto-rotate outfit every N minutes
    if (cfg.npcAutoOutfit) {
      const intervalMs = cfg.npcOutfitIntervalMinutes * 60_000;
      if (Date.now() - this.lastOutfitSwapAt >= intervalMs) {
        await this.rotateOutfitNow().catch(() => {});
      }
    }

    // 2. End-of-day automatic free Kudos distribution (Mon-Fri at configured hour)
    if (
      cfg.kudosDailyDistributeEnabled &&
      cfg.kudosFavoriteMemberIds.length > 0
    ) {
      const now = new Date();
      const day = now.getDay(); // 1..5 Mon-Fri
      const hour = now.getHours();
      const dateKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
      if (
        day >= 1 &&
        day <= 5 &&
        hour === cfg.kudosDailyDistributeHour &&
        this.lastDailyDistributeDate !== dateKey
      ) {
        this.lastDailyDistributeDate = dateKey;
        await this.distributeKudosNow().catch(() => {});
      }
    }
  }

  private addLog(level: WorldLogEntry['level'], message: string): void {
    this.logs.unshift({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level,
      message,
    });
    if (this.logs.length > 60) {
      this.logs.length = 60;
    }
  }

  private errMsg(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
  }
}
