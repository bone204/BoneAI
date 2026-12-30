import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  SimapXidachRound,
  XidachAdvice,
  XidachHandEval,
  XidachHandKind,
  XidachOpponentInsight,
  XidachRoleStats,
  XidachStats,
  XidachStrategy,
} from './xidach.types';

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['S', 'H', 'D', 'C'];
const FULL_DECK = SUITS.flatMap((s) => RANKS.map((r) => `${r}${s}`));

function cardRank(card: string): string {
  return card.slice(0, -1);
}

function cardBaseValue(card: string): number {
  const r = cardRank(card);
  if (r === 'A') return 1;
  if (r === 'J' || r === 'Q' || r === 'K') return 10;
  return Number(r) || 0;
}

/**
 * Exact replica of Simap's Xì Dách hand evaluation (module 230607):
 * - 2 cards: A+A = xi_bang (21, 2x), A+10/J/Q/K = xi_dach (21, 2x)
 * - 2-3 cards: each Ace can be 1, 10, or 11 (best total <= 21)
 * - 4-5 cards: every Ace counts as 1 only
 * - > 21 = quac
 * - 5 cards <= 21 = ngu_linh (2x)
 * - canDraw: < 5 cards && <= 21 && not xi_bang/xi_dach
 * - canStand: total >= 16 || !canDraw
 */
export function evaluateXidachHand(cards: string[]): XidachHandEval {
  const hardSum = cards.reduce((sum, c) => sum + cardBaseValue(c), 0);

  let kind: XidachHandKind = 'points';
  let total = hardSum;

  if (cards.length === 2) {
    const aceCount = cards.filter((c) => cardRank(c) === 'A').length;
    if (aceCount === 2) {
      kind = 'xi_bang';
      total = 21;
    } else if (aceCount === 1 && cards.some((c) => cardBaseValue(c) === 10)) {
      kind = 'xi_dach';
      total = 21;
    }
  }

  if (kind === 'points') {
    if (cards.length <= 3) {
      let totals = [hardSum];
      for (const c of cards) {
        if (cardRank(c) === 'A') {
          totals = totals.flatMap((v) => [v, v + 9, v + 10]);
        }
      }
      const valid = totals.filter((v) => v <= 21);
      total = valid.length > 0 ? Math.max(hardSum, ...valid) : hardSum;
    }

    if (total > 21) {
      kind = 'quac';
    } else if (cards.length === 5) {
      kind = 'ngu_linh';
    }
  }

  const canDraw =
    cards.length < 5 &&
    total <= 21 &&
    kind !== 'xi_bang' &&
    kind !== 'xi_dach';
  const canStand = total >= 16 || !canDraw;
  const isSoft = cards.length <= 3 && total > hardSum;

  return {
    kind,
    total,
    canDraw,
    canStand,
    isSoft,
  };
}

export function formatHandKindLabel(evalResult: XidachHandEval): string {
  switch (evalResult.kind) {
    case 'xi_bang':
      return 'Xì Bàng (×2)';
    case 'xi_dach':
      return 'Xì Dách (×2)';
    case 'ngu_linh':
      return `Ngũ Linh ${evalResult.total}đ (×2)`;
    case 'quac':
      return `Quắc (${evalResult.total}đ)`;
    default:
      return `${evalResult.total} điểm${evalResult.isSoft ? ' (mềm)' : ''}`;
  }
}

/**
 * Hand outcome distribution buckets for exact EV computation in Simap Xì Dách:
 * - quac: busted (> 21)
 * - p16..p21: normal points 16..21 (1x)
 * - special: Xì Bàng / Xì Dách / Ngũ Linh (2x)
 */
interface HandDistribution {
  quac: number;
  p16: number;
  p17: number;
  p18: number;
  p19: number;
  p20: number;
  p21: number;
  special: number;
}

