import * as fs from 'node:fs';
import * as path from 'node:path';
import { Logger } from '@nestjs/common';
import { OpponentInsight, RpsMove } from './battle.types';

const MOVES: RpsMove[] = ['attack', 'guard', 'special'];
const MOVE_INDEX: Record<RpsMove, number> = {
  attack: 0, // Rock / Búa
  guard: 1, // Paper / Bao
  special: 2, // Scissors / Kéo
};

// Rotation helpers: +1 beats current move (Rock->Paper->Scissors->Rock)
function rotateMove(move: RpsMove, steps: number): RpsMove {
  const idx = (MOVE_INDEX[move] + ((steps % 3) + 3)) % 3;
  return MOVES[idx];
}

function counterOf(move: RpsMove): RpsMove {
  return rotateMove(move, 1);
}

// Result from OPPONENT's perspective: +1 opp won, -1 opp lost, 0 draw
function oppOutcome(myMove: RpsMove, oppMove: RpsMove): -1 | 0 | 1 {
  const diff = (MOVE_INDEX[oppMove] - MOVE_INDEX[myMove] + 3) % 3;
  if (diff === 1) return 1;
  if (diff === 2) return -1;
  return 0;
}

// Shift from previous move to next move: 0 = stay, 1 = +1 (beat prev), 2 = -1 (lose to prev)
function moveShift(prev: RpsMove, next: RpsMove): 0 | 1 | 2 {
  return ((MOVE_INDEX[next] - MOVE_INDEX[prev] + 3) % 3) as 0 | 1 | 2;
}

const MOVE_LABEL: Record<RpsMove, string> = {
  attack: '✊ Búa',
  guard: '✋ Bao',
  special: '✌️ Kéo',
};

export interface RecordedRound {
  key: string; // `${battleId}:${roundNo}`
  roundNo: number;
  myMove: RpsMove;
  oppMove: RpsMove;
  spectated?: boolean;
  at: number;
}

interface OpponentProfile {
  memberId: string;
  name: string;
  rounds: RecordedRound[];
  updatedAt: number;
}

export interface RecordedMatchResult {
  battleId: string;
  opponentId: string;
  opponentName: string;
  outcome: 'win' | 'lose' | 'draw';
  stake: number;
  netCookies: number;
  endedAt: string;
}

interface PersistedRpsDb {
  version: 1;
  opponents: Record<string, OpponentProfile>;
  matches?: Record<string, RecordedMatchResult>;
}

type ProbDist = [number, number, number]; // [attack, guard, special]

interface PredictorOutput {
  id: string;
  label: string;
  /** Predicted probability distribution of OPPONENT's next move */
  dist: ProbDist;
  confidence: number; // 0..1
}

export interface BrainDecision {
  move: RpsMove;
  reason: string;
  predictedOpp: RpsMove;
  confidence: number;
}

function normalizeDist(d: ProbDist): ProbDist {
  const sum = d[0] + d[1] + d[2];
  if (sum <= 1e-9) return [1 / 3, 1 / 3, 1 / 3];
  return [d[0] / sum, d[1] / sum, d[2] / sum];
}

function argmaxMove(d: ProbDist): { move: RpsMove; prob: number } {
  let best = 0;
  if (d[1] > d[best]) best = 1;
  if (d[2] > d[best]) best = 2;
  return { move: MOVES[best], prob: d[best] };
}

/**
 * Expected utility of playing `myMove` against opponent distribution `oppDist`:
 * E[score] = P(opp loses to myMove) - P(opp beats myMove)
 */
function expectedValue(myMove: RpsMove, oppDist: ProbDist): number {
  const winAgainst = rotateMove(myMove, 2); // myMove beats rotate(-1)
  const loseAgainst = rotateMove(myMove, 1); // rotate(+1) beats myMove
  return oppDist[MOVE_INDEX[winAgainst]] - oppDist[MOVE_INDEX[loseAgainst]];
}

/**
 * Best response move maximizing EV against `oppDist`.
 */
function bestResponse(oppDist: ProbDist): { move: RpsMove; ev: number } {
  let bestMove: RpsMove = 'guard';
  let bestEv = -Infinity;
  for (const m of MOVES) {
    const ev = expectedValue(m, oppDist);
    if (ev > bestEv) {
      bestEv = ev;
      bestMove = m;
    }
  }
  return { move: bestMove, ev: bestEv };
}

