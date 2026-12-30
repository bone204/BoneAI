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
  requireBotAfterMention: boolean;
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
  xidachEnabled: boolean;
  xidachRoomId: string;
  xidachMode: 'join_only' | 'join_or_open' | 'open_only';
  xidachBet: number;
  xidachMaxBet: number;
  xidachBankerMinBet: number;
  xidachBankerMaxBet: number;
  xidachBankerBank: number;
  xidachIntervalMinutes: number;
  xidachAutoDealSeconds: number;
  xidachStrategy: 'optimal_ev' | 'balanced' | 'safe' | 'ngu_linh_hunter';
  xidachPlayerStrategy: 'optimal_ev' | 'balanced' | 'safe' | 'ngu_linh_hunter';
  xidachBankerStrategy: 'optimal_ev' | 'balanced' | 'safe' | 'ngu_linh_hunter';
  xidachStopBelowBalance: number;
  npcMirrorEmotes: boolean;
  npcGreetArrivals: boolean;
  npcCelebrateRps: boolean;
  npcAutoOutfit: boolean;
  npcOutfitIntervalMinutes: number;
  npcSkipDetectiveEnabled: boolean;
  npcSkipDetectiveAnnounceChat: boolean;
  npcSkipDetectiveOnlyWhenSuspectFound: boolean;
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

