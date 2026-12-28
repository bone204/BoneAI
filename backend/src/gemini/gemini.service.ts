import { Injectable, Logger } from '@nestjs/common';

export interface GeminiConversationMessage {
  authorName: string;
  body: string;
  isBot: boolean;
  createdAt?: string;
}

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
  willPrefixMention?: boolean;
  temperature: number;
  maxReplyLength: number;
}

interface GeminiApiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
    finishReason?: string;
  }>;
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

@Injectable()
export class GeminiService {
  private readonly logger = new Logger(GeminiService.name);
  private readonly baseUrl =
    'https://generativelanguage.googleapis.com/v1beta';

  async generateReply(params: GeminiGenerateParams): Promise<string> {
    if (!params.apiKey.trim()) {
      throw new Error('Gemini API key chưa được cấu hình.');
    }

    const modelId =
      params.model.replace(/^models\//, '').trim() || 'gemini-3.5-flash-lite';
    const url = `${this.baseUrl}/models/${encodeURIComponent(modelId)}:generateContent`;

    const transcript = params.history
      .map((m) => `${m.isBot ? `[${m.authorName} (bạn)]` : `[${m.authorName}]`}: ${m.body}`)
      .join('\n');

    const userPrompt = [
      `Phòng chat hiện tại: "${params.roomName}".`,
      `Tên hiển thị của bạn trong Simap: "${params.botDisplayName}".`,
      transcript
        ? `\nLịch sử trao đổi gần đây (CHỈ tham khảo nếu tin nhắn mới thực sự nhắc tiếp đến nó; TUYỆT ĐỐI KHÔNG cố lồng ghép chủ đề cũ không liên quan):\n${transcript}`
        : '',
      `\nTin nhắn mới cần trả lời từ "${params.triggerAuthor}":\n${params.triggerBody || '(Gửi kèm một hình ảnh)'}`,
      params.triggerImage
        ? 'Người gửi có đính kèm hình ảnh bên dưới. Hãy quan sát nội dung bức ảnh và phản hồi thật tự nhiên, thú vị!'
        : '',
      params.willPrefixMention
        ? `LƯU Ý QUAN TRỌNG: Hệ thống sẽ tự thêm "@${params.triggerAuthor} " ở đầu câu trả lời rồi, nên KHÔNG viết lại tên "${params.triggerAuthor}" hay "@${params.triggerAuthor}" ở đầu câu nữa (vào thẳng nội dung trả lời luôn).`
        : '',
      `\nHãy tập trung trả lời ĐÚNG trọng tâm tin nhắn mới nhất của "${params.triggerAuthor}" một cách tự nhiên, duyên dáng, sinh động (có thể dùng emoji/icon hợp ngữ cảnh và chia dòng gọn gàng nếu dài, không thêm tiền tố tên của bạn ở đầu, độ dài tối đa khoảng ${params.maxReplyLength} ký tự).`,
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