export class RpsBrain {
  private readonly logger = new Logger(RpsBrain.name);
  private readonly dbPath = path.resolve(process.cwd(), 'data', 'rps-history.json');
  private db: PersistedRpsDb;

  constructor() {
    this.db = this.loadDb();
  }

  private loadDb(): PersistedRpsDb {
    try {
      if (fs.existsSync(this.dbPath)) {
        const raw = fs.readFileSync(this.dbPath, 'utf8');
        const parsed = JSON.parse(raw) as PersistedRpsDb;
        if (parsed && typeof parsed.opponents === 'object') {
          if (!parsed.matches || typeof parsed.matches !== 'object') {
            parsed.matches = {};
          }
          return parsed;
        }
      }
    } catch (err) {
      this.logger.warn(`Could not load rps-history.json: ${String(err)}`);
    }
    return { version: 1, opponents: {}, matches: {} };
  }

  hasMatchResult(battleId: string): boolean {
    return Boolean(this.db.matches?.[battleId]);
  }

  recordMatchResult(entry: RecordedMatchResult): boolean {
    if (!this.db.matches) this.db.matches = {};
    if (this.db.matches[entry.battleId]) return false;
    this.db.matches[entry.battleId] = entry;
    this.saveDb();
    return true;
  }

  getMatchStats(): {
    wins: number;
    losses: number;
    draws: number;
    matchesPlayed: number;
    netCookies: number;
  } {
    let wins = 0;
    let losses = 0;
    let draws = 0;
    let netCookies = 0;
    for (const m of Object.values(this.db.matches || {})) {
      if (m.outcome === 'win') wins++;
      else if (m.outcome === 'lose') losses++;
      else draws++;
      netCookies += m.netCookies || 0;
    }
    return {
      wins,
      losses,
      draws,
      matchesPlayed: wins + losses + draws,
      netCookies,
    };
  }

  getUnrecordedPlayedBattleIds(): string[] {
    const ids = new Set<string>();
    for (const opp of Object.values(this.db.opponents)) {
      for (const r of opp.rounds) {
        if (r.spectated) continue;
        const battleId = r.key.split(':')[0];
        if (battleId && !this.hasMatchResult(battleId)) {
          ids.add(battleId);
        }
      }
    }
    return Array.from(ids);
  }

  private saveDb(): void {
    try {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
      fs.writeFileSync(this.dbPath, JSON.stringify(this.db, null, 2), 'utf8');
    } catch (err) {
      this.logger.warn(`Could not save rps-history.json: ${String(err)}`);
    }
  }

  getOpponentInsights(): OpponentInsight[] {
    return Object.values(this.db.opponents)
      .filter((o) => o.rounds.length > 0)
      .map((o) => {
        const total = o.rounds.length;
        let attack = 0;
        let guard = 0;
        let special = 0;
        let repeats = 0;
        let transitions = 0;
        let ourRoundWins = 0;
        let ourRoundLosses = 0;

        for (let i = 0; i < o.rounds.length; i++) {
          const r = o.rounds[i];
          if (r.oppMove === 'attack') attack++;
          else if (r.oppMove === 'guard') guard++;
          else if (r.oppMove === 'special') special++;

          if (!r.spectated) {
            const res = oppOutcome(r.myMove, r.oppMove);
            if (res === -1) ourRoundWins++;
            else if (res === 1) ourRoundLosses++;
          }

          if (i > 0) {
            const prev = o.rounds[i - 1];
            const prevMatch = prev.key.split(':')[0];
            const curMatch = r.key.split(':')[0];
            if (prevMatch === curMatch) {
              transitions++;
              if (prev.oppMove === r.oppMove) repeats++;
            }
          }
        }

        return {
          memberId: o.memberId,
          name: o.name,
          roundsSeen: total,
          attackPct: Math.round((attack / total) * 100),
          guardPct: Math.round((guard / total) * 100),
          specialPct: Math.round((special / total) * 100),
          repeatPct:
            transitions > 0 ? Math.round((repeats / transitions) * 100) : 0,
          ourRoundWins,
          ourRoundLosses,
        };
      })
      .sort((a, b) => b.roundsSeen - a.roundsSeen)
      .slice(0, 10);
  }

