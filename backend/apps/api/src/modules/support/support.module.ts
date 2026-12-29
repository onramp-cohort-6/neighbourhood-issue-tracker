import { Module } from '@nestjs/common';
import { FollowersController } from '../followers/followers.controller.js';
import { FollowersService } from '../followers/followers.service.js';
import { StillThereController } from '../still-there/still-there.controller.js';
import { StillThereService } from '../still-there/still-there.service.js';
import { SupportController } from './support.controller.js';
import { SupportRepository } from './support.repository.js';
import { SupportService } from './support.service.js';

/** Residents supporting (+1) public issues, following them by email, and checking old ones. */
@Module({
  controllers: [SupportController, FollowersController, StillThereController],
  providers: [SupportService, SupportRepository, FollowersService, StillThereService],
})
export class SupportModule {}
