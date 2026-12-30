'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Bot, Minus, Music2, Plus, Power } from 'lucide-react';
import {
  API_BASE_URL,
  botApi,
  BotActivityEntry,
  BotStatusSnapshot,
  PublicBotConfig,
  SimapChatMessage,
  SimapRoom,
} from '@/lib/api';
import LeftToolsSidebar from './LeftToolsSidebar';
import RoomChatPanel from './RoomChatPanel';
import RoomMusicPanel from './RoomMusicPanel';

const UI_SCALES = [100, 112, 120, 130, 140] as const;

export default function Dashboard() {
  const [selectedRoomId, setSelectedRoomId] = useState<string>('');
  const [uiScale, setUiScale] = useState<number>(112);
  const [liveChatPush, setLiveChatPush] = useState<{
    roomId: string;
    messages: SimapChatMessage[];
    seq: number;
  } | null>(null);
  const [liveMusicPush, setLiveMusicPush] = useState<{
    roomId: string;
    seq: number;
  } | null>(null);
  const [showMusicPanel, setShowMusicPanel] = useState(true);
  const [config, setConfig] = useState<PublicBotConfig | null>(null);
  const [status, setStatus] = useState<BotStatusSnapshot | null>(null);
  const [rooms, setRooms] = useState<SimapRoom[]>([]);
  const [activities, setActivities] = useState<BotActivityEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [backendError, setBackendError] = useState<string | null>(null);
  const [togglingMaster, setTogglingMaster] = useState(false);

  const loadInitial = useCallback(async () => {
    try {
      setBackendError(null);
      const [cfg, st, acts] = await Promise.all([
        botApi.getConfig(),
        botApi.getStatus(),
        botApi.getActivities(),
      ]);
      setConfig(cfg);
      setStatus(st);
      setActivities(acts);

      if (cfg.hasSimapAccessToken) {
        const test = await botApi.testSimap().catch(() => null);
        if (test?.ok && test.rooms) {
          setRooms(test.rooms);
          const refreshedStatus = await botApi.getStatus().catch(() => st);
          setStatus(refreshedStatus);
        }
      }
    } catch (err) {
      setBackendError(
        err instanceof Error
          ? err.message
          : 'Không thể kết nối backend NestJS (http://localhost:4000).',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem('boneai.uiScale'));
      if (saved >= 90 && saved <= 150) {
        setUiScale(saved);
        document.documentElement.style.fontSize = `${(16 * saved) / 100}px`;
      } else {
        document.documentElement.style.fontSize = `${(16 * 112) / 100}px`;
      }
    } catch {
      // ignore
    }
  }, []);

  const applyUiScale = (next: number) => {
    const clamped = Math.max(95, Math.min(145, next));
    setUiScale(clamped);
    document.documentElement.style.fontSize = `${(16 * clamped) / 100}px`;
    try {
      localStorage.setItem('boneai.uiScale', String(clamped));
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  // Automatically fetch rooms & refresh masked config when Simap connects (e.g. via 1-Click Extension!)
  useEffect(() => {
    if (status?.simapConnected && rooms.length === 0) {
      botApi
        .getRooms()
        .then(setRooms)
        .catch(() => {});
      botApi
        .getConfig()
        .then(setConfig)
        .catch(() => {});
    }
  }, [status?.simapConnected, rooms.length]);

  // Subscribe to NestJS SSE stream for realtime logs, status & chat messages
  useEffect(() => {
    const es = new EventSource(`${API_BASE_URL}/api/bot/stream`);

    es.addEventListener('status', (evt) => {
      try {
        const next = JSON.parse((evt as MessageEvent).data) as BotStatusSnapshot;
        setStatus(next);
      } catch {
        // ignore
      }
    });

    es.addEventListener('activity', (evt) => {
      try {
        const entry = JSON.parse((evt as MessageEvent).data) as BotActivityEntry;
        setActivities((prev) => [entry, ...prev].slice(0, 150));
      } catch {
        // ignore
      }
    });

    es.addEventListener('chat', (evt) => {
      try {
        const data = JSON.parse((evt as MessageEvent).data) as {
          roomId: string;
          messages: SimapChatMessage[];
        };
        if (data?.roomId && Array.isArray(data.messages)) {
          setLiveChatPush((prev) => ({
            roomId: data.roomId,
            messages: data.messages,
            seq: (prev?.seq ?? 0) + 1,
          }));
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener('music', (evt) => {
      try {
        const data = JSON.parse((evt as MessageEvent).data) as {
          roomId: string;
        };
        if (data?.roomId) {
          setLiveMusicPush((prev) => ({
            roomId: data.roomId,
            seq: (prev?.seq ?? 0) + 1,
          }));
        }
      } catch {
        // ignore
      }
    });

    return () => {
      es.close();
    };
  }, []);

  const handleToggleMaster = async () => {
    if (!status) return;
    setTogglingMaster(true);
    try {
      const next = await botApi.toggleBot(!status.botEnabled);
      setStatus(next);
      const cfg = await botApi.getConfig();
      setConfig(cfg);
    } finally {
      setTogglingMaster(false);
    }
  };

  const handleClearActivities = async () => {
    await botApi.clearActivities();
    setActivities([]);
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 text-sm text-zinc-400">
        Đang kết nối BoneAI Backend...
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col bg-zinc-950 text-zinc-100 lg:h-dvh lg:overflow-hidden">
      {/* Ultra-Compact Top Header */}
      <header className="shrink-0 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-[2200px] items-center justify-between gap-3 px-4 py-1.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-500 to-violet-600 text-white shadow-md shadow-emerald-500/20">
              <Bot className="h-4 w-4" />
            </div>
            <div className="flex min-w-0 items-center gap-2">
              <h1 className="text-sm font-bold tracking-tight text-zinc-100">
                BoneAI
              </h1>
              <span className="hidden sm:inline-block shrink-0 rounded-md border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[0.7rem] font-medium text-zinc-400">
                Simap × Gemini
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {/* UI Zoom / Font Scale Control */}
            <div
              title="Điều chỉnh cỡ chữ & kích thước toàn trang"
              className="hidden sm:inline-flex items-center rounded-lg border border-zinc-700 bg-zinc-900 p-0.5 text-xs text-zinc-200"
            >
              <button
                type="button"
                onClick={() => {
                  const idx = UI_SCALES.findIndex((s) => s >= uiScale);
                  const prev =
                    idx > 0 ? UI_SCALES[idx - 1] : Math.max(95, uiScale - 10);
                  applyUiScale(prev);
                }}
                className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
                title="Thu nhỏ chữ"
              >
                <Minus className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => applyUiScale(112)}
                className="px-1.5 font-mono text-[0.72rem] font-semibold text-zinc-200 hover:text-white"
                title="Đặt lại cỡ mặc định (112%)"
              >
                {uiScale}%
              </button>
              <button
                type="button"
                onClick={() => {
                  const next =
                    UI_SCALES.find((s) => s > uiScale) ??
                    Math.min(145, uiScale + 10);
                  applyUiScale(next);
                }}
                className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
                title="Phóng to chữ"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowMusicPanel((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                showMusicPanel
                  ? 'border-fuchsia-500/40 bg-fuchsia-500/15 text-fuchsia-200 hover:bg-fuchsia-500/25'
                  : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
              }`}
            >
              <Music2 className="h-3.5 w-3.5" />
              Nhạc
            </button>

            <button
              type="button"
              onClick={handleToggleMaster}
              disabled={togglingMaster || !status}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition shadow-md disabled:opacity-50 ${
                status?.botEnabled
                  ? 'bg-emerald-600 text-white shadow-emerald-600/25 hover:bg-emerald-500'
                  : 'border border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800'
              }`}
            >
              <Power className="h-3.5 w-3.5" />
              {status?.botEnabled ? 'AI: BẬT' : 'AI: TẮT'}
            </button>
          </div>
        </div>
      </header>

      {backendError && (
        <div className="mx-auto mt-3 flex w-full max-w-[2200px] items-center justify-between gap-3 px-4 sm:px-5">
          <div className="flex w-full items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-200">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
              <span>
                Lỗi kết nối NestJS backend ({API_BASE_URL}): {backendError}
              </span>
            </div>
            <button
              type="button"
              onClick={loadInitial}
              className="rounded-lg bg-rose-500/20 px-3 py-1 font-medium text-rose-100 hover:bg-rose-500/30"
            >
              Thử lại
            </button>
          </div>
        </div>
      )}

      {/* Split Workspace: Left Tools | Center Live Chat | Right Music Lounge */}
      {config && (
        <main
          className={`mx-auto grid w-full max-w-[2200px] min-h-0 flex-1 grid-cols-1 gap-3.5 p-3 sm:p-4 lg:overflow-hidden ${
            showMusicPanel
              ? 'lg:grid-cols-[20.5rem_minmax(0,1fr)_19rem] xl:grid-cols-[22rem_minmax(0,1fr)_20.5rem] 2xl:grid-cols-[24rem_minmax(0,1fr)_22.5rem]'
              : 'lg:grid-cols-[23rem_minmax(0,1fr)] xl:grid-cols-[25rem_minmax(0,1fr)]'
          }`}
        >
          {/* LEFT: Standalone Simap Connect + All Tools */}
          <LeftToolsSidebar
            config={config}
            status={status}
            rooms={rooms}
            selectedRoomId={selectedRoomId}
            activities={activities}
            onSelectRoom={setSelectedRoomId}
            onRoomsLoaded={setRooms}
            onUpdated={(cfg, st) => {
              setConfig(cfg);
              setStatus(st);
            }}
            onClearActivities={handleClearActivities}
          />

          {/* CENTER: Persistent Full-Height Live Simap Chat */}
          <section className="flex min-h-0 flex-col">
            <RoomChatPanel
              rooms={rooms}
              selectedRoomId={selectedRoomId}
              onSelectRoom={setSelectedRoomId}
              config={config}
              status={status}
              onUpdated={(cfg, st) => {
                setConfig(cfg);
                setStatus(st);
              }}
              liveChatPush={liveChatPush}
            />
          </section>

          {/* RIGHT: Simap Room Music Lounge & Jukebox */}
          {showMusicPanel && (
            <section className="flex min-h-0 flex-col">
              <RoomMusicPanel
                rooms={rooms}
                selectedRoomId={selectedRoomId}
                status={status}
                liveMusicPush={liveMusicPush}
              />
            </section>
          )}
        </main>
      )}
    </div>
  );
}