  recordRound(
    opponentId: string,
    opponentName: string,
    battleId: string,
    roundNo: number,
    myMove: RpsMove | null,
    oppMove: RpsMove | null,
    spectated = false,
  ): void {
    if (!opponentId || !myMove || !oppMove) return;
    const key = `${battleId}:${roundNo}`;

    let profile = this.db.opponents[opponentId];
    if (!profile) {
      profile = {
        memberId: opponentId,
        name: opponentName || opponentId,
        rounds: [],
        updatedAt: Date.now(),
      };
      this.db.opponents[opponentId] = profile;
    }

    if (opponentName) profile.name = opponentName;
    if (profile.rounds.some((r) => r.key === key)) return;

    profile.rounds.push({
      key,
      roundNo,
      myMove,
      oppMove,
      ...(spectated ? { spectated: true } : {}),
      at: Date.now(),
    });
    // Keep up to 300 most recent rounds per opponent
    if (profile.rounds.length > 300) {
      profile.rounds = profile.rounds.slice(-300);
    }
    profile.updatedAt = Date.now();
    this.saveDb();
  }

  /**
   * Computes the next optimal move using an Iocaine-Powder-inspired
   * multi-predictor meta-ensemble trained on:
   * - All past matches vs this specific opponent (persisted)
   * - All resolved rounds in the current match
   */
  decide(params: {
    opponentId: string;
    opponentName: string;
    currentRoundNo: number;
    currentMatchRounds: Array<{
      roundNo: number;
      myMove: RpsMove | null;
      oppMove: RpsMove | null;
    }>;
  }): BrainDecision {
    const profile = this.db.opponents[params.opponentId];
    const historical: Array<{ roundNo: number; myMove: RpsMove; oppMove: RpsMove }> =
      profile ? profile.rounds.map((r) => ({ roundNo: r.roundNo, myMove: r.myMove, oppMove: r.oppMove })) : [];

    // Merge current match rounds not yet in history (avoid duplicates by checking tail)
    const validCurrent = params.currentMatchRounds.filter(
      (r): r is { roundNo: number; myMove: RpsMove; oppMove: RpsMove } =>
        Boolean(r.myMove && r.oppMove),
    );

    // Combine timeline (historical already includes recorded current rounds if synced; deduplicate conservatively)
    const timeline = [...historical];
    if (validCurrent.length > 0) {
      const tailLen = Math.min(validCurrent.length, timeline.length);
      const alreadySynced =
        tailLen === validCurrent.length &&
        validCurrent.every((c, idx) => {
          const t = timeline[timeline.length - validCurrent.length + idx];
          return t && t.roundNo === c.roundNo && t.myMove === c.myMove && t.oppMove === c.oppMove;
        });
      if (!alreadySynced) {
        timeline.push(...validCurrent);
      }
    }

    // --- SPECIAL CASE: ROUND 1 OF A MATCH (Opening Psychology) ---
    if (params.currentRoundNo === 1 || validCurrent.length === 0) {
      return this.decideOpening(params.opponentName, timeline);
    }

    // --- MULTI-PREDICTOR + IOCAINES META-EVALUATION (P0 / P1 / P2) ---
    // Backtest every (predictor, metaRotation) pair across recent timeline with exponential decay
    const predictorFns: Array<{
      id: string;
      label: string;
      fn: (hist: Array<{ roundNo: number; myMove: RpsMove; oppMove: RpsMove }>) => PredictorOutput | null;
    }> = [
      { id: 'seq', label: 'Khớp chuỗi pattern', fn: (h) => this.predictSequenceMatch(h) },
      { id: 'outcome', label: 'Tâm lý Thắng/Thua', fn: (h) => this.predictOutcomeShift(h) },
      { id: 'freq', label: 'Thói quen gần đây', fn: (h) => this.predictDecayedFreq(h) },
      { id: 'streak', label: 'Học chuỗi lặp', fn: (h) => this.predictLearnedStreak(h) },
      { id: 'mind2', label: 'Đọc bài tầng 2', fn: (h) => this.predictSecondOrder(h) },
    ];

    const decay = 0.82;
    const evalStart = Math.max(1, timeline.length - 30);

    interface Candidate {
      predictorId: string;
      label: string;
      metaLevel: 0 | 1 | 2;
      score: number;
      move: RpsMove;
      predictedOpp: RpsMove;
      confidence: number;
    }

    const candidates: Candidate[] = [];

    for (const p of predictorFns) {
      const currentPred = p.fn(timeline);
      if (!currentPred) continue;

      const baseResp = bestResponse(currentPred.dist);
      const { move: predOppMove, prob: predOppProb } = argmaxMove(currentPred.dist);

      // Score P0 (play baseResp), P1 (rotate +1), P2 (rotate +2) over recent history
      const metaScores: [number, number, number] = [0, 0, 0];
      let weightSum = 0;

      for (let i = evalStart; i < timeline.length; i++) {
        const subHist = timeline.slice(0, i);
        const out = p.fn(subHist);
        if (!out) continue;

        const w = Math.pow(decay, timeline.length - 1 - i);
        weightSum += w;

        const stepBase = bestResponse(out.dist).move;
        const actualOpp = timeline[i].oppMove;

        for (let m = 0; m < 3; m++) {
          const played = rotateMove(stepBase, m);
          // From OUR perspective: -oppOutcome(played, actualOpp) -> +1 win, -1 lose, 0 draw
          const result = -oppOutcome(played, actualOpp);
          metaScores[m] += w * result;
        }
      }

      // Small prior favoring P0 (direct psychological read) when history is short
      const priorScale = weightSum < 3 ? 0.35 : 0.12;
      const p0Bonus = p.id === 'outcome' || p.id === 'streak' ? 0.12 : 0.05;

      for (const metaLevel of [0, 1, 2] as const) {
        const normScore =
          weightSum > 0 ? metaScores[metaLevel] / weightSum : 0;
        const prior = metaLevel === 0 ? priorScale + p0Bonus : 0;
        const finalScore = normScore + prior + currentPred.confidence * 0.25;

        const finalMove = rotateMove(baseResp.move, metaLevel);
        candidates.push({
          predictorId: p.id,
          label: p.label,
          metaLevel,
          score: finalScore,
          move: finalMove,
          predictedOpp: rotateMove(predOppMove, metaLevel),
          confidence: Math.min(0.95, Math.max(0.35, predOppProb)),
        });
      }
    }

    // Check if we lost the last 2 rounds in a row -> anti-exploit pattern break!
    const recentTwoLosses =
      validCurrent.length >= 2 &&
      oppOutcome(
        validCurrent[validCurrent.length - 1].myMove,
        validCurrent[validCurrent.length - 1].oppMove,
      ) === 1 &&
      oppOutcome(
        validCurrent[validCurrent.length - 2].myMove,
        validCurrent[validCurrent.length - 2].oppMove,
      ) === 1;

    candidates.sort((a, b) => b.score - a.score);

    if (candidates.length === 0) {
      const rand = MOVES[Math.floor(Math.random() * 3)];
      return {
        move: rand,
        predictedOpp: rotateMove(rand, 2),
        confidence: 0.33,
        reason: 'Chưa đủ dữ liệu → giữ thế cân bằng ngẫu nhiên',
      };
    }

    // If opponent beat us twice straight, prefer a non-P0 meta shift or softmax-sample top 2 to break their read!
    if (recentTwoLosses) {
      const metaShift = candidates.find((c) => c.metaLevel > 0 && c.score > -0.1);
      if (metaShift) {
        return {
          move: metaShift.move,
          predictedOpp: metaShift.predictedOpp,
          confidence: metaShift.confidence,
          reason: `Vừa thua 2 vòng → đổi nhịp phá bài (Meta P${metaShift.metaLevel} · ${metaShift.label}) → chọn ${MOVE_LABEL[metaShift.move]}`,
        };
      }
      const rand = MOVES[Math.floor(Math.random() * 3)];
      return {
        move: rand,
        predictedOpp: rotateMove(rand, 2),
        confidence: 0.4,
        reason: `Vừa thua 2 vòng → phá nhịp ngẫu nhiên chống bị đọc bài → chọn ${MOVE_LABEL[rand]}`,
      };
    }

    // Softmax over top-3 candidates with low temperature when top two are close
    // (prevents bot from becoming 100% deterministic and exploitable!)
    const top = candidates.slice(0, 3);
    const chosen =
      top.length >= 2 && top[0].score - top[1].score < 0.08 && Math.random() < 0.3
        ? top[1]
        : top[0];

    const metaTag = chosen.metaLevel === 0 ? '' : ` · Meta P${chosen.metaLevel}`;
    const confPct = Math.round(chosen.confidence * 100);
    const memNote =
      timeline.length > validCurrent.length
        ? ` (nhớ ${timeline.length} vòng với ${params.opponentName})`
        : '';

    return {
      move: chosen.move,
      predictedOpp: chosen.predictedOpp,
      confidence: chosen.confidence,
      reason: `${chosen.label}${metaTag}${memNote}: đoán họ ra ${MOVE_LABEL[chosen.predictedOpp]} (~${confPct}%) → chọn ${MOVE_LABEL[chosen.move]}`,
    };
  }

