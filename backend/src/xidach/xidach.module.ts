import { Module } from '@nestjs/common';
import { AppConfigModule } from '../config/config.module';
import { SimapModule } from '../simap/simap.module';
import { XidachService } from './xidach.service';

@Module({
  imports: [AppConfigModule, SimapModule],
  providers: [XidachService],
  exports: [XidachService],
})
export class XidachModule {}
