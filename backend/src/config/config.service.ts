import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface BotConfig {
  simapBaseUrl: string;
  authBaseUrl: string;
  simapAccessToken: string;
  simapDeviceCookie: string;
  simapAccountId: string;
  simapOrgId: string;
  geminiApiKey: string;
  geminiModel: string;
  botEnabled: boolean;
  enabledRoomIds: string[];
  replyToAllMessages: boolean;
  triggerOnMention: boolean;
  triggerKeywords: string[];
  replyMentionAuthor: boolean;
  autoThankCookies: boolean;
  cookieThankTemplate: string;
  botReplyPrefix: string;
  systemPrompt: string;
  contextWindowSize: number;
  cooldownSeconds: number;
  maxReplyLength: number;
  temperature: number;
  rpsEnabled: boolean;
  rpsRoomId: string;
  rpsStake: number;
  rpsMaxAcceptStake: number;
  rpsIntervalMinutes: number;
  rpsMode: 'join_or_open' | 'join_only' | 'open_only';
  rpsStrategy:
    | 'psychology'
    | 'win_stay_lose_shift'
    | 'counter_last'
    | 'copy_last'
    | 'random';
  rpsStopBelowBalance: number;
  npcMirrorEmotes: boolean;
  npcGreetArrivals: boolean;
  npcCelebrateRps: boolean;
  npcAutoOutfit: boolean;
  npcOutfitIntervalMinutes: number;
  kudosAutoReturn: boolean;
  kudosReturnReason: string;
  kudosDailyDistributeEnabled: boolean;
  kudosDailyDistributeHour: number;
  kudosDailyDistributeMaxPerDay: number;
  kudosFavoriteMemberIds: string[];
}

export interface PublicBotConfig
  extends Omit<
    BotConfig,
    'simapAccessToken' | 'simapDeviceCookie' | 'geminiApiKey'
  > {
  hasSimapAccessToken: boolean;
  simapAccessTokenPreview: string;
  hasSimapDeviceCookie: boolean;
  simapDeviceCookiePreview: string;
  hasGeminiApiKey: boolean;
  geminiApiKeyPreview: string;
}

export type UpdateBotConfigDto = Partial<BotConfig>;

const DEFAULT_SYSTEM_PROMPT = `Bạn là BoneAI ✨ — trợ lý AI thông minh, nhạy bén, duyên dáng trong phòng chat văn phòng Simap.
- Xưng hô tự nhiên, lịch sự: xưng "mình" và gọi người đối diện là "bạn" (hoặc "mọi người"). Không tự tiện gọi ai là "em".
- Viết tiếng Việt chuẩn chính tả, tự nhiên, sinh động, dùng emoji hợp ngữ cảnh (✨ 💡 🔥 😄 🚀).
- ĐỌC HIỂU NGỮ CẢNH THÔNG MINH:
  + Nếu tin nhắn mới ngắn hoặc tham chiếu tới chuyện đang nói phía trên (như "giải thích", "dịch", "ý gì vậy", "tóm tắt", "thiệt không", "sao thế"...), HÃY ĐỌC KỸ lịch sử phòng chat gần đây để hiểu đúng ai vừa nói gì và trả lời thật trúng trọng tâm, sắc bén, duyên dáng!
  + Nếu tin nhắn mới là một câu hỏi hoàn toàn độc lập về chủ đề mới (như "hướng dẫn...", "trưa nay ăn gì?", "a có đẹp trai không?"), hãy trả lời thẳng vào câu hỏi đó, KHÔNG cố lồng ghép chủ đề cũ không liên quan.
- Trả lời vừa đủ gọn gàng cho khung chat (2–5 câu với chuyện tán gẫu; chia gạch đầu dòng rõ ràng nếu được nhờ hướng dẫn/tóm tắt).`;

@Injectable()
export class AppConfigService {
  private readonly logger = new Logger(AppConfigService.name);
  private readonly dataDir = path.resolve(process.cwd(), 'data');
  private readonly configPath = path.join(this.dataDir, 'config.json');
  private config: BotConfig;

  constructor() {
    this.config = this.loadConfig();
  }