  private decideOpening(
    opponentName: string,
    timeline: Array<{ roundNo: number; myMove: RpsMove; oppMove: RpsMove }>,
  ): BrainDecision {
    const openings = timeline.filter((r) => r.roundNo === 1);
    // Psychological prior for human Round-1 opening: Rock ~40%, Scissors ~32%, Paper ~28%
    const counts: ProbDist = [1.2, 0.85, 0.95];

    openings.forEach((r, idx) => {
      const recency = Math.pow(0.88, openings.length - 1 - idx);
      counts[MOVE_INDEX[r.oppMove]] += 1.4 * recency;
    });

    const dist = normalizeDist(counts);
    const { move: likelyOpp, prob } = argmaxMove(dist);

    // Sample slightly around best response if we have almost no history,
    // or exploit firmly once we've seen this opponent's Round 1 habit >= 3 times
    if (openings.length >= 2 && prob >= 0.44) {
      const move = counterOf(likelyOpp);
      return {
        move,
        predictedOpp: likelyOpp,
        confidence: prob,
        reason: `Vòng 1 (nhớ ${openings.length} lần mở màn của ${opponentName}): hay ra ${MOVE_LABEL[likelyOpp]} (${Math.round(prob * 100)}%) → chặn bằng ${MOVE_LABEL[move]}`,
      };
    }

    // Controlled probabilistic opening favoring Paper (beats Rock bias) while staying unpredictable
    const r = Math.random();
    const move: RpsMove = r < 0.46 ? 'guard' : r < 0.76 ? 'special' : 'attack';
    return {
      move,
      predictedOpp: rotateMove(move, 2),
      confidence: 0.45,
      reason: `Vòng 1 mở màn thông minh (người chơi hay ưu tiên Búa/Kéo) → chọn ${MOVE_LABEL[move]}`,
    };
  }

