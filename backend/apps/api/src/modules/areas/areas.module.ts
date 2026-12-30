import { Module } from '@nestjs/common';
import { TeamModule } from '../team/team.module.js';
import { AreasController, PublicAreasController } from './areas.controller.js';
import { AreasService } from './areas.service.js';

/** The named areas of a municipality, drawn by its managers. */
@Module({
  imports: [TeamModule],
  controllers: [AreasController, PublicAreasController],
  providers: [AreasService],
})
export class AreasModule {}