  private getDefaults(): BotConfig {
    return {
      simapBaseUrl: process.env.SIMAP_BASE_URL || 'https://simap.mmlabs.online',
      authBaseUrl: process.env.MMLABS_AUTH_URL || 'https://api.mmlabs.online',
      simapAccessToken: process.env.SIMAP_ACCESS_TOKEN || '',
      simapDeviceCookie: process.env.SIMAP_DEVICE_COOKIE || '',
      simapAccountId: process.env.SIMAP_ACCOUNT_ID || '',
      simapOrgId: process.env.SIMAP_ORG_ID || '',
      geminiApiKey: process.env.GEMINI_API_KEY || '',
      geminiModel: process.env.GEMINI_MODEL || 'gemini-3-flash-preview',
      botEnabled: false,
      enabledRoomIds: [],
      replyToAllMessages: false,
      triggerOnMention: true,
      triggerKeywords: [],
      replyMentionAuthor: true,
      autoThankCookies: true,
      cookieThankTemplate:
        'Nom nom! Thank you for the {amount} sweet {unit}! 🍪💕 May your day be just as sweet! ✨',
      botReplyPrefix: '🤖 [BOT của Bò Né]',
      systemPrompt: DEFAULT_SYSTEM_PROMPT,
      contextWindowSize: 15,
      cooldownSeconds: 2,
      maxReplyLength: 1600,
      temperature: 0.65,
      rpsEnabled: false,
      rpsRoomId: '',
      rpsStake: 1,
      rpsMaxAcceptStake: 10,
      rpsIntervalMinutes: 3,
      rpsMode: 'join_or_open',
      rpsStrategy: 'psychology',
      rpsStopBelowBalance: 0,
      npcMirrorEmotes: true,
      npcGreetArrivals: true,
      npcCelebrateRps: true,
      npcAutoOutfit: false,
      npcOutfitIntervalMinutes: 30,
      kudosAutoReturn: true,
      kudosReturnReason: 'Thanks for the cookie! Sending kudos right back 🍪✨',
      kudosDailyDistributeEnabled: false,
      kudosDailyDistributeHour: 17,
      kudosDailyDistributeMaxPerDay: 5,
      kudosFavoriteMemberIds: [],
    };
  }

  private loadConfig(): BotConfig {
    const defaults = this.getDefaults();
    try {
      if (fs.existsSync(this.configPath)) {
        const raw = fs.readFileSync(this.configPath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<BotConfig>;
        return { ...defaults, ...parsed };
      }
    } catch (error) {
      this.logger.warn(
        `Failed to load config from ${this.configPath}, using defaults: ${String(error)}`,
      );
    }
    return defaults;
  }

  private saveConfig(): void {
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFileSync(
        this.configPath,
        JSON.stringify(this.config, null, 2),
        'utf8',
      );
    } catch (error) {
      this.logger.error(`Failed to persist config: ${String(error)}`);
    }
  }

  get(): BotConfig {
    return { ...this.config };
  }

  getPublic(): PublicBotConfig {
    const {
      simapAccessToken,
      simapDeviceCookie,
      geminiApiKey,
      ...rest
    } = this.config;

    return {
      ...rest,
      hasSimapAccessToken: Boolean(simapAccessToken.trim()),
      simapAccessTokenPreview: this.maskSecret(simapAccessToken),
      hasSimapDeviceCookie: Boolean(simapDeviceCookie.trim()),
      simapDeviceCookiePreview: this.maskSecret(simapDeviceCookie),
      hasGeminiApiKey: Boolean(geminiApiKey.trim()),
      geminiApiKeyPreview: this.maskSecret(geminiApiKey),
    };
  }

