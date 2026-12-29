import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  MessageEvent,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Res,
  Sse,
} from '@nestjs/common';
import type { Response } from 'express';
import { map, Observable } from 'rxjs';
import { AppConfigService, UpdateBotConfigDto } from '../config/config.service';
import { BattleService } from '../battle/battle.service';
import { GeminiService } from '../gemini/gemini.service';
import { WorldService } from '../world/world.service';
import { SimapEmoteKey } from '../world/world.types';
import { BotService } from './bot.service';

@Controller('api/bot')
export class BotController {
  constructor(
    private readonly botService: BotService,
    private readonly configService: AppConfigService,
    private readonly battleService: BattleService,
    private readonly geminiService: GeminiService,
    private readonly worldService: WorldService,
  ) {}

  @Get('status')
  getStatus() {
    return this.botService.getStatus();
  }

  @Get('config')
  getConfig() {
    return this.configService.getPublic();
  }

  @Put('config')
  updateConfig(@Body() body: UpdateBotConfigDto) {
    return this.botService.updateConfig(body || {});
  }

  @Post('toggle')
  toggleBot(@Body() body: { enabled?: boolean }) {
    if (typeof body?.enabled !== 'boolean') {
      throw new BadRequestException('Thiếu trường enabled (boolean).');
    }
    return this.botService.setBotEnabled(body.enabled);
  }

  @Post('simap/test')
  testSimap() {
    return this.botService.testSimapConnection();
  }

  @Post('simap/refresh-token')
  refreshToken() {
    return this.botService.refreshSimapToken();
  }

  @Get('simap/rooms')
  getRooms() {
    return this.botService.getRooms();
  }

  @Get('simap/rooms/:roomId/messages')
  getRoomMessages(
    @Param('roomId') roomId: string,
    @Query('limit') limit?: string,
    @Query('after') after?: string,
  ) {
    const parsedLimit = limit
      ? Math.max(1, Math.min(50, Number(limit) || 35))
      : 35;
    return this.botService.getRoomMessages(roomId, {
      limit: parsedLimit,
      after: after?.trim() || undefined,
    });
  }

  @Get('simap/mentionable')
  searchMentionable(@Query('q') q?: string) {
    return this.botService.searchMentionable(q || '');
  }

  @Get('simap/rooms/:roomId/images/:messageId')
  async getChatImage(
    @Param('roomId') roomId: string,
    @Param('messageId') messageId: string,
    @Res() res: Response,
  ) {
    const img = await this.botService.getChatImage(roomId, messageId);
    if (!img) {
      throw new NotFoundException('Không tìm thấy ảnh.');
    }
    res.setHeader('Content-Type', img.mimeType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(img.buffer);
  }

  @Post('rooms/:roomId/send')
  sendManualMessage(
    @Param('roomId') roomId: string,
    @Body()
    body: {
      body?: string;
      mentions?: Array<{ memberId: string; displayName: string }>;
    },
  ) {
    if (!body?.body?.trim()) {
      throw new BadRequestException('Nội dung tin nhắn không được rỗng.');
    }
    return this.botService.sendManualMessage(
      roomId,
      body.body,
      Array.isArray(body.mentions) ? body.mentions : [],
    );
  }

  @Post('gemini/test')
  testGemini() {
    return this.botService.testGeminiConnection();
  }

  @Get('gemini/usage')
  getGeminiUsage() {
    return this.geminiService.getUsageStats();
  }

  @Put('gemini/usage/limits')
  updateGeminiUsageLimits(
    @Body() body: { dailyTokenLimit?: number; totalTokenLimit?: number },
  ) {
    return this.geminiService.updateUsageLimits(body || {});
  }

  @Post('gemini/usage/reset')
  resetGeminiUsage(@Body() body: { scope?: 'today' | 'all' }) {
    return this.geminiService.resetUsage(body?.scope === 'all' ? 'all' : 'today');
  }

  @Post('playground')
  runPlayground(
    @Body() body: { prompt?: string; roomId?: string; authorName?: string },
  ) {
    if (!body?.prompt?.trim()) {
      throw new BadRequestException('Vui lòng nhập nội dung câu hỏi để test.');
    }
    return this.botService.runPlayground({
      prompt: body.prompt,
      roomId: body.roomId,
      authorName: body.authorName,
    });
  }

  @Get('activities')
  getActivities() {
    return this.botService.getActivities();
  }

  @Delete('activities')
  clearActivities() {
    this.botService.clearActivities();
    return { ok: true };
  }

  @Sse('stream')
  streamEvents(): Observable<MessageEvent> {
    return this.botService.getStream().pipe(
      map((event) => ({
        type: event.type,
        data: event.payload as object,
      })),
    );
  }

  // --- Pet Battles (RPS Solo Cookie) Endpoints ---

  @Get('rps/status')
  getRpsStatus(@Query('refresh') refresh?: string) {
    if (refresh === '1' || refresh === 'true') {
      return this.battleService.refreshState();
    }
    return this.battleService.getStatus();
  }

  @Get('rps/arenas')
  getRpsArenas() {
    return this.battleService.detectArenaRooms();
  }

  @Post('rps/trigger-now')
  triggerRpsNow() {
    return this.battleService.triggerMatchNow();
  }

  @Post('rps/cancel')
  cancelRpsBattle() {
    return this.battleService.cancelOpenBattle();
  }

  @Delete('rps/logs')
  clearRpsLogs() {
    this.battleService.clearLogs();
    return { ok: true };
  }

  // --- World NPC & Free Kudos Endpoints ---

  @Get('world/status')
  getWorldStatus(@Query('refresh') refresh?: string) {
    if (refresh === '1' || refresh === 'true') {
      return this.worldService.refreshState();
    }
    return this.worldService.getStatus();
  }

  @Post('world/emote')
  sendEmote(@Body() body: { roomId?: string; emote?: SimapEmoteKey }) {
    if (!body?.roomId || !body?.emote) {
      throw new BadRequestException('Thiếu roomId hoặc emote.');
    }
    return this.worldService.sendManualEmote(body.roomId, body.emote);
  }

  @Post('world/status-bubble')
  setStatusBubble(@Body() body: { status?: string | null }) {
    return this.worldService.updateStatusBubble(body?.status ?? null);
  }

  @Post('world/rotate-outfit')
  rotateOutfit() {
    return this.worldService.rotateOutfitNow();
  }

  @Post('world/kudos/send')
  sendKudos(
    @Body()
    body: {
      memberId?: string;
      displayName?: string;
      reason?: string;
    },
  ) {
    if (!body?.memberId) {
      throw new BadRequestException('Thiếu memberId người nhận kudos.');
    }
    return this.worldService.sendManualKudos(
      body.memberId,
      body.displayName || 'đồng nghiệp',
      body.reason,
    );
  }

  @Post('world/kudos/distribute')
  distributeKudos() {
    return this.worldService.distributeKudosNow();
  }

  @Delete('world/logs')
  clearWorldLogs() {
    this.worldService.clearLogs();
    return { ok: true };
  }
}
