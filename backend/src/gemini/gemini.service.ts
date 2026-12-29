import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface GeminiConversationMessage {
  authorName: string;
  body: string;
  isBot: boolean;
  createdAt?: string;
}

export type GeminiCallSource = 'bot_reply' | 'playground' | 'test';

export interface GeminiGenerateParams {
  apiKey: string;
  model: string;
  systemPrompt: string;
  roomName: string;
  botDisplayName: string;
  history: GeminiConversationMessage[];
  triggerAuthor: string;
  triggerBody: string;
  triggerImage?: { mimeType: string; base64: string } | null;
  contextImage?: {
    authorName: string;
    mimeType: string;
    base64: string;
    createdAt?: string;
  } | null;
  botRuntimeInfo?: string;
  willPrefixMention?: boolean;
  source?: GeminiCallSource;
  temperature: number;
  maxReplyLength: number;
}

export interface TokenCounters {
  requests: number;
  promptTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
}

export interface TokenCallRecord {
  id: string;
  timestamp: string;
  model: string;
  source: GeminiCallSource;
  promptTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
}

interface PersistedTokenUsage {
  dailyDate: string;
  dailyTokenLimit: number;
  totalTokenLimit: number;
  today: TokenCounters;
  allTime: TokenCounters;
  recentCalls: TokenCallRecord[];
}

export interface GeminiUsageSnapshot {
  dailyDate: string;
  dailyTokenLimit: number;
  totalTokenLimit: number;
  today: TokenCounters & { remainingTokens: number; usedPercent: number };
  allTime: TokenCounters & { remainingTokens: number; usedPercent: number };
  recentCalls: TokenCallRecord[];
}

interface GeminiApiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
    finishReason?: string;
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    totalTokenCount?: number;
  };
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

function emptyCounters(): TokenCounters {
  return {
    requests: 0,
    promptTokens: 0,
    outputTokens: 0,
    thoughtTokens: 0,
    totalTokens: 0,
  };
}

function localDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

@Injectable()
export class GeminiService {
  private readonly logger = new Logger(GeminiService.name);
  private readonly baseUrl =
    'https://generativelanguage.googleapis.com/v1beta';
  private readonly usagePath = path.resolve(
    process.cwd(),
    'data',
    'token-usage.json',
  );
  private usage: PersistedTokenUsage;

  constructor() {
    this.usage = this.loadUsage();
  }

