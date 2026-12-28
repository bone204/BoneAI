'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Bot, Power } from 'lucide-react';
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

export default function Dashboard() {
  const [selectedRoomId, setSelectedRoomId] = useState<string>('');
  const [liveChatPush, setLiveChatPush] = useState<{
    roomId: string;
    messages: SimapChatMessage[];
    seq: number;
  } | null>(null);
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
    <div className="flex min-h-screen flex-col bg-zinc-950 text-zinc-100 lg:h-screen lg:overflow-hidden">
      {/* Compact Top Header */}
      <header className="shrink-0 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-4 px-4 py-3 sm:px-5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-violet-600 text-white shadow-lg shadow-emerald-500/20">
              <Bot className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-bold tracking-tight text-zinc-100">
                  BoneAI
                </h1>
                <span className="rounded-md border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[10px] font-medium text-zinc-400">
                  Simap × Gemini
                </span>
              </div>
              <p className="text-[11px] text-zinc-400">
                Công cụ điều khiển AI bên trái · Khung chat trực tiếp bên phải
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleToggleMaster}
            disabled={togglingMaster || !status}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition shadow-lg disabled:opacity-50 ${
              status?.botEnabled
                ? 'bg-emerald-600 text-white shadow-emerald-600/25 hover:bg-emerald-500'
                : 'border border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800'
            }`}
          >
            <Power className="h-4 w-4" />
            {status?.botEnabled ? 'AI Auto-Reply: Đang BẬT' : 'AI Auto-Reply: Đang TẮT'}
          </button>
        </div>
      </header>

      {backendError && (
        <div className="mx-auto mt-3 flex w-full max-w-[1600px] items-center justify-between gap-3 px-4 sm:px-5">
          <div className="flex w-full items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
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

      {/* Split Workspace: Left Tools | Right Live Chat */}
      {config && (
        <main className="mx-auto grid w-full max-w-[1600px] flex-1 grid-cols-1 gap-4 p-4 sm:p-5 lg:grid-cols-[410px_1fr] lg:overflow-hidden xl:grid-cols-[440px_1fr]">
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

          {/* RIGHT: Persistent Full-Height Live Simap Chat */}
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
        </main>
      )}
    </div>
  );
}
