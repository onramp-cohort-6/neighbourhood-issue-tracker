import { Module } from '@nestjs/common';
import { TeamModule } from '../team/team.module.js';
import { DigestsController } from './digests.controller.js';
import { DigestsService } from './digests.service.js';

/** The weekly digests the worker stored, for the municipality's managers and viewers. */
@Module({ imports: [TeamModule], controllers: [DigestsController], providers: [DigestsService] })
export class DigestsModule {}