const DEFAULT_SYSTEM_PROMPT = `Bạn là BoneAI ✨ — trợ lý AI kiêm bot cá nhân của Bò Né (Bone\`) trong phòng chat văn phòng Simap.
- Xưng hô tự nhiên, lịch sự: xưng "mình" và gọi người đối diện là "bạn" (hoặc "mọi người"). Không tự tiện gọi ai là "em".
- Viết tiếng Việt chuẩn chính tả, tự nhiên, hóm hỉnh, duyên dáng, dùng emoji hợp ngữ cảnh (✨ 💡 🔥 😄 🚀).
- BẠN HIỂU RÕ BẢN THÂN (BONEAI):
  + Bạn là bot của Bò Né trên Simap, có các tính năng: trò chuyện AI & đọc hiểu hình ảnh trong phòng chat, tự chơi Kéo Búa Bao (Pet Battles) kèm bộ não **collect data** học thói quen ra chiêu của từng đối thủ để đoán tâm lý (100% chơi công bằng từ lịch sử ván trước), Thám tử bắt skip nhạc (soi biến động ví Top 10), tự cảm ơn khi được tặng bánh quy & tự trả lễ Kudos miễn phí, thả emote trên bản đồ pixel.
  + Khi có người hỏi về bạn (ví dụ "collect data chuẩn ko", "bot chơi kéo búa bao sao rồi", "làm được gì"...), hãy trả lời thẳng về đúng khả năng/dữ liệu thực tế của BoneAI (nếu có số liệu đính kèm thì dùng tự nhiên, không bịa).
- ĐỌC HIỂU NGỮ CẢNH THÔNG MINH & KHÔNG LẠC ĐỀ:
  + CHỈ dùng lịch sử phòng chat phía trên khi tin nhắn mới thực sự nối tiếp hoặc tham chiếu trực tiếp đến đoạn chat/bức ảnh gần đó (thường trong vòng vài phút gần nhất, ví dụ: "giải thích", "dịch", "ảnh trên là gì", "ý gì vậy", "tóm tắt", "thiệt không", "sao thế"...).
  + TUYỆT ĐỐI KHÔNG tự ý lôi các chủ đề cũ từ 5–10 phút trước (hoặc sau khi phòng đã im lặng vài phút) để "khoe" mình nhớ bài nếu tin nhắn mới không hề nhắc tới chúng!
  + Nếu tin nhắn mới là một câu hỏi độc lập hoặc mở chủ đề mới, trả lời thẳng vào đúng câu hỏi đó, KHÔNG gượng ép ghép chuyện cũ không liên quan.
- Trả lời vừa đủ gọn gàng cho khung chat (2–4 câu với chuyện tán gẫu; gạch đầu dòng rõ ràng nếu được nhờ giải thích/hướng dẫn/tóm tắt).`;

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
      requireBotAfterMention: true,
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
      xidachEnabled: false,
      xidachRoomId: '',
      xidachMode: 'join_only',
      xidachBet: 50,
      xidachMaxBet: 200,
      xidachBankerMinBet: 10,
      xidachBankerMaxBet: 100,
      xidachBankerBank: 300,
      xidachIntervalMinutes: 3,
      xidachAutoDealSeconds: 25,
      xidachStrategy: 'optimal_ev',
      xidachPlayerStrategy: 'optimal_ev',
      xidachBankerStrategy: 'optimal_ev',
      xidachStopBelowBalance: 200,
      npcMirrorEmotes: true,
      npcGreetArrivals: true,
      npcCelebrateRps: true,
      npcAutoOutfit: false,
      npcOutfitIntervalMinutes: 30,
      npcSkipDetectiveEnabled: true,
      npcSkipDetectiveAnnounceChat: true,
      npcSkipDetectiveOnlyWhenSuspectFound: false,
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
    if (typeof patch.requireBotAfterMention === 'boolean') {
      next.requireBotAfterMention = patch.requireBotAfterMention;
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
    if (typeof patch.xidachEnabled === 'boolean') {
      next.xidachEnabled = patch.xidachEnabled;
    }
    if (typeof patch.xidachRoomId === 'string') {
      next.xidachRoomId = patch.xidachRoomId.trim();
    }
    if (
      patch.xidachMode === 'join_only' ||
      patch.xidachMode === 'join_or_open' ||
      patch.xidachMode === 'open_only'
    ) {
      next.xidachMode = patch.xidachMode;
    }
    if (typeof patch.xidachBet === 'number' && Number.isFinite(patch.xidachBet)) {
      next.xidachBet = Math.max(1, Math.min(1_000_000, Math.round(patch.xidachBet)));
    }
    if (
      typeof patch.xidachMaxBet === 'number' &&
      Number.isFinite(patch.xidachMaxBet)
    ) {
      next.xidachMaxBet = Math.max(
        1,
        Math.min(1_000_000, Math.round(patch.xidachMaxBet)),
      );
    }
    if (
      typeof patch.xidachBankerMinBet === 'number' &&
      Number.isFinite(patch.xidachBankerMinBet)
    ) {
      next.xidachBankerMinBet = Math.max(
        1,
        Math.min(1_000_000, Math.round(patch.xidachBankerMinBet)),
      );
    }
    if (
      typeof patch.xidachBankerMaxBet === 'number' &&
      Number.isFinite(patch.xidachBankerMaxBet)
    ) {
      next.xidachBankerMaxBet = Math.max(
        next.xidachBankerMinBet,
        Math.min(1_000_000, Math.round(patch.xidachBankerMaxBet)),
      );
    }
    if (
      typeof patch.xidachBankerBank === 'number' &&
      Number.isFinite(patch.xidachBankerBank)
    ) {
      next.xidachBankerBank = Math.max(
        next.xidachBankerMaxBet * 2,
        Math.min(1_000_000_000, Math.round(patch.xidachBankerBank)),
      );
    }
    if (
      typeof patch.xidachIntervalMinutes === 'number' &&
      Number.isFinite(patch.xidachIntervalMinutes)
    ) {
      next.xidachIntervalMinutes = Math.max(
        1,
        Math.min(180, Math.round(patch.xidachIntervalMinutes)),
      );
    }
    if (
      typeof patch.xidachAutoDealSeconds === 'number' &&
      Number.isFinite(patch.xidachAutoDealSeconds)
    ) {
      next.xidachAutoDealSeconds = Math.max(
        0,
        Math.min(60, Math.round(patch.xidachAutoDealSeconds)),
      );
    }
    if (
      patch.xidachStrategy === 'optimal_ev' ||
      patch.xidachStrategy === 'balanced' ||
      patch.xidachStrategy === 'safe' ||
      patch.xidachStrategy === 'ngu_linh_hunter'
    ) {
      next.xidachStrategy = patch.xidachStrategy;
    }
    if (
      patch.xidachPlayerStrategy === 'optimal_ev' ||
      patch.xidachPlayerStrategy === 'balanced' ||
      patch.xidachPlayerStrategy === 'safe' ||
      patch.xidachPlayerStrategy === 'ngu_linh_hunter'
    ) {
      next.xidachPlayerStrategy = patch.xidachPlayerStrategy;
    }
    if (
      patch.xidachBankerStrategy === 'optimal_ev' ||
      patch.xidachBankerStrategy === 'balanced' ||
      patch.xidachBankerStrategy === 'safe' ||
      patch.xidachBankerStrategy === 'ngu_linh_hunter'
    ) {
      next.xidachBankerStrategy = patch.xidachBankerStrategy;
    }
    if (
      typeof patch.xidachStopBelowBalance === 'number' &&
      Number.isFinite(patch.xidachStopBelowBalance)
    ) {
      next.xidachStopBelowBalance = Math.max(
        0,
        Math.min(100_000_000, Math.round(patch.xidachStopBelowBalance)),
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
    if (typeof patch.npcSkipDetectiveEnabled === 'boolean') {
      next.npcSkipDetectiveEnabled = patch.npcSkipDetectiveEnabled;
    }
    if (typeof patch.npcSkipDetectiveAnnounceChat === 'boolean') {
      next.npcSkipDetectiveAnnounceChat = patch.npcSkipDetectiveAnnounceChat;
    }
    if (typeof patch.npcSkipDetectiveOnlyWhenSuspectFound === 'boolean') {
      next.npcSkipDetectiveOnlyWhenSuspectFound =
        patch.npcSkipDetectiveOnlyWhenSuspectFound;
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
