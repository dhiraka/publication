import { Module, forwardRef } from '@nestjs/common';
import { LeadsController } from './leads.controller';
import { LeadsService } from './leads.service';
import { PagesModule } from '../pages/pages.module';
import { EmailModule } from '../email/email.module';
import { AnalyticsModule } from '../analytics/analytics.module';
import { BrandsModule } from '../brands/brands.module';

@Module({
  imports: [forwardRef(() => PagesModule), EmailModule, AnalyticsModule, BrandsModule],
  controllers: [LeadsController],
  providers: [LeadsService],
  exports: [LeadsService],
})
export class LeadsModule {}
