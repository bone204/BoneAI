'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Brain,
  CheckCircle2,
  Cookie,
  RefreshCw,
  Save,
  Swords,
  Trash2,
  Trophy,
  XCircle,
} from 'lucide-react';
import {
  botApi,
  BotStatusSnapshot,
  PublicBotConfig,
  RpsArenaRoom,
  RpsStatusSnapshot,
} from '@/lib/api';

interface Props {
  config: PublicBotConfig;
  simapConnected: boolean;
  onUpdated: (cfg: PublicBotConfig, status: BotStatusSnapshot) => void;
}

const STRATEGIES: Array<{
  value: PublicBotConfig['rpsStrategy'];
  label: string;
  desc: string;
}> = [
  {
    value: 'psychology',
    label: '🧠 Iocaine AI — Đoán tâm lý nâng cao (Khuyên dùng)',
    desc: 'Ghi nhớ thói quen riêng từng đối thủ qua nhiều trận (mở màn vòng 1, khớp chuỗi 1–4 vòng, Win-Stay/Lose-Shift Bayes, né lặp 3 lần) + chấm điểm 3 tầng Meta P0/P1/P2 & tự phá nhịp nếu thua 2 vòng liền.',
  },
  {
    value: 'win_stay_lose_shift',
    label: '🔄 Thắng giữ / Thua đổi (Win-Stay Lose-Shift)',
    desc: 'Đối thủ thắng thường giữ nguyên nước cũ → khắc nó; đối thủ thua thường đổi sang nước thắng nước cũ của mình → chặn trước.',
  },
  {
    value: 'counter_last',
    label: '🛡️ Khắc nước vòng trước của đối thủ',
    desc: 'Đối thủ vừa ra gì → vòng sau đánh nước thắng thẳng nước đó (vd: vừa ra Búa → ra Bao).',
  },
  {
    value: 'copy_last',
    label: '🎭 Bắt bài tầng 2 (Đoán họ sẽ khắc mình)',
    desc: 'Giả định đối thủ sẽ đánh khắc nước vừa rồi của bạn → ra nước chặn ngược lại họ.',
  },
  {
    value: 'random',
    label: '🎲 Ngẫu nhiên cân bằng (1/3 - 1/3 - 1/3)',
    desc: 'Chơi ngẫu nhiên thuần túy để đối thủ không thể bắt bài.',
  },
];

const MOVE_ICON: Record<string, string> = {
  attack: '✊ Búa',
  guard: '✋ Bao',
  special: '✌️ Kéo',
};

