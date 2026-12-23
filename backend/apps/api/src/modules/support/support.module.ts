import { Module } from '@nestjs/common';
import { SupportController } from './support.controller.js';
import { SupportRepository } from './support.repository.js';
import { SupportService } from './support.service.js';

/** Residents supporting (+1) public issues. */
@Module({
  controllers: [SupportController],
  providers: [SupportService, SupportRepository],
})
export class SupportModule {}
