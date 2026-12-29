import { Module } from '@nestjs/common';
import { FollowersController } from '../followers/followers.controller.js';
import { FollowersService } from '../followers/followers.service.js';
import { SupportController } from './support.controller.js';
import { SupportRepository } from './support.repository.js';
import { SupportService } from './support.service.js';

/** Residents supporting (+1) public issues, and following them by email. */
@Module({
  controllers: [SupportController, FollowersController],
  providers: [SupportService, SupportRepository, FollowersService],
})
export class SupportModule {}
