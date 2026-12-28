import { Module } from '@nestjs/common';
import { GeminiModule } from '../gemini/gemini.module';
import { SimapModule } from '../simap/simap.module';
import { BotController } from './bot.controller';
import { BotService } from './bot.service';

@Module({
  imports: [SimapModule, GeminiModule],
  controllers: [BotController],
  providers: [BotService],
})
export class BotModule {}
