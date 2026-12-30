'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  Coins,
  RefreshCw,
  RotateCcw,
  Save,
  Zap,
} from 'lucide-react';
import { botApi, GeminiUsageSnapshot } from '@/lib/api';

function fmtNum(n: number): string {
  return n.toLocaleString('vi-VN');
}

const SOURCE_LABEL: Record<string, string> = {
  bot_reply: 'Bot chat',
  playground: 'Playground / Nháp',
  test: 'Test API',
};

export default function TokenUsageTab() {
  const [usage, setUsage] = useState<GeminiUsageSnapshot | null>(null);
  const [viewMode, setViewMode] = useState<'today' | 'allTime'>('today');
  const [dailyLimit, setDailyLimit] = useState(1_000_000);
  const [totalLimit, setTotalLimit] = useState(10_000_000);
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [loading, setLoading] = useState(false);

  const loadUsage = useCallback(async (syncInputs = false) => {
    setLoading(true);
    try {
      const data = await botApi.getGeminiUsage();
      setUsage(data);
      if (syncInputs) {
        setDailyLimit(data.dailyTokenLimit);
        setTotalLimit(data.totalTokenLimit);
      }
    } catch {
      // ignore transient error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsage(true);
    const timer = setInterval(() => {
      void loadUsage(false);
    }, 5000);
    return () => clearInterval(timer);
  }, [loadUsage]);

  const handleSaveLimits = async () => {
    setSaving(true);
    setSavedToast(false);
    try {
      const next = await botApi.updateGeminiUsageLimits({
        dailyTokenLimit: Math.max(1000, Number(dailyLimit) || 1_000_000),
        totalTokenLimit: Math.max(1000, Number(totalLimit) || 10_000_000),
      });
      setUsage(next);
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 2500);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async (scope: 'today' | 'all') => {
    const next = await botApi.resetGeminiUsage(scope);
    setUsage(next);
  };

  const bucket = usage ? usage[viewMode] : null;
  const totalBudget = usage
    ? viewMode === 'today'
      ? usage.dailyTokenLimit
      : usage.totalTokenLimit
    : 0;

  const pct = bucket?.usedPercent ?? 0;
  const barColor =
    pct >= 90 ? 'bg-rose-500' : pct >= 70 ? 'bg-amber-400' : 'bg-emerald-500';

  return (
    <div className="space-y-3.5">
      {/* Scope Switcher + Refresh */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-950 p-1">
          <button
            type="button"
            onClick={() => setViewMode('today')}
            className={`rounded-lg px-2.5 py-1 text-[0.82rem] font-semibold transition ${
              viewMode === 'today'
                ? 'bg-zinc-100 text-zinc-950'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Hôm nay ({usage?.dailyDate || '...'})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('allTime')}
            className={`rounded-lg px-2.5 py-1 text-[0.82rem] font-semibold transition ${
              viewMode === 'allTime'
                ? 'bg-zinc-100 text-zinc-950'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Tổng lũy kế
          </button>
        </div>

        <button
          type="button"
          onClick={() => void loadUsage(false)}
          className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2 py-1 text-[0.75rem] text-zinc-300 hover:bg-zinc-700"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
          Cập nhật
        </button>
      </div>

      {/* 3 Main Metric Cards: Total / Used / Remaining */}
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-2.5">
          <p className="text-[0.75rem] text-zinc-400">Tổng token</p>
          <p className="mt-1 truncate font-mono text-xs font-bold text-zinc-100">
            {fmtNum(totalBudget)}
          </p>
        </div>

        <div className="rounded-xl border border-violet-500/30 bg-violet-500/10 p-2.5">
          <p className="text-[0.75rem] text-violet-300">Đã dùng</p>
          <p className="mt-1 truncate font-mono text-xs font-bold text-violet-100">
            {fmtNum(bucket?.totalTokens ?? 0)}
          </p>
        </div>

        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5">
          <p className="text-[0.75rem] text-emerald-300">Còn dùng được</p>
          <p className="mt-1 truncate font-mono text-xs font-bold text-emerald-200">
            {fmtNum(bucket?.remainingTokens ?? totalBudget)}
          </p>
        </div>
      </div>

      {/* Progress Bar + Breakdown */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 space-y-2.5">
        <div className="flex items-center justify-between text-[0.82rem]">
          <span className="inline-flex items-center gap-1.5 font-medium text-zinc-200">
            <BarChart3 className="h-3.5 w-3.5 text-emerald-400" />
            Mức tiêu thụ ({viewMode === 'today' ? 'Hôm nay' : 'Tổng'})
          </span>
          <span className="font-mono font-semibold text-zinc-200">{pct}%</span>
        </div>

        <div className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-800">
          <div
            className={`h-full rounded-full transition-all duration-300 ${barColor}`}
            style={{ width: `${Math.min(100, Math.max(pct > 0 ? 2 : 0, pct))}%` }}
          />
        </div>

        <div className="grid grid-cols-2 gap-2 pt-1 text-[0.82rem]">
          <div className="flex items-center justify-between rounded-lg bg-zinc-900/90 px-2.5 py-1.5">
            <span className="text-zinc-400">Input (Prompt)</span>
            <span className="font-mono text-sky-300">
              {fmtNum(bucket?.promptTokens ?? 0)}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-lg bg-zinc-900/90 px-2.5 py-1.5">
            <span className="text-zinc-400">Output (Trả lời)</span>
            <span className="font-mono text-violet-300">
              {fmtNum(bucket?.outputTokens ?? 0)}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-lg bg-zinc-900/90 px-2.5 py-1.5">
            <span className="text-zinc-400">Thinking</span>
            <span className="font-mono text-amber-300">
              {fmtNum(bucket?.thoughtTokens ?? 0)}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-lg bg-zinc-900/90 px-2.5 py-1.5">
            <span className="text-zinc-400">Số lượt gọi</span>
            <span className="font-mono text-emerald-300">
              {fmtNum(bucket?.requests ?? 0)}
            </span>
          </div>
        </div>
      </div>

      {/* Budget Settings */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 space-y-2.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
          <Coins className="h-3.5 w-3.5 text-amber-400" />
          Cài đặt tổng hạn mức token
        </div>
        <p className="text-[0.75rem] leading-relaxed text-zinc-400">
          Gemini API trả chính xác 100% số token đã dùng (<code>usageMetadata</code>) sau mỗi lượt gọi, nhưng không mở API đọc hạn mức gói. Bạn đặt mốc tại đây để theo dõi số còn lại.
        </p>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-1 block text-[0.75rem] text-zinc-400">
              Hạn mức / ngày
            </label>
            <input
              type="number"
              min={1000}
              step={100000}
              value={dailyLimit}
              onChange={(e) => setDailyLimit(Number(e.target.value) || 1000)}
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100"
            />
          </div>
          <div>
            <label className="mb-1 block text-[0.75rem] text-zinc-400">
              Tổng ngân sách
            </label>
            <input
              type="number"
              min={1000}
              step={1000000}
              value={totalLimit}
              onChange={(e) => setTotalLimit(Number(e.target.value) || 1000)}
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100"
            />
          </div>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleSaveLimits}
            disabled={saving}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            {savedToast ? (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" />
                Đã lưu mốc!
              </>
            ) : (
              <>
                <Save className="h-3.5 w-3.5" />
                Lưu hạn mức
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => void handleReset(viewMode === 'today' ? 'today' : 'all')}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-[0.82rem] text-zinc-300 hover:bg-zinc-700"
            title={
              viewMode === 'today'
                ? 'Reset bộ đếm hôm nay về 0'
                : 'Reset toàn bộ lịch sử token về 0'
            }
          >
            <RotateCcw className="h-3 w-3" />
            Reset
          </button>
        </div>
      </div>

      {/* Recent API Calls Log */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
          <Zap className="h-3.5 w-3.5 text-violet-400" />
          Lịch sử tiêu thụ gần nhất
        </div>

        <div className="max-h-44 space-y-1.5 overflow-y-auto pr-0.5">
          {!usage?.recentCalls?.length ? (
            <p className="rounded-xl border border-dashed border-zinc-800 p-4 text-center text-[0.82rem] text-zinc-500">
              Chưa có lượt gọi Gemini API nào được ghi nhận từ khi bật bộ đếm.
            </p>
          ) : (
            usage.recentCalls.map((call) => {
              const time = new Date(call.timestamp).toLocaleTimeString('vi-VN', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              });
              return (
                <div
                  key={call.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2.5 py-1.5 text-[0.82rem]"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[9px] font-medium text-violet-300">
                        {SOURCE_LABEL[call.source] || call.source}
                      </span>
                      <span className="truncate font-mono text-[0.75rem] text-zinc-400">
                        {call.model}
                      </span>
                    </div>
                    <p className="mt-0.5 font-mono text-[0.75rem] text-zinc-500">
                      In {fmtNum(call.promptTokens)} · Out {fmtNum(call.outputTokens)}
                      {call.thoughtTokens > 0
                        ? ` · Think ${fmtNum(call.thoughtTokens)}`
                        : ''}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="font-mono text-xs font-bold text-emerald-300">
                      +{fmtNum(call.totalTokens)}
                    </p>
                    <p className="font-mono text-[9px] text-zinc-500">{time}</p>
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