export default function RpsBattleTab({
  config,
  simapConnected,
  onUpdated,
}: Props) {
  const [rpsEnabled, setRpsEnabled] = useState(config.rpsEnabled ?? false);
  const [rpsRoomId, setRpsRoomId] = useState(config.rpsRoomId || '');
  const [rpsStake, setRpsStake] = useState(config.rpsStake ?? 1);
  const [rpsMaxAcceptStake, setRpsMaxAcceptStake] = useState(
    config.rpsMaxAcceptStake ?? 10,
  );
  const [rpsIntervalMinutes, setRpsIntervalMinutes] = useState(
    config.rpsIntervalMinutes ?? 3,
  );
  const [rpsMode, setRpsMode] = useState<PublicBotConfig['rpsMode']>(
    config.rpsMode || 'join_or_open',
  );
  const [rpsStrategy, setRpsStrategy] = useState<PublicBotConfig['rpsStrategy']>(
    config.rpsStrategy || 'psychology',
  );
  const [rpsStopBelowBalance, setRpsStopBelowBalance] = useState(
    config.rpsStopBelowBalance ?? 0,
  );

  const [rpsStatus, setRpsStatus] = useState<RpsStatusSnapshot | null>(null);
  const [arenas, setArenas] = useState<RpsArenaRoom[]>([]);
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async (refresh = false) => {
    try {
      const st = await botApi.getRpsStatus(refresh);
      setRpsStatus(st);
    } catch {
      // ignore transient poll error
    }
  }, []);

  const loadArenas = useCallback(async () => {
    if (!simapConnected) return;
    try {
      const list = await botApi.getRpsArenas();
      setArenas(list);
      if (!rpsRoomId) {
        const firstArena = list.find((a) => a.arena);
        if (firstArena) setRpsRoomId(firstArena.roomId);
      }
    } catch {
      // ignore
    }
  }, [simapConnected, rpsRoomId]);

  useEffect(() => {
    void loadStatus(true);
    void loadArenas();
  }, [loadStatus, loadArenas]);

  useEffect(() => {
    const timer = setInterval(() => {
      void loadStatus(false);
    }, 3000);
    return () => clearInterval(timer);
  }, [loadStatus]);

  const handleToggleEnabled = async (nextEnabled: boolean) => {
    setRpsEnabled(nextEnabled);
    setError(null);
    try {
      const res = await botApi.updateConfig({
        rpsEnabled: nextEnabled,
        rpsRoomId,
        rpsStake,
        rpsMaxAcceptStake,
        rpsIntervalMinutes,
        rpsMode,
        rpsStrategy,
        rpsStopBelowBalance,
      });
      onUpdated(res.config, res.status);
      await loadStatus(true);
    } catch (err) {
      setRpsEnabled(!nextEnabled);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setSavedToast(false);
    setError(null);
    try {
      const res = await botApi.updateConfig({
        rpsEnabled,
        rpsRoomId,
        rpsStake,
        rpsMaxAcceptStake,
        rpsIntervalMinutes,
        rpsMode,
        rpsStrategy,
        rpsStopBelowBalance,
      });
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

  const handlePlayNow = async () => {
    setBusyAction(true);
    setError(null);
    try {
      // Save latest settings first so Play Now uses the exact stake/strategy shown
      const res = await botApi.updateConfig({
        rpsRoomId,
        rpsStake,
        rpsMaxAcceptStake,
        rpsIntervalMinutes,
        rpsMode,
        rpsStrategy,
        rpsStopBelowBalance,
      });
      onUpdated(res.config, res.status);
      const st = await botApi.triggerRpsNow();
      setRpsStatus(st);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleCancel = async () => {
    setBusyAction(true);
    setError(null);
    try {
      const st = await botApi.cancelRpsBattle();
      setRpsStatus(st);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleClearLogs = async () => {
    await botApi.clearRpsLogs();
    await loadStatus(false);
  };

  const activeBattle = rpsStatus?.activeBattle;
  const activeStrategyDesc =
    STRATEGIES.find((s) => s.value === rpsStrategy)?.desc || '';
  const openArena = arenas.find(
    (a) => a.hasOpenBattle && (!rpsRoomId || a.roomId === rpsRoomId),
  );

  return (
    <div className="space-y-3.5">
      {/* Live Balance & Win/Loss Strip */}
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5 text-center">
          <p className="inline-flex items-center gap-1 text-[0.75rem] text-amber-300">
            <Cookie className="h-3 w-3" />
            Ví Cookie
          </p>
          <p className="mt-0.5 text-sm font-bold text-zinc-100">
            {rpsStatus?.balance ?? '—'}
          </p>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5 text-center">
          <p className="text-[0.75rem] text-zinc-400">Hạn mức hôm nay</p>
          <p className="mt-0.5 text-sm font-bold text-sky-300">
            {rpsStatus?.dailyLeft ?? '—'}
            {rpsStatus?.maxStake ? (
              <span className="text-[0.75rem] font-normal text-zinc-500">
                {' '}
                (max {rpsStatus.maxStake})
              </span>
            ) : null}
          </p>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5 text-center">
          <p className="inline-flex items-center gap-1 text-[0.75rem] text-emerald-300">
            <Trophy className="h-3 w-3" />
            W / L / D
          </p>
          <p className="mt-0.5 text-sm font-bold text-zinc-100">
            <span className="text-emerald-400">{rpsStatus?.stats.wins ?? 0}</span>
            /
            <span className="text-rose-400">{rpsStatus?.stats.losses ?? 0}</span>
            /
            <span className="text-zinc-400">{rpsStatus?.stats.draws ?? 0}</span>
          </p>
          {typeof rpsStatus?.stats.netCookies === 'number' &&
            rpsStatus.stats.netCookies !== 0 && (
              <p
                className={`text-[0.75rem] font-semibold ${
                  rpsStatus.stats.netCookies > 0
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                }`}
              >
                {rpsStatus.stats.netCookies > 0 ? '+' : ''}
                {rpsStatus.stats.netCookies} 🍪
              </p>
            )}
        </div>
      </div>

      {/* Open Table Notice Banner */}
      {!activeBattle && openArena && (
        <div className="rounded-xl border border-sky-500/35 bg-sky-500/10 px-3 py-2 text-[0.82rem] text-sky-200">
          🏟️ Phòng <b>{openArena.roomName}</b> đang có bàn thách đấu{' '}
          <b>{openArena.openStake ?? '?'} 🍪</b>
          {!rpsEnabled ? (
            <span className="text-amber-300">
              {' '}
              — nhưng bạn chưa bật <b>Tự động Solo Cookie</b> bên dưới!
            </span>
          ) : (openArena.openStake ?? 0) > rpsMaxAcceptStake ? (
            <span className="text-amber-300">
              {' '}
              — vượt mức <b>Tối đa khi tự Join ({rpsMaxAcceptStake} 🍪)</b> nên bot đang bỏ qua.
            </span>
          ) : (
            <span className="text-emerald-300"> — bot đang tự vào nhận kèo...</span>
          )}
        </div>
      )}

      {/* Active Match Banner */}
      {activeBattle &&
        (activeBattle.status === 'open' || activeBattle.status === 'running') && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-amber-200">
              <Swords className="h-3.5 w-3.5" />
              {activeBattle.status === 'open'
                ? `Đang chờ đối thủ (Cược ${activeBattle.stake ?? '?'} 🍪)`
                : `Đang đấu Vòng ${activeBattle.round?.no ?? '?'} · Cược ${activeBattle.stake ?? '?'} 🍪`}
            </span>
            {activeBattle.status === 'open' &&
              activeBattle.you === 'challenger' && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={handleCancel}
                  className="inline-flex items-center gap-1 rounded-lg bg-rose-500/20 px-2 py-0.5 text-[0.75rem] font-medium text-rose-200 hover:bg-rose-500/30"
                >
                  <XCircle className="h-3 w-3" />
                  Hủy bàn
                </button>
              )}
          </div>
          {activeBattle.opponent && (
            <p className="mt-1 text-[0.82rem] text-amber-100/90">
              {activeBattle.challenger.name} ({activeBattle.challenger.hp} HP) vs{' '}
              {activeBattle.opponent.name} ({activeBattle.opponent.hp} HP)
            </p>
          )}
          {activeBattle.yourMove && (
            <p className="mt-1 text-[0.82rem] text-emerald-300">
              Đã ra: {MOVE_ICON[activeBattle.yourMove] || activeBattle.yourMove}
            </p>
          )}
        </div>
      )}

      {/* Master Auto-Play Toggle (auto-saves immediately!) */}
      <label className="flex cursor-pointer items-center justify-between rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2.5">
        <div>
          <p className="text-xs font-semibold text-emerald-200">
            ✊ Tự động Solo Cookie (nhận ngay · mở mỗi {rpsIntervalMinutes}p)
          </p>
          <p className="text-[0.75rem] text-emerald-200/75">
            Ai mở bàn ≤ {rpsMaxAcceptStake} 🍪 tự nhận liền · sàn trống tự mở mỗi {rpsIntervalMinutes}p
          </p>
        </div>
        <input
          type="checkbox"
          checked={rpsEnabled}
          onChange={(e) => void handleToggleEnabled(e.target.checked)}
          className="h-4 w-4 accent-emerald-500"
        />
      </label>

      {/* Arena Room & Mode */}
      <div className="space-y-2.5">
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label className="text-[0.82rem] font-medium text-zinc-300">
              Phòng có sàn đấu (Arena)
            </label>
            <button
              type="button"
              onClick={() => {
                void loadArenas();
                void loadStatus(true);
              }}
              className="inline-flex items-center gap-1 text-[0.75rem] text-zinc-400 hover:text-zinc-200"
            >
              <RefreshCw className="h-2.5 w-2.5" />
              Quét sàn
            </button>
          </div>
          <select
            value={rpsRoomId}
            onChange={(e) => setRpsRoomId(e.target.value)}
            className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
          >
            <option value="">Tự động chọn phòng có sàn đấu</option>
            {arenas.map((a) => (
              <option key={a.roomId} value={a.roomId} disabled={!a.arena}>
                {a.roomName} {a.arena ? '🏟️ (Có sàn đấu)' : '(Không có sàn)'}
                {a.hasOpenBattle ? ` · Đang có bàn ${a.openStake}🍪` : ''}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-[0.82rem] font-medium text-zinc-300">
            Chế độ vào trận
          </label>
          <select
            value={rpsMode}
            onChange={(e) =>
              setRpsMode(e.target.value as PublicBotConfig['rpsMode'])
            }
            className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
          >
            <option value="join_or_open">
              Join bàn có sẵn nếu có, không thì tự mở bàn
            </option>
            <option value="join_only">Chỉ tự Join bàn người khác mở</option>
            <option value="open_only">Chỉ tự Mở bàn đợi người khác vào</option>
          </select>
        </div>

        {/* Numeric Settings Grid */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-1 block text-[0.75rem] text-zinc-400">
              Cược khi tự mở (🍪)
            </label>
            <input
              type="number"
              min={1}
              max={rpsStatus?.maxStake || 1000}
              value={rpsStake}
              onChange={(e) => setRpsStake(Math.max(1, Number(e.target.value) || 1))}
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
            />
          </div>
          <div>
            <label className="mb-1 block text-[0.75rem] text-zinc-400">
              Tối đa khi tự Join (🍪)
            </label>
            <input
              type="number"
              min={1}
              max={10000}
              value={rpsMaxAcceptStake}
              onChange={(e) =>
                setRpsMaxAcceptStake(Math.max(1, Number(e.target.value) || 1))
              }
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
            />
          </div>
          <div>
            <label className="mb-1 block text-[0.75rem] text-zinc-400">
              Chu kỳ tự đấu (phút)
            </label>
            <input
              type="number"
              min={1}
              max={180}
              value={rpsIntervalMinutes}
              onChange={(e) =>
                setRpsIntervalMinutes(Math.max(1, Number(e.target.value) || 1))
              }
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
            />
          </div>
          <div>
            <label className="mb-1 block text-[0.75rem] text-zinc-400">
              Dừng nếu ví còn ≤ (🍪)
            </label>
            <input
              type="number"
              min={0}
              max={100000}
              value={rpsStopBelowBalance}
              onChange={(e) =>
                setRpsStopBelowBalance(Math.max(0, Number(e.target.value) || 0))
              }
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
            />
          </div>
        </div>

        {/* Psychology Strategy Picker */}
        <div className="rounded-xl border border-violet-500/25 bg-violet-500/5 p-2.5">
          <label className="mb-1.5 flex items-center gap-1.5 text-[0.82rem] font-semibold text-violet-200">
            <Brain className="h-3.5 w-3.5 text-violet-400" />
            Chiến thuật đoán tâm lý theo lượt trước
          </label>
          <select
            value={rpsStrategy}
            onChange={(e) =>
              setRpsStrategy(e.target.value as PublicBotConfig['rpsStrategy'])
            }
            className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-violet-500 focus:outline-none"
          >
            {STRATEGIES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          <p className="mt-1.5 text-[0.75rem] leading-relaxed text-violet-200/80">
            {activeStrategyDesc}
          </p>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-2.5 py-2 text-[0.82rem] text-rose-200">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {/* Action Buttons */}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
        >
          {savedToast ? (
            <>
              <CheckCircle2 className="h-3.5 w-3.5" />
              Đã lưu!
            </>
          ) : (
            <>
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Đang lưu...' : 'Lưu cài đặt'}
            </>
          )}
        </button>

        <button
          type="button"
          onClick={handlePlayNow}
          disabled={busyAction || !simapConnected}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/20 px-3 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/30 disabled:opacity-40"
        >
          <Swords className="h-3.5 w-3.5" />
          {busyAction ? 'Đang xử lý...' : 'Chơi ngay'}
        </button>
      </div>

      {/* Collected Opponent Data Insights */}
      {(rpsStatus?.opponentInsights?.length ?? 0) > 0 && (
        <div className="space-y-1.5 rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5">
          <div className="flex items-center justify-between text-[0.82rem]">
            <span className="font-semibold text-zinc-200">
              📊 Data đối thủ đã thu thập (tự học + xem sàn)
            </span>
            <span className="text-[0.75rem] text-zinc-500">
              {rpsStatus?.opponentInsights.length} người
            </span>
          </div>
          <div className="space-y-1.5">
            {rpsStatus!.opponentInsights.map((opp) => (
              <div
                key={opp.memberId}
                className="rounded-lg border border-zinc-800/80 bg-zinc-900/70 px-2.5 py-1.5 text-[0.75rem]"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sky-300">
                    {opp.name}
                  </span>
                  <span className="font-mono text-zinc-400">
                    {opp.roundsSeen} vòng · Lặp {opp.repeatPct}%
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between font-mono text-zinc-300">
                  <span>
                    ✊ {opp.attackPct}% · ✋ {opp.guardPct}% · ✌️ {opp.specialPct}%
                  </span>
                  {(opp.ourRoundWins > 0 || opp.ourRoundLosses > 0) && (
                    <span className="text-emerald-400">
                      Vòng {opp.ourRoundWins}W-{opp.ourRoundLosses}L
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Strategy & Match Log */}
      <div className="space-y-1.5 pt-1">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-zinc-200">
            Nhật ký chiến thuật & trận đấu
          </span>
          {(rpsStatus?.logs.length ?? 0) > 0 && (
            <button
              type="button"
              onClick={handleClearLogs}
              className="inline-flex items-center gap-1 text-[0.75rem] text-zinc-400 hover:text-zinc-200"
            >
              <Trash2 className="h-3 w-3" />
              Xóa
            </button>
          )}
        </div>

        <div className="max-h-48 space-y-1.5 overflow-y-auto pr-0.5">
          {!rpsStatus?.logs?.length ? (
            <p className="rounded-xl border border-dashed border-zinc-800 p-4 text-center text-[0.82rem] text-zinc-500">
              Chưa có trận nào. Bấm <b>Chơi ngay</b> để thử 1 ván hoặc bật tự động mỗi {rpsIntervalMinutes} phút!
            </p>
          ) : (
            rpsStatus.logs.map((log) => {
              const time = new Date(log.timestamp).toLocaleTimeString('vi-VN', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              });
              const color =
                log.level === 'win'
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                  : log.level === 'lose'
                    ? 'border-rose-500/35 bg-rose-500/10 text-rose-200'
                    : log.level === 'move'
                      ? 'border-violet-500/30 bg-violet-500/10 text-violet-100'
                      : log.level === 'warning' || log.level === 'error'
                        ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                        : 'border-zinc-800 bg-zinc-950/70 text-zinc-300';

              return (
                <div
                  key={log.id}
                  className={`rounded-lg border px-2.5 py-2 text-[0.82rem] ${color}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="leading-snug">{log.message}</span>
                    <span className="shrink-0 font-mono text-[9px] opacity-65">
                      {time}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