  private loadUsage(): PersistedTokenUsage {
    const defaults: PersistedTokenUsage = {
      dailyDate: localDateKey(),
      dailyTokenLimit: 1_000_000,
      totalTokenLimit: 10_000_000,
      today: emptyCounters(),
      allTime: emptyCounters(),
      recentCalls: [],
    };

    try {
      if (fs.existsSync(this.usagePath)) {
        const raw = fs.readFileSync(this.usagePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedTokenUsage>;
        const merged: PersistedTokenUsage = {
          ...defaults,
          ...parsed,
          today: { ...emptyCounters(), ...(parsed.today || {}) },
          allTime: { ...emptyCounters(), ...(parsed.allTime || {}) },
          recentCalls: Array.isArray(parsed.recentCalls)
            ? parsed.recentCalls.slice(0, 40)
            : [],
        };
        if (merged.dailyDate !== localDateKey()) {
          merged.dailyDate = localDateKey();
          merged.today = emptyCounters();
        }
        return merged;
      }
    } catch (err) {
      this.logger.warn(`Failed to load token-usage.json: ${String(err)}`);
    }
    return defaults;
  }

  private saveUsage(): void {
    try {
      fs.mkdirSync(path.dirname(this.usagePath), { recursive: true });
      fs.writeFileSync(
        this.usagePath,
        JSON.stringify(this.usage, null, 2),
        'utf8',
      );
    } catch (err) {
      this.logger.warn(`Failed to save token-usage.json: ${String(err)}`);
    }
  }

  private ensureTodayCurrent(): void {
    const todayKey = localDateKey();
    if (this.usage.dailyDate !== todayKey) {
      this.usage.dailyDate = todayKey;
      this.usage.today = emptyCounters();
      this.saveUsage();
    }
  }

  private recordUsage(
    model: string,
    source: GeminiCallSource,
    meta?: GeminiApiResponse['usageMetadata'],
  ): void {
    this.ensureTodayCurrent();
    const promptTokens = Number(meta?.promptTokenCount) || 0;
    const outputTokens = Number(meta?.candidatesTokenCount) || 0;
    const thoughtTokens = Number(meta?.thoughtsTokenCount) || 0;
    const totalTokens =
      Number(meta?.totalTokenCount) ||
      promptTokens + outputTokens + thoughtTokens;

    for (const bucket of [this.usage.today, this.usage.allTime]) {
      bucket.requests += 1;
      bucket.promptTokens += promptTokens;
      bucket.outputTokens += outputTokens;
      bucket.thoughtTokens += thoughtTokens;
      bucket.totalTokens += totalTokens;
    }

    this.usage.recentCalls.unshift({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      model,
      source,
      promptTokens,
      outputTokens,
      thoughtTokens,
      totalTokens,
    });
    if (this.usage.recentCalls.length > 40) {
      this.usage.recentCalls.length = 40;
    }

    this.saveUsage();
  }

  getUsageStats(): GeminiUsageSnapshot {
    this.ensureTodayCurrent();
    const dailyLimit = Math.max(1, this.usage.dailyTokenLimit);
    const totalLimit = Math.max(1, this.usage.totalTokenLimit);

    return {
      dailyDate: this.usage.dailyDate,
      dailyTokenLimit: this.usage.dailyTokenLimit,
      totalTokenLimit: this.usage.totalTokenLimit,
      today: {
        ...this.usage.today,
        remainingTokens: Math.max(
          0,
          this.usage.dailyTokenLimit - this.usage.today.totalTokens,
        ),
        usedPercent: Math.min(
          100,
          Number(((this.usage.today.totalTokens / dailyLimit) * 100).toFixed(2)),
        ),
      },
      allTime: {
        ...this.usage.allTime,
        remainingTokens: Math.max(
          0,
          this.usage.totalTokenLimit - this.usage.allTime.totalTokens,
        ),
        usedPercent: Math.min(
          100,
          Number(
            ((this.usage.allTime.totalTokens / totalLimit) * 100).toFixed(2),
          ),
        ),
      },
      recentCalls: [...this.usage.recentCalls],
    };
  }

  updateUsageLimits(patch: {
    dailyTokenLimit?: number;
    totalTokenLimit?: number;
  }): GeminiUsageSnapshot {
    if (
      typeof patch.dailyTokenLimit === 'number' &&
      Number.isFinite(patch.dailyTokenLimit) &&
      patch.dailyTokenLimit >= 1000
    ) {
      this.usage.dailyTokenLimit = Math.round(patch.dailyTokenLimit);
    }
    if (
      typeof patch.totalTokenLimit === 'number' &&
      Number.isFinite(patch.totalTokenLimit) &&
      patch.totalTokenLimit >= 1000
    ) {
      this.usage.totalTokenLimit = Math.round(patch.totalTokenLimit);
    }
    this.saveUsage();
    return this.getUsageStats();
  }

  resetUsage(scope: 'today' | 'all' = 'today'): GeminiUsageSnapshot {
    this.usage.dailyDate = localDateKey();
    this.usage.today = emptyCounters();
    if (scope === 'all') {
      this.usage.allTime = emptyCounters();
      this.usage.recentCalls = [];
    }
    this.saveUsage();
    return this.getUsageStats();
  }

  async generateReply(params: GeminiGenerateParams): Promise<string> {
    if (!params.apiKey.trim()) {
      throw new Error('Gemini API key chưa được cấu hình.');
    }

    const modelId =
      params.model.replace(/^models\//, '').trim() || 'gemini-3.5-flash-lite';
    const url = `${this.baseUrl}/models/${encodeURIComponent(modelId)}:generateContent`;

    const nowMs = Date.now();
    const formatAgo = (iso?: string): string => {
      if (!iso) return '';
      const diffSec = Math.max(0, Math.round((nowMs - Date.parse(iso)) / 1000));
      if (Number.isNaN(diffSec)) return '';
      if (diffSec < 20) return 'vừa xong';
      if (diffSec < 60) return `${diffSec}s trước`;
      const mins = Math.round(diffSec / 60);
      return `${mins}p trước`;
    };

    const transcript = params.history
      .map((m) => {
        const ago = formatAgo(m.createdAt);
        const tag = m.isBot ? `${m.authorName} (bạn)` : m.authorName;
        return `${ago ? `[${ago}] ` : ''}[${tag}]: ${m.body}`;
      })
      .join('\n');

    const userPrompt = [
      `Phòng chat hiện tại: "${params.roomName}". Tên hiển thị của bạn trên Simap: "${params.botDisplayName}".`,
      params.botRuntimeInfo
        ? `Thông tin trạng thái thực tế của BoneAI lúc này (CHỈ dùng nếu người hỏi hỏi về bot / collect data / kéo búa bao / skip nhạc): ${params.botRuntimeInfo}`
        : '',
      `\n>>> TIN NHẮN MỚI CẦN TRẢ LỜI từ "${params.triggerAuthor}":\n${params.triggerBody || '(Gửi kèm một hình ảnh)'}`,
      params.triggerImage
        ? 'Người gửi có đính kèm hình ảnh bên dưới. Hãy quan sát nội dung bức ảnh và phản hồi thật tự nhiên, thú vị!'
        : '',
      !params.triggerImage && params.contextImage
        ? `Trong lịch sử gần đây có 1 hình ảnh do "${params.contextImage.authorName}" gửi (${formatAgo(params.contextImage.createdAt) || 'gần đây'}) được đính kèm bên dưới. CHỈ mô tả/nhắc tới bức ảnh này nếu tin nhắn mới thực sự nói về ảnh đó; nếu câu hỏi mới không liên quan đến ảnh thì bỏ qua ảnh.`
        : '',
      transcript
        ? `\n--- LỊCH SỬ PHÒNG CHAT GẦN ĐÂY (CHỈ tham khảo nếu tin nhắn mới thực sự nối tiếp câu chuyện/ảnh phía trên; TUYỆT ĐỐI KHÔNG tự ý vơ chuyện cũ không liên quan ra khoe) ---\n${transcript}`
        : '',
      params.willPrefixMention
        ? `\nLƯU Ý: Hệ thống sẽ tự thêm "@${params.triggerAuthor} " ở đầu câu trả lời rồi, nên KHÔNG viết lại tên "${params.triggerAuthor}" hay "@${params.triggerAuthor}" ở đầu câu nữa (vào thẳng nội dung trả lời).`
        : '',
      `\nHãy viết câu trả lời tự nhiên, chuẩn tiếng Việt, sắc bén và đúng trọng tâm (tối đa khoảng ${params.maxReplyLength} ký tự).`,
    ]
      .filter(Boolean)
      .join('\n');

    const parts: Array<
      { text: string } | { inlineData: { mimeType: string; data: string } }
    > = [{ text: userPrompt }];

    if (params.triggerImage?.base64) {
      parts.push({
        inlineData: {
          mimeType: params.triggerImage.mimeType,
          data: params.triggerImage.base64,
        },
      });
    } else if (params.contextImage?.base64) {
      parts.push({
        inlineData: {
          mimeType: params.contextImage.mimeType,
          data: params.contextImage.base64,
        },
      });
    }

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': params.apiKey.trim(),
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: params.systemPrompt }],
        },
        contents: [
          {
            role: 'user',
            parts,
          },
        ],
        generationConfig: {
          temperature: params.temperature,
          maxOutputTokens: 2048,
        },
      }),
      signal: AbortSignal.timeout(30_000),
    });

    const data = (await response.json().catch(() => ({}))) as GeminiApiResponse;

    if (!response.ok) {
      const message =
        data.error?.message || `Gemini API trả về HTTP ${response.status}`;
      throw new Error(message);
    }

    this.recordUsage(modelId, params.source || 'bot_reply', data.usageMetadata);

    const text =
      data.candidates?.[0]?.content?.parts
        ?.map((part) => part.text || '')
        .join('')
        .trim() || '';

    if (!text) {
      const reason = data.candidates?.[0]?.finishReason || 'EMPTY_RESPONSE';
      throw new Error(`Gemini không trả về nội dung (${reason}).`);
    }

    if (text.length > params.maxReplyLength) {
      return `${text.slice(0, Math.max(50, params.maxReplyLength - 3)).trimEnd()}...`;
    }

    return text;
  }

  async testConnection(
    apiKey: string,
    model: string,
  ): Promise<{ ok: boolean; reply?: string; model: string; error?: string }> {
    const modelId =
      model.replace(/^models\//, '').trim() || 'gemini-3.5-flash-lite';
    try {
      const reply = await this.generateReply({
        apiKey,
        model: modelId,
        systemPrompt: 'Trả lời cực ngắn bằng tiếng Việt (tối đa 1 câu).',
        roomName: 'Test Playground',
        botDisplayName: 'BoneAI',
        history: [],
        triggerAuthor: 'Admin',
        triggerBody: 'Chào bạn, xác nhận kết nối thành công nhé!',
        source: 'test',
        temperature: 0.3,
        maxReplyLength: 200,
      });
      return { ok: true, reply, model: modelId };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Gemini test failed: ${msg}`);
      return { ok: false, model: modelId, error: msg };
    }
  }
}