function normalizeDist(d: HandDistribution): HandDistribution {
  const sum =
    d.quac + d.p16 + d.p17 + d.p18 + d.p19 + d.p20 + d.p21 + d.special;
  if (sum <= 0) {
    return {
      quac: 0.28,
      p16: 0.08,
      p17: 0.14,
      p18: 0.16,
      p19: 0.14,
      p20: 0.11,
      p21: 0.04,
      special: 0.05,
    };
  }
  return {
    quac: d.quac / sum,
    p16: d.p16 / sum,
    p17: d.p17 / sum,
    p18: d.p18 / sum,
    p19: d.p19 / sum,
    p20: d.p20 / sum,
    p21: d.p21 / sum,
    special: d.special / sum,
  };
}

/**
 * Exact Simap Xì Dách payout for our hand `me` vs opponent distribution `opp` (in units of 1× bet):
 * - Bust vs Bust = 0 (TIE!)
 * - Valid vs Bust = +1 (or +2 if our hand is Xì Bàng / Xì Dách / Ngũ Linh)
 * - Bust vs Valid = -1 (or -2 if opponent has Xì Bàng / Xì Dách / Ngũ Linh)
 * - Special (2x) vs Normal points = +2; Normal vs Special = -2; Special vs Special ≈ 0 (approx tie)
 * - Points vs Points: higher wins +1, lower loses -1, equal = 0
 */
function expectedPayoutVsDist(me: XidachHandEval, opp: HandDistribution): number {
  const isSpecial =
    me.kind === 'xi_bang' || me.kind === 'xi_dach' || me.kind === 'ngu_linh';

  if (me.kind === 'quac') {
    // Bust vs Bust = 0! Bust vs normal = -1, Bust vs special = -2
    const oppNormal =
      opp.p16 + opp.p17 + opp.p18 + opp.p19 + opp.p20 + opp.p21;
    return -1 * oppNormal - 2 * opp.special;
  }

  if (isSpecial) {
    // Special beats bust (+2) and all normal points (+2); roughly ties other specials (0)
    const oppNonSpecial =
      opp.quac + opp.p16 + opp.p17 + opp.p18 + opp.p19 + opp.p20 + opp.p21;
    return 2 * oppNonSpecial;
  }

  // Normal points (16..21, or <16 when evaluating intermediate state)
  const pts = me.total;
  const oppBuckets: Array<[number, number]> = [
    [16, opp.p16],
    [17, opp.p17],
    [18, opp.p18],
    [19, opp.p19],
    [20, opp.p20],
    [21, opp.p21],
  ];

  let ev = 1 * opp.quac - 2 * opp.special;
  for (const [oppPts, prob] of oppBuckets) {
    if (pts > oppPts) ev += prob;
    else if (pts < oppPts) ev -= prob;
  }
  return ev;
}

// Empirically grounded Vietnamese Xì Dách priors
const PRIOR_BANKER: HandDistribution = {
  quac: 0.28,
  p16: 0.09,
  p17: 0.16,
  p18: 0.16,
  p19: 0.13,
  p20: 0.1,
  p21: 0.03,
  special: 0.05,
};

const PRIOR_PLAYER_BY_CARDS: Record<number, HandDistribution> = {
  2: {
    quac: 0.0,
    p16: 0.12,
    p17: 0.18,
    p18: 0.22,
    p19: 0.21,
    p20: 0.19,
    p21: 0.0,
    special: 0.08, // Xì Dách + Xì Bàng
  },
  3: {
    quac: 0.29,
    p16: 0.11,
    p17: 0.15,
    p18: 0.15,
    p19: 0.13,
    p20: 0.1,
    p21: 0.07,
    special: 0.0,
  },
  4: {
    quac: 0.52,
    p16: 0.09,
    p17: 0.11,
    p18: 0.1,
    p19: 0.08,
    p20: 0.06,
    p21: 0.04,
    special: 0.0,
  },
  5: {
    quac: 0.64,
    p16: 0.0,
    p17: 0.0,
    p18: 0.0,
    p19: 0.0,
    p20: 0.0,
    p21: 0.0,
    special: 0.36, // Ngũ Linh (2x)!
  },
};

