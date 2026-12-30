'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Gift,
  HeartHandshake,
  RefreshCw,
  Save,
  Search,
  Shirt,
  SmilePlus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  botApi,
  BotStatusSnapshot,
  PublicBotConfig,
  SimapEmoteKey,
  SimapRoom,
  WorldStatusSnapshot,
} from '@/lib/api';

interface Props {
  config: PublicBotConfig;
  rooms: SimapRoom[];
  selectedRoomId: string;
  simapConnected: boolean;
  onUpdated: (cfg: PublicBotConfig, status: BotStatusSnapshot) => void;
}

const EMOTES: Array<{ key: SimapEmoteKey; icon: string; label: string }> = [
  { key: 'wave', icon: '👋', label: 'Chào' },
  { key: 'thumbs_up', icon: '👍', label: 'Like' },
  { key: 'heart', icon: '❤️', label: 'Tim' },
  { key: 'laugh', icon: '😂', label: 'Cười' },
  { key: 'coffee', icon: '☕', label: 'Cà phê' },
];

const STATUS_OPTIONS: Array<{ key: string | null; icon: string; label: string }> = [
  { key: 'busy', icon: '🔴', label: 'Busy' },
  { key: 'in_call', icon: '🎙️', label: 'In call' },
  { key: 'chill', icon: '😎', label: 'Chill' },
  { key: 'need_help', icon: '🆘', label: 'Help' },
  { key: null, icon: '✕', label: 'Xóa' },
];