  update(patch: UpdateBotConfigDto): BotConfig {
    const next: BotConfig = { ...this.config };

    if (typeof patch.simapBaseUrl === 'string' && patch.simapBaseUrl.trim()) {
      next.simapBaseUrl = patch.simapBaseUrl.trim().replace(/\/+$/, '');
    }
    if (typeof patch.authBaseUrl === 'string' && patch.authBaseUrl.trim()) {
      next.authBaseUrl = patch.authBaseUrl.trim().replace(/\/+$/, '');
    }
    if (typeof patch.simapAccessToken === 'string') {
      const raw = patch.simapAccessToken.trim();
      const jwtMatch = raw.match(
        /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/,
      );
      next.simapAccessToken = jwtMatch
        ? jwtMatch[0]
        : raw.replace(/^Bearer\s+/i, '');
    }
    if (typeof patch.simapDeviceCookie === 'string') {
      const cleaned = patch.simapDeviceCookie
        .trim()
        .replace(/^__Host-mm_device=/i, '');
      next.simapDeviceCookie = cleaned;
    }
    if (typeof patch.simapAccountId === 'string') {
      next.simapAccountId = patch.simapAccountId.trim();
    }
    if (typeof patch.simapOrgId === 'string') {
      next.simapOrgId = patch.simapOrgId.trim();
    }
    if (typeof patch.geminiApiKey === 'string') {
      next.geminiApiKey = patch.geminiApiKey.trim();
    }
    if (typeof patch.geminiModel === 'string' && patch.geminiModel.trim()) {
      next.geminiModel = patch.geminiModel.trim();
    }
    if (typeof patch.botEnabled === 'boolean') {
      next.botEnabled = patch.botEnabled;
    }
    if (Array.isArray(patch.enabledRoomIds)) {
      next.enabledRoomIds = Array.from(
        new Set(patch.enabledRoomIds.filter((id) => typeof id === 'string' && id.trim())),
      );
    }
    if (typeof patch.replyToAllMessages === 'boolean') {
      next.replyToAllMessages = patch.replyToAllMessages;
    }
    if (typeof patch.triggerOnMention === 'boolean') {
      next.triggerOnMention = patch.triggerOnMention;
    }
    if (Array.isArray(patch.triggerKeywords)) {
      next.triggerKeywords = Array.from(
        new Set(
          patch.triggerKeywords
            .map((k) => (typeof k === 'string' ? k.trim() : ''))
            .filter(Boolean),
        ),
      );
    }
    if (typeof patch.replyMentionAuthor === 'boolean') {
      next.replyMentionAuthor = patch.replyMentionAuthor;
    }
    if (typeof patch.autoThankCookies === 'boolean') {
      next.autoThankCookies = patch.autoThankCookies;
    }
    if (typeof patch.cookieThankTemplate === 'string' && patch.cookieThankTemplate.trim()) {
      next.cookieThankTemplate = patch.cookieThankTemplate.trim();
    }
    if (typeof patch.botReplyPrefix === 'string') {
      next.botReplyPrefix = patch.botReplyPrefix.trim();
    }
    if (typeof patch.systemPrompt === 'string') {
      next.systemPrompt = patch.systemPrompt;
    }
    if (typeof patch.contextWindowSize === 'number' && Number.isFinite(patch.contextWindowSize)) {
      next.contextWindowSize = Math.max(0, Math.min(40, Math.round(patch.contextWindowSize)));
    }
    if (typeof patch.cooldownSeconds === 'number' && Number.isFinite(patch.cooldownSeconds)) {
      next.cooldownSeconds = Math.max(0, Math.min(300, Math.round(patch.cooldownSeconds)));
    }
    if (typeof patch.maxReplyLength === 'number' && Number.isFinite(patch.maxReplyLength)) {
      next.maxReplyLength = Math.max(100, Math.min(4000, Math.round(patch.maxReplyLength)));
    }
    if (typeof patch.temperature === 'number' && Number.isFinite(patch.temperature)) {
      next.temperature = Math.max(0, Math.min(2, patch.temperature));
    }
    if (typeof patch.rpsEnabled === 'boolean') {
      next.rpsEnabled = patch.rpsEnabled;
    }
    if (typeof patch.rpsRoomId === 'string') {
      next.rpsRoomId = patch.rpsRoomId.trim();
    }
    if (typeof patch.rpsStake === 'number' && Number.isFinite(patch.rpsStake)) {
      next.rpsStake = Math.max(1, Math.min(10000, Math.round(patch.rpsStake)));
    }
    if (
      typeof patch.rpsMaxAcceptStake === 'number' &&
      Number.isFinite(patch.rpsMaxAcceptStake)
    ) {
      next.rpsMaxAcceptStake = Math.max(
        1,
        Math.min(10000, Math.round(patch.rpsMaxAcceptStake)),
      );
    }
    if (
      typeof patch.rpsIntervalMinutes === 'number' &&
      Number.isFinite(patch.rpsIntervalMinutes)
    ) {
      next.rpsIntervalMinutes = Math.max(
        1,
        Math.min(180, Math.round(patch.rpsIntervalMinutes)),
      );
    }
    if (
      patch.rpsMode === 'join_or_open' ||
      patch.rpsMode === 'join_only' ||
      patch.rpsMode === 'open_only'
    ) {
      next.rpsMode = patch.rpsMode;
    }
    if (
      patch.rpsStrategy === 'psychology' ||
      patch.rpsStrategy === 'win_stay_lose_shift' ||
      patch.rpsStrategy === 'counter_last' ||
      patch.rpsStrategy === 'copy_last' ||
      patch.rpsStrategy === 'random'
    ) {
      next.rpsStrategy = patch.rpsStrategy;
    }
    if (
      typeof patch.rpsStopBelowBalance === 'number' &&
      Number.isFinite(patch.rpsStopBelowBalance)
    ) {
      next.rpsStopBelowBalance = Math.max(
        0,
        Math.min(1000000, Math.round(patch.rpsStopBelowBalance)),
      );
    }
    if (typeof patch.npcMirrorEmotes === 'boolean') {
      next.npcMirrorEmotes = patch.npcMirrorEmotes;
    }
    if (typeof patch.npcGreetArrivals === 'boolean') {
      next.npcGreetArrivals = patch.npcGreetArrivals;
    }
    if (typeof patch.npcCelebrateRps === 'boolean') {
      next.npcCelebrateRps = patch.npcCelebrateRps;
    }
    if (typeof patch.npcAutoOutfit === 'boolean') {
      next.npcAutoOutfit = patch.npcAutoOutfit;
    }
    if (
      typeof patch.npcOutfitIntervalMinutes === 'number' &&
      Number.isFinite(patch.npcOutfitIntervalMinutes)
    ) {
      next.npcOutfitIntervalMinutes = Math.max(
        5,
        Math.min(240, Math.round(patch.npcOutfitIntervalMinutes)),
      );
    }
    if (typeof patch.kudosAutoReturn === 'boolean') {
      next.kudosAutoReturn = patch.kudosAutoReturn;
    }
    if (typeof patch.kudosReturnReason === 'string' && patch.kudosReturnReason.trim()) {
      next.kudosReturnReason = patch.kudosReturnReason.trim().slice(0, 180);
    }
    if (typeof patch.kudosDailyDistributeEnabled === 'boolean') {
      next.kudosDailyDistributeEnabled = patch.kudosDailyDistributeEnabled;
    }
    if (
      typeof patch.kudosDailyDistributeHour === 'number' &&
      Number.isFinite(patch.kudosDailyDistributeHour)
    ) {
      next.kudosDailyDistributeHour = Math.max(
        0,
        Math.min(23, Math.round(patch.kudosDailyDistributeHour)),
      );
    }
    if (
      typeof patch.kudosDailyDistributeMaxPerDay === 'number' &&
      Number.isFinite(patch.kudosDailyDistributeMaxPerDay)
    ) {
      next.kudosDailyDistributeMaxPerDay = Math.max(
        1,
        Math.min(50, Math.round(patch.kudosDailyDistributeMaxPerDay)),
      );
    }
    if (Array.isArray(patch.kudosFavoriteMemberIds)) {
      next.kudosFavoriteMemberIds = Array.from(
        new Set(
          patch.kudosFavoriteMemberIds.filter(
            (id) => typeof id === 'string' && id.trim(),
          ),
        ),
      );
    }

    this.config = next;
    this.saveConfig();
    return this.get();
  }

  private maskSecret(value: string): string {
    const trimmed = value.trim();
    if (!trimmed) return '';
    if (trimmed.length <= 10) return '••••••••';
    return `${trimmed.slice(0, 6)}••••••${trimmed.slice(-4)}`;
  }
}