interface OutcomeBucketCounts {
  rounds: number;
  quac: number;
  p16: number;
  p17: number;
  p18: number;
  p19: number;
  p20: number;
  p21: number;
  special: number;
  totalCards: number;
  validScoreSum: number;
  validRounds: number;
}

interface MemberXidachProfile {
  name: string;
  asBanker: OutcomeBucketCounts;
  asPlayer: OutcomeBucketCounts;
  asPlayerByCards: Record<string, OutcomeBucketCounts>;
  lastSeenAt: string;
}

function emptyBuckets(): OutcomeBucketCounts {
  return {
    rounds: 0,
    quac: 0,
    p16: 0,
    p17: 0,
    p18: 0,
    p19: 0,
    p20: 0,
    p21: 0,
    special: 0,
    totalCards: 0,
    validScoreSum: 0,
    validRounds: 0,
  };
}

function emptyRoleStats(): XidachRoleStats {
  return { wins: 0, losses: 0, ties: 0, roundsPlayed: 0, netCookies: 0 };
}

function recordHandIntoBuckets(
  buckets: OutcomeBucketCounts,
  cards: string[],
): void {
  if (!cards || cards.length < 2) return;
  const ev = evaluateXidachHand(cards);
  buckets.rounds++;
  buckets.totalCards += cards.length;

  if (ev.kind === 'quac') {
    buckets.quac++;
  } else if (
    ev.kind === 'xi_bang' ||
    ev.kind === 'xi_dach' ||
    ev.kind === 'ngu_linh'
  ) {
    buckets.special++;
    buckets.validRounds++;
    buckets.validScoreSum += 21;
  } else {
    buckets.validRounds++;
    buckets.validScoreSum += ev.total;
    if (ev.total <= 16) buckets.p16++;
    else if (ev.total === 17) buckets.p17++;
    else if (ev.total === 18) buckets.p18++;
    else if (ev.total === 19) buckets.p19++;
    else if (ev.total === 20) buckets.p20++;
    else buckets.p21++;
  }
}

function blendWithPrior(
  prior: HandDistribution,
  obs: OutcomeBucketCounts | undefined,
  priorStrength = 8,
): { dist: HandDistribution; usedData: boolean } {
  if (!obs || obs.rounds <= 0) {
    return { dist: prior, usedData: false };
  }
  const denom = priorStrength + obs.rounds;
  return {
    usedData: obs.rounds >= 2,
    dist: normalizeDist({
      quac: (prior.quac * priorStrength + obs.quac) / denom,
      p16: (prior.p16 * priorStrength + obs.p16) / denom,
      p17: (prior.p17 * priorStrength + obs.p17) / denom,
      p18: (prior.p18 * priorStrength + obs.p18) / denom,
      p19: (prior.p19 * priorStrength + obs.p19) / denom,
      p20: (prior.p20 * priorStrength + obs.p20) / denom,
      p21: (prior.p21 * priorStrength + obs.p21) / denom,
      special: (prior.special * priorStrength + obs.special) / denom,
    }),
  };
}

interface PersistedXidachHistory {
  recordedRoundIds: string[];
  observedRoundIds: string[];
  stats: XidachStats;
  profiles: Record<string, MemberXidachProfile>;
}

/**
 * Persistent Xì Dách Brain:
 * - Collects behavioral profiles from ALL finished rounds (played + spectated)
 * - Tracks separate Banker (`asBanker`) and Player (`asPlayer` + `byCardCount`) habits per colleague
 * - Computes exact Join (1v1 vs Banker) and Host (1vN bet-weighted vs all Players) EV decisions
 */
