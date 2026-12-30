'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AtSign,
  Bot,
  Check,
  Copy,
  ExternalLink,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldAlert,
  Smile,
  Sparkles,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  API_BASE_URL,
  botApi,
  BotStatusSnapshot,
  PublicBotConfig,
  SimapChatMessage,
  SimapRoom,
} from '@/lib/api';

interface Props {
  rooms: SimapRoom[];
  selectedRoomId: string;
  onSelectRoom: (roomId: string) => void;
  config: PublicBotConfig;
  status: BotStatusSnapshot | null;
  onUpdated: (cfg: PublicBotConfig, status: BotStatusSnapshot) => void;
  liveChatPush: {
    roomId: string;
    messages: SimapChatMessage[];
    seq: number;
  } | null;
}

interface PendingMention {
  memberId: string;
  displayName: string;
}

const QUICK_EMOJIS = [
  '😄', '😂', '🤣', '😍', '😎', '🤔', '👀', '😭',
  '🔥', '✨', '🚀', '💡', '🎉', '❤️', '👍', '👏',
  '🙌', '🤝', '🫡', '☕', '🍪', '🤖', '📌', '⚡',
];

export default function RoomChatPanel({
  rooms,
  selectedRoomId,
  onSelectRoom,
  config,
  status,
  onUpdated,
  liveChatPush,
}: Props) {
  const [messages, setMessages] = useState<SimapChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [togglingRoomAi, setTogglingRoomAi] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedInput, setCopiedInput] = useState(false);
  const [input, setInput] = useState('');
  const [pendingMentions, setPendingMentions] = useState<PendingMention[]>([]);

  const [showMentionPicker, setShowMentionPicker] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [mentionQuery, setMentionQuery] = useState('');
  const [mentionResults, setMentionResults] = useState<
    Array<{ id: string; displayName: string }>
  >([]);

  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const lastIdRef = useRef<string | null>(null);

  const selfMemberId = status?.simapUser?.memberId || '';
  const activeRoom =
    rooms.find((r) => r.id === selectedRoomId) || rooms[0] || null;
  const activeRoomId = activeRoom?.id || '';
  const isAiWatched = Boolean(
    activeRoomId && config.enabledRoomIds.includes(activeRoomId),
  );
  const activeStream = (status?.roomsWatched || []).find(
    (w) => w.roomId === activeRoomId,
  );

  // Auto-select first room when connected
  useEffect(() => {
    if (!selectedRoomId && rooms.length > 0) {
      const preferred =
        rooms.find((r) => config.enabledRoomIds.includes(r.id)) ||
        rooms.find((r) => r.lobby) ||
        rooms[0];
      if (preferred) onSelectRoom(preferred.id);
    }
  }, [rooms, selectedRoomId, config.enabledRoomIds, onSelectRoom]);

  const mergeMessages = useCallback((incoming: SimapChatMessage[]) => {
    if (!incoming.length) return;
    setMessages((prev) => {
      const byId = new Map(prev.map((m) => [m.id, m]));
      for (const m of incoming) {
        if (!m.deleted) byId.set(m.id, m);
      }
      const next = Array.from(byId.values()).sort(
        (a, b) =>
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      );
      if (next.length > 0) {
        lastIdRef.current = next[next.length - 1].id;
      }
      return next.slice(-120);
    });
  }, []);

  const loadMessages = useCallback(
    async (roomId: string, full = true) => {
      if (!roomId) return;
      if (full) setLoading(true);
      setError(null);
      try {
        const list = await botApi.getRoomMessages(
          roomId,
          full || !lastIdRef.current
            ? { limit: 45 }
            : { after: lastIdRef.current },
        );
        if (full) {
          const sorted = [...list].sort(
            (a, b) =>
              new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
          );
          setMessages(sorted);
          lastIdRef.current =
            sorted.length > 0 ? sorted[sorted.length - 1].id : null;
        } else {
          mergeMessages(list);
        }
      } catch (err) {
        if (full) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (full) setLoading(false);
      }
    },
    [mergeMessages],
  );

  useEffect(() => {
    lastIdRef.current = null;
    setMessages([]);
    setError(null);
    if (activeRoomId && status?.simapConnected) {
      void loadMessages(activeRoomId, true);
    }
  }, [activeRoomId, status?.simapConnected, loadMessages]);

  // Apply live SSE chat push from NestJS
  useEffect(() => {
    if (
      liveChatPush &&
      activeRoomId &&
      liveChatPush.roomId === activeRoomId &&
      liveChatPush.messages.length > 0
    ) {
      mergeMessages(liveChatPush.messages);
    }
  }, [liveChatPush, activeRoomId, mergeMessages]);

  // Light 4s incremental poll when connected so chat stays live even if bot is OFF
  useEffect(() => {
    if (!activeRoomId || !status?.simapConnected) return;
    const timer = setInterval(() => {
      void loadMessages(activeRoomId, false);
    }, 4000);
    return () => clearInterval(timer);
  }, [activeRoomId, status?.simapConnected, loadMessages]);

  useEffect(() => {
    const el = messagesContainerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, activeRoomId]);

  useEffect(() => {
    if (!showMentionPicker || !status?.simapConnected) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      botApi
        .searchMentionable(mentionQuery)
        .then((res) => {
          if (!cancelled) setMentionResults(res.slice(0, 12));
        })
        .catch(() => {});
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [showMentionPicker, mentionQuery, status?.simapConnected]);

  const insertMention = (memberId: string, displayName: string) => {
    const tag = `@${displayName} `;
    setInput((prev) => {
      if (prev.includes(`@${displayName}`)) return prev;
      return prev ? `${prev.trimEnd()} ${tag}` : tag;
    });
    setPendingMentions((prev) =>
      prev.some((m) => m.memberId === memberId)
        ? prev
        : [...prev, { memberId, displayName }],
    );
    setShowMentionPicker(false);
    setMentionQuery('');
    inputRef.current?.focus();
  };

  const handleToggleCurrentRoomAi = async () => {
    if (!activeRoomId) return;
    setTogglingRoomAi(true);
    try {
      const next = isAiWatched
        ? config.enabledRoomIds.filter((id) => id !== activeRoomId)
        : [...config.enabledRoomIds, activeRoomId];
      const res = await botApi.updateConfig({ enabledRoomIds: next });
      onUpdated(res.config, res.status);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setTogglingRoomAi(false);
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = input.trim();
    if (!activeRoomId || !trimmed || sending) return;

    setSending(true);
    setError(null);
    try {
      const activeMentions = pendingMentions.filter((m) =>
        trimmed.includes(`@${m.displayName}`),
      );
      const sent = await botApi.sendManualMessage(
        activeRoomId,
        trimmed,
        activeMentions,
      );
      setInput('');
      setPendingMentions([]);
      if (sent?.id) {
        mergeMessages([sent]);
      } else {
        await loadMessages(activeRoomId, false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  const handleAiDraft = async () => {
    if (!activeRoomId || drafting) return;
    setDrafting(true);
    setError(null);
    try {
      const lastOther = [...messages]
        .reverse()
        .find((m) => !selfMemberId || m.author.memberId !== selfMemberId);

      const promptText = input.trim()
        ? `Hãy giúp tôi viết 1 câu trả lời tự nhiên cho ý này: "${input.trim()}"`
        : lastOther
          ? lastOther.body
          : 'Viết lời chào ngắn gọn thân thiện với mọi người trong phòng.';

      const res = await botApi.runPlayground({
        prompt: promptText,
        roomId: activeRoomId,
        authorName: lastOther?.author.displayName || 'Đồng nghiệp',
      });
      setInput(res.reply);
      inputRef.current?.focus();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDrafting(false);
    }
  };

  const isChatCheckRequired = Boolean(
    error && /chat_check_required/i.test(error),
  );

  return (
    <div className="flex h-full min-h-[420px] flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/60 shadow-2xl lg:min-h-0">
      {/* Chat Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-zinc-800 px-4 py-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
            <MessageSquare className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {rooms.length > 1 ? (
                <select
                  value={activeRoomId}
                  onChange={(e) => onSelectRoom(e.target.value)}
                  className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-sm font-bold text-zinc-100 focus:border-emerald-500 focus:outline-none"
                >
                  {rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      # {r.name || r.code || r.id}
                      {r.lobby ? ' (LOBBY)' : ''}
                    </option>
                  ))}
                </select>
              ) : (
                <h2 className="truncate text-sm font-bold text-zinc-100">
                  {activeRoom
                    ? `# ${activeRoom.name || activeRoom.code}`
                    : 'Khung Chat Simap'}
                </h2>
              )}

              {activeRoomId && status?.simapConnected ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[0.75rem] font-medium text-emerald-300">
                  <Wifi className="h-3 w-3" />
                  {activeStream?.connected ? 'SSE Live' : 'Live'}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-zinc-800 px-2 py-0.5 text-[0.75rem] font-medium text-zinc-400">
                  <WifiOff className="h-3 w-3" />
                  Offline
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[0.82rem] text-zinc-400">
              {status?.simapConnected
                ? `Chat trực tiếp bằng tài khoản ${status.simapUser?.displayName || 'của bạn'} · Bấm tên đồng nghiệp để @mention`
                : 'Kết nối Simap ở góc trên bên trái để bắt đầu xem và nhắn tin'}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {activeRoomId && (
            <button
              type="button"
              disabled={togglingRoomAi}
              onClick={handleToggleCurrentRoomAi}
              className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition disabled:opacity-50 ${
                isAiWatched
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                  : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
              }`}
            >
              <Bot className="h-3.5 w-3.5 shrink-0" />
              {isAiWatched ? 'AI phòng này: Bật' : 'AI phòng này: Tắt'}
            </button>
          )}

          {activeRoomId && status?.simapConnected && (
            <button
              type="button"
              onClick={() => void loadMessages(activeRoomId, true)}
              disabled={loading}
              className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-zinc-700 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 shrink-0 ${loading ? 'animate-spin' : ''}`}
              />
              Tải lại
            </button>
          )}
        </div>
      </div>

      {/* Error banner */}
      {error && isChatCheckRequired && (
        <div className="mx-4 mt-3 shrink-0 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100">
          <div className="flex items-start gap-2">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="font-semibold text-amber-200">
                Simap yêu cầu xác thực Cloudflare Turnstile trước khi nhắn tin
              </p>
              <p className="leading-relaxed text-amber-100/85">
                Cloudflare khóa widget xác thực theo đúng domain{' '}
                <code className="rounded bg-zinc-950/60 px-1 py-0.5 text-amber-200">
                  simap.mmlabs.online
                </code>{' '}
                nên không thể hiển thị hộp tick trong{' '}
                <code className="rounded bg-zinc-950/60 px-1 py-0.5 text-amber-200">
                  localhost
                </code>
                . Bạn hãy bấm xác thực trực tiếp trên tab Simap rồi gửi lại.
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <a
                  href={config.simapBaseUrl || 'https://simap.mmlabs.online/'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-amber-400"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Mở Simap để xác thực
                </a>
                {input.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(input);
                      setCopiedInput(true);
                      setTimeout(() => setCopiedInput(false), 2000);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-zinc-900/80 px-2.5 py-1.5 text-xs font-medium text-amber-200 hover:bg-zinc-800"
                  >
                    {copiedInput ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        Đã copy tin nhắn
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy tin nhắn đang gõ
                      </>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setError(null)}
                  className="rounded-lg px-2 py-1.5 text-xs text-amber-300/80 hover:text-amber-100"
                >
                  Đóng
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {error && !isChatCheckRequired && (
        <div className="mx-4 mt-3 flex shrink-0 items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {/* Messages Feed */}
      <div
        ref={messagesContainerRef}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4"
      >
        {!status?.simapConnected ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/40 bg-amber-500/10 text-amber-300">
              <MessageSquare className="h-7 w-7" />
            </div>
            <div className="max-w-sm space-y-1">
              <p className="text-sm font-semibold text-zinc-100">
                Chưa kết nối với Simap
              </p>
              <p className="text-xs leading-relaxed text-zinc-400">
                Dán <b>Simap Bearer Token</b> vào hộp <b>Kết nối Simap</b> đang phát sáng ở góc trên bên trái để mở phòng chat realtime và bật AI trả lời tự động.
              </p>
            </div>
          </div>
        ) : !activeRoomId ? (
          <div className="flex h-full items-center justify-center text-xs text-zinc-500">
            Chọn một phòng ở cột công cụ bên trái để bắt đầu chat.
          </div>
        ) : loading && messages.length === 0 ? (
          <div className="flex h-full items-center justify-center text-xs text-zinc-400">
            Đang tải tin nhắn phòng...
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full items-center justify-center text-xs text-zinc-500">
            Chưa có tin nhắn nào trong phòng này.
          </div>
        ) : (
          messages.map((msg) => {
            const isSelf =
              Boolean(selfMemberId) && msg.author.memberId === selfMemberId;
            const time = new Date(msg.createdAt).toLocaleTimeString('vi-VN', {
              hour: '2-digit',
              minute: '2-digit',
            });

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isSelf ? 'items-end' : 'items-start'}`}
              >
                <div className="mb-1 flex items-center gap-2 px-1">
                  {!isSelf ? (
                    <button
                      type="button"
                      onClick={() =>
                        insertMention(msg.author.memberId, msg.author.displayName)
                      }
                      title="Bấm để @mention người này"
                      className="text-sm font-semibold text-sky-300 transition hover:text-sky-200 hover:underline"
                    >
                      {msg.author.displayName}
                    </button>
                  ) : (
                    <span className="text-sm font-semibold text-emerald-300">
                      {msg.author.displayName} (Bạn)
                    </span>
                  )}
                  <span className="font-mono text-[0.75rem] text-zinc-500">
                    {time}
                  </span>
                </div>

                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-[0.95rem] leading-relaxed whitespace-pre-wrap break-words ${
                    isSelf
                      ? 'rounded-tr-sm border border-emerald-500/30 bg-emerald-600/20 text-emerald-50'
                      : 'rounded-tl-sm border border-zinc-800 bg-zinc-950/90 text-zinc-100'
                  }`}
                >
                  {msg.body || (msg.image ? '' : '(Trống)')}
                  {msg.image && (
                    <div className={msg.body ? 'mt-2' : ''}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`${API_BASE_URL}/api/bot/simap/rooms/${encodeURIComponent(activeRoomId)}/images/${encodeURIComponent(msg.id)}`}
                        alt="Ảnh từ Simap"
                        className="max-h-64 rounded-xl border border-zinc-700/70 object-contain"
                        loading="lazy"
                      />
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Message Composer */}
      <div className="relative shrink-0 border-t border-zinc-800 bg-zinc-950/75 p-3.5 rounded-b-2xl">
        {showMentionPicker && (
          <div className="absolute bottom-full left-3.5 right-3.5 mb-2 rounded-xl border border-zinc-700 bg-zinc-900 p-2.5 shadow-2xl">
            <div className="mb-2 flex items-center gap-2">
              <AtSign className="h-3.5 w-3.5 text-sky-400" />
              <input
                type="text"
                autoFocus
                value={mentionQuery}
                onChange={(e) => setMentionQuery(e.target.value)}
                placeholder="Tìm tên đồng nghiệp để @mention..."
                className="flex-1 bg-transparent text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowMentionPicker(false)}
                className="text-[0.82rem] text-zinc-400 hover:text-zinc-200"
              >
                Đóng
              </button>
            </div>
            <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
              {mentionResults.length === 0 ? (
                <span className="text-[0.82rem] text-zinc-500">
                  Không tìm thấy thành viên nào.
                </span>
              ) : (
                mentionResults.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => insertMention(m.id, m.displayName)}
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-sky-300 hover:border-sky-500 hover:bg-sky-500/10"
                  >
                    @{m.displayName}
                  </button>
                ))
              )}
            </div>
          </div>
        )}

        {showEmojiPicker && (
          <div className="absolute bottom-full left-3.5 mb-2 w-72 rounded-xl border border-zinc-700 bg-zinc-900 p-2.5 shadow-2xl">
            <div className="mb-2 flex items-center justify-between text-[0.82rem] text-zinc-400">
              <span>Chọn nhanh emoji</span>
              <button
                type="button"
                onClick={() => setShowEmojiPicker(false)}
                className="hover:text-zinc-200"
              >
                Đóng
              </button>
            </div>
            <div className="grid grid-cols-8 gap-1">
              {QUICK_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => {
                    setInput((prev) => `${prev}${emoji}`);
                    inputRef.current?.focus();
                  }}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-base transition hover:bg-zinc-800"
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>
        )}

        <form onSubmit={handleSend} className="flex items-end gap-2">
          <button
            type="button"
            disabled={!activeRoomId || !status?.simapConnected}
            onClick={() => {
              setShowEmojiPicker(false);
              setShowMentionPicker((v) => !v);
            }}
            title="Tag @mention đồng nghiệp"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-900 text-zinc-300 transition hover:border-sky-500 hover:text-sky-300 disabled:opacity-40"
          >
            <AtSign className="h-4 w-4" />
          </button>

          <button
            type="button"
            disabled={!activeRoomId || !status?.simapConnected}
            onClick={() => {
              setShowMentionPicker(false);
              setShowEmojiPicker((v) => !v);
            }}
            title="Chèn emoji nhanh"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-900 text-zinc-300 transition hover:border-amber-400 hover:text-amber-300 disabled:opacity-40"
          >
            <Smile className="h-4 w-4" />
          </button>

          <textarea
            ref={inputRef}
            rows={1}
            disabled={!activeRoomId || !status?.simapConnected || sending}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder={
              status?.simapConnected && activeRoom
                ? `Nhắn tin vào #${activeRoom.name || activeRoom.code}... (Enter gửi, Shift+Enter xuống dòng)`
                : 'Kết nối Simap bên trái để nhắn tin...'
            }
            className="max-h-28 min-h-[40px] flex-1 resize-none rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none disabled:opacity-40"
          />

          <button
            type="button"
            disabled={
              !activeRoomId ||
              !status?.simapConnected ||
              drafting ||
              !config.hasGeminiApiKey
            }
            onClick={handleAiDraft}
            title="Nhờ Gemini gợi ý câu trả lời dựa theo ngữ cảnh phòng"
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-violet-500/40 bg-violet-600/20 px-3 text-xs font-medium text-violet-200 transition hover:bg-violet-600/30 disabled:opacity-40"
          >
            <Sparkles
              className={`h-3.5 w-3.5 ${drafting ? 'animate-spin' : ''}`}
            />
            <span className="hidden sm:inline">
              {drafting ? 'Đang viết...' : 'AI viết nháp'}
            </span>
          </button>

          <button
            type="submit"
            disabled={
              !activeRoomId || !status?.simapConnected || !input.trim() || sending
            }
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" />
            {sending ? 'Gửi...' : 'Gửi'}
          </button>
        </form>
      </div>
    </div>
  );
}
