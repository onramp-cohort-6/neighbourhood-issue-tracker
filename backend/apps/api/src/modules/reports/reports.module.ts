import { Module } from '@nestjs/common';
import { CategorySuggester } from '../../infra/ai/category-suggester.js';
import { DevicesModule } from '../devices/devices.module.js';
import { FollowersService } from '../followers/followers.service.js';
import { GeoModule } from '../geo/geo.module.js';
import { CategorySuggestionService } from './category-suggestion.service.js';
import { ReportsController } from './reports.controller.js';
import { ReportsRepository } from './reports.repository.js';
import { ReportsService } from './reports.service.js';

/** Resident reports: intake and "my reports". */
@Module({
  imports: [DevicesModule, GeoModule],
  controllers: [ReportsController],
  providers: [
    ReportsService,
    ReportsRepository,
    CategorySuggester,
    CategorySuggestionService,
    FollowersService,
  ],
  exports: [ReportsService],
})
export class ReportsModule {}
