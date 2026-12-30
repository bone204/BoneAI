'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cookie,
  Disc3,
  Headphones,
  ListMusic,
  Loader2,
  Music2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  SkipForward,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  botApi,
  BotStatusSnapshot,
  RoomMusicSnapshot,
  SimapMusicLibraryTrack,
  SimapRoom,
} from '@/lib/api';

interface Props {
  rooms: SimapRoom[];
  selectedRoomId: string;
  status: BotStatusSnapshot | null;
  liveMusicPush: { roomId: string; seq: number } | null;
}

type MusicTab = 'queue' | 'library' | 'upload';
type LibraryFilter = 'all' | 'mine';

function formatDuration(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return '0:00';
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function formatPriceBadge(price: number | null | undefined): string {
  if (price === null || price === undefined) return '';
  return price <= 0 ? 'Miễn phí' : `${price} 🍪`;
}

export default function RoomMusicPanel({
  rooms,
  selectedRoomId,
  status,
  liveMusicPush,
}: Props) {
  const [musicRoomOverride, setMusicRoomOverride] = useState<string>('');
  const [tab, setTab] = useState<MusicTab>('queue');
  const [libraryFilter, setLibraryFilter] = useState<LibraryFilter>('all');

  const [snapshot, setSnapshot] = useState<RoomMusicSnapshot | null>(null);
  const [tracks, setTracks] = useState<SimapMusicLibraryTrack[]>([]);
  const [libraryLoaded, setLibraryLoaded] = useState(false);

  const [loading, setLoading] = useState(false);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [queueSearch, setQueueSearch] = useState('');
  const [librarySearch, setLibrarySearch] = useState('');
  const [skipConfirmOpen, setSkipConfirmOpen] = useState(false);
  const [deleteTrackConfirmId, setDeleteTrackConfirmId] = useState<string | null>(
    null,
  );

  // Upload MP3 form state
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadArtist, setUploadArtist] = useState('');
  const [uploadLicenceConfirmed, setUploadLicenceConfirmed] = useState(true);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Synced room audio player & preview player
  const [listenEnabled, setListenEnabled] = useState(false);
  const [audioLoading, setAudioLoading] = useState(false);
  const [volume, setVolume] = useState(0.6);
  const [previewTrackId, setPreviewTrackId] = useState<string | null>(null);
  const roomAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const loadedRoomTrackIdRef = useRef<string | null>(null);
  const roomTrackStartedAtRef = useRef<number | null>(null);

  // Live ticker for progress bar
  const [nowMs, setNowMs] = useState(() => Date.now());
  const clockOffsetRef = useRef(0);

  const selfMemberId = status?.simapUser?.memberId || '';
  const selfDisplayName = status?.simapUser?.displayName || '';

  const isTrackOwnedByMe = useCallback(
    (t: SimapMusicLibraryTrack) =>
      Boolean(t.own || t.uploadedByMe || t.canDelete) ||
      (Boolean(selfMemberId) && t.uploadedBy?.memberId === selfMemberId) ||
      (Boolean(selfDisplayName) &&
        (t.uploadedByName === selfDisplayName ||
          t.uploadedBy?.name === selfDisplayName)),
    [selfMemberId, selfDisplayName],
  );

  // Default to selectedRoomId, or prefer a room with musicLounge if selected has none
  const defaultLoungeRoom = useMemo(
    () => rooms.find((r) => r.musicLounge) || rooms.find((r) => r.lobby) || rooms[0] || null,
    [rooms],
  );

  const activeMusicRoomId =
    musicRoomOverride || selectedRoomId || defaultLoungeRoom?.id || '';
  const activeMusicRoom =
    rooms.find((r) => r.id === activeMusicRoomId) || null;

  // Sync musicRoomOverride reset when selectedRoomId changes if user hasn't pinned another room
  useEffect(() => {
    if (selectedRoomId && musicRoomOverride && selectedRoomId === musicRoomOverride) {
      setMusicRoomOverride('');
    }
  }, [selectedRoomId, musicRoomOverride]);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    setError(null);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const loadRoomMusic = useCallback(
    async (roomId: string, silent = false) => {
      if (!roomId || !status?.simapConnected) return;
      if (!silent) setLoading(true);
      try {
        const res = await botApi.getRoomMusic(roomId);
        setSnapshot(res);
        if (typeof res.state?.serverTimeMs === 'number') {
          clockOffsetRef.current = res.state.serverTimeMs - Date.now();
        }
        if (!silent) setError(null);
      } catch (err) {
        if (!silent) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [status?.simapConnected],
  );

  const loadLibrary = useCallback(
    async (force = false) => {
      if (!status?.simapConnected) return;
      if (libraryLoaded && !force) return;
      setLibraryLoading(true);
      try {
        const res = await botApi.getMusicTracks();
        setTracks(Array.isArray(res.tracks) ? res.tracks : []);
        setLibraryLoaded(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLibraryLoading(false);
      }
    },
    [status?.simapConnected, libraryLoaded],
  );

  // Initial & room change load
  useEffect(() => {
    setSkipConfirmOpen(false);
    if (activeMusicRoomId && status?.simapConnected) {
      void loadRoomMusic(activeMusicRoomId, false);
    } else {
      setSnapshot(null);
    }
  }, [activeMusicRoomId, status?.simapConnected, loadRoomMusic]);

  // Load library automatically when connected or switching to library tab
  useEffect(() => {
    if (status?.simapConnected && (tab === 'library' || !libraryLoaded)) {
      void loadLibrary(false);
    }
  }, [status?.simapConnected, tab, libraryLoaded, loadLibrary]);

  // React instantly to NestJS SSE music push
  useEffect(() => {
    if (
      liveMusicPush &&
      activeMusicRoomId &&
      liveMusicPush.roomId === activeMusicRoomId &&
      status?.simapConnected
    ) {
      void loadRoomMusic(activeMusicRoomId, true);
    }
  }, [liveMusicPush, activeMusicRoomId, status?.simapConnected, loadRoomMusic]);

  // Light 8s fallback sync so progress & queue stay fresh even when bot watcher is OFF
  useEffect(() => {
    if (!activeMusicRoomId || !status?.simapConnected) return;
    const timer = setInterval(() => {
      void loadRoomMusic(activeMusicRoomId, true);
    }, 8_000);
    return () => clearInterval(timer);
  }, [activeMusicRoomId, status?.simapConnected, loadRoomMusic]);

  // Progress bar 1s ticker
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const musicState = snapshot?.state ?? null;
  const settings = snapshot?.settings ?? null;
  const balance = snapshot?.balance ?? null;
  const isLounge = musicState?.source === 'lounge';
  const isJukebox =
    musicState?.source === 'jukebox' && Boolean(musicState?.hasJukebox);
  const queue = useMemo(() => musicState?.queue ?? [], [musicState?.queue]);
  const playlist = useMemo(
    () => musicState?.playlist ?? [],
    [musicState?.playlist],
  );
  const currentQueueItem = isLounge ? queue[0] ?? null : null;
  const currentTrack = musicState?.track ?? currentQueueItem?.track ?? null;
  const currentTrackId = currentTrack?.id ?? null;
  const musicStatus = musicState?.status ?? 'stopped';
  const startedAtMs = musicState?.startedAtMs ?? null;
  roomTrackStartedAtRef.current = startedAtMs;

  const isOwnCurrentTrack = Boolean(
    selfMemberId && currentQueueItem?.addedBy?.memberId === selfMemberId,
  );

  const pointsEnabled = Boolean(settings?.enabled);
  const queuePrice = pointsEnabled ? (settings?.musicQueuePrice ?? 0) : null;
  const skipPrice = pointsEnabled
    ? isOwnCurrentTrack
      ? 0
      : (settings?.musicSkipPrice ?? 0)
    : null;
  const uploadPrice = pointsEnabled
    ? (settings?.musicUploadPrice ?? 0) + (settings?.musicQueuePrice ?? 0)
    : null;

  // Compute current playback elapsed ms
  const elapsedMs = useMemo(() => {
    if (!musicState || !currentTrack) return 0;
    if (musicState.status === 'paused') {
      return Math.max(0, musicState.pausedOffsetMs ?? 0);
    }
    if (
      musicState.status === 'playing' &&
      typeof musicState.startedAtMs === 'number'
    ) {
      const serverNow = nowMs + clockOffsetRef.current;
      const raw = serverNow - musicState.startedAtMs;
      return Math.max(0, Math.min(currentTrack.durationMs || raw, raw));
    }
    return 0;
  }, [musicState, currentTrack, nowMs]);

  const progressPct =
    currentTrack && currentTrack.durationMs > 0
      ? Math.min(100, Math.max(0, (elapsedMs / currentTrack.durationMs) * 100))
      : 0;

  // Synced room audio playback
  useEffect(() => {
    const audio = roomAudioRef.current;
    if (audio) audio.volume = volume;
    const preview = previewAudioRef.current;
    if (preview) preview.volume = volume;
  }, [volume]);

  const computeRoomTargetSec = useCallback(() => {
    const start = roomTrackStartedAtRef.current;
    if (typeof start !== 'number') return 0;
    return Math.max(0, (Date.now() + clockOffsetRef.current - start) / 1000);
  }, []);

  const syncAndPlayRoomAudio = useCallback(
    async (trackId: string, forceReload = false) => {
      const audio = roomAudioRef.current;
      if (!audio) return;

      const seekToLive = () => {
        const target = computeRoomTargetSec();
        if (
          Number.isFinite(audio.duration) &&
          audio.duration > 1 &&
          target < audio.duration - 1
        ) {
          if (Math.abs(audio.currentTime - target) > 2.5) {
            try {
              audio.currentTime = target;
            } catch {
              // ignore if not yet seekable
            }
          }
        }
      };

      if (forceReload || loadedRoomTrackIdRef.current !== trackId) {
        loadedRoomTrackIdRef.current = trackId;
        setAudioLoading(true);
        audio.src = botApi.getMusicTrackAudioUrl(trackId);
        audio.volume = volume;

        const onCanPlay = () => {
          seekToLive();
          setAudioLoading(false);
          void audio.play().catch((err) => {
            setError(
              `Trình duyệt chưa cho phát âm thanh (${err instanceof Error ? err.message : 'Autoplay blocked'}). Bấm lại nút Nghe nhé!`,
            );
            setListenEnabled(false);
          });
        };
        const onErr = () => {
          setAudioLoading(false);
          setError('Không tải được luồng âm thanh bài hát từ Simap.');
          setListenEnabled(false);
        };

        audio.addEventListener('canplay', onCanPlay, { once: true });
        audio.addEventListener('error', onErr, { once: true });
        audio.load();
        // Also invoke play() immediately inside user gesture if called from click
        void audio.play().catch(() => {});
      } else {
        seekToLive();
        if (audio.paused) {
          try {
            await audio.play();
          } catch (err) {
            setError(
              `Không phát được âm thanh: ${err instanceof Error ? err.message : String(err)}`,
            );
            setListenEnabled(false);
          }
        }
      }
    },
    [computeRoomTargetSec, volume],
  );

  useEffect(() => {
    const audio = roomAudioRef.current;
    if (!audio) return;

    if (
      !listenEnabled ||
      !currentTrackId ||
      musicStatus !== 'playing' ||
      previewTrackId
    ) {
      audio.pause();
      setAudioLoading(false);
      if (!listenEnabled) {
        loadedRoomTrackIdRef.current = null;
        audio.removeAttribute('src');
        audio.load();
      }
      return;
    }

    void syncAndPlayRoomAudio(currentTrackId, false);
  }, [
    listenEnabled,
    currentTrackId,
    musicStatus,
    startedAtMs,
    previewTrackId,
    syncAndPlayRoomAudio,
  ]);

  const handleToggleListen = () => {
    if (previewTrackId && previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current.removeAttribute('src');
      setPreviewTrackId(null);
    }

    if (listenEnabled) {
      setListenEnabled(false);
      return;
    }

    setError(null);
    setListenEnabled(true);
    // Start loading & playing right inside the click user-gesture so Chrome never blocks autoplay!
    if (currentTrackId && musicStatus === 'playing') {
      void syncAndPlayRoomAudio(currentTrackId, loadedRoomTrackIdRef.current !== currentTrackId);
    }
  };

  // Preview audio player
  const togglePreview = (trackId: string) => {
    const audio = previewAudioRef.current;
    if (!audio) return;
    if (previewTrackId === trackId) {
      audio.pause();
      audio.removeAttribute('src');
      setPreviewTrackId(null);
      return;
    }
    if (roomAudioRef.current) {
      roomAudioRef.current.pause();
    }
    setError(null);
    audio.volume = volume;
    audio.src = botApi.getMusicTrackAudioUrl(trackId);
    setPreviewTrackId(trackId);
    audio.load();
    void audio.play().catch((err) => {
      setPreviewTrackId(null);
      setError(
        `Không thể nghe thử bài này: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
  };

  // Filtered queue & library
  const filteredQueue = useMemo(() => {
    const q = queueSearch.trim().toLowerCase();
    if (!q) return queue;
    return queue.filter(
      (item) =>
        item.track.title.toLowerCase().includes(q) ||
        (item.track.artist || '').toLowerCase().includes(q) ||
        (item.addedBy?.name || '').toLowerCase().includes(q),
    );
  }, [queue, queueSearch]);

  const filteredLibrary = useMemo(() => {
    const q = librarySearch.trim().toLowerCase();
    return tracks.filter((t) => {
      if (t.hidden) return false;
      if (libraryFilter === 'mine' && !isTrackOwnedByMe(t)) {
        return false;
      }
      if (!q) return true;
      const uploaderName = t.uploadedByName || t.uploadedBy?.name || '';
      return (
        t.title.toLowerCase().includes(q) ||
        (t.artist || '').toLowerCase().includes(q) ||
        uploaderName.toLowerCase().includes(q)
      );
    });
  }, [tracks, librarySearch, libraryFilter, isTrackOwnedByMe]);

  const myTracksCount = useMemo(
    () => tracks.filter((t) => !t.hidden && isTrackOwnedByMe(t)).length,
    [tracks, isTrackOwnedByMe],
  );

  // Actions
  const handleAddQueue = async (track: SimapMusicLibraryTrack) => {
    if (!activeMusicRoomId || busyAction) return;
    setBusyAction(`add:${track.id}`);
    setError(null);
    try {
      const next = await botApi.addMusicQueueTrack(
        activeMusicRoomId,
        track.id,
        queuePrice,
      );
      setSnapshot(next);
      showNotice(`Đã thêm "${track.title}" vào hàng đợi!`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSkipCurrent = async () => {
    if (!activeMusicRoomId || !currentQueueItem || busyAction) return;
    setBusyAction(`skip:${currentQueueItem.id}`);
    setSkipConfirmOpen(false);
    setError(null);
    try {
      const next = await botApi.skipMusicQueueTrack(
        activeMusicRoomId,
        currentQueueItem.id,
        skipPrice,
      );
      setSnapshot(next);
      showNotice(
        next.skipped
          ? `Đã skip "${currentQueueItem.track.title}".`
          : 'Bài hát đã kết thúc trước đó (không bị trừ bánh quy).',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveQueueItem = async (itemId: string, title: string) => {
    if (!activeMusicRoomId || busyAction) return;
    setBusyAction(`remove:${itemId}`);
    setError(null);
    try {
      const next = await botApi.removeMusicQueueTrack(activeMusicRoomId, itemId);
      setSnapshot(next);
      showNotice(`Đã gỡ "${title}" khỏi hàng đợi.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteOwnTrack = async (track: SimapMusicLibraryTrack) => {
    if (busyAction) return;
    setBusyAction(`delete:${track.id}`);
    setDeleteTrackConfirmId(null);
    setError(null);
    try {
      await botApi.deleteOwnMusicTrack(track.id);
      setTracks((prev) => prev.filter((t) => t.id !== track.id));
      showNotice(`Đã xóa "${track.title}" khỏi thư viện.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleJukeboxAction = async (
    action: 'play' | 'pause' | 'skip' | 'pick' | 'add' | 'remove',
    trackId?: string,
    title?: string,
  ) => {
    if (!activeMusicRoomId || busyAction) return;
    setBusyAction(`jb:${action}:${trackId || ''}`);
    setError(null);
    try {
      const next = await botApi.controlJukebox(activeMusicRoomId, action, {
        trackId,
        currentTrackId: currentTrack?.id ?? null,
      });
      setSnapshot(next);
      if (title) {
        const labelMap: Record<string, string> = {
          pick: `Đang phát "${title}"`,
          add: `Đã thêm "${title}" vào playlist`,
          remove: `Đã gỡ "${title}" khỏi playlist`,
        };
        if (labelMap[action]) showNotice(labelMap[action]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handlePickMp3File = (file: File | null) => {
    setUploadFile(file);
    if (file && !uploadTitle.trim()) {
      const base = file.name.replace(/\.mp3$/i, '').replace(/[_-]+/g, ' ').trim();
      setUploadTitle(base);
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !activeMusicRoomId ||
      !uploadFile ||
      !uploadTitle.trim() ||
      !uploadLicenceConfirmed ||
      uploading
    ) {
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const res = await botApi.uploadMusicQueueTrack(
        activeMusicRoomId,
        uploadFile,
        {
          title: uploadTitle.trim(),
          artist: uploadArtist.trim() || undefined,
          licence: 'confirmed',
          expectedPrice: uploadPrice,
        },
      );
      setSnapshot(res.snapshot);
      setUploadFile(null);
      setUploadTitle('');
      setUploadArtist('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      void loadLibrary(true);
      setTab('queue');
      showNotice(`Đã upload & thêm "${res.track.title}" vào hàng đợi!`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  };

  const hasMusicSupport = isLounge || isJukebox;

  return (
    <div className="flex h-full min-h-[420px] flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/60 shadow-2xl lg:min-h-0">
      {/* Hidden Audio Elements */}
      <audio ref={roomAudioRef} preload="none" />
      <audio
        ref={previewAudioRef}
        preload="none"
        onEnded={() => setPreviewTrackId(null)}
      />

      {/* Ultra-Compact Single-Line Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-zinc-800 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-fuchsia-500/15 text-fuchsia-300">
            <Music2 className="h-4 w-4" />
          </div>
          {rooms.length > 1 && status?.simapConnected ? (
            <select
              value={activeMusicRoomId}
              onChange={(e) => setMusicRoomOverride(e.target.value)}
              title="Chọn phòng nhạc"
              className="max-w-[140px] truncate rounded-lg border border-zinc-700/80 bg-zinc-950 px-2 py-1 text-xs font-bold text-zinc-100 focus:border-fuchsia-500 focus:outline-none"
            >
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name || r.code}
                  {r.musicLounge ? ' 🎵' : ''}
                </option>
              ))}
            </select>
          ) : (
            <h2 className="truncate text-xs font-bold text-zinc-100">
              {activeMusicRoom
                ? activeMusicRoom.name || activeMusicRoom.code
                : 'Nhạc Simap'}
            </h2>
          )}
          {isLounge && (
            <span className="hidden xl:inline-block shrink-0 rounded bg-fuchsia-500/15 px-1.5 py-0.5 text-[0.68rem] font-medium text-fuchsia-300">
              Lounge
            </span>
          )}
          {isJukebox && (
            <span className="hidden xl:inline-block shrink-0 rounded bg-sky-500/15 px-1.5 py-0.5 text-[0.68rem] font-medium text-sky-300">
              Jukebox
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {balance !== null && (
            <span
              title="Số bánh quy hiện có của bạn"
              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-xs font-semibold text-amber-300"
            >
              <Cookie className="h-3 w-3" />
              {balance}
            </span>
          )}
          <button
            type="button"
            disabled={!activeMusicRoomId || !status?.simapConnected || loading}
            onClick={() => {
              void loadRoomMusic(activeMusicRoomId, false);
              void loadLibrary(true);
            }}
            title="Làm mới trạng thái nhạc & thư viện"
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-800 text-zinc-300 transition hover:bg-zinc-700 disabled:opacity-40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Alerts */}
      {error && (
        <div className="mx-3.5 mt-3 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
          <span className="break-words">{error}</span>
        </div>
      )}
      {notice && (
        <div className="mx-3.5 mt-3 flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          <span>{notice}</span>
        </div>
      )}

      {/* Body */}
      {!status?.simapConnected ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-zinc-700 bg-zinc-950 text-zinc-400">
            <Music2 className="h-6 w-6" />
          </div>
          <p className="text-xs leading-relaxed text-zinc-400">
            Kết nối Simap bên trái để xem hàng đợi, chọn nhạc và nghe trực tiếp.
          </p>
        </div>
      ) : loading && !musicState ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-xs text-zinc-400">
          <Loader2 className="h-4 w-4 animate-spin" />
          Đang tải nhạc phòng...
        </div>
      ) : musicState && !hasMusicSupport ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-zinc-700 bg-zinc-950 text-zinc-400">
            <Music2 className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-zinc-200">
              Phòng này chưa có máy phát nhạc
            </p>
            <p className="text-xs text-zinc-400">
              Bạn có thể chuyển sang phòng có Music Lounge để chọn & nghe nhạc mà vẫn giữ nguyên khung chat.
            </p>
          </div>
          {defaultLoungeRoom && defaultLoungeRoom.id !== activeMusicRoomId && (
            <button
              type="button"
              onClick={() => setMusicRoomOverride(defaultLoungeRoom.id)}
              className="mt-1 inline-flex items-center gap-1.5 rounded-xl bg-fuchsia-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-fuchsia-500"
            >
              <Music2 className="h-3.5 w-3.5" />
              Mở nhạc phòng {defaultLoungeRoom.name}
            </button>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Prominent Now Playing Card */}
          <div className="m-2.5 mb-2 shrink-0 rounded-xl border border-fuchsia-500/25 bg-gradient-to-br from-zinc-950 via-zinc-950 to-fuchsia-950/30 p-3.5 shadow-lg">
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex min-w-0 items-start gap-2.5">
                <div
                  className={`mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${
                    musicState?.status === 'playing'
                      ? 'border-fuchsia-500/50 bg-fuchsia-500/20 text-fuchsia-300 shadow-md shadow-fuchsia-500/15'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-500'
                  }`}
                >
                  <Disc3
                    className={`h-6 w-6 ${
                      musicState?.status === 'playing' ? 'animate-spin' : ''
                    }`}
                    style={{ animationDuration: '5s' }}
                  />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[0.72rem] font-bold uppercase tracking-wider text-fuchsia-400">
                      {musicState?.status === 'playing'
                        ? 'Đang phát'
                        : musicState?.status === 'paused'
                          ? 'Tạm dừng'
                          : 'Trống'}
                    </span>
                    {currentQueueItem?.addedBy?.name && (
                      <span className="truncate text-[0.75rem] text-zinc-400">
                        · {currentQueueItem.addedBy.name}
                      </span>
                    )}
                  </div>
                  <p
                    title={currentTrack?.title || ''}
                    className="mt-0.5 line-clamp-2 text-base font-bold leading-snug text-zinc-50"
                  >
                    {currentTrack ? currentTrack.title : 'Chưa có bài nào đang phát'}
                  </p>
                  {currentTrack?.artist && (
                    <p className="mt-0.5 truncate text-xs text-zinc-300">
                      {currentTrack.artist}
                    </p>
                  )}
                </div>
              </div>

              {/* Listen Live Toggle */}
              <button
                type="button"
                onClick={handleToggleListen}
                title={
                  listenEnabled
                    ? 'Tắt nghe nhạc phòng tại BoneAI'
                    : 'Bật nghe nhạc đồng bộ trực tiếp tại BoneAI'
                }
                className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                  listenEnabled
                    ? 'border-emerald-500/40 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
                    : 'border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800'
                }`}
              >
                {audioLoading ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Tải...
                  </>
                ) : listenEnabled ? (
                  <>
                    <Volume2 className="h-3.5 w-3.5" />
                    Đang nghe
                  </>
                ) : (
                  <>
                    <Headphones className="h-3.5 w-3.5" />
                    Nghe
                  </>
                )}
              </button>
            </div>

            {/* Progress Bar */}
            {currentTrack && (
              <div className="mt-3 space-y-1">
                <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-fuchsia-500 to-violet-400 transition-all duration-500"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <div className="flex items-center justify-between font-mono text-xs text-zinc-400">
                  <span>{formatDuration(elapsedMs)}</span>
                  <span>{formatDuration(currentTrack.durationMs)}</span>
                </div>
              </div>
            )}

            {/* Volume & Controls Row */}
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
              {listenEnabled ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setVolume((v) => (v > 0 ? 0 : 0.55))}
                    className="text-zinc-400 hover:text-zinc-200"
                  >
                    {volume === 0 ? (
                      <VolumeX className="h-3.5 w-3.5" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={volume}
                    onChange={(e) => setVolume(Number(e.target.value))}
                    className="h-1 w-20 cursor-pointer accent-fuchsia-500"
                  />
                </div>
              ) : (
                <span className="text-[0.75rem] text-zinc-500">
                  {queue.length > 0
                    ? `${queue.length} bài trong hàng đợi`
                    : isJukebox
                      ? `${playlist.length} bài trong playlist`
                      : 'Thêm bài bên dưới để phát nhạc'}
                </span>
              )}

              {/* Lounge Skip button */}
              {isLounge && currentQueueItem && (
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => {
                    if (skipPrice && skipPrice > 0) {
                      setSkipConfirmOpen((v) => !v);
                    } else {
                      void handleSkipCurrent();
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[0.82rem] font-medium text-zinc-200 transition hover:border-amber-500/50 hover:text-amber-200 disabled:opacity-40"
                >
                  <SkipForward className="h-3 w-3" />
                  Skip
                  {skipPrice !== null && (
                    <span className="text-[0.75rem] text-amber-300">
                      ({formatPriceBadge(skipPrice)})
                    </span>
                  )}
                </button>
              )}

              {/* Jukebox Play/Pause/Skip Controls */}
              {isJukebox && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() =>
                      void handleJukeboxAction(
                        musicState?.status === 'playing' ? 'pause' : 'play',
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[0.82rem] font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-40"
                  >
                    {musicState?.status === 'playing' ? (
                      <>
                        <Pause className="h-3 w-3" /> Dừng
                      </>
                    ) : (
                      <>
                        <Play className="h-3 w-3" /> Phát
                      </>
                    )}
                  </button>
                  {currentTrack && (
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={() =>
                        void handleJukeboxAction('skip', currentTrack.id)
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[0.82rem] font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-40"
                    >
                      <SkipForward className="h-3 w-3" /> Skip
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Skip Confirmation Inline Box */}
            {skipConfirmOpen && currentQueueItem && skipPrice !== null && (
              <div className="mt-2.5 rounded-lg border border-amber-500/35 bg-amber-500/10 p-2.5 text-xs text-amber-100">
                <p>
                  Skip <b>{currentQueueItem.track.title}</b> tốn{' '}
                  <b>{skipPrice} 🍪</b>?
                  {balance !== null && (
                    <span className="text-amber-300">
                      {' '}
                      (Còn lại {Math.max(0, balance - skipPrice)} 🍪)
                    </span>
                  )}
                </p>
                <div className="mt-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSkipCurrent()}
                    className="rounded-lg bg-amber-500 px-2.5 py-1 text-[0.82rem] font-semibold text-zinc-950 hover:bg-amber-400"
                  >
                    Xác nhận Skip
                  </button>
                  <button
                    type="button"
                    onClick={() => setSkipConfirmOpen(false)}
                    className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[0.82rem] text-zinc-300 hover:bg-zinc-800"
                  >
                    Hủy
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Compact Sub-Tabs */}
          <div className="mx-2.5 mb-2 shrink-0 grid grid-cols-3 gap-1 rounded-xl border border-zinc-800 bg-zinc-950 p-1">
            <button
              type="button"
              onClick={() => setTab('queue')}
              className={`inline-flex items-center justify-center gap-1 rounded-lg py-1 text-xs font-semibold transition ${
                tab === 'queue'
                  ? 'bg-zinc-800 text-zinc-100 shadow'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <ListMusic className="h-3.5 w-3.5" />
              {isLounge ? `Chờ (${queue.length})` : `List (${playlist.length})`}
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('library');
                void loadLibrary(false);
              }}
              className={`inline-flex items-center justify-center gap-1 rounded-lg py-1 text-xs font-semibold transition ${
                tab === 'library'
                  ? 'bg-fuchsia-600/30 text-fuchsia-200 shadow'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Plus className="h-3.5 w-3.5" />
              Chọn nhạc
            </button>
            <button
              type="button"
              disabled={!isLounge}
              onClick={() => setTab('upload')}
              className={`inline-flex items-center justify-center gap-1 rounded-lg py-1 text-xs font-semibold transition disabled:opacity-35 ${
                tab === 'upload'
                  ? 'bg-zinc-800 text-zinc-100 shadow'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Upload className="h-3.5 w-3.5" />
              Upload
            </button>
          </div>

          {/* TAB 1: QUEUE / PLAYLIST */}
          {tab === 'queue' && (
            <div className="flex min-h-0 flex-1 flex-col px-2.5 pb-2.5">
              {isLounge ? (
                <>
                  {queue.length > 3 && (
                    <div className="relative mb-2">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                      <input
                        type="text"
                        value={queueSearch}
                        onChange={(e) => setQueueSearch(e.target.value)}
                        placeholder="Lọc trong hàng đợi..."
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-950 py-1.5 pl-8 pr-3 text-xs text-zinc-200 placeholder:text-zinc-500 focus:border-fuchsia-500 focus:outline-none"
                      />
                    </div>
                  )}

                  <div className="flex-1 space-y-1.5 overflow-y-auto pr-0.5">
                    {filteredQueue.length === 0 ? (
                      <div className="flex h-full min-h-[160px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-zinc-800 p-4 text-center">
                        <p className="text-xs text-zinc-400">
                          {queue.length === 0
                            ? 'Hàng đợi đang trống.'
                            : 'Không tìm thấy bài phù hợp.'}
                        </p>
                        {queue.length === 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setTab('library');
                              void loadLibrary(false);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-fuchsia-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-fuchsia-500"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            Chọn nhạc ngay
                          </button>
                        )}
                      </div>
                    ) : (
                      filteredQueue.map((item) => {
                        const realIdx = queue.findIndex((q) => q.id === item.id);
                        const isPlayingNow = realIdx === 0;
                        const isMine =
                          Boolean(selfMemberId) &&
                          item.addedBy?.memberId === selfMemberId;
                        return (
                          <div
                            key={item.id}
                            className={`group flex items-center justify-between gap-2 rounded-xl border px-3 py-2 transition ${
                              isPlayingNow
                                ? 'border-fuchsia-500/35 bg-fuchsia-500/10'
                                : 'border-zinc-800/80 bg-zinc-950/60 hover:border-zinc-700'
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span
                                className={`w-5 shrink-0 text-center font-mono text-[0.82rem] font-bold ${
                                  isPlayingNow
                                    ? 'text-fuchsia-300'
                                    : 'text-zinc-500'
                                }`}
                              >
                                {isPlayingNow ? '▶' : `#${realIdx + 1}`}
                              </span>
                              <div className="min-w-0">
                                <p className="truncate text-sm font-semibold text-zinc-100">
                                  {item.track.title}
                                </p>
                                <p className="truncate text-xs text-zinc-400">
                                  {item.track.artist
                                    ? `${item.track.artist} · `
                                    : ''}
                                  {formatDuration(item.track.durationMs)}
                                  {item.addedBy?.name
                                    ? ` · ${item.addedBy.name}`
                                    : ''}
                                </p>
                              </div>
                            </div>

                            {isMine && !isPlayingNow && (
                              <button
                                type="button"
                                disabled={Boolean(busyAction)}
                                onClick={() =>
                                  void handleRemoveQueueItem(
                                    item.id,
                                    item.track.title,
                                  )
                                }
                                title="Gỡ bài của bạn khỏi hàng đợi"
                                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-400 transition hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-40"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </>
              ) : (
                /* Jukebox Playlist View */
                <div className="flex-1 space-y-1.5 overflow-y-auto pr-0.5">
                  {playlist.length === 0 ? (
                    <div className="flex h-full min-h-[160px] items-center justify-center rounded-xl border border-dashed border-zinc-800 text-xs text-zinc-400">
                      Playlist phòng này đang trống.
                    </div>
                  ) : (
                    playlist.map((track, idx) => {
                      const isCurrent = currentTrack?.id === track.id;
                      return (
                        <div
                          key={track.id}
                          className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
                            isCurrent
                              ? 'border-sky-500/40 bg-sky-500/10'
                              : 'border-zinc-800 bg-zinc-950/60'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="w-5 text-center font-mono text-[0.82rem] text-zinc-500">
                              {isCurrent ? '▶' : idx + 1}
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-xs font-semibold text-zinc-100">
                                {track.title}
                              </p>
                              <p className="truncate text-[0.75rem] text-zinc-400">
                                {track.artist ? `${track.artist} · ` : ''}
                                {formatDuration(track.durationMs)}
                              </p>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            {!isCurrent && (
                              <button
                                type="button"
                                disabled={Boolean(busyAction)}
                                onClick={() =>
                                  void handleJukeboxAction(
                                    'pick',
                                    track.id,
                                    track.title,
                                  )
                                }
                                title="Phát bài này ngay"
                                className="rounded-lg border border-zinc-700 bg-zinc-900 p-1.5 text-zinc-300 hover:text-sky-300"
                              >
                                <Play className="h-3 w-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={Boolean(busyAction)}
                              onClick={() =>
                                void handleJukeboxAction(
                                  'remove',
                                  track.id,
                                  track.title,
                                )
                              }
                              title="Gỡ khỏi playlist"
                              className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 hover:text-rose-300"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: LIBRARY / PICK TRACKS */}
          {tab === 'library' && (
            <div className="flex min-h-0 flex-1 flex-col px-2.5 pb-2.5">
              <div className="mb-1.5 flex shrink-0 items-center gap-1.5">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="text"
                    value={librarySearch}
                    onChange={(e) => setLibrarySearch(e.target.value)}
                    placeholder="Tìm tên bài, ca sĩ..."
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-950 py-1.5 pl-8 pr-3 text-xs text-zinc-200 placeholder:text-zinc-500 focus:border-fuchsia-500 focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void loadLibrary(true)}
                  disabled={libraryLoading}
                  title="Tải lại thư viện nhạc"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${libraryLoading ? 'animate-spin' : ''}`}
                  />
                </button>
              </div>

              <div className="mb-1.5 flex shrink-0 items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setLibraryFilter('all')}
                    className={`rounded-md px-2 py-0.5 text-xs font-medium transition ${
                      libraryFilter === 'all'
                        ? 'bg-zinc-800 text-zinc-100'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Tất cả ({tracks.filter((t) => !t.hidden).length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setLibraryFilter('mine')}
                    className={`rounded-md px-2 py-0.5 text-xs font-medium transition ${
                      libraryFilter === 'mine'
                        ? 'bg-zinc-800 text-zinc-100'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Của tôi ({myTracksCount})
                  </button>
                </div>

                {isLounge && queuePrice !== null && (
                  <span className="text-xs font-medium text-amber-300">
                    {formatPriceBadge(queuePrice)}
                  </span>
                )}
              </div>

              <div className="flex-1 space-y-1.5 overflow-y-auto pr-0.5">
                {libraryLoading && tracks.length === 0 ? (
                  <div className="flex h-32 items-center justify-center gap-2 text-xs text-zinc-400">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Đang tải thư viện nhạc...
                  </div>
                ) : filteredLibrary.length === 0 ? (
                  <div className="flex h-32 items-center justify-center rounded-xl border border-dashed border-zinc-800 text-xs text-zinc-500">
                    Không có bài hát nào khớp từ khóa.
                  </div>
                ) : (
                  filteredLibrary.map((track) => {
                    const isPreviewing = previewTrackId === track.id;
                    const isAdding = busyAction === `add:${track.id}`;
                    const isOwnTrack = isTrackOwnedByMe(track);
                    const uploaderName =
                      track.uploadedByName || track.uploadedBy?.name || '';

                    return (
                      <div
                        key={track.id}
                        className="rounded-xl border border-zinc-800/80 bg-zinc-950/65 px-2.5 py-2 transition hover:border-zinc-700"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <button
                              type="button"
                              onClick={() => togglePreview(track.id)}
                              title={isPreviewing ? 'Dừng nghe thử' : 'Nghe thử bài này'}
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition ${
                                isPreviewing
                                  ? 'border-fuchsia-500/50 bg-fuchsia-500/20 text-fuchsia-200'
                                  : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-700 hover:text-zinc-100'
                              }`}
                            >
                              {isPreviewing ? (
                                <Pause className="h-3 w-3" />
                              ) : (
                                <Play className="h-3 w-3" />
                              )}
                            </button>
                            <div className="min-w-0">
                              <p
                                title={track.title}
                                className="truncate text-sm font-semibold text-zinc-100"
                              >
                                {track.title}
                              </p>
                              <p className="truncate text-xs text-zinc-400">
                                {track.artist ? `${track.artist} · ` : ''}
                                {formatDuration(track.durationMs)}
                                {uploaderName ? ` · ${uploaderName}` : ''}
                              </p>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            {isOwnTrack && libraryFilter === 'mine' && (
                              <button
                                type="button"
                                disabled={Boolean(busyAction)}
                                onClick={() =>
                                  setDeleteTrackConfirmId(
                                    deleteTrackConfirmId === track.id
                                      ? null
                                      : track.id,
                                  )
                                }
                                title="Xóa bài đã upload của bạn"
                                className="flex h-7 w-7 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-rose-500/40 hover:text-rose-300"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}

                            {isLounge ? (
                              <button
                                type="button"
                                disabled={Boolean(busyAction)}
                                onClick={() => void handleAddQueue(track)}
                                title={`Thêm "${track.title}" vào hàng đợi`}
                                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-fuchsia-600/90 px-2.5 text-xs font-semibold text-white transition hover:bg-fuchsia-500 disabled:opacity-40"
                              >
                                {isAdding ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Plus className="h-3.5 w-3.5" />
                                )}
                                Thêm
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={Boolean(busyAction)}
                                onClick={() =>
                                  void handleJukeboxAction(
                                    'add',
                                    track.id,
                                    track.title,
                                  )
                                }
                                className="inline-flex h-7 items-center gap-1 rounded-lg bg-sky-600 px-2.5 text-[0.82rem] font-semibold text-white hover:bg-sky-500 disabled:opacity-40"
                              >
                                <Plus className="h-3 w-3" />
                                Playlist
                              </button>
                            )}
                          </div>
                        </div>

                        {deleteTrackConfirmId === track.id && (
                          <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[0.82rem] text-rose-200">
                            <span>Xóa vĩnh viễn khỏi thư viện?</span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleDeleteOwnTrack(track)}
                                className="rounded bg-rose-600 px-2 py-0.5 font-semibold text-white hover:bg-rose-500"
                              >
                                Xóa
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTrackConfirmId(null)}
                                className="rounded border border-zinc-700 px-2 py-0.5 text-zinc-300"
                              >
                                Hủy
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* TAB 3: UPLOAD MP3 */}
          {tab === 'upload' && isLounge && (
            <form
              onSubmit={handleUploadSubmit}
              className="flex flex-1 flex-col gap-3 overflow-y-auto px-3.5 pb-3.5"
            >
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3.5 space-y-3">
                <div>
                  <label className="mb-1 block text-[0.82rem] font-medium text-zinc-300">
                    Chọn file nhạc (.mp3)
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".mp3,audio/mpeg"
                    onChange={(e) =>
                      handlePickMp3File(e.target.files?.[0] ?? null)
                    }
                    className="block w-full cursor-pointer rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-300 file:mr-2.5 file:rounded-md file:border-0 file:bg-fuchsia-600/25 file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-fuchsia-200 hover:file:bg-fuchsia-600/35"
                  />
                  {uploadFile && (
                    <p className="mt-1 text-[0.75rem] text-zinc-400">
                      {(uploadFile.size / (1024 * 1024)).toFixed(2)} MB
                    </p>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-[0.82rem] font-medium text-zinc-300">
                    Tên bài hát *
                  </label>
                  <input
                    type="text"
                    required
                    value={uploadTitle}
                    onChange={(e) => setUploadTitle(e.target.value)}
                    placeholder="Nhập tên bài hát..."
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-fuchsia-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[0.82rem] font-medium text-zinc-300">
                    Ca sĩ / Nghệ sĩ (tùy chọn)
                  </label>
                  <input
                    type="text"
                    value={uploadArtist}
                    onChange={(e) => setUploadArtist(e.target.value)}
                    placeholder="VD: Sơn Tùng M-TP, Đen..."
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-fuchsia-500 focus:outline-none"
                  />
                </div>

                <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-zinc-800 bg-zinc-900/60 p-2.5 text-xs text-zinc-300">
                  <input
                    type="checkbox"
                    checked={uploadLicenceConfirmed}
                    onChange={(e) => setUploadLicenceConfirmed(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-fuchsia-500"
                  />
                  <span className="leading-snug">
                    Tôi xác nhận có quyền sử dụng / phát file nhạc này trong tổ chức (yêu cầu của Simap).
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={
                    !uploadFile ||
                    !uploadTitle.trim() ||
                    !uploadLicenceConfirmed ||
                    uploading
                  }
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-fuchsia-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-fuchsia-500 disabled:opacity-40"
                >
                  {uploading ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Đang upload lên Simap...
                    </>
                  ) : (
                    <>
                      <Upload className="h-3.5 w-3.5" />
                      Upload & Thêm vào hàng đợi
                      {uploadPrice !== null
                        ? ` (${formatPriceBadge(uploadPrice)})`
                        : ''}
                    </>
                  )}
                </button>
              </div>

              <p className="px-1 text-[0.75rem] leading-relaxed text-zinc-500">
                File MP3 sẽ được tải lên thư viện Simap và tự động xếp vào hàng đợi của phòng{' '}
                <b>{activeMusicRoom?.name || 'hiện tại'}</b>.
              </p>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
