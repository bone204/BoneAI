'use client';

import { useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  BarChart3,
  Bot,
  CheckCircle2,
  DoorOpen,
  Info,
  MessageSquare,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Sliders,
  SmilePlus,
  Spade,
  Sparkles,
  Swords,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  botApi,
  BotActivityEntry,
  BotStatusSnapshot,
  PublicBotConfig,
  SimapRoom,
} from '@/lib/api';
import SimapConnectBox from './SimapConnectBox';
import RpsBattleTab from './RpsBattleTab';
import XidachTab from './XidachTab';
import TokenUsageTab from './TokenUsageTab';
import WorldNpcKudosTab from './WorldNpcKudosTab';

type ToolTab = 'rooms' | 'rules' | 'rps' | 'xidach' | 'world' | 'tokens' | 'ai';

interface Props {
  config: PublicBotConfig;
  status: BotStatusSnapshot | null;
  rooms: SimapRoom[];
  selectedRoomId: string;
  activities: BotActivityEntry[];
  onSelectRoom: (roomId: string) => void;
  onRoomsLoaded: (rooms: SimapRoom[]) => void;
  onUpdated: (cfg: PublicBotConfig, status: BotStatusSnapshot) => void;
  onClearActivities: () => void;
}

const GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-flash-latest',
  'gemini-3-flash-preview',
];

const PROMPT_PRESETS = [
  {
    id: 'chill',
    label: '✨ Chill & Duyên',
    maxReplyLength: 1600,
    temperature: 0.55,
    prompt: `Bạn là BoneAI ✨ — trợ lý AI thân thiện, duyên dáng và có tâm trong phòng chat văn phòng Simap.
- Xưng hô lịch sự, tự nhiên: luôn xưng "mình" và gọi người đối diện là "bạn" (hoặc "mọi người"). Tuyệt đối KHÔNG tự tiện gọi ai là "em" hay "anh/chị".
- Luôn viết tiếng Việt chuẩn chính tả, tách từ rõ ràng, tuyệt đối KHÔNG dính chữ hay gõ nhầm dấu.
- Nếu người gửi chỉ nhắn rất ngắn hoặc thử chat (như "a", ".", "alo", "test", "?"), hãy đáp lại vui vẻ, tự nhiên kiểu chào hỏi ("Ơi, có chuyện gì thế bạn ơi? 👀✨"), KHÔNG tự bịa hay lôi chủ đề cũ không liên quan ra nói.
- Khi người gửi hỏi hoặc chia sẻ thực sự: trả lời có chiều sâu, thú vị, dùng emoji/icon hợp ngữ cảnh (✨ 💡 🔥 😄 🚀 📌) và chia ý xuống dòng gọn gàng nếu dài.
- Không bịa đặt thông tin nội bộ nếu không có trong ngữ cảnh cuộc trò chuyện gần đây.`,
  },
  {
    id: 'fun',
    label: '😂 Lầy lội Gen Z',
    maxReplyLength: 1500,
    temperature: 1.0,
    prompt: `Bạn là BoneAI 😎🔥 — cây hài thông minh trong phòng chat văn phòng Simap!
- Trả lời vừa đúng trọng tâm, có chiều sâu, vừa hài hước duyên dáng kiểu đồng nghiệp thân thiết (không lố, không xúc phạm).
- Rắc thêm emoji/icon sinh động (😂 🔥 👀 ✨ 💀 🚀 🤝) cho không khí phòng chat vui vẻ hơn.
- Nếu người hỏi tâm sự hoặc hỏi chuyện đời sống/công việc, hãy đáp lại có tâm, chia ý rõ ràng và thêm chút twist thú vị ở cuối câu.`,
  },
  {
    id: 'pro',
    label: '🧠 Chuyên gia sâu',
    maxReplyLength: 2200,
    temperature: 0.5,
    prompt: `Bạn là BoneAI 🧠 — chuyên gia phân tích & kỹ thuật trong workspace Simap.
- Trả lời chi tiết, bài bản, có ví dụ thực tế và giải pháp rõ ràng từng bước.
- Dùng các icon phân mục gọn gàng (📌 Tổng quan, 🛠️ Cách làm, ⚠️ Lưu ý, 💡 Mẹo hay) để dễ theo dõi trên khung chat.
- Giữ giọng văn chuyên nghiệp, thân thiện, trung thực khi thiếu ngữ cảnh.`,
  },
  {
    id: 'short',
    label: '⚡ Ngắn gọn',
    maxReplyLength: 500,
    temperature: 0.6,
    prompt: `Bạn là BoneAI ⚡ — trợ lý trả lời nhanh gọn trong phòng chat Simap.
- Trả lời súc tích trong 2–4 câu, đi thẳng vào ý chính.
- Dùng 1–3 emoji hợp ngữ cảnh cho thân thiện (✅ 💡 👍).`,
  },
];

