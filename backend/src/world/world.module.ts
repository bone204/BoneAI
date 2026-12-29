import { Module } from '@nestjs/common';
import { SimapModule } from '../simap/simap.module';
import { WorldService } from './world.service';

@Module({
  imports: [SimapModule],
  providers: [WorldService],
  exports: [WorldService],
})
export class WorldModule {}