export class XidachBrain {
  private readonly filePath = path.resolve(
    process.cwd(),
    'data',
    'xidach-history.json',
  );
  private recordedIds = new Set<string>();
  private observedIds = new Set<string>();
  private profiles: Record<string, MemberXidachProfile> = {};
  private stats: XidachStats = {
    wins: 0,
    losses: 0,
    ties: 0,
    roundsPlayed: 0,
    netCookies: 0,
    xiBangCount: 0,
    xiDachCount: 0,
    nguLinhCount: 0,
    quacCount: 0,
    asPlayer: emptyRoleStats(),
    asBanker: emptyRoleStats(),
    spectatedRounds: 0,
  };

  constructor() {
    this.load();
  }

  getStats(): XidachStats {
    return {
      ...this.stats,
      asPlayer: { ...this.stats.asPlayer },
      asBanker: { ...this.stats.asBanker },
    };
  }

  hasRecordedMyRound(roundId: string): boolean {
    return this.recordedIds.has(roundId);
  }

  hasObservedRound(roundId: string): boolean {
    return this.observedIds.has(roundId);
  }

  /**
   * Collects public revealed hands from ANY finished round (played or spectated!)
   * into per-member Banker & Player profiles.
   */
  observeFinishedRound(
    round: SimapXidachRound,
    selfMemberId?: string,
  ): boolean {
    if (round.status !== 'finished') return false;
    if (this.observedIds.has(round.id)) return false;

    let anyRecorded = false;
    const nowIso = new Date().toISOString();

    // 1. Observe Banker's hand
    if (
      round.banker?.memberId &&
      round.banker.memberId !== selfMemberId &&
      Array.isArray(round.banker.cards) &&
      round.banker.cards.length >= 2
    ) {
      const prof = this.ensureProfile(
        round.banker.memberId,
        round.banker.name,
        nowIso,
      );
      recordHandIntoBuckets(prof.asBanker, round.banker.cards);
      anyRecorded = true;
    }

    // 2. Observe every Player's revealed hand (both overall and indexed by cardCount!)
    for (const p of round.players || []) {
      if (
        !p.memberId ||
        p.memberId === selfMemberId ||
        !Array.isArray(p.cards) ||
        p.cards.length < 2
      ) {
        continue;
      }
      const prof = this.ensureProfile(p.memberId, p.name, nowIso);
      recordHandIntoBuckets(prof.asPlayer, p.cards);
      const countKey = String(Math.min(5, Math.max(2, p.cards.length)));
      if (!prof.asPlayerByCards[countKey]) {
        prof.asPlayerByCards[countKey] = emptyBuckets();
      }
      recordHandIntoBuckets(prof.asPlayerByCards[countKey], p.cards);
      anyRecorded = true;
    }

    if (anyRecorded) {
      this.observedIds.add(round.id);
      if (round.you === 'spectator') {
        this.stats.spectatedRounds++;
      }
      this.save();
    }
    return anyRecorded;
  }

  recordMyFinishedRound(params: {
    roundId: string;
    role: 'banker' | 'player';
    outcome: 'win' | 'lose' | 'tie';
    netCookies: number;
    handKind?: XidachHandKind | null;
  }): boolean {
    if (this.recordedIds.has(params.roundId)) return false;
    this.recordedIds.add(params.roundId);

    this.stats.roundsPlayed++;
    this.stats.netCookies += params.netCookies;
    const roleBucket =
      params.role === 'banker' ? this.stats.asBanker : this.stats.asPlayer;
    roleBucket.roundsPlayed++;
    roleBucket.netCookies += params.netCookies;

    if (params.outcome === 'win') {
      this.stats.wins++;
      roleBucket.wins++;
    } else if (params.outcome === 'lose') {
      this.stats.losses++;
      roleBucket.losses++;
    } else {
      this.stats.ties++;
      roleBucket.ties++;
    }

    if (params.handKind === 'xi_bang') this.stats.xiBangCount++;
    else if (params.handKind === 'xi_dach') this.stats.xiDachCount++;
    else if (params.handKind === 'ngu_linh') this.stats.nguLinhCount++;
    else if (params.handKind === 'quac') this.stats.quacCount++;

    this.save();
    return true;
  }

