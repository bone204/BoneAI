'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Brain,
  CheckCircle2,
  Cookie,
  Crown,
  Hand,
  Play,
  Plus,
  RefreshCw,
  Save,
  Spade,
  Trash2,
  Trophy,
  XCircle,
} from 'lucide-react';
import {
  botApi,
  BotStatusSnapshot,
  PublicBotConfig,
  XidachHandEval,
  XidachMode,
  XidachStatusSnapshot,
  XidachStrategy,
  XidachTableRoom,
} from '@/lib/api';

interface Props {
  config: PublicBotConfig;
  simapConnected: boolean;
  onUpdated: (cfg: PublicBotConfig, status: BotStatusSnapshot) => void;
}

const PLAYER_STRATEGIES: Array<{
  value: XidachStrategy;
  label: string;
  desc: string;
}> = [
  {
    value: 'optimal_ev',
    label: '🧠 EV + Học data Nhà cái (Khuyên dùng)',
    desc: 'Học tỷ lệ Quắc & điểm TB của đúng Nhà cái hiện tại: gặp Cái hay Quắc → dằn 16 ăn chắc; gặp Cái rắn tay → rút 16 & săn Ngũ Linh ×2 khi 4 lá.',
  },
  {
    value: 'balanced',
    label: '⚖️ Cân bằng (Chuẩn 17 điểm)',
    desc: 'Rút dưới 17 (và bài mềm ≤ 17), từ 17 cứng trở lên là dằn ổn định.',
  },
  {
    value: 'safe',
    label: '🛡️ An toàn (Dằn sớm 16+)',
    desc: 'Đủ 16 điểm là dằn sớm để chờ Nhà cái tự Quắc.',
  },
  {
    value: 'ngu_linh_hunter',
    label: '🔥 Săn Ngũ Linh ×2',
    desc: 'Mạnh dạn rút 4 lá ở 16–17 điểm để săn Ngũ Linh ăn gấp đôi tiền cược.',
  },
];

const BANKER_STRATEGIES: Array<{
  value: XidachStrategy;
  label: string;
  desc: string;
}> = [
  {
    value: 'optimal_ev',
    label: '👑 EV Đa tụ + Đọc số lá & Data đối thủ (Khuyên dùng)',
    desc: 'Tính tổng kỳ vọng 🍪 theo tiền cược × số lá (2–5 lá) + thói quen Quắc riêng từng tụ con: nhiều tụ rút sâu 4–5 lá → dằn sớm 16–17 gom tụ Quắc; nhiều tụ 2 lá cược to → rút mạnh tranh điểm cao.',
  },
  {
    value: 'balanced',
    label: '⚖️ Cân bằng (Chuẩn 17 điểm)',
    desc: 'Nhà cái rút dưới 17, đủ 17 cứng trở lên là dằn.',
  },
  {
    value: 'safe',
    label: '🛡️ An toàn (Gom tụ Quắc 16+)',
    desc: 'Đủ 16 là dằn ngay để ăn trọn các nhà con bị Quắc (tránh Quắc hòa Quắc).',
  },
  {
    value: 'ngu_linh_hunter',
    label: '🔥 Cái máu rút / Săn Ngũ Linh ×2',
    desc: 'Mạnh dạn rút 4 lá ở 16–17 điểm để săn Ngũ Linh ăn gấp đôi toàn bàn.',
  },
];

const SUIT_SYMBOL: Record<string, { sym: string; red: boolean }> = {
  S: { sym: '♠', red: false },
  C: { sym: '♣', red: false },
  H: { sym: '♥', red: true },
  D: { sym: '♦', red: true },
};

function CardPill({ code }: { code: string }) {
  const rank = code.slice(0, -1);
  const suitKey = code.slice(-1);
  const suit = SUIT_SYMBOL[suitKey] || { sym: suitKey, red: false };
  return (
    <span
      className={`inline-flex items-center gap-0.5 rounded-lg border px-2 py-1 font-mono text-sm font-bold shadow-sm ${
        suit.red
          ? 'border-rose-300/60 bg-zinc-50 text-rose-600'
          : 'border-zinc-300/60 bg-zinc-50 text-zinc-900'
      }`}
    >
      <span>{rank}</span>
      <span>{suit.sym}</span>
    </span>
  );
}