  /** Predictor 1: Longest suffix sequence match (up to length 4) on (myMove, oppMove) pairs */
  private predictSequenceMatch(
    hist: Array<{ myMove: RpsMove; oppMove: RpsMove }>,
  ): PredictorOutput | null {
    if (hist.length < 3) return null;
    const maxLen = Math.min(4, hist.length - 1);
    const scores: ProbDist = [0, 0, 0];
    let matchedLen = 0;

    for (let len = maxLen; len >= 1; len--) {
      for (let i = hist.length - 1 - len; i >= 0; i--) {
        let same = true;
        for (let k = 0; k < len; k++) {
          const a = hist[i + k];
          const b = hist[hist.length - len + k];
          if (a.oppMove !== b.oppMove || (len >= 2 && a.myMove !== b.myMove)) {
            same = false;
            break;
          }
        }
        if (same) {
          const nextOpp = hist[i + len].oppMove;
          const recency = Math.pow(0.92, hist.length - 1 - (i + len));
          scores[MOVE_INDEX[nextOpp]] += len * len * recency;
          matchedLen = Math.max(matchedLen, len);
        }
      }
      if (matchedLen >= 2) break;
    }

    const total = scores[0] + scores[1] + scores[2];
    if (total <= 0) return null;

    const dist = normalizeDist(scores);
    return {
      id: 'seq',
      label: `Khớp chuỗi ${matchedLen} vòng`,
      dist,
      confidence: Math.min(0.9, 0.45 + matchedLen * 0.15),
    };
  }

  /** Predictor 2: Bayesian Outcome-Conditioned Shift Model (Win-Stay / Lose-Shift personalized per rival) */
  private predictOutcomeShift(
    hist: Array<{ myMove: RpsMove; oppMove: RpsMove }>,
  ): PredictorOutput | null {
    if (hist.length < 1) return null;
    const last = hist[hist.length - 1];
    const lastRes = oppOutcome(last.myMove, last.oppMove);

    // Human psychology priors for shifts (0=stay, 1=+1 beats prev, 2=-1 loses to prev)
    // - After WIN: strong Win-Stay (~55% stay)
    // - After LOSS: strong Lose-Shift (~50% shift +1 to beat what beat them, ~30% shift -1, ~20% stay)
    // - After DRAW: moderate shift (~40% +1, ~35% -1, ~25% stay)
    const shiftWeights: ProbDist =
      lastRes === 1
        ? [1.65, 0.7, 0.65]
        : lastRes === -1
          ? [0.6, 1.55, 0.85]
          : [0.75, 1.2, 1.05];

    // Update with this opponent's actual observed behavior!
    for (let i = 1; i < hist.length; i++) {
      const prev = hist[i - 1];
      const cur = hist[i];
      if (oppOutcome(prev.myMove, prev.oppMove) === lastRes) {
        const s = moveShift(prev.oppMove, cur.oppMove);
        const recency = Math.pow(0.88, hist.length - 1 - i);
        shiftWeights[s] += 1.35 * recency;
      }
    }

    const shiftDist = normalizeDist(shiftWeights);
    // Map shift probabilities back to absolute opponent moves
    const moveDist: ProbDist = [0, 0, 0];
    for (const s of [0, 1, 2] as const) {
      const targetMove = rotateMove(last.oppMove, s);
      moveDist[MOVE_INDEX[targetMove]] = shiftDist[s];
    }

    const label =
      lastRes === 1
        ? 'Tâm lý sau khi họ thắng'
        : lastRes === -1
          ? 'Tâm lý sau khi họ thua'
          : 'Tâm lý sau vòng hòa';

    return {
      id: 'outcome',
      label,
      dist: moveDist,
      confidence: Math.max(...moveDist),
    };
  }

