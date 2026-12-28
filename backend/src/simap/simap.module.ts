import { Module } from '@nestjs/common';
import { SimapService } from './simap.service';

@Module({
  providers: [SimapService],
  exports: [SimapService],
})
export class SimapModule {}