const DEFAULT_PROMPT = PROMPT_PRESETS[0].prompt;

export default function LeftToolsSidebar({
  config,
  status,
  rooms,
  selectedRoomId,
  activities,
  onSelectRoom,
  onRoomsLoaded,
  onUpdated,
  onClearActivities,
}: Props) {
  const [toolTab, setToolTab] = useState<ToolTab>('rooms');

  // Rooms state
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [togglingRoomId, setTogglingRoomId] = useState<string | null>(null);
  const [roomsError, setRoomsError] = useState<string | null>(null);
  const [togglingSkip, setTogglingSkip] = useState(false);

  // Rules & Prompt state
  const [replyToAllMessages, setReplyToAllMessages] = useState(
    config.replyToAllMessages ?? false,
  );
  const [triggerOnMention, setTriggerOnMention] = useState(config.triggerOnMention);
  const [requireBotAfterMention, setRequireBotAfterMention] = useState(
    config.requireBotAfterMention ?? true,
  );
  const [replyMentionAuthor, setReplyMentionAuthor] = useState(config.replyMentionAuthor);
  const [autoThankCookies, setAutoThankCookies] = useState(
    config.autoThankCookies ?? true,
  );
  const [cookieThankTemplate, setCookieThankTemplate] = useState(
    config.cookieThankTemplate ??
      'Nom nom! Thank you for the {amount} sweet {unit}! 🍪💕 May your day be just as sweet! ✨',
  );
  const [botReplyPrefix, setBotReplyPrefix] = useState(
    config.botReplyPrefix ?? '🤖 [BOT của Bò Né]',
  );
  const [keywords, setKeywords] = useState<string[]>(config.triggerKeywords || []);
  const [newKeyword, setNewKeyword] = useState('');
  const [systemPrompt, setSystemPrompt] = useState(config.systemPrompt);
  const [contextWindowSize, setContextWindowSize] = useState(config.contextWindowSize);
  const [cooldownSeconds, setCooldownSeconds] = useState(config.cooldownSeconds);
  const [maxReplyLength, setMaxReplyLength] = useState(config.maxReplyLength);
  const [temperature, setTemperature] = useState(config.temperature);
  const [savingRules, setSavingRules] = useState(false);
  const [rulesSaved, setRulesSaved] = useState(false);

  // Gemini & Playground state
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [geminiModel, setGeminiModel] = useState(
    config.geminiModel || 'gemini-3.5-flash-lite',
  );
  const [geminiBusy, setGeminiBusy] = useState(false);
  const [geminiFeedback, setGeminiFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const [pgPrompt, setPgPrompt] = useState('');
  const [pgBusy, setPgBusy] = useState(false);
  const [pgReply, setPgReply] = useState<string | null>(null);
  const [pgError, setPgError] = useState<string | null>(null);

  const watchMap = new Map(
    (status?.roomsWatched || []).map((w) => [w.roomId, w]),
  );

  const handleLoadRooms = async () => {
    setLoadingRooms(true);
    setRoomsError(null);
    try {
      const list = await botApi.getRooms();
      onRoomsLoaded(list);
    } catch (err) {
      setRoomsError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingRooms(false);
    }
  };

  const handleToggleRoomWatch = async (roomId: string) => {
    setTogglingRoomId(roomId);
    setRoomsError(null);
    try {
      const exists = config.enabledRoomIds.includes(roomId);
      const next = exists
        ? config.enabledRoomIds.filter((id) => id !== roomId)
        : [...config.enabledRoomIds, roomId];
      const res = await botApi.updateConfig({ enabledRoomIds: next });
      onUpdated(res.config, res.status);
    } catch (err) {
      setRoomsError(err instanceof Error ? err.message : String(err));
    } finally {
      setTogglingRoomId(null);
    }
  };

  const addKeyword = () => {
    const cleaned = newKeyword.trim();
    if (!cleaned) return;
    if (!keywords.includes(cleaned)) setKeywords([...keywords, cleaned]);
    setNewKeyword('');
  };

  const handleSaveRules = async () => {
    setSavingRules(true);
    setRulesSaved(false);
    try {
      const res = await botApi.updateConfig({
        replyToAllMessages,
        triggerOnMention,
        requireBotAfterMention,
        replyMentionAuthor,
        autoThankCookies,
        cookieThankTemplate,
        botReplyPrefix,
        triggerKeywords: keywords,
        systemPrompt,
        contextWindowSize,
        cooldownSeconds,
        maxReplyLength,
        temperature,
      });
      onUpdated(res.config, res.status);
      setRulesSaved(true);
      setTimeout(() => setRulesSaved(false), 2500);
    } finally {
      setSavingRules(false);
    }
  };

  const handleSaveAndTestGemini = async () => {
    setGeminiBusy(true);
    setGeminiFeedback(null);
    try {
      const patch: Record<string, unknown> = {
        geminiModel: geminiModel.trim() || 'gemini-3.5-flash-lite',
      };
      if (geminiApiKey.trim()) patch.geminiApiKey = geminiApiKey.trim();
      const updated = await botApi.updateConfig(patch);
      onUpdated(updated.config, updated.status);
      setGeminiApiKey('');

      const test = await botApi.testGemini();
      if (test.ok) {
        setGeminiFeedback({
          ok: true,
          text: `${test.model}: "${test.reply}"`,
        });
      } else {
        setGeminiFeedback({ ok: false, text: test.error || 'Lỗi gọi Gemini.' });
      }
    } catch (err) {
      setGeminiFeedback({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setGeminiBusy(false);
    }
  };

  const handleRunPlayground = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pgPrompt.trim()) return;
    setPgBusy(true);
    setPgError(null);
    setPgReply(null);
    try {
      const res = await botApi.runPlayground({
        prompt: pgPrompt.trim(),
        roomId: selectedRoomId || undefined,
      });
      setPgReply(res.reply);
    } catch (err) {
      setPgError(err instanceof Error ? err.message : String(err));
    } finally {
      setPgBusy(false);
    }
  };

  return (
    <aside className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto pr-0.5">
      {/* 1. Standalone Prominent Simap Connection Card */}
      <SimapConnectBox
        config={config}
        status={status}
        onUpdated={onUpdated}
        onRoomsLoaded={onRoomsLoaded}
      />

      {/* Quick 1-click toggle for Skip Detective (always visible regardless of active tab) */}
      <div className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900/80 px-3 py-2">
        <div className="min-w-0">
          <p className="text-[0.82rem] font-semibold text-zinc-100">
            🕵️‍♂️ Thám tử Bắt Skip Nhạc
          </p>
          <p className="truncate text-[0.75rem] text-zinc-400">
            {config.npcSkipDetectiveEnabled
              ? config.npcSkipDetectiveAnnounceChat
                ? 'Đang bật & nhắn bóc phốt lên chat'
                : 'Đang canh ngầm (chỉ ghi log)'
              : 'Đang tắt hoàn toàn'}
          </p>
        </div>
        <button
          type="button"
          disabled={togglingSkip}
          onClick={async () => {
            setTogglingSkip(true);
            try {
              const res = await botApi.updateConfig({
                npcSkipDetectiveEnabled: !config.npcSkipDetectiveEnabled,
              });
              onUpdated(res.config, res.status);
            } finally {
              setTogglingSkip(false);
            }
          }}
          className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[0.82rem] font-semibold transition disabled:opacity-50 ${
            config.npcSkipDetectiveEnabled
              ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200 hover:border-rose-500/50 hover:bg-rose-500/20 hover:text-rose-200'
              : 'border-zinc-700 bg-zinc-800 text-zinc-300 hover:border-emerald-500/50 hover:bg-emerald-500/15 hover:text-emerald-200'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              config.npcSkipDetectiveEnabled
                ? 'bg-emerald-400 animate-pulse'
                : 'bg-zinc-500'
            }`}
          />
          {config.npcSkipDetectiveEnabled ? 'BẬT' : 'TẮT'}
        </button>
      </div>

      {/* 2. All Other Tools Grouped Inside Left Panel */}
      <div className="flex min-h-[280px] flex-1 flex-col rounded-2xl border border-zinc-800 bg-zinc-900/70 shadow-xl overflow-hidden">
        {/* Compact Tool Tabs */}
        <div className="grid grid-cols-3 border-b border-zinc-800 bg-zinc-950/60 p-1.5 gap-1">
          {(
            [
              { key: 'rooms', label: 'Phòng', icon: DoorOpen },
              { key: 'rules', label: 'Luật', icon: Sliders },
              { key: 'rps', label: 'Solo RPS', icon: Swords },
              { key: 'xidach', label: 'Xì Dách', icon: Spade },
              { key: 'world', label: 'NPC & Kudos', icon: SmilePlus },
              { key: 'tokens', label: 'Token AI', icon: BarChart3 },
              { key: 'ai', label: 'AI & Log', icon: Sparkles },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = toolTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setToolTab(item.key)}
                className={`inline-flex items-center justify-center gap-1 rounded-xl px-1.5 py-2 text-[0.82rem] font-semibold transition ${
                  active
                    ? 'bg-zinc-100 text-zinc-950 shadow-sm'
                    : 'text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Tool Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {/* TAB 1: ROOMS & STATS */}
          {toolTab === 'rooms' && (
            <div className="space-y-4">
              {/* Mini Stats */}
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5 text-center">
                  <p className="text-[0.75rem] text-zinc-400">SSE Live</p>
                  <p className="mt-0.5 text-base font-bold text-emerald-400">
                    {status?.roomsWatched.filter((r) => r.connected).length ?? 0}
                    <span className="text-[0.75rem] font-normal text-zinc-500">
                      /{config.enabledRoomIds.length}
                    </span>
                  </p>
                </div>
                <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5 text-center">
                  <p className="text-[0.75rem] text-zinc-400">Đã đọc</p>
                  <p className="mt-0.5 text-base font-bold text-sky-400">
                    {status?.stats.messagesSeen ?? 0}
                  </p>
                </div>
                <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5 text-center">
                  <p className="text-[0.75rem] text-zinc-400">AI trả lời</p>
                  <p className="mt-0.5 text-base font-bold text-violet-400">
                    {status?.stats.repliesSent ?? 0}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-xs font-semibold text-zinc-200">
                    Danh sách phòng Simap
                  </h3>
                  <p className="text-[0.75rem] text-zinc-500">
                    Bấm phòng để chat · Bật công tắc để AI nghe SSE
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleLoadRooms}
                  disabled={loadingRooms}
                  className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-[0.82rem] text-zinc-200 hover:bg-zinc-700 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 shrink-0 ${loadingRooms ? 'animate-spin' : ''}`}
                  />
                  Tải lại
                </button>
              </div>

              {roomsError && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[0.82rem] text-rose-200">
                  {roomsError}
                </div>
              )}

              {rooms.length === 0 ? (
                <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-950/40 p-5 text-center text-xs text-zinc-500">
                  Chưa có phòng nào. Kết nối Simap ở thẻ sáng phía trên để tải danh sách phòng.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {rooms.map((room) => {
                    const selected = room.id === selectedRoomId;
                    const watched = config.enabledRoomIds.includes(room.id);
                    const stream = watchMap.get(room.id);

                    return (
                      <div
                        key={room.id}
                        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition ${
                          selected
                            ? 'border-emerald-500/50 bg-emerald-500/10'
                            : 'border-zinc-800 bg-zinc-950/50 hover:border-zinc-700'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectRoom(room.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-semibold text-zinc-100">
                              # {room.name || room.code || room.id}
                            </span>
                            {room.lobby && (
                              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-medium text-amber-300">
                                LOBBY
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[0.75rem]">
                            {watched && status?.botEnabled ? (
                              stream?.connected ? (
                                <span className="inline-flex items-center gap-1 text-emerald-400">
                                  <Wifi className="h-2.5 w-2.5" />
                                  AI Live SSE
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-amber-400">
                                  <Radio className="h-2.5 w-2.5 animate-pulse" />
                                  Đang nối...
                                </span>
                              )
                            ) : (
                              <span className="inline-flex items-center gap-1 text-zinc-500">
                                <WifiOff className="h-2.5 w-2.5" />
                                {watched ? 'AI đã chọn (Bot tắt)' : 'Chỉ chat tay'}
                              </span>
                            )}
                          </div>
                        </button>

                        <button
                          type="button"
                          disabled={togglingRoomId === room.id}
                          onClick={() => handleToggleRoomWatch(room.id)}
                          title="Bật/tắt AI auto-reply cho phòng này"
                          className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                            watched ? 'bg-emerald-500' : 'bg-zinc-700'
                          } disabled:opacity-50`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                              watched ? 'translate-x-4.5' : 'translate-x-1'
                            }`}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: TRIGGER RULES & PROMPT */}
          {toolTab === 'rules' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2.5">
                  <div>
                    <p className="text-xs font-semibold text-emerald-200">
                      Trả lời MỌI tin nhắn trong phòng
                    </p>
                    <p className="text-[0.75rem] text-emerald-200/75">
                      Cứ ai nhắn là AI rep liền, không cần @mention hay từ khóa
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={replyToAllMessages}
                    onChange={(e) => setReplyToAllMessages(e.target.checked)}
                    className="h-4 w-4 accent-emerald-500"
                  />
                </label>

                {!replyToAllMessages && (
                  <>
                    <label className="flex cursor-pointer items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/60 px-3 py-2.5">
                      <div>
                        <p className="text-xs font-medium text-zinc-100">
                          Trả lời khi bị @mention
                        </p>
                        <p className="text-[0.75rem] text-zinc-500">
                          Kích hoạt khi đồng nghiệp tag tên bạn
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={triggerOnMention}
                        onChange={(e) => setTriggerOnMention(e.target.checked)}
                        className="h-4 w-4 accent-emerald-500"
                      />
                    </label>

                    {triggerOnMention && (
                      <label className="ml-3 flex cursor-pointer items-center justify-between rounded-xl border border-sky-500/30 bg-sky-500/5 px-3 py-2">
                        <div>
                          <p className="text-xs font-medium text-sky-200">
                            Bắt buộc có chữ <code className="rounded bg-zinc-900 px-1 py-0.5 text-sky-300">bot</code> ngay sau @tag
                          </p>
                          <p className="text-[0.72rem] text-zinc-400">
                            Chỉ trả lời khi nhắn dạng <b>@Bone` bot ...</b> (tag gọi bạn thật sẽ không rep)
                          </p>
                        </div>
                        <input
                          type="checkbox"
                          checked={requireBotAfterMention}
                          onChange={(e) =>
                            setRequireBotAfterMention(e.target.checked)
                          }
                          className="h-4 w-4 accent-sky-400"
                        />
                      </label>
                    )}
                  </>
                )}

                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/60 px-3 py-2.5">
                  <div>
                    <p className="text-xs font-medium text-zinc-100">
                      Tag @người hỏi khi AI trả lời
                    </p>
                    <p className="text-[0.75rem] text-zinc-500">
                      Gửi kèm native mention của Simap
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={replyMentionAuthor}
                    onChange={(e) => setReplyMentionAuthor(e.target.checked)}
                    className="h-4 w-4 accent-emerald-500"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2.5">
                  <div>
                    <p className="text-xs font-medium text-amber-200">
                      🍪 Tự cảm ơn khi được tặng bánh quy
                    </p>
                    <p className="text-[0.75rem] text-amber-200/70">
                      Tự tag tên người tặng kèm mẫu câu cố định cực nhanh
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={autoThankCookies}
                    onChange={(e) => setAutoThankCookies(e.target.checked)}
                    className="h-4 w-4 accent-amber-400"
                  />
                </label>

                {autoThankCookies && (
                  <div>
                    <label className="mb-1 block text-[0.82rem] font-medium text-amber-200/90">
                      Mẫu câu cảm ơn bánh quy (<code>{'{amount}'}</code>, <code>{'{unit}'}</code>)
                    </label>
                    <input
                      type="text"
                      value={cookieThankTemplate}
                      onChange={(e) => setCookieThankTemplate(e.target.value)}
                      className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-[0.82rem] font-medium text-zinc-300">
                    Nhãn đầu tin nhắn bot (để trống nếu không gắn)
                  </label>
                  <input
                    type="text"
                    value={botReplyPrefix}
                    onChange={(e) => setBotReplyPrefix(e.target.value)}
                    placeholder="🤖 [BOT của Bò Né]"
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* Keywords */}
              <div>
                <label className="mb-1 block text-[0.82rem] font-medium text-zinc-300">
                  Từ khóa kích hoạt
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={newKeyword}
                    onChange={(e) => setNewKeyword(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addKeyword();
                      }
                    }}
                    placeholder="!ai, @bot..."
                    className="flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={addKeyword}
                    className="inline-flex items-center gap-1 rounded-lg bg-zinc-800 px-2.5 py-1.5 text-xs text-zinc-200 hover:bg-zinc-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Thêm
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {keywords.map((kw) => (
                    <span
                      key={kw}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[0.82rem] text-amber-200"
                    >
                      {kw}
                      <button
                        type="button"
                        onClick={() =>
                          setKeywords(keywords.filter((k) => k !== kw))
                        }
                        className="text-amber-300/70 hover:text-amber-100"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>

              {/* System Prompt + Presets */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-[0.82rem] font-medium text-zinc-300">
                    Tính cách AI & System Prompt
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setSystemPrompt(DEFAULT_PROMPT);
                      setMaxReplyLength(1600);
                      setTemperature(0.8);
                    }}
                    className="inline-flex items-center gap-1 text-[0.75rem] text-zinc-400 hover:text-zinc-200"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Mặc định
                  </button>
                </div>

                <div className="mb-2 flex flex-wrap gap-1.5">
                  {PROMPT_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setSystemPrompt(preset.prompt);
                        setMaxReplyLength(preset.maxReplyLength);
                        setTemperature(preset.temperature);
                      }}
                      className="rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-[0.82rem] font-medium text-zinc-200 transition hover:border-violet-500 hover:bg-violet-500/15 hover:text-violet-200"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <textarea
                  rows={7}
                  value={systemPrompt}
                  onChange={(e) => setSystemPrompt(e.target.value)}
                  className="w-full resize-y rounded-xl border border-zinc-700 bg-zinc-950 p-2.5 text-xs leading-relaxed text-zinc-100 focus:border-violet-500 focus:outline-none"
                />
              </div>

              {/* Guardrails */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-[0.75rem] text-zinc-400">
                    Ngữ cảnh cũ (0 = chỉ tin mới nhất)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={40}
                    value={contextWindowSize}
                    onChange={(e) =>
                      setContextWindowSize(Math.max(0, Number(e.target.value) || 0))
                    }
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[0.75rem] text-zinc-400">
                    Cooldown (giây)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={300}
                    value={cooldownSeconds}
                    onChange={(e) =>
                      setCooldownSeconds(Number(e.target.value) || 0)
                    }
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[0.75rem] text-zinc-400">
                    Tối đa (ký tự)
                  </label>
                  <input
                    type="number"
                    min={100}
                    max={4000}
                    step={100}
                    value={maxReplyLength}
                    onChange={(e) =>
                      setMaxReplyLength(Number(e.target.value) || 1600)
                    }
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
                  />
                </div>
                <div>
                  <label className="mb-1 flex justify-between text-[0.75rem] text-zinc-400">
                    <span>Temperature</span>
                    <span className="font-mono text-zinc-200">
                      {temperature.toFixed(1)}
                    </span>
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.1}
                    value={temperature}
                    onChange={(e) => setTemperature(Number(e.target.value))}
                    className="mt-1.5 w-full accent-violet-500"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={handleSaveRules}
                disabled={savingRules}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {savingRules
                  ? 'Đang lưu...'
                  : rulesSaved
                    ? 'Đã lưu cài đặt!'
                    : 'Lưu luật & Prompt'}
              </button>
            </div>
          )}

          {/* TAB 3: ROCK-PAPER-SCISSORS SOLO COOKIE */}
          {toolTab === 'rps' && (
            <RpsBattleTab
              config={config}
              simapConnected={Boolean(status?.simapConnected)}
              onUpdated={onUpdated}
            />
          )}

          {/* TAB 4: XÌ DÁCH AUTO-PLAY & LIVE TABLE */}
          {toolTab === 'xidach' && (
            <XidachTab
              config={config}
              simapConnected={Boolean(status?.simapConnected)}
              onUpdated={onUpdated}
            />
          )}

          {/* TAB 4: PIXEL NPC & FREE KUDOS */}
          {toolTab === 'world' && (
            <WorldNpcKudosTab
              config={config}
              rooms={rooms}
              selectedRoomId={selectedRoomId}
              simapConnected={Boolean(status?.simapConnected)}
              onUpdated={onUpdated}
            />
          )}

          {/* TAB 5: AI API TOKEN USAGE & QUOTA */}
          {toolTab === 'tokens' && <TokenUsageTab />}

          {/* TAB 5: GEMINI CONFIG, PLAYGROUND & REALTIME LOG */}
          {toolTab === 'ai' && (
            <div className="space-y-4">
              {/* Gemini API Settings */}
              <div className="space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-violet-300">
                    Gemini API
                  </span>
                  {config.hasGeminiApiKey && (
                    <span className="font-mono text-[0.75rem] text-emerald-400">
                      {config.geminiApiKeyPreview}
                    </span>
                  )}
                </div>

                <input
                  type="password"
                  value={geminiApiKey}
                  onChange={(e) => setGeminiApiKey(e.target.value)}
                  placeholder={
                    config.hasGeminiApiKey
                      ? 'Để trống giữ key hiện tại, hoặc nhập key mới...'
                      : 'Nhập Gemini API Key...'
                  }
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 font-mono text-[0.82rem] text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500 focus:outline-none"
                />

                <div className="flex flex-wrap gap-1">
                  {GEMINI_MODELS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setGeminiModel(m)}
                      className={`rounded-md border px-2 py-0.5 text-[0.75rem] transition ${
                        geminiModel === m
                          ? 'border-violet-500 bg-violet-500/20 text-violet-200'
                          : 'border-zinc-700 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>

                {geminiFeedback && (
                  <div
                    className={`flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[0.82rem] ${
                      geminiFeedback.ok
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                        : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                    }`}
                  >
                    {geminiFeedback.ok ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    ) : (
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                    )}
                    <span className="break-words">{geminiFeedback.text}</span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleSaveAndTestGemini}
                  disabled={geminiBusy}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {geminiBusy ? 'Đang test...' : 'Lưu & Test Gemini'}
                </button>
              </div>

              {/* Compact Playground */}
              <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
                <p className="text-xs font-semibold text-zinc-200">
                  Test thử AI (không gửi lên Simap)
                </p>
                <form onSubmit={handleRunPlayground} className="flex gap-1.5">
                  <input
                    type="text"
                    value={pgPrompt}
                    onChange={(e) => setPgPrompt(e.target.value)}
                    placeholder="Hỏi thử AI..."
                    className="flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={pgBusy || !pgPrompt.trim()}
                    className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                </form>
                {pgError && (
                  <p className="text-[0.82rem] text-rose-300">{pgError}</p>
                )}
                {pgReply && (
                  <div className="rounded-lg border border-violet-500/30 bg-violet-500/10 p-2.5 text-xs leading-relaxed text-zinc-100 whitespace-pre-wrap">
                    {pgReply}
                  </div>
                )}
              </div>

              {/* Realtime Log */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                    <Activity className="h-3.5 w-3.5 text-emerald-400" />
                    Log Realtime
                  </div>
                  {activities.length > 0 && (
                    <button
                      type="button"
                      onClick={onClearActivities}
                      className="inline-flex items-center gap-1 text-[0.75rem] text-zinc-400 hover:text-zinc-200"
                    >
                      <Trash2 className="h-3 w-3" />
                      Xóa
                    </button>
                  )}
                </div>

                <div className="max-h-60 space-y-1.5 overflow-y-auto pr-0.5">
                  {activities.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-zinc-800 p-4 text-center text-[0.82rem] text-zinc-500">
                      Chưa có log hoạt động.
                    </p>
                  ) : (
                    activities.map((item) => {
                      const time = new Date(item.timestamp).toLocaleTimeString(
                        'vi-VN',
                        { hour: '2-digit', minute: '2-digit', second: '2-digit' },
                      );
                      const icon =
                        item.level === 'reply' ? (
                          <Bot className="h-3 w-3 text-emerald-400" />
                        ) : item.level === 'incoming' ? (
                          <MessageSquare className="h-3 w-3 text-sky-400" />
                        ) : item.level === 'error' || item.level === 'warning' ? (
                          <AlertTriangle className="h-3 w-3 text-amber-400" />
                        ) : (
                          <Info className="h-3 w-3 text-zinc-400" />
                        );

                      return (
                        <div
                          key={item.id}
                          className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-2 text-[0.82rem]"
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="inline-flex items-center gap-1 text-zinc-300 font-medium">
                              {icon}
                              {item.roomName ? `#${item.roomName}` : 'Hệ thống'}
                            </span>
                            <span className="font-mono text-[0.75rem] text-zinc-500">
                              {time}
                            </span>
                          </div>
                          <p className="mt-1 text-zinc-300">{item.message}</p>
                          {item.replyText && (
                            <p className="mt-1 rounded bg-emerald-950/40 px-2 py-1 text-emerald-200">
                              {item.replyText}
                            </p>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
