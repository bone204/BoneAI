'use client';

import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  KeyRound,
  PlugZap,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  botApi,
  BotStatusSnapshot,
  PublicBotConfig,
  SimapRoom,
} from '@/lib/api';

interface Props {
  config: PublicBotConfig;
  status: BotStatusSnapshot | null;
  onUpdated: (cfg: PublicBotConfig, status: BotStatusSnapshot) => void;
  onRoomsLoaded: (rooms: SimapRoom[]) => void;
}

function formatTtl(seconds: number | null): string {
  if (seconds === null) return 'Chưa rõ';
  if (seconds <= 0) return 'Đã hết hạn';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}g ${m}p`;
  return `${m}p`;
}

export default function SimapConnectBox({
  config,
  status,
  onUpdated,
  onRoomsLoaded,
}: Props) {
  const isConnected = Boolean(status?.simapConnected);
  const [expanded, setExpanded] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [accessToken, setAccessToken] = useState('');
  const [deviceCookie, setDeviceCookie] = useState('');
  const [accountId, setAccountId] = useState(config.simapAccountId || '');
  const [orgId, setOrgId] = useState(config.simapOrgId || '');

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(
    null,
  );

  // Always show form prominently when disconnected!
  const showForm = !isConnected || expanded;

  const handleSaveAndTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const patch: Record<string, unknown> = {
        simapAccountId: accountId,
        simapOrgId: orgId,
      };
      if (accessToken.trim()) patch.simapAccessToken = accessToken.trim();
      if (deviceCookie.trim()) patch.simapDeviceCookie = deviceCookie.trim();

      const updated = await botApi.updateConfig(patch);
      onUpdated(updated.config, updated.status);
      setAccessToken('');
      setDeviceCookie('');

      const test = await botApi.testSimap();
      if (test.ok) {
        if (test.rooms) onRoomsLoaded(test.rooms);
        const [latestCfg, latestSt] = await Promise.all([
          botApi.getConfig(),
          botApi.getStatus(),
        ]);
        onUpdated(latestCfg, latestSt);
        setFeedback({
          ok: true,
          text: `Đã kết nối ${test.me?.member?.displayName || 'Simap'} (${test.rooms?.length ?? 0} phòng).`,
        });
        setExpanded(false);
      } else {
        setFeedback({
          ok: false,
          text: test.error || 'Không thể kết nối Simap.',
        });
      }
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshToken = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await botApi.refreshSimapToken();
      const [cfg, st] = await Promise.all([botApi.getConfig(), botApi.getStatus()]);
      onUpdated(cfg, st);
      if (res.ok) {
        setFeedback({ ok: true, text: 'Đã gia hạn Bearer JWT 12h thành công!' });
      } else {
        setFeedback({ ok: false, text: res.error || 'Gia hạn thất bại.' });
      }
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={`rounded-2xl border p-4 transition-all ${
        isConnected
          ? 'border-emerald-500/35 bg-gradient-to-br from-emerald-950/40 via-zinc-900/90 to-zinc-900/90 shadow-lg'
          : 'simap-alert-glow border-amber-400/90 bg-gradient-to-br from-amber-500/20 via-amber-950/40 to-zinc-900'
      }`}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              isConnected
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-amber-400 text-zinc-950 shadow-md shadow-amber-400/40'
            }`}
          >
            {isConnected ? (
              <ShieldCheck className="h-5 w-5" />
            ) : (
              <PlugZap className="h-5 w-5" />
            )}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2
                className={`text-sm font-bold ${
                  isConnected ? 'text-emerald-100' : 'text-amber-100'
                }`}
              >
                Kết nối Simap
              </h2>
              {isConnected ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[0.75rem] font-semibold text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  Online
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-400 px-2 py-0.5 text-[0.75rem] font-bold text-zinc-950">
                  <span className="h-1.5 w-1.5 animate-ping rounded-full bg-zinc-950" />
                  Chưa kết nối
                </span>
              )}
            </div>

            {isConnected ? (
              <p className="mt-0.5 flex items-center gap-1.5 text-[0.82rem] text-zinc-300">
                <span className="font-medium text-emerald-300">
                  {status?.simapUser?.displayName || status?.simapUser?.email}
                </span>
                <span className="text-zinc-600">·</span>
                <span className="inline-flex items-center gap-1 text-zinc-400">
                  <Clock className="h-3 w-3" />
                  {formatTtl(status?.tokenStatus.secondsRemaining ?? null)}
                </span>
              </p>
            ) : (
              <p className="mt-0.5 text-[0.82rem] font-medium text-amber-200/90">
                Dán Simap Bearer Token để tải phòng & chat ngay
              </p>
            )}
          </div>
        </div>

        {isConnected && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-700/80 bg-zinc-900/80 px-2 py-1 text-[0.82rem] text-zinc-300 hover:bg-zinc-800"
          >
            {expanded ? 'Thu gọn' : 'Đổi token'}
            {expanded ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        )}
      </div>

      {/* Form body */}
      {showForm && (
        <form onSubmit={handleSaveAndTest} className="mt-3.5 space-y-2.5">
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-[0.82rem] font-medium text-zinc-200">
                Bearer Access Token (12h)
              </label>
              {config.hasSimapAccessToken && (
                <span className="font-mono text-[0.75rem] text-emerald-400">
                  {config.simapAccessTokenPreview}
                </span>
              )}
            </div>
            <input
              type="password"
              value={accessToken}
              onChange={(e) => setAccessToken(e.target.value)}
              placeholder={
                config.hasSimapAccessToken
                  ? 'Dán token mới (hoặc để trống để test lại)...'
                  : 'Dán Bearer eyJhbGci... từ Network /api/me'
              }
              className={`w-full rounded-xl border px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none ${
                isConnected
                  ? 'border-zinc-700 bg-zinc-950 focus:border-emerald-500'
                  : 'border-amber-400/60 bg-zinc-950/90 focus:border-amber-300'
              }`}
            />
            {!isConnected && (
              <p className="mt-1 text-[0.75rem] leading-relaxed text-amber-100/75">
                Mở <b>simap.mmlabs.online</b> → <kbd className="rounded bg-zinc-900 px-1 py-0.5">F12</kbd> → <b>Network</b> → request <code>/api/me</code> → copy header <code>authorization</code>.
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="flex w-full items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950/50 px-2.5 py-1.5 text-[0.82rem] text-zinc-300 hover:border-zinc-700"
          >
            <span>Tự gia hạn DaSSO Cookie (tùy chọn)</span>
            {showAdvanced ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>

          {showAdvanced && (
            <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5">
              <input
                type="password"
                value={deviceCookie}
                onChange={(e) => setDeviceCookie(e.target.value)}
                placeholder="Cookie __Host-mm_device"
                className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 font-mono text-[0.82rem] text-zinc-100 placeholder:text-zinc-500 focus:border-amber-400 focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  placeholder="Account ID (auto)"
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 font-mono text-[0.82rem] text-zinc-100 placeholder:text-zinc-500 focus:border-amber-400 focus:outline-none"
                />
                <input
                  type="text"
                  value={orgId}
                  onChange={(e) => setOrgId(e.target.value)}
                  placeholder="Org ID (auto)"
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 font-mono text-[0.82rem] text-zinc-100 placeholder:text-zinc-500 focus:border-amber-400 focus:outline-none"
                />
              </div>
            </div>
          )}

          {feedback && (
            <div
              className={`flex items-start gap-1.5 rounded-xl border px-2.5 py-2 text-[0.82rem] ${
                feedback.ok
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                  : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
              }`}
            >
              {feedback.ok ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
              ) : (
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition disabled:opacity-50 ${
                isConnected
                  ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                  : 'bg-amber-400 text-zinc-950 shadow-lg shadow-amber-400/25 hover:bg-amber-300'
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" />
              {busy ? 'Đang kết nối...' : 'Kết nối Simap ngay'}
            </button>
            {status?.tokenStatus.canAutoRefresh && (
              <button
                type="button"
                onClick={handleRefreshToken}
                disabled={busy}
                title="Gia hạn Bearer JWT 12h từ DaSSO"
                className="inline-flex items-center justify-center rounded-xl border border-zinc-700 bg-zinc-800 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-700 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
