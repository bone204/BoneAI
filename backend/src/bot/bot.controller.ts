import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  MessageEvent,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  Sse,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { map, Observable } from 'rxjs';
import { AppConfigService, UpdateBotConfigDto } from '../config/config.service';
import { BattleService } from '../battle/battle.service';
import { GeminiService } from '../gemini/gemini.service';
import { WorldService } from '../world/world.service';
import { XidachService } from '../xidach/xidach.service';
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
    private readonly xidachService: XidachService,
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

  // --- Xì Dách (Vietnamese Blackjack) Auto-Play & Manual Endpoints ---

  @Get('xidach/status')
  getXidachStatus(@Query('refresh') refresh?: string) {
    if (refresh === '1' || refresh === 'true') {
      return this.xidachService.refreshState();
    }
    return this.xidachService.getStatus();
  }

  @Get('xidach/tables')
  getXidachTables() {
    return this.xidachService.detectTableRooms();
  }

  @Post('xidach/trigger-now')
  triggerXidachNow() {
    return this.xidachService.triggerNow();
  }

  @Post('xidach/bet')
  manualXidachBet(@Body() body: { bet?: number }) {
    if (typeof body?.bet !== 'number' || !Number.isFinite(body.bet) || body.bet < 1) {
      throw new BadRequestException('Mức cược phải >= 1.');
    }
    return this.xidachService.manualBet(body.bet);
  }

  @Post('xidach/open')
  manualXidachOpen(
    @Body() body: { minBet?: number; maxBet?: number; bank?: number },
  ) {
    return this.xidachService.manualOpen(body || {});
  }

  @Post('xidach/deal')
  manualXidachDeal() {
    return this.xidachService.manualDeal();
  }

  @Post('xidach/cancel')
  manualXidachCancel() {
    return this.xidachService.manualCancel();
  }

  @Post('xidach/draw')
  manualXidachDraw() {
    return this.xidachService.manualDraw();
  }

  @Post('xidach/stand')
  manualXidachStand() {
    return this.xidachService.manualStand();
  }

  @Delete('xidach/logs')
  clearXidachLogs() {
    this.xidachService.clearLogs();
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

  // --- Simap Room Music Lounge & Jukebox Endpoints ---

  @Get('music/rooms/:roomId')
  getRoomMusic(@Param('roomId') roomId: string) {
    return this.botService.getRoomMusicSnapshot(roomId);
  }

  @Get('music/tracks')
  getMusicTracks() {
    return this.botService.getMusicLibrary();
  }

  @Get('music/tracks/:trackId/audio')
  async streamMusicTrackAudio(
    @Param('trackId') trackId: string,
    @Headers('range') rangeHeader: string | undefined,
    @Res() res: Response,
  ) {
    const audio = await this.botService.getMusicTrackAudio(trackId);
    if (!audio) {
      throw new NotFoundException('Không tìm thấy file âm thanh.');
    }

    const total = audio.buffer.length;
    res.setHeader('Content-Type', audio.contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=3600');

    if (rangeHeader && rangeHeader.startsWith('bytes=')) {
      const [startStr, endStr] = rangeHeader.replace(/^bytes=/, '').split('-');
      let start = startStr ? Number.parseInt(startStr, 10) : 0;
      let end = endStr ? Number.parseInt(endStr, 10) : total - 1;

      if (Number.isNaN(start)) {
        // Suffix range e.g. bytes=-500
        const suffix = Number.parseInt(endStr || '0', 10);
        start = Math.max(0, total - suffix);
        end = total - 1;
      }
      if (Number.isNaN(end) || end >= total) {
        end = total - 1;
      }
      if (start < 0 || start >= total || start > end) {
        res.status(416);
        res.setHeader('Content-Range', `bytes */${total}`);
        res.end();
        return;
      }

      const chunk = audio.buffer.subarray(start, end + 1);
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(chunk.length));
      res.send(chunk);
      return;
    }

    res.status(200);
    res.setHeader('Content-Length', String(total));
    res.send(audio.buffer);
  }

  @Post('music/rooms/:roomId/queue')
  addMusicQueueTrack(
    @Param('roomId') roomId: string,
    @Body() body: { trackId?: string; expectedPrice?: number | null },
  ) {
    if (!body?.trackId?.trim()) {
      throw new BadRequestException('Thiếu trackId.');
    }
    return this.botService.addTrackToQueue(
      roomId,
      body.trackId.trim(),
      body.expectedPrice,
    );
  }

  @Post('music/rooms/:roomId/queue/:itemId/skip')
  skipMusicQueueTrack(
    @Param('roomId') roomId: string,
    @Param('itemId') itemId: string,
    @Body() body: { expectedPrice?: number | null },
  ) {
    return this.botService.skipCurrentQueueTrack(
      roomId,
      itemId,
      body?.expectedPrice,
    );
  }

  @Delete('music/rooms/:roomId/queue/:itemId')
  removeMusicQueueTrack(
    @Param('roomId') roomId: string,
    @Param('itemId') itemId: string,
  ) {
    return this.botService.removeQueueTrack(roomId, itemId);
  }

  @Post('music/rooms/:roomId/queue/upload')
  uploadMusicQueueTrack(
    @Param('roomId') roomId: string,
    @Query('title') title: string | undefined,
    @Query('artist') artist: string | undefined,
    @Query('licence') licence: string | undefined,
    @Query('expectedPrice') expectedPrice: string | undefined,
    @Req() req: Request,
  ) {
    if (!title?.trim()) {
      throw new BadRequestException('Vui lòng nhập tên bài hát.');
    }
    const buf = Buffer.isBuffer(req.body) ? req.body : null;
    if (!buf || buf.length === 0) {
      throw new BadRequestException('Thiếu dữ liệu file MP3.');
    }
    const parsedPrice =
      expectedPrice !== undefined && expectedPrice !== ''
        ? Number(expectedPrice)
        : undefined;
    return this.botService.uploadTrackToQueue(roomId, buf, {
      title: title.trim(),
      artist: artist?.trim() || undefined,
      licence: licence?.trim() || undefined,
      expectedPrice:
        typeof parsedPrice === 'number' && Number.isFinite(parsedPrice)
          ? parsedPrice
          : undefined,
    });
  }

  @Delete('music/tracks/:trackId')
  deleteOwnMusicTrack(@Param('trackId') trackId: string) {
    return this.botService.deleteOwnTrack(trackId);
  }

  @Post('music/rooms/:roomId/jukebox/:action')
  controlJukebox(
    @Param('roomId') roomId: string,
    @Param('action') action: string,
    @Body() body: { trackId?: string; currentTrackId?: string | null },
  ) {
    if (
      action !== 'play' &&
      action !== 'pause' &&
      action !== 'skip' &&
      action !== 'pick' &&
      action !== 'add' &&
      action !== 'remove'
    ) {
      throw new BadRequestException(`Hành động jukebox không hợp lệ: ${action}`);
    }
    return this.botService.controlJukebox(roomId, action, body || {});
  }
}
