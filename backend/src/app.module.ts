import { Module } from '@nestjs/common';
import { AppConfigModule } from './config/config.module';
import { SimapModule } from './simap/simap.module';
import { GeminiModule } from './gemini/gemini.module';
import { BattleModule } from './battle/battle.module';
import { WorldModule } from './world/world.module';
import { BotModule } from './bot/bot.module';

@Module({
  imports: [
    AppConfigModule,
    SimapModule,
    GeminiModule,
    WorldModule,
    BattleModule,
    BotModule,
  ],
})
export class AppModule {}