function handBadgeText(ev: XidachHandEval | null): string {
  if (!ev) return '';
  switch (ev.kind) {
    case 'xi_bang':
      return '✨ Xì Bàng (×2)';
    case 'xi_dach':
      return '✨ Xì Dách (×2)';
    case 'ngu_linh':
      return `🔥 Ngũ Linh ${ev.total}đ (×2)`;
    case 'quac':
      return `💥 Quắc (${ev.total}đ)`;
    default:
      return `${ev.total} điểm${ev.isSoft ? ' (mềm)' : ''}`;
  }
}

export default function XidachTab({ config, simapConnected, onUpdated }: Props) {
  const [xidachEnabled, setXidachEnabled] = useState(
    config.xidachEnabled ?? false,
  );
  const [xidachRoomId, setXidachRoomId] = useState(config.xidachRoomId || '');
  const [xidachMode, setXidachMode] = useState<XidachMode>(
    config.xidachMode || 'join_only',
  );
  const [xidachBet, setXidachBet] = useState(config.xidachBet ?? 50);
  const [xidachMaxBet, setXidachMaxBet] = useState(config.xidachMaxBet ?? 200);
  const [xidachBankerMinBet, setXidachBankerMinBet] = useState(
    config.xidachBankerMinBet ?? 10,
  );
  const [xidachBankerMaxBet, setXidachBankerMaxBet] = useState(
    config.xidachBankerMaxBet ?? 100,
  );
  const [xidachBankerBank, setXidachBankerBank] = useState(
    config.xidachBankerBank ?? 300,
  );
  const [xidachIntervalMinutes, setXidachIntervalMinutes] = useState(
    config.xidachIntervalMinutes ?? 3,
  );
  const [xidachAutoDealSeconds, setXidachAutoDealSeconds] = useState(
    config.xidachAutoDealSeconds ?? 25,
  );
  const [xidachPlayerStrategy, setXidachPlayerStrategy] =
    useState<XidachStrategy>(
      config.xidachPlayerStrategy || config.xidachStrategy || 'optimal_ev',
    );
  const [xidachBankerStrategy, setXidachBankerStrategy] =
    useState<XidachStrategy>(
      config.xidachBankerStrategy || config.xidachStrategy || 'optimal_ev',
    );
  const [xidachStopBelowBalance, setXidachStopBelowBalance] = useState(
    config.xidachStopBelowBalance ?? 200,
  );

  const [xdStatus, setXdStatus] = useState<XidachStatusSnapshot | null>(null);
  const [tables, setTables] = useState<XidachTableRoom[]>([]);
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async (refresh = false) => {
    try {
      const st = await botApi.getXidachStatus(refresh);
      setXdStatus(st);
    } catch {
      // ignore transient poll error
    }
  }, []);

  const loadTables = useCallback(async () => {
    if (!simapConnected) return;
    try {
      const list = await botApi.getXidachTables();
      setTables(list);
      if (!xidachRoomId) {
        const first = list.find((t) => t.hasTable && t.enabled);
        if (first) setXidachRoomId(first.roomId);
      }
    } catch {
      // ignore
    }
  }, [simapConnected, xidachRoomId]);

  useEffect(() => {
    void loadStatus(true);
    void loadTables();
  }, [loadStatus, loadTables]);

  useEffect(() => {
    const timer = setInterval(() => {
      void loadStatus(true);
    }, 2500);
    return () => clearInterval(timer);
  }, [loadStatus]);

  const buildConfigPatch = (enabledOverride?: boolean) => ({
    xidachEnabled: enabledOverride ?? xidachEnabled,
    xidachRoomId,
    xidachMode,
    xidachBet,
    xidachMaxBet,
    xidachBankerMinBet,
    xidachBankerMaxBet,
    xidachBankerBank: Math.max(xidachBankerMaxBet * 2, xidachBankerBank),
    xidachIntervalMinutes,
    xidachAutoDealSeconds,
    xidachStrategy: xidachPlayerStrategy,
    xidachPlayerStrategy,
    xidachBankerStrategy,
    xidachStopBelowBalance,
  });

  const handleToggleEnabled = async (nextEnabled: boolean) => {
    setXidachEnabled(nextEnabled);
    setError(null);
    try {
      const res = await botApi.updateConfig(buildConfigPatch(nextEnabled));
      onUpdated(res.config, res.status);
      await loadStatus(true);
    } catch (err) {
      setXidachEnabled(!nextEnabled);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setSavedToast(false);
    setError(null);
    try {
      const res = await botApi.updateConfig(buildConfigPatch());
      onUpdated(res.config, res.status);
      await loadStatus(true);
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const runAction = async (fn: () => Promise<XidachStatusSnapshot>) => {
    setBusyAction(true);
    setError(null);
    try {
      const st = await fn();
      setXdStatus(st);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleTriggerNow = async () => {
    await runAction(async () => {
      const res = await botApi.updateConfig(buildConfigPatch());
      onUpdated(res.config, res.status);
      return botApi.triggerXidachNow();
    });
  };

  const activeRound = xdStatus?.activeRound ?? null;
  const roomRound = xdStatus?.roomRound ?? null;
  const myHand = xdStatus?.myHand ?? null;
  const advice = xdStatus?.advice ?? null;
  const stats = xdStatus?.stats;

  const isMyTurn = Boolean(
    activeRound &&
      ((activeRound.you === 'player' &&
        activeRound.status === 'players' &&
        !activeRound.handEnded) ||
        (activeRound.you === 'banker' &&
          activeRound.status === 'banker' &&
          !activeRound.handEnded)),
  );

  const myCards: string[] =
    activeRound?.you === 'banker'
      ? activeRound.banker.cards || []
      : activeRound?.you === 'player'
        ? activeRound.players.find((p) => typeof p.bet === 'number')?.cards || []
        : [];

  const activePlayerStrategyInfo =
    PLAYER_STRATEGIES.find((s) => s.value === xidachPlayerStrategy) ||
    PLAYER_STRATEGIES[0];
  const activeBankerStrategyInfo =
    BANKER_STRATEGIES.find((s) => s.value === xidachBankerStrategy) ||
    BANKER_STRATEGIES[0];
  const opponentInsights = xdStatus?.opponentInsights ?? [];

  return (
    <div className="space-y-3.5">
      {/* Master Auto-Play Toggle Card */}
      <div
        className={`rounded-xl border p-3 transition ${
          xidachEnabled
            ? 'border-emerald-500/40 bg-emerald-500/10'
            : 'border-zinc-800 bg-zinc-950/60'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <div
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                xidachEnabled
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-zinc-800 text-zinc-400'
              }`}
            >
              <Spade className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-zinc-100">
                Auto-Play Xì Dách (21)
              </p>
              <p className="truncate text-[0.75rem] text-zinc-400">
                {xidachEnabled
                  ? xdStatus?.inRound
                    ? 'Đang trong ván Xì Dách...'
                    : 'Đang tự canh bàn & đánh tự động'
                  : 'Tự động vào bàn / rút & dằn theo toán học EV'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={!simapConnected}
            onClick={() => void handleToggleEnabled(!xidachEnabled)}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition disabled:opacity-40 ${
              xidachEnabled ? 'bg-emerald-500' : 'bg-zinc-700'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition ${
                xidachEnabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {/* Balance + Refresh row */}
        <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-zinc-800/70 pt-2">
          <div className="flex items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-300">
              <Cookie className="h-3.5 w-3.5" />
              {xdStatus?.balance !== null && xdStatus?.balance !== undefined
                ? `${xdStatus.balance.toLocaleString('vi-VN')} 🍪`
                : '—'}
            </span>
            {xdStatus?.serverEnabled === false && (
              <span className="text-[0.72rem] text-rose-300">
                (Server đang tắt)
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              void loadStatus(true);
              void loadTables();
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[0.75rem] text-zinc-300 hover:bg-zinc-800"
          >
            <RefreshCw className="h-3 w-3" />
            Quét
          </button>
        </div>
      </div>

      {/* Errors */}
      {(error || xdStatus?.lastError) && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-200">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
          <span className="break-words">{error || xdStatus?.lastError}</span>
        </div>
      )}

      {/* Stats Summary (Total + Split Join vs Host) */}
      {stats && (
        <div className="space-y-1.5">
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-2 text-center">
              <p className="text-[0.72rem] text-zinc-400">T / B / H</p>
              <p className="mt-0.5 font-mono text-xs font-bold">
                <span className="text-emerald-400">{stats.wins}</span>
                <span className="text-zinc-600">/</span>
                <span className="text-rose-400">{stats.losses}</span>
                <span className="text-zinc-600">/</span>
                <span className="text-zinc-300">{stats.ties}</span>
              </p>
            </div>
            <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-2 text-center">
              <p className="text-[0.72rem] text-zinc-400">Lãi/Lỗ 🍪</p>
              <p
                className={`mt-0.5 font-mono text-xs font-bold ${
                  stats.netCookies > 0
                    ? 'text-emerald-400'
                    : stats.netCookies < 0
                      ? 'text-rose-400'
                      : 'text-zinc-300'
                }`}
              >
                {stats.netCookies > 0
                  ? `+${stats.netCookies}`
                  : stats.netCookies}
              </p>
            </div>
            <div
              title={`Xì Bàng: ${stats.xiBangCount} · Xì Dách: ${stats.xiDachCount} · Ngũ Linh: ${stats.nguLinhCount} · Quắc: ${stats.quacCount}`}
              className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-2 text-center"
            >
              <p className="text-[0.72rem] text-zinc-400">Bài ×2</p>
              <p className="mt-0.5 font-mono text-xs font-bold text-amber-300">
                {stats.xiBangCount + stats.xiDachCount + stats.nguLinhCount}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 text-[0.72rem]">
            <div className="flex items-center justify-between rounded-lg border border-zinc-800/80 bg-zinc-950/50 px-2.5 py-1">
              <span className="text-zinc-400">🃏 Join ({stats.asPlayer.roundsPlayed}v)</span>
              <span
                className={`font-mono font-semibold ${
                  stats.asPlayer.netCookies > 0
                    ? 'text-emerald-400'
                    : stats.asPlayer.netCookies < 0
                      ? 'text-rose-400'
                      : 'text-zinc-300'
                }`}
              >
                {stats.asPlayer.netCookies > 0
                  ? `+${stats.asPlayer.netCookies}`
                  : stats.asPlayer.netCookies}{' '}
                🍪
              </span>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-zinc-800/80 bg-zinc-950/50 px-2.5 py-1">
              <span className="text-zinc-400">👑 Host ({stats.asBanker.roundsPlayed}v)</span>
              <span
                className={`font-mono font-semibold ${
                  stats.asBanker.netCookies > 0
                    ? 'text-emerald-400'
                    : stats.asBanker.netCookies < 0
                      ? 'text-rose-400'
                      : 'text-zinc-300'
                }`}
              >
                {stats.asBanker.netCookies > 0
                  ? `+${stats.asBanker.netCookies}`
                  : stats.asBanker.netCookies}{' '}
                🍪
              </span>
            </div>
          </div>
        </div>
      )}

      {/* LIVE TABLE & HAND CARD */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-950/75 p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 text-xs font-bold text-zinc-100">
            <Trophy className="h-3.5 w-3.5 text-amber-400" />
            Bàn Xì Dách Live
          </p>
          {activeRound ? (
            <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[0.72rem] font-semibold text-emerald-300">
              {activeRound.you === 'banker' ? '👑 Nhà cái' : '🃏 Nhà con'} ·{' '}
              {activeRound.status}
            </span>
          ) : roomRound ? (
            <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[0.72rem] font-semibold text-amber-300">
              {roomRound.status === 'betting'
                ? 'Đang nhận cược'
                : `Đang chơi (${roomRound.status})`}
            </span>
          ) : (
            <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[0.72rem] text-zinc-400">
              Bàn đang trống
            </span>
          )}
        </div>

        {/* Case A: We are actively in a round */}
        {activeRound && (
          <div className="space-y-2.5">
            <div className="text-xs text-zinc-300">
              Nhà cái: <b>{activeRound.banker.name}</b> · Cược{' '}
              <b>
                {activeRound.minBet}–{activeRound.maxBet} 🍪
              </b>{' '}
              · {activeRound.players.length}/6 tụ
            </div>

            {/* Our Cards */}
            {myCards.length > 0 && (
              <div className="rounded-lg border border-zinc-800 bg-zinc-900/80 p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[0.75rem] text-zinc-400">
                    Bài của bạn ({myCards.length} lá):
                  </span>
                  <span
                    className={`rounded-md px-2 py-0.5 text-xs font-bold ${
                      myHand?.kind === 'quac'
                        ? 'bg-rose-500/20 text-rose-300'
                        : myHand?.kind === 'xi_bang' ||
                            myHand?.kind === 'xi_dach' ||
                            myHand?.kind === 'ngu_linh'
                          ? 'bg-amber-500/25 text-amber-200'
                          : 'bg-sky-500/20 text-sky-200'
                    }`}
                  >
                    {handBadgeText(myHand)}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {myCards.map((c, idx) => (
                    <CardPill key={`${c}-${idx}`} code={c} />
                  ))}
                </div>
              </div>
            )}

            {/* AI Math Advisor */}
            {advice && (
              <div className="rounded-lg border border-violet-500/30 bg-violet-500/10 p-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 font-bold text-violet-200">
                    <Brain className="h-3.5 w-3.5" />
                    {advice.role === 'banker' ? 'Host AI:' : 'Join AI:'}{' '}
                    <span
                      className={
                        advice.action === 'draw'
                          ? 'text-emerald-300'
                          : 'text-amber-300'
                      }
                    >
                      {advice.action === 'draw' ? 'RÚT BÀI' : 'DẰN BÀI'}
                    </span>
                  </span>
                  <span className="font-mono text-[0.72rem] text-zinc-300">
                    Quắc {Math.round(advice.bustProb * 100)}%
                    {advice.nguLinhProb > 0
                      ? ` · NL ${Math.round(advice.nguLinhProb * 100)}%`
                      : ''}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[0.7rem] text-zinc-300">
                  <span>
                    EV Rút:{' '}
                    <b className={advice.evDraw >= advice.evStand ? 'text-emerald-300' : 'text-zinc-400'}>
                      {advice.evDraw >= 0 ? `+${advice.evDraw}` : advice.evDraw}
                    </b>
                  </span>
                  <span className="text-zinc-600">|</span>
                  <span>
                    EV Dằn:{' '}
                    <b className={advice.evStand >= advice.evDraw ? 'text-amber-300' : 'text-zinc-400'}>
                      {advice.evStand >= 0 ? `+${advice.evStand}` : advice.evStand}
                    </b>
                  </span>
                  <span className="text-zinc-500">
                    ({advice.evUnit === 'cookies' ? '🍪' : '×cược'})
                  </span>
                  {advice.usedOpponentData && (
                    <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[0.65rem] text-emerald-200">
                      +Data đối thủ
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[0.75rem] leading-snug text-zinc-300">
                  {advice.reason}
                </p>
              </div>
            )}

            {/* Other players card counts */}
            {activeRound.players.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {activeRound.players.map((p) => (
                  <span
                    key={p.memberId}
                    className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[0.72rem] text-zinc-300"
                  >
                    {p.name}: <b>{p.cardCount} lá</b>
                    {typeof p.bet === 'number' ? ` · ${p.bet}🍪` : ''}
                  </span>
                ))}
              </div>
            )}

            {/* Manual Action Buttons during Round */}
            <div className="flex flex-wrap gap-1.5">
              {activeRound.status === 'betting' &&
                activeRound.you === 'banker' && (
                  <>
                    <button
                      type="button"
                      disabled={busyAction || activeRound.players.length === 0}
                      onClick={() => void runAction(() => botApi.manualXidachDeal())}
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Chia bài ({activeRound.players.length})
                    </button>
                    {activeRound.players.length === 0 && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() =>
                          void runAction(() => botApi.manualXidachCancel())
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-40"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Hủy bàn
                      </button>
                    )}
                  </>
                )}

              {isMyTurn && (
                <>
                  <button
                    type="button"
                    disabled={busyAction || !myHand?.canDraw}
                    onClick={() => void runAction(() => botApi.manualXidachDraw())}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Rút bài
                  </button>
                  <button
                    type="button"
                    disabled={busyAction || !myHand?.canStand}
                    onClick={() => void runAction(() => botApi.manualXidachStand())}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400 disabled:opacity-40"
                  >
                    <Hand className="h-3.5 w-3.5" />
                    Dằn bài
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* Case B: Open betting table we haven't joined yet */}
        {!activeRound && roomRound && roomRound.status === 'betting' && (
          <div className="space-y-2">
            <p className="text-xs text-zinc-300">
              👑 <b>{roomRound.banker.name}</b> đang mở bàn · Cược{' '}
              <b>
                {roomRound.minBet}–{roomRound.maxBet} 🍪
              </b>
              {typeof roomRound.betCap === 'number'
                ? ` (Cái đỡ tối đa ${roomRound.betCap} 🍪)`
                : ''}{' '}
              · {roomRound.players.length}/6 tụ
            </p>
            <button
              type="button"
              disabled={busyAction || !simapConnected}
              onClick={() => {
                const clampedBet = Math.max(
                  roomRound.minBet,
                  Math.min(
                    xidachBet,
                    roomRound.maxBet,
                    typeof roomRound.betCap === 'number'
                      ? roomRound.betCap
                      : roomRound.maxBet,
                  ),
                );
                void runAction(() => botApi.manualXidachBet(clampedBet));
              }}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
            >
              <Spade className="h-3.5 w-3.5" />
              Vào cược ngay (
              {Math.max(
                roomRound.minBet,
                Math.min(
                  xidachBet,
                  roomRound.maxBet,
                  typeof roomRound.betCap === 'number'
                    ? roomRound.betCap
                    : roomRound.maxBet,
                ),
              )}{' '}
              🍪)
            </button>
          </div>
        )}

        {/* Case C: Table idle or playing as spectator */}
        {!activeRound && (!roomRound || roomRound.status !== 'betting') && (
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              disabled={busyAction || !simapConnected}
              onClick={() => void handleTriggerNow()}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
            >
              <Play className="h-3.5 w-3.5" />
              Chơi ngay
            </button>
            {!roomRound && (
              <button
                type="button"
                disabled={busyAction || !simapConnected}
                onClick={() =>
                  void runAction(() =>
                    botApi.manualXidachOpen({
                      minBet: xidachBankerMinBet,
                      maxBet: xidachBankerMaxBet,
                      bank: Math.max(xidachBankerMaxBet * 2, xidachBankerBank),
                    }),
                  )
                }
                className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-40"
              >
                <Crown className="h-3.5 w-3.5" />
                Mở bàn Cái
              </button>
            )}
          </div>
        )}
      </div>

      {/* Config Form */}
      <div className="space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
        <p className="text-xs font-bold text-zinc-200">Cài đặt Auto-Play</p>

        {/* Room Picker */}
        <div>
          <label className="mb-1 block text-[0.75rem] text-zinc-400">
            Phòng có bàn Xì Dách
          </label>
          <select
            value={xidachRoomId}
            onChange={(e) => setXidachRoomId(e.target.value)}
            className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
          >
            <option value="">Tự động chọn phòng có bàn (Sảnh)</option>
            {tables.map((t) => (
              <option key={t.roomId} value={t.roomId}>
                {t.roomName} {t.hasTable ? '🃏 (Có bàn)' : '(Không có bàn)'}
              </option>
            ))}
          </select>
        </div>

        {/* Mode Picker */}
        <div>
          <label className="mb-1 block text-[0.75rem] text-zinc-400">
            Chế độ chơi tự động
          </label>
          <select
            value={xidachMode}
            onChange={(e) => setXidachMode(e.target.value as XidachMode)}
            className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
          >
            <option value="join_only">
              🃏 Chỉ vào làm Nhà con (An toàn, tự vào khi có bàn)
            </option>
            <option value="join_or_open">
              ⚡ Vào làm Nhà con, bàn trống thì tự Mở làm Cái
            </option>
            <option value="open_only">👑 Chỉ tự Mở bàn làm Nhà cái</option>
          </select>
        </div>

        {/* Strategy Pickers (Separate for Join vs Host!) */}
        {xidachMode !== 'open_only' && (
          <div>
            <label className="mb-1 block text-[0.75rem] text-zinc-400">
              🃏 Chiến thuật khi JOIN (Nhà con)
            </label>
            <select
              value={xidachPlayerStrategy}
              onChange={(e) =>
                setXidachPlayerStrategy(e.target.value as XidachStrategy)
              }
              className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
            >
              {PLAYER_STRATEGIES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[0.72rem] leading-snug text-zinc-400">
              {activePlayerStrategyInfo.desc}
            </p>
          </div>
        )}

        {xidachMode !== 'join_only' && (
          <div>
            <label className="mb-1 block text-[0.75rem] text-amber-300">
              👑 Chiến thuật khi HOST (Nhà cái)
            </label>
            <select
              value={xidachBankerStrategy}
              onChange={(e) =>
                setXidachBankerStrategy(e.target.value as XidachStrategy)
              }
              className="w-full rounded-lg border border-amber-500/30 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
            >
              {BANKER_STRATEGIES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[0.72rem] leading-snug text-zinc-400">
              {activeBankerStrategyInfo.desc}
            </p>
          </div>
        )}

        {/* Player Bet Settings */}
        {xidachMode !== 'open_only' && (
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-[0.75rem] text-zinc-400">
                Tiền cược ưu tiên (🍪)
              </label>
              <input
                type="number"
                min={1}
                value={xidachBet}
                onChange={(e) =>
                  setXidachBet(Math.max(1, Number(e.target.value) || 1))
                }
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-[0.75rem] text-zinc-400">
                Trần cược tối đa (🍪)
              </label>
              <input
                type="number"
                min={1}
                value={xidachMaxBet}
                onChange={(e) =>
                  setXidachMaxBet(Math.max(1, Number(e.target.value) || 1))
                }
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100"
              />
            </div>
          </div>
        )}

        {/* Banker Settings */}
        {xidachMode !== 'join_only' && (
          <div className="space-y-2 rounded-lg border border-amber-500/20 bg-amber-500/5 p-2.5">
            <p className="text-[0.75rem] font-semibold text-amber-300">
              👑 Cấu hình khi làm Nhà cái
            </p>
            <div className="grid grid-cols-3 gap-1.5">
              <div>
                <label className="mb-0.5 block text-[0.7rem] text-zinc-400">
                  Min bet
                </label>
                <input
                  type="number"
                  min={1}
                  value={xidachBankerMinBet}
                  onChange={(e) =>
                    setXidachBankerMinBet(
                      Math.max(1, Number(e.target.value) || 1),
                    )
                  }
                  className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-100"
                />
              </div>
              <div>
                <label className="mb-0.5 block text-[0.7rem] text-zinc-400">
                  Max bet
                </label>
                <input
                  type="number"
                  min={1}
                  value={xidachBankerMaxBet}
                  onChange={(e) => {
                    const v = Math.max(1, Number(e.target.value) || 1);
                    setXidachBankerMaxBet(v);
                    if (xidachBankerBank < v * 2) setXidachBankerBank(v * 2);
                  }}
                  className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-100"
                />
              </div>
              <div>
                <label className="mb-0.5 block text-[0.7rem] text-zinc-400">
                  Vốn Cái (≥2×)
                </label>
                <input
                  type="number"
                  min={xidachBankerMaxBet * 2}
                  value={xidachBankerBank}
                  onChange={(e) =>
                    setXidachBankerBank(
                      Math.max(1, Number(e.target.value) || 1),
                    )
                  }
                  className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-100"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-0.5 block text-[0.7rem] text-zinc-400">
                  Mở lại sau (phút)
                </label>
                <input
                  type="number"
                  min={1}
                  max={180}
                  value={xidachIntervalMinutes}
                  onChange={(e) =>
                    setXidachIntervalMinutes(
                      Math.max(1, Number(e.target.value) || 1),
                    )
                  }
                  className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-100"
                />
              </div>
              <div>
                <label className="mb-0.5 block text-[0.7rem] text-zinc-400">
                  Chờ thêm sau tụ cuối (s, 0=hết giờ)
                </label>
                <input
                  type="number"
                  min={0}
                  max={60}
                  value={xidachAutoDealSeconds}
                  onChange={(e) =>
                    setXidachAutoDealSeconds(
                      Math.max(0, Math.min(60, Number(e.target.value) || 0)),
                    )
                  }
                  className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-100"
                />
              </div>
            </div>
          </div>
        )}

        {/* Stop-Loss */}
        <div>
          <label className="mb-1 block text-[0.75rem] text-zinc-400">
            Dừng tự chơi nếu ví dưới (🍪 — 0 = không giới hạn)
          </label>
          <input
            type="number"
            min={0}
            value={xidachStopBelowBalance}
            onChange={(e) =>
              setXidachStopBelowBalance(
                Math.max(0, Number(e.target.value) || 0),
              )
            }
            className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100"
          />
        </div>

        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
        >
          {savedToast ? (
            <>
              <CheckCircle2 className="h-3.5 w-3.5" />
              Đã lưu cài đặt Xì Dách!
            </>
          ) : (
            <>
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Đang lưu...' : 'Lưu cài đặt Xì Dách'}
            </>
          )}
        </button>

        <p className="text-[0.7rem] leading-snug text-zinc-500">
          🚶 Tự động di chuyển: Khi thấy bàn Xì Dách (hoặc sàn Kéo Búa Bao) mở, BoneAI sẽ tự check-in đúng phòng, chạy nhân vật tới sát bàn rồi mới đặt cược / chấp nhận chơi (và tự chờ nhau nếu đang dở trận kia).
        </p>
      </div>

      {/* Collected Opponent Data Insights */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 text-xs font-bold text-zinc-200">
            <Brain className="h-3.5 w-3.5 text-violet-400" />
            Data Đối thủ ({opponentInsights.length})
          </p>
          {stats && (
            <span className="text-[0.7rem] text-zinc-400">
              Đã quan sát {stats.spectatedRounds + stats.roundsPlayed} ván
            </span>
          )}
        </div>

        {opponentInsights.length === 0 ? (
          <p className="text-[0.75rem] leading-snug text-zinc-500">
            Đang tự động lắng nghe SSE phòng Sảnh để học tỷ lệ Quắc & số lá của từng người khi làm Cái và khi làm Con (kể cả khi tắt Auto-Play).
          </p>
        ) : (
          <div className="max-h-48 space-y-1.5 overflow-y-auto pr-0.5">
            {opponentInsights.map((op) => (
              <div
                key={op.memberId}
                className="rounded-lg border border-zinc-800/80 bg-zinc-900/70 p-2 text-[0.74rem]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-semibold text-zinc-100">
                    {op.name}
                  </span>
                  <span className="shrink-0 font-mono text-[0.68rem] text-zinc-400">
                    {op.bankerRounds}C · {op.playerRounds}N
                  </span>
                </div>
                {op.bankerRounds > 0 && (
                  <p className="mt-0.5 text-zinc-300">
                    👑 Cái: Quắc <b>{op.bankerBustPct}%</b>
                    {op.bankerAvgScore !== null
                      ? ` · TB ${op.bankerAvgScore}đ`
                      : ''}
                    {op.bankerAvgCards !== null
                      ? ` · ${op.bankerAvgCards} lá`
                      : ''}
                    {op.bankerStyle ? ` · ${op.bankerStyle}` : ''}
                  </p>
                )}
                {op.playerRounds > 0 && (
                  <p className="mt-0.5 text-zinc-300">
                    🃏 Con: Quắc <b>{op.playerBustPct}%</b>
                    {op.playerAvgCards !== null
                      ? ` · ${op.playerAvgCards} lá`
                      : ''}
                    {op.playerStyle ? ` · ${op.playerStyle}` : ''}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Logs */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-xs font-bold text-zinc-200">
            Nhật ký Xì Dách ({xdStatus?.logs.length ?? 0})
          </p>
          <button
            type="button"
            onClick={async () => {
              await botApi.clearXidachLogs();
              await loadStatus(false);
            }}
            className="inline-flex items-center gap-1 text-[0.72rem] text-zinc-400 hover:text-zinc-200"
          >
            <Trash2 className="h-3 w-3" />
            Xóa log
          </button>
        </div>

        <div className="max-h-44 space-y-1.5 overflow-y-auto pr-0.5">
          {!xdStatus || xdStatus.logs.length === 0 ? (
            <p className="text-[0.75rem] text-zinc-500">
              Chưa có nhật ký ván đấu nào.
            </p>
          ) : (
            xdStatus.logs.map((entry) => {
              const colorClass =
                entry.level === 'win'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                  : entry.level === 'lose' || entry.level === 'error'
                    ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                    : entry.level === 'warning'
                      ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                      : entry.level === 'action'
                        ? 'border-sky-500/25 bg-sky-500/10 text-sky-100'
                        : 'border-zinc-800 bg-zinc-900/70 text-zinc-300';
              const time = new Date(entry.timestamp).toLocaleTimeString(
                'vi-VN',
                { hour: '2-digit', minute: '2-digit', second: '2-digit' },
              );
              return (
                <div
                  key={entry.id}
                  className={`rounded-lg border px-2.5 py-1.5 text-[0.75rem] leading-snug ${colorClass}`}
                >
                  <span className="mr-1.5 font-mono text-[0.68rem] opacity-70">
                    {time}
                  </span>
                  <span>{entry.message}</span>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