  getOpponentInsights(): XidachOpponentInsight[] {
    return Object.entries(this.profiles)
      .map(([memberId, prof]) => {
        const b = prof.asBanker;
        const p = prof.asPlayer;
        const bankerBustPct =
          b.rounds > 0 ? Math.round((b.quac / b.rounds) * 100) : null;
        const bankerAvgCards =
          b.rounds > 0 ? Number((b.totalCards / b.rounds).toFixed(1)) : null;
        const bankerAvgScore =
          b.validRounds > 0
            ? Number((b.validScoreSum / b.validRounds).toFixed(1))
            : null;

        let bankerStyle: string | null = null;
        if (b.rounds >= 2 && bankerBustPct !== null) {
          const lowStandPct = Math.round(((b.p16 + b.p17) / b.rounds) * 100);
          if (bankerBustPct >= 35 || (bankerAvgCards ?? 0) >= 3.3) {
            bankerStyle = '🔥 Cái máu rút (hay Quắc)';
          } else if (lowStandPct >= 45 && bankerBustPct < 24) {
            bankerStyle = '🛡️ Cái dằn non (16–17)';
          } else if ((bankerAvgScore ?? 0) >= 18.6) {
            bankerStyle = '🎯 Cái rắn tay (18.5+)';
          } else {
            bankerStyle = '⚖️ Cái cân bằng';
          }
        }

        const playerBustPct =
          p.rounds > 0 ? Math.round((p.quac / p.rounds) * 100) : null;
        const playerAvgCards =
          p.rounds > 0 ? Number((p.totalCards / p.rounds).toFixed(1)) : null;
        const playerStand16Pct =
          p.rounds > 0 ? Math.round((p.p16 / p.rounds) * 100) : null;

        let playerStyle: string | null = null;
        if (p.rounds >= 2 && playerBustPct !== null) {
          const lowStandPct = Math.round(((p.p16 + p.p17) / p.rounds) * 100);
          if (playerBustPct >= 35 || (playerAvgCards ?? 0) >= 3.4) {
            playerStyle = '💥 Hay rút sâu / dễ Quắc';
          } else if (lowStandPct >= 45 && playerBustPct < 22) {
            playerStyle = '🛡️ Nhà con dằn non';
          } else {
            playerStyle = '⚖️ Chơi chuẩn';
          }
        }

        return {
          memberId,
          name: prof.name,
          bankerRounds: b.rounds,
          bankerBustPct,
          bankerAvgCards,
          bankerAvgScore,
          bankerStyle,
          playerRounds: p.rounds,
          playerBustPct,
          playerAvgCards,
          playerStand16Pct,
          playerStyle,
        };
      })
      .filter((x) => x.bankerRounds + x.playerRounds > 0)
      .sort(
        (a, b) =>
          b.bankerRounds +
          b.playerRounds -
          (a.bankerRounds + a.playerRounds),
      )
      .slice(0, 12);
  }

