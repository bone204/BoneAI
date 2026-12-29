import { Module } from '@nestjs/common';
import { SimapModule } from '../simap/simap.module';
import { WorldModule } from '../world/world.module';
import { BattleService } from './battle.service';

@Module({
  imports: [SimapModule, WorldModule],
  providers: [BattleService],
  exports: [BattleService],
})
export class BattleModule {}