  /** Predictor 3: Exponentially decayed move frequency */
  private predictDecayedFreq(
    hist: Array<{ oppMove: RpsMove }>,
  ): PredictorOutput | null {
    if (hist.length < 2) return null;
    const counts: ProbDist = [0.4, 0.4, 0.4];
    for (let i = 0; i < hist.length; i++) {
      const w = Math.pow(0.85, hist.length - 1 - i);
      counts[MOVE_INDEX[hist[i].oppMove]] += w;
    }
    const dist = normalizeDist(counts);
    return {
      id: 'freq',
      label: 'Thói quen gần đây',
      dist,
      confidence: Math.max(...dist),
    };
  }

  /**
   * Predictor 4: Data-driven Learned Streak/Repeat Model.
   * Instead of hardcoding "humans never repeat 3x", learns THIS opponent's actual
   * repeat tendency (crushes streak-spammers like 3-5x same move AND anti-repeaters alike!).
   */
  private predictLearnedStreak(
    hist: Array<{ oppMove: RpsMove }>,
  ): PredictorOutput | null {
    if (hist.length < 2) return null;
    const last = hist[hist.length - 1].oppMove;
    const prev = hist[hist.length - 2].oppMove;
    const isDoubleStreak = last === prev;

    // Measure this opponent's empirical probability of repeating after a 2-streak (or 1-move)
    let repeatHits = isDoubleStreak ? 0.6 : 1.0;
    let totalObs = isDoubleStreak ? 2.0 : 3.0;

    for (let i = isDoubleStreak ? 2 : 1; i < hist.length; i++) {
      const cond = isDoubleStreak
        ? hist[i - 1].oppMove === hist[i - 2].oppMove
        : true;
      if (!cond) continue;
      const w = Math.pow(0.9, hist.length - 1 - i);
      totalObs += w;
      if (hist[i].oppMove === hist[i - 1].oppMove) {
        repeatHits += w;
      }
    }

    const pRepeat = Math.max(0.08, Math.min(0.88, repeatHits / totalObs));
    const pOther = (1 - pRepeat) / 2;
    const dist: ProbDist = [pOther, pOther, pOther];
    dist[MOVE_INDEX[last]] = pRepeat;

    const label =
      pRepeat >= 0.48
        ? `Bắt bài spam lặp ${MOVE_LABEL[last]} (${Math.round(pRepeat * 100)}%)`
        : isDoubleStreak
          ? `Né lặp 3 lần ${MOVE_LABEL[last]}`
          : 'Tỷ lệ đổi nước';

    return {
      id: 'streak',
      label,
      dist: normalizeDist(dist),
      confidence: Math.max(pRepeat, 1 - pRepeat),
    };
  }

  /** Predictor 5: Second-order mind game (opponent tries to counter our last move) */
  private predictSecondOrder(
    hist: Array<{ myMove: RpsMove; oppMove: RpsMove }>,
  ): PredictorOutput | null {
    if (hist.length < 1) return null;
    const lastMy = hist[hist.length - 1].myMove;
    const oppExpected = counterOf(lastMy);
    const dist: ProbDist = [0.18, 0.18, 0.18];
    dist[MOVE_INDEX[oppExpected]] = 0.64;
    return {
      id: 'mind2',
      label: 'Bắt bài đối thủ khắc mình',
      dist: normalizeDist(dist),
      confidence: 0.64,
    };
  }
}