  /**
   * Role-aware mathematical EV & Bayesian opponent-adaptive move advisor.
   * - JOIN (`player`): computes 1v1 EV against the current Banker's Bayesian distribution
   * - HOST (`banker`): computes 1vN bet-weighted total cookie EV against EVERY player's cardCount + personal profile
   */
  adviseMove(params: {
    cards: string[];
    role: 'banker' | 'player';
    strategy: XidachStrategy;
    round?: SimapXidachRound | null;
  }): XidachAdvice {
    const { cards, role, strategy, round } = params;
    const cur = evaluateXidachHand(cards);

    if (!cur.canDraw) {
      return {
        action: 'stand',
        role,
        reason: `Bài đã hoàn tất (${formatHandKindLabel(cur)})`,
        bustProb: 0,
        improveProb: 0,
        nguLinhProb: cur.kind === 'ngu_linh' ? 1 : 0,
        evStand: 0,
        evDraw: 0,
        evUnit: role === 'banker' ? 'cookies' : 'bet',
        usedOpponentData: false,
      };
    }

    const seen = new Set(cards);
    const remaining = FULL_DECK.filter((c) => !seen.has(c));
    const denom = Math.max(1, remaining.length);

    let bustCount = 0;
    let improveCount = 0;
    let nguLinhCount = 0;

    for (const nextCard of remaining) {
      const nextEval = evaluateXidachHand([...cards, nextCard]);
      if (nextEval.kind === 'quac') {
        bustCount++;
      } else if (nextEval.kind === 'ngu_linh') {
        nguLinhCount++;
        improveCount++;
      } else if (nextEval.total > cur.total) {
        improveCount++;
      }
    }

    const bustProb = bustCount / denom;
    const improveProb = improveCount / denom;
    const nguLinhProb = nguLinhCount / denom;

    // Build opponent distribution(s) & evaluate exact EV(stand) vs EV(draw-1)
    let usedOpponentData = false;
    let evStand = 0;
    let evDraw = 0;
    let contextTag = '';
    const evUnit: 'bet' | 'cookies' = role === 'banker' ? 'cookies' : 'bet';

    if (role === 'banker' && round && round.players.length > 0) {
      // HOST MODE: sum bet_i * EV(hand vs player_i's cardCount distribution blended with personal data)
      const playerModels = round.players.map((p) => {
        const countKey = String(Math.min(5, Math.max(2, p.cardCount || 2)));
        const prior =
          PRIOR_PLAYER_BY_CARDS[Number(countKey)] || PRIOR_PLAYER_BY_CARDS[2];
        const prof = this.profiles[p.memberId];
        const cardObs = prof?.asPlayerByCards?.[countKey];
        const blended = blendWithPrior(prior, cardObs, 6);
        if (blended.usedData) usedOpponentData = true;
        return {
          name: p.name,
          bet: typeof p.bet === 'number' && p.bet > 0 ? p.bet : round.minBet || 1,
          cardCount: p.cardCount,
          dist: blended.dist,
        };
      });

      const evalTable = (hand: XidachHandEval): number =>
        playerModels.reduce(
          (sum, pm) => sum + pm.bet * expectedPayoutVsDist(hand, pm.dist),
          0,
        );

      evStand = evalTable(cur);
      let drawSum = 0;
      for (const nextCard of remaining) {
        const nextHand = evaluateXidachHand([...cards, nextCard]);
        drawSum += evalTable(nextHand);
      }
      evDraw = drawSum / denom;

      const avgBust =
        playerModels.reduce((s, pm) => s + pm.dist.quac * pm.bet, 0) /
        Math.max(
          1,
          playerModels.reduce((s, pm) => s + pm.bet, 0),
        );
      contextTag = `Bàn ${playerModels.length} tụ (tỷ lệ Quắc ước tính ${Math.round(avgBust * 100)}%${usedOpponentData ? ', có data đối thủ' : ''})`;
    } else {
      // JOIN MODE (Player 1v1 vs Banker): blend prior with THIS banker's collected `asBanker` profile!
      const bankerId = round?.banker?.memberId || '';
      const bankerName = round?.banker?.name || 'Nhà cái';
      const bankerProf = bankerId ? this.profiles[bankerId] : undefined;
      const blended = blendWithPrior(PRIOR_BANKER, bankerProf?.asBanker, 7);
      usedOpponentData = blended.usedData;

      evStand = expectedPayoutVsDist(cur, blended.dist);
      let drawSum = 0;
      for (const nextCard of remaining) {
        const nextHand = evaluateXidachHand([...cards, nextCard]);
        // If still < 16 after 1 draw (and < 5 cards), approximate 1 more draw so EV isn't under-valued
        drawSum += expectedPayoutVsDist(nextHand, blended.dist);
      }
      evDraw = drawSum / denom;

      contextTag = usedOpponentData
        ? `Data Cái ${bankerName} (${bankerProf!.asBanker.rounds} ván, Quắc ${Math.round(blended.dist.quac * 100)}%)`
        : `Nhà cái ${bankerName} (Quắc chuẩn ~${Math.round(blended.dist.quac * 100)}%)`;
    }

    evStand = Number(evStand.toFixed(2));
    evDraw = Number(evDraw.toFixed(2));

    // Rule 1: Forced draw when total < 16 (Simap under_16 rule)
    if (!cur.canStand) {
      return {
        action: 'draw',
        role,
        reason: `Chưa đủ 16 điểm (${cur.total}đ) — bắt buộc rút`,
        bustProb,
        improveProb,
        nguLinhProb,
        evStand,
        evDraw,
        evUnit,
        usedOpponentData,
      };
    }

    // Rule 2: Never draw on 20 or 21
    if (cur.total >= 20) {
      return {
        action: 'stand',
        role,
        reason: `Điểm rất cao (${cur.total}đ) — dằn chắc thắng (${contextTag})`,
        bustProb,
        improveProb,
        nguLinhProb,
        evStand,
        evDraw,
        evUnit,
        usedOpponentData,
      };
    }

    // Rule 3: Soft 16 or 17 (0% bust risk on next draw)
    if (cur.isSoft && cur.total <= 17 && bustProb === 0) {
      if (strategy === 'safe' && cur.total >= 17) {
        return {
          action: 'stand',
          role,
          reason: `An toàn: dằn tại ${cur.total}đ mềm`,
          bustProb,
          improveProb,
          nguLinhProb,
          evStand,
          evDraw,
          evUnit,
          usedOpponentData,
        };
      }
      return {
        action: 'draw',
        role,
        reason: `Bài mềm ${cur.total}đ (0% Quắc) — rút miễn phí kéo điểm cao hơn`,
        bustProb,
        improveProb,
        nguLinhProb,
        evStand,
        evDraw,
        evUnit,
        usedOpponentData,
      };
    }

    // Rule 4: Non-EV fixed strategies
    if (strategy === 'safe') {
      return {
        action: 'stand',
        role,
        reason: `An toàn (${role === 'banker' ? 'Host' : 'Join'}): đủ ${cur.total}đ → dằn tránh Quắc (${Math.round(bustProb * 100)}%)`,
        bustProb,
        improveProb,
        nguLinhProb,
        evStand,
        evDraw,
        evUnit,
        usedOpponentData,
      };
    }

    if (strategy === 'balanced') {
      if (cur.total === 16) {
        return {
          action: 'draw',
          role,
          reason: `Cân bằng: 16đ còn non → rút thêm (${Math.round(improveProb * 100)}% lên điểm)`,
          bustProb,
          improveProb,
          nguLinhProb,
          evStand,
          evDraw,
          evUnit,
          usedOpponentData,
        };
      }
      return {
        action: 'stand',
        role,
        reason: `Cân bằng: đạt ${cur.total}đ → dằn chuẩn`,
        bustProb,
        improveProb,
        nguLinhProb,
        evStand,
        evDraw,
        evUnit,
        usedOpponentData,
      };
    }

    if (strategy === 'ngu_linh_hunter') {
      if (cards.length === 4 && cur.total <= 17 && nguLinhProb >= 0.3) {
        return {
          action: 'draw',
          role,
          reason: `Săn Ngũ Linh ×2! 4 lá ${cur.total}đ có ${Math.round(nguLinhProb * 100)}% ăn ×2`,
          bustProb,
          improveProb,
          nguLinhProb,
          evStand,
          evDraw,
          evUnit,
          usedOpponentData,
        };
      }
      if (cur.total === 16) {
        return {
          action: 'draw',
          role,
          reason: `Săn Ngũ Linh: rút tiếp tại 16đ (${cards.length} lá)`,
          bustProb,
          improveProb,
          nguLinhProb,
          evStand,
          evDraw,
          evUnit,
          usedOpponentData,
        };
      }
      return {
        action: 'stand',
        role,
        reason: `Đã đạt ${cur.total}đ — dằn giữ điểm`,
        bustProb,
        improveProb,
        nguLinhProb,
        evStand,
        evDraw,
        evUnit,
        usedOpponentData,
      };
    }

    // Rule 5: OPTIMAL EV + BAYESIAN DATA STRATEGY (Different math for JOIN vs HOST!)
    const unitLabel = evUnit === 'cookies' ? '🍪' : '×cược';
    if (evDraw > evStand) {
      return {
        action: 'draw',
        role,
        reason: `${role === 'banker' ? '👑 Host' : '🃏 Join'} EV Rút (${evDraw >= 0 ? '+' : ''}${evDraw} ${unitLabel}) > Dằn (${evStand >= 0 ? '+' : ''}${evStand} ${unitLabel}) · ${contextTag}`,
        bustProb,
        improveProb,
        nguLinhProb,
        evStand,
        evDraw,
        evUnit,
        usedOpponentData,
      };
    }

    return {
      action: 'stand',
      role,
      reason: `${role === 'banker' ? '👑 Host' : '🃏 Join'} EV Dằn (${evStand >= 0 ? '+' : ''}${evStand} ${unitLabel}) ≥ Rút (${evDraw >= 0 ? '+' : ''}${evDraw} ${unitLabel}) · ${contextTag}`,
      bustProb,
      improveProb,
      nguLinhProb,
      evStand,
      evDraw,
      evUnit,
      usedOpponentData,
    };
  }

