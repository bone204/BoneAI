import { Module } from '@nestjs/common';
import { SimapModule } from '../simap/simap.module';
import { BattleService } from './battle.service';

@Module({
  imports: [SimapModule],
  providers: [BattleService],
  exports: [BattleService],
})
export class BattleModule {}
