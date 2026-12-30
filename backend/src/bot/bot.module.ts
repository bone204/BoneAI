import { Module } from '@nestjs/common';
import { BattleModule } from '../battle/battle.module';
import { GeminiModule } from '../gemini/gemini.module';
import { SimapModule } from '../simap/simap.module';
import { WorldModule } from '../world/world.module';
import { XidachModule } from '../xidach/xidach.module';
import { BotController } from './bot.controller';
import { BotService } from './bot.service';

@Module({
  imports: [SimapModule, GeminiModule, BattleModule, WorldModule, XidachModule],
  controllers: [BotController],
  providers: [BotService],
})
export class BotModule {}
