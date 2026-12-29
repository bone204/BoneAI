import { Module } from '@nestjs/common';
import { BattleModule } from '../battle/battle.module';
import { GeminiModule } from '../gemini/gemini.module';
import { SimapModule } from '../simap/simap.module';
import { BotController } from './bot.controller';
import { BotService } from './bot.service';

@Module({
  imports: [SimapModule, GeminiModule, BattleModule],
  controllers: [BotController],
  providers: [BotService],
})
export class BotModule {}