  private ensureProfile(
    memberId: string,
    name: string,
    nowIso: string,
  ): MemberXidachProfile {
    if (!this.profiles[memberId]) {
      this.profiles[memberId] = {
        name: name || memberId,
        asBanker: emptyBuckets(),
        asPlayer: emptyBuckets(),
        asPlayerByCards: {},
        lastSeenAt: nowIso,
      };
    } else {
      if (name) this.profiles[memberId].name = name;
      this.profiles[memberId].lastSeenAt = nowIso;
    }
    return this.profiles[memberId];
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedXidachHistory>;
      if (Array.isArray(parsed.recordedRoundIds)) {
        this.recordedIds = new Set(parsed.recordedRoundIds.slice(-600));
      }
      if (Array.isArray(parsed.observedRoundIds)) {
        this.observedIds = new Set(parsed.observedRoundIds.slice(-1000));
      }
      if (parsed.stats && typeof parsed.stats === 'object') {
        this.stats = {
          ...this.stats,
          ...parsed.stats,
          asPlayer: {
            ...emptyRoleStats(),
            ...(parsed.stats.asPlayer || {}),
          },
          asBanker: {
            ...emptyRoleStats(),
            ...(parsed.stats.asBanker || {}),
          },
          spectatedRounds: parsed.stats.spectatedRounds ?? 0,
        };
      }
      if (parsed.profiles && typeof parsed.profiles === 'object') {
        this.profiles = parsed.profiles;
      }
    } catch {
      // ignore corrupted history
    }
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const payload: PersistedXidachHistory = {
        recordedRoundIds: Array.from(this.recordedIds).slice(-600),
        observedRoundIds: Array.from(this.observedIds).slice(-1000),
        stats: this.stats,
        profiles: this.profiles,
      };
      fs.writeFileSync(this.filePath, JSON.stringify(payload, null, 2), 'utf8');
    } catch {
      // ignore disk write error
    }
  }
}