export default function WorldNpcKudosTab({
  config,
  rooms,
  selectedRoomId,
  simapConnected,
  onUpdated,
}: Props) {
  const [npcMirrorEmotes, setNpcMirrorEmotes] = useState(
    config.npcMirrorEmotes ?? true,
  );
  const [npcGreetArrivals, setNpcGreetArrivals] = useState(
    config.npcGreetArrivals ?? true,
  );
  const [npcCelebrateRps, setNpcCelebrateRps] = useState(
    config.npcCelebrateRps ?? true,
  );
  const [npcAutoOutfit, setNpcAutoOutfit] = useState(
    config.npcAutoOutfit ?? false,
  );
  const [npcOutfitIntervalMinutes, setNpcOutfitIntervalMinutes] = useState(
    config.npcOutfitIntervalMinutes ?? 30,
  );
  const [npcSkipDetectiveEnabled, setNpcSkipDetectiveEnabled] = useState(
    config.npcSkipDetectiveEnabled ?? true,
  );
  const [npcSkipDetectiveAnnounceChat, setNpcSkipDetectiveAnnounceChat] =
    useState(config.npcSkipDetectiveAnnounceChat ?? true);
  const [
    npcSkipDetectiveOnlyWhenSuspectFound,
    setNpcSkipDetectiveOnlyWhenSuspectFound,
  ] = useState(config.npcSkipDetectiveOnlyWhenSuspectFound ?? false);

  useEffect(() => {
    setNpcSkipDetectiveEnabled(config.npcSkipDetectiveEnabled ?? true);
    setNpcSkipDetectiveAnnounceChat(config.npcSkipDetectiveAnnounceChat ?? true);
    setNpcSkipDetectiveOnlyWhenSuspectFound(
      config.npcSkipDetectiveOnlyWhenSuspectFound ?? false,
    );
  }, [
    config.npcSkipDetectiveEnabled,
    config.npcSkipDetectiveAnnounceChat,
    config.npcSkipDetectiveOnlyWhenSuspectFound,
  ]);

  const [kudosAutoReturn, setKudosAutoReturn] = useState(
    config.kudosAutoReturn ?? true,
  );
  const [kudosReturnReason, setKudosReturnReason] = useState(
    config.kudosReturnReason ||
      'Thanks for the cookie! Sending kudos right back 🍪✨',
  );
  const [kudosDailyDistributeEnabled, setKudosDailyDistributeEnabled] =
    useState(config.kudosDailyDistributeEnabled ?? false);
  const [kudosDailyDistributeHour, setKudosDailyDistributeHour] = useState(
    config.kudosDailyDistributeHour ?? 17,
  );
  const [kudosDailyDistributeMaxPerDay, setKudosDailyDistributeMaxPerDay] =
    useState(config.kudosDailyDistributeMaxPerDay ?? 5);
  const [favoriteIds, setFavoriteIds] = useState<string[]>(
    config.kudosFavoriteMemberIds || [],
  );
  const [favoriteNames, setFavoriteNames] = useState<Record<string, string>>({});

  const [memberQuery, setMemberQuery] = useState('');
  const [memberResults, setMemberResults] = useState<
    Array<{ id: string; displayName: string }>
  >([]);

  const [world, setWorld] = useState<WorldStatusSnapshot | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeRoomId =
    selectedRoomId || config.enabledRoomIds[0] || rooms[0]?.id || '';

  const loadWorld = useCallback(async (refresh = false) => {
    try {
      const data = await botApi.getWorldStatus(refresh);
      setWorld(data);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadWorld(true);
    const timer = setInterval(() => {
      void loadWorld(false);
    }, 5000);
    return () => clearInterval(timer);
  }, [loadWorld]);

  useEffect(() => {
    if (!simapConnected || !memberQuery.trim()) {
      setMemberResults([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      botApi
        .searchMentionable(memberQuery.trim())
        .then((res) => {
          if (!cancelled) setMemberResults(res.slice(0, 8));
        })
        .catch(() => {});
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [memberQuery, simapConnected]);

  const handleSave = async () => {
    setSaving(true);
    setSavedToast(false);
    setError(null);
    try {
      const res = await botApi.updateConfig({
        npcMirrorEmotes,
        npcGreetArrivals,
        npcCelebrateRps,
        npcAutoOutfit,
        npcOutfitIntervalMinutes,
        npcSkipDetectiveEnabled,
        npcSkipDetectiveAnnounceChat,
        npcSkipDetectiveOnlyWhenSuspectFound,
        kudosAutoReturn,
        kudosReturnReason,
        kudosDailyDistributeEnabled,
        kudosDailyDistributeHour,
        kudosDailyDistributeMaxPerDay,
        kudosFavoriteMemberIds: favoriteIds,
      });
      onUpdated(res.config, res.status);
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleEmote = async (emote: SimapEmoteKey) => {
    if (!activeRoomId) return;
    setBusy(true);
    setError(null);
    try {
      const st = await botApi.sendWorldEmote(activeRoomId, emote);
      setWorld(st);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRotateOutfit = async () => {
    setBusy(true);
    setError(null);
    try {
      const st = await botApi.rotateOutfitNow();
      setWorld(st);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSetStatus = async (statusKey: string | null) => {
    setBusy(true);
    setError(null);
    try {
      const st = await botApi.setStatusBubble(statusKey);
      setWorld(st);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSendOneKudos = async (memberId: string, displayName: string) => {
    setBusy(true);
    setError(null);
    try {
      const st = await botApi.sendManualKudos({
        memberId,
        displayName,
        reason: kudosReturnReason,
      });
      setWorld(st);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const addFavorite = (memberId: string, displayName: string) => {
    if (!favoriteIds.includes(memberId)) {
      setFavoriteIds([...favoriteIds, memberId]);
    }
    setFavoriteNames((prev) => ({ ...prev, [memberId]: displayName }));
    setMemberQuery('');
    setMemberResults([]);
  };

  const handleDistributeNow = async () => {
    setBusy(true);
    setError(null);
    try {
      // Persist favorites first so distribute uses them
      const res = await botApi.updateConfig({
        kudosFavoriteMemberIds: favoriteIds,
        kudosDailyDistributeMaxPerDay,
        kudosReturnReason,
      });
      onUpdated(res.config, res.status);
      const st = await botApi.distributeKudosNow();
      setWorld(st);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleQuickSkipToggle = async (
    patch: Partial<{
      npcSkipDetectiveEnabled: boolean;
      npcSkipDetectiveAnnounceChat: boolean;
      npcSkipDetectiveOnlyWhenSuspectFound: boolean;
    }>,
  ) => {
    if (typeof patch.npcSkipDetectiveEnabled === 'boolean') {
      setNpcSkipDetectiveEnabled(patch.npcSkipDetectiveEnabled);
    }
    if (typeof patch.npcSkipDetectiveAnnounceChat === 'boolean') {
      setNpcSkipDetectiveAnnounceChat(patch.npcSkipDetectiveAnnounceChat);
    }
    if (typeof patch.npcSkipDetectiveOnlyWhenSuspectFound === 'boolean') {
      setNpcSkipDetectiveOnlyWhenSuspectFound(
        patch.npcSkipDetectiveOnlyWhenSuspectFound,
      );
    }
    setBusy(true);
    setError(null);
    try {
      const res = await botApi.updateConfig(patch);
      onUpdated(res.config, res.status);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const budget = world?.kudosBudget;
  const remainingPct =
    budget && budget.weeklyBudget > 0
      ? Math.round((budget.remaining / budget.weeklyBudget) * 100)
      : 0;

  return (
    <div className="space-y-3.5">
      {/* SECTION 0: SKIP MUSIC DETECTIVE */}
      <div
        className={`rounded-xl border p-3 space-y-2.5 transition ${
          npcSkipDetectiveEnabled
            ? 'border-rose-500/35 bg-rose-500/5'
            : 'border-zinc-800 bg-zinc-900/40'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-200">
              <span>🕵️‍♂️</span>
              Thám tử Bắt Skip Nhạc
            </div>
            <p className="mt-0.5 text-[0.75rem] text-zinc-400">
              Đã bắt: {world?.stats.skipsDetected ?? 0} · Phí skip{' '}
              {world?.skipPrice ?? 2} 🍪
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void handleQuickSkipToggle({
                npcSkipDetectiveEnabled: !npcSkipDetectiveEnabled,
              })
            }
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[0.82rem] font-semibold transition disabled:opacity-50 ${
              npcSkipDetectiveEnabled
                ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200 hover:bg-rose-500/20 hover:border-rose-500/50 hover:text-rose-200'
                : 'border-zinc-700 bg-zinc-800 text-zinc-300 hover:border-emerald-500/50 hover:bg-emerald-500/15 hover:text-emerald-200'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                npcSkipDetectiveEnabled ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-500'
              }`}
            />
            {npcSkipDetectiveEnabled ? 'Đang BẬT · Bấm để TẮT' : 'Đã TẮT · Bấm để BẬT'}
          </button>
        </div>

        <div className="rounded-lg border border-zinc-800/80 bg-zinc-950/70 px-2.5 py-2 text-[0.82rem]">
          {world?.nowPlaying ? (
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-zinc-100">
                🎵 <span className="font-medium">{world.nowPlaying.title}</span>
                {world.nowPlaying.addedByName && (
                  <span className="text-zinc-400">
                    {' '}
                    · bởi {world.nowPlaying.addedByName}
                  </span>
                )}
              </span>
              <span className="shrink-0 font-mono text-[0.75rem] text-emerald-400">
                LIVE
              </span>
            </div>
          ) : (
            <span className="text-zinc-500">
              🔇 Phòng chưa phát nhạc (đang chờ tín hiệu SSE)...
            </span>
          )}
        </div>

        {npcSkipDetectiveEnabled && (
          <div className="space-y-1.5">
            <label className="flex cursor-pointer items-center justify-between rounded-lg border border-zinc-800/80 bg-zinc-950/50 px-2.5 py-2">
              <div>
                <p className="text-[0.82rem] font-medium text-zinc-100">
                  📢 Tự nhắn bóc phốt lên khung chat phòng
                </p>
                <p className="text-[0.75rem] text-zinc-400">
                  Tắt mục này để chỉ ghi log bí mật ở đây, không nhắn ra chat
                </p>
              </div>
              <input
                type="checkbox"
                checked={npcSkipDetectiveAnnounceChat}
                disabled={busy}
                onChange={(e) =>
                  void handleQuickSkipToggle({
                    npcSkipDetectiveAnnounceChat: e.target.checked,
                  })
                }
                className="h-4 w-4 accent-rose-500"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between rounded-lg border border-zinc-800/80 bg-zinc-950/50 px-2.5 py-2">
              <div>
                <p className="text-[0.82rem] font-medium text-zinc-100">
                  🎯 Chỉ nhắn chat khi bắt trúng nghi phạm Top 10
                </p>
                <p className="text-[0.75rem] text-zinc-400">
                  Tắt mục này nếu muốn bot vẫn báo vui khi thủ phạm ngoài Top 10
                </p>
              </div>
              <input
                type="checkbox"
                checked={npcSkipDetectiveOnlyWhenSuspectFound}
                disabled={busy}
                onChange={(e) =>
                  void handleQuickSkipToggle({
                    npcSkipDetectiveOnlyWhenSuspectFound: e.target.checked,
                  })
                }
                className="h-4 w-4 accent-rose-500"
              />
            </label>
          </div>
        )}
      </div>

      {/* SECTION 1: FREE KUDOS BUDGET & AUTO-RETURN (#4) */}
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
            <HeartHandshake className="h-4 w-4 text-amber-400" />
            Quỹ Kudos miễn phí (0 tốn ví chính)
          </div>
          <button
            type="button"
            onClick={() => void loadWorld(true)}
            className="inline-flex items-center gap-1 text-[0.75rem] text-amber-200/80 hover:text-amber-100"
          >
            <RefreshCw className="h-3 w-3" />
            Làm mới
          </button>
        </div>

        <div className="flex items-baseline justify-between">
          <span className="font-mono text-lg font-bold text-amber-100">
            {budget ? `${budget.remaining} / ${budget.weeklyBudget}` : '—'}
            <span className="ml-1.5 text-[0.75rem] font-normal text-amber-200/75">
              lượt còn tuần này (+{budget?.points ?? 5} 🍪/lượt)
            </span>
          </span>
        </div>

        {budget && (
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              className="h-full rounded-full bg-amber-400 transition-all"
              style={{ width: `${remainingPct}%` }}
            />
          </div>
        )}

        <label className="flex cursor-pointer items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950/60 px-2.5 py-2">
          <div>
            <p className="text-xs font-medium text-zinc-100">
              🤝 Tự trả lễ Kudos miễn phí
            </p>
            <p className="text-[0.75rem] text-zinc-400">
              Ai tặng Kudos cho bạn → tự tặng lại 1 lượt miễn phí (+5 🍪)
            </p>
          </div>
          <input
            type="checkbox"
            checked={kudosAutoReturn}
            onChange={(e) => setKudosAutoReturn(e.target.checked)}
            className="h-4 w-4 accent-amber-400"
          />
        </label>

        <div>
          <label className="mb-1 block text-[0.75rem] text-zinc-400">
            Lời nhắn kèm Kudos
          </label>
          <input
            type="text"
            value={kudosReturnReason}
            onChange={(e) => setKudosReturnReason(e.target.value)}
            className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-amber-400 focus:outline-none"
          />
        </div>

        {/* Search colleague to gift 1-click OR add to favorites */}
        <div>
          <label className="mb-1 block text-[0.75rem] text-zinc-400">
            Tìm đồng nghiệp (tặng nhanh 1-click hoặc thêm vào danh sách chia cuối ngày)
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-zinc-500" />
            <input
              type="text"
              value={memberQuery}
              onChange={(e) => setMemberQuery(e.target.value)}
              placeholder="Gõ tên đồng nghiệp..."
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950 py-1.5 pl-8 pr-2.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-amber-400 focus:outline-none"
            />
          </div>
          {memberResults.length > 0 && (
            <div className="mt-1.5 space-y-1 rounded-lg border border-zinc-800 bg-zinc-950 p-1.5">
              {memberResults.map((m) => (
                <div
                  key={m.id}
                  className="flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs hover:bg-zinc-900"
                >
                  <span className="truncate text-zinc-200">{m.displayName}</span>
                  <div className="flex shrink-0 gap-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSendOneKudos(m.id, m.displayName)}
                      className="rounded bg-amber-500/20 px-2 py-0.5 text-[0.75rem] font-medium text-amber-200 hover:bg-amber-500/30"
                    >
                      Tặng ngay
                    </button>
                    <button
                      type="button"
                      onClick={() => addFavorite(m.id, m.displayName)}
                      className="rounded bg-zinc-800 px-2 py-0.5 text-[0.75rem] text-zinc-300 hover:bg-zinc-700"
                    >
                      + Bạn thân
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Favorites + Daily auto-distribute */}
        {favoriteIds.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {favoriteIds.map((id) => (
              <span
                key={id}
                className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[0.75rem] text-amber-200"
              >
                {favoriteNames[id] || id.slice(0, 8)}
                <button
                  type="button"
                  onClick={() =>
                    setFavoriteIds(favoriteIds.filter((x) => x !== id))
                  }
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-950/60 px-2.5 py-2">
          <label className="flex cursor-pointer items-center gap-2 text-[0.82rem] text-zinc-200">
            <input
              type="checkbox"
              checked={kudosDailyDistributeEnabled}
              onChange={(e) => setKudosDailyDistributeEnabled(e.target.checked)}
              className="h-3.5 w-3.5 accent-amber-400"
            />
            <span>Tự chia lúc {kudosDailyDistributeHour}h (T2–T6)</span>
          </label>
          <div className="flex items-center gap-1">
            <input
              type="number"
              min={0}
              max={23}
              value={kudosDailyDistributeHour}
              onChange={(e) =>
                setKudosDailyDistributeHour(Number(e.target.value) || 17)
              }
              title="Giờ tự chia"
              className="w-11 rounded border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 text-center text-[0.82rem]"
            />
            <span className="text-[0.75rem] text-zinc-500">h ·</span>
            <input
              type="number"
              min={1}
              max={50}
              value={kudosDailyDistributeMaxPerDay}
              onChange={(e) =>
                setKudosDailyDistributeMaxPerDay(Number(e.target.value) || 5)
              }
              title="Số lượt chia mỗi ngày"
              className="w-11 rounded border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 text-center text-[0.82rem]"
            />
            <span className="text-[0.75rem] text-zinc-500">lượt</span>
          </div>
        </div>

        {favoriteIds.length > 0 && (
          <button
            type="button"
            disabled={busy || !simapConnected}
            onClick={handleDistributeNow}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-[0.82rem] font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-40"
          >
            <Gift className="h-3.5 w-3.5" />
            Chia ngay {kudosDailyDistributeMaxPerDay} Kudos miễn phí cho danh sách bạn thân
          </button>
        )}
      </div>

      {/* SECTION 2: LIVING PIXEL NPC ON MAP (#2) */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
            <SmilePlus className="h-4 w-4" />
            NPC Sống trên Bản Đồ Pixel
          </span>
          <span className="text-[0.75rem] text-zinc-500">
            Tủ đồ: {world?.unlockedItemsCount ?? 0} món
          </span>
        </div>

        {/* 1-Click Quick Emotes */}
        <div className="grid grid-cols-5 gap-1.5">
          {EMOTES.map((em) => (
            <button
              key={em.key}
              type="button"
              disabled={busy || !simapConnected || !activeRoomId}
              onClick={() => void handleEmote(em.key)}
              title={`Thả ${em.label} lên bản đồ`}
              className="flex flex-col items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900/90 py-1.5 text-sm transition hover:border-emerald-500/50 hover:bg-emerald-500/10 disabled:opacity-40"
            >
              <span>{em.icon}</span>
              <span className="mt-0.5 text-[9px] text-zinc-400">{em.label}</span>
            </button>
          ))}
        </div>

        {/* NPC Behavior Toggles */}
        <div className="space-y-1.5">
          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-zinc-800/80 bg-zinc-900/50 px-2.5 py-2">
            <div>
              <p className="text-[0.82rem] font-medium text-zinc-100">
                🪞 Gương soi Emote
              </p>
              <p className="text-[0.75rem] text-zinc-500">
                Ai trong phòng thả emote gì → nhân vật bạn tự đáp lại y hệt
              </p>
            </div>
            <input
              type="checkbox"
              checked={npcMirrorEmotes}
              onChange={(e) => setNpcMirrorEmotes(e.target.checked)}
              className="h-4 w-4 accent-emerald-500"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-zinc-800/80 bg-zinc-900/50 px-2.5 py-2">
            <div>
              <p className="text-[0.82rem] font-medium text-zinc-100">
                👋 Vẫy tay chào người mới vào phòng
              </p>
              <p className="text-[0.75rem] text-zinc-500">
                Tự thả 👋 trên map khi đồng nghiệp vừa check-in vào phòng
              </p>
            </div>
            <input
              type="checkbox"
              checked={npcGreetArrivals}
              onChange={(e) => setNpcGreetArrivals(e.target.checked)}
              className="h-4 w-4 accent-emerald-500"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-zinc-800/80 bg-zinc-900/50 px-2.5 py-2">
            <div>
              <p className="text-[0.82rem] font-medium text-zinc-100">
                🏆 Ăn mừng trên map khi thắng Kéo Búa Bao
              </p>
              <p className="text-[0.75rem] text-zinc-500">
                Thả ❤️ / 👍 ăn mừng ngay cạnh sàn đấu sau mỗi trận thắng
              </p>
            </div>
            <input
              type="checkbox"
              checked={npcCelebrateRps}
              onChange={(e) => setNpcCelebrateRps(e.target.checked)}
              className="h-4 w-4 accent-emerald-500"
            />
          </label>

          <div className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-zinc-900/50 px-2.5 py-2">
            <label className="flex cursor-pointer items-center gap-2 text-[0.82rem] text-zinc-100">
              <input
                type="checkbox"
                checked={npcAutoOutfit}
                onChange={(e) => setNpcAutoOutfit(e.target.checked)}
                className="h-4 w-4 accent-violet-500"
              />
              <span>👗 Tự xoay trang phục mỗi</span>
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={5}
                max={240}
                value={npcOutfitIntervalMinutes}
                onChange={(e) =>
                  setNpcOutfitIntervalMinutes(
                    Math.max(5, Number(e.target.value) || 30),
                  )
                }
                className="w-12 rounded border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 text-center text-[0.82rem]"
              />
              <span className="text-[0.75rem] text-zinc-500">phút</span>
            </div>
          </div>
        </div>

        {/* 1-Click Official Simap Status Buttons + Instant Outfit Swap */}
        <div>
          <p className="mb-1.5 text-[0.75rem] text-zinc-400">
            Trạng thái nhân vật trên Simap (1-click)
          </p>
          <div className="grid grid-cols-5 gap-1.5">
            {STATUS_OPTIONS.map((opt) => (
              <button
                key={opt.key ?? 'clear'}
                type="button"
                disabled={busy || !simapConnected}
                onClick={() => void handleSetStatus(opt.key)}
                className="flex flex-col items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900/90 py-1.5 text-xs transition hover:border-sky-500/50 hover:bg-sky-500/10 disabled:opacity-40"
              >
                <span>{opt.icon}</span>
                <span className="mt-0.5 text-[9px] text-zinc-300">
                  {opt.label}
                </span>
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          disabled={busy || !simapConnected}
          onClick={handleRotateOutfit}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-violet-500/40 bg-violet-500/15 px-3 py-1.5 text-[0.82rem] font-semibold text-violet-200 hover:bg-violet-500/25 disabled:opacity-40"
        >
          <Shirt className="h-3.5 w-3.5" />
          🎲 Đổi trang phục ngẫu nhiên từ tủ đồ ngay
        </button>
      </div>

      {error && (
        <div className="flex items-start gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-2.5 py-2 text-[0.82rem] text-rose-200">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {/* Save Button */}
      <button
        type="button"
        onClick={handleSave}
        disabled={saving}
        className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
      >
        {savedToast ? (
          <>
            <CheckCircle2 className="h-3.5 w-3.5" />
            Đã lưu cài đặt NPC & Kudos!
          </>
        ) : (
          <>
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Đang lưu...' : 'Lưu cài đặt NPC & Kudos'}
          </>
        )}
      </button>

      {/* Activity Log */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
            <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
            Nhật ký NPC & Kudos
          </span>
          {(world?.logs.length ?? 0) > 0 && (
            <button
              type="button"
              onClick={async () => {
                await botApi.clearWorldLogs();
                await loadWorld(false);
              }}
              className="inline-flex items-center gap-1 text-[0.75rem] text-zinc-400 hover:text-zinc-200"
            >
              <Trash2 className="h-3 w-3" />
              Xóa
            </button>
          )}
        </div>
        <div className="max-h-40 space-y-1.5 overflow-y-auto pr-0.5">
          {!world?.logs?.length ? (
            <p className="rounded-xl border border-dashed border-zinc-800 p-3.5 text-center text-[0.82rem] text-zinc-500">
              Chưa có hoạt động NPC/Kudos nào. Thử bấm 1 nút Emote hoặc Đổi trang phục ở trên xem!
            </p>
          ) : (
            world.logs.map((item) => {
              const time = new Date(item.timestamp).toLocaleTimeString('vi-VN', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              });
              return (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2.5 py-1.5 text-[0.82rem] text-zinc-200"
                >
                  <span className="leading-snug">{item.message}</span>
                  <span className="shrink-0 font-mono text-[9px] text-zinc-500">
                    {time}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
