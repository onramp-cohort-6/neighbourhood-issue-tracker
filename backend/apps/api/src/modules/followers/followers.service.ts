import { Inject, Injectable } from '@nestjs/common';
import { addFollower, openIssueMunicipality, removeFollowerByToken, type MainDb } from '@nit/db';
import { FOLLOWS_PER_DAY, type FollowBody } from '@nit/shared';
import { deviceKey } from '../../common/auth/device-id.js';
import { AppError } from '../../common/errors/app-error.js';
import { ENV, type Env } from '../../config/env.js';
import { MAIN_DB } from '../../infra/database/database.module.js';
import { FixedWindowCounter } from '../../infra/redis/fixed-window-counter.js';

/**
 * Following an issue by email. Followers live in the main database, next to the reports:
 * like the device behind a report, an address is never sent to a municipality. Neither
 * method says whether an address follows an issue.
 */
@Injectable()
export class FollowersService {
  constructor(
    @Inject(MAIN_DB) private readonly db: MainDb,
    @Inject(ENV) private readonly env: Pick<Env, 'MEDIA_URL_SECRET'>,
    @Inject(FixedWindowCounter) private readonly counter: FixedWindowCounter,
  ) {}

  async follow(deviceId: string, issueId: string, body: FollowBody): Promise<void> {
    // Counted first: each request may put somebody's address on a mailing list.
    const key = `nit:follow:${deviceKey(deviceId)}`;
    if (!(await this.counter.consume(key, FOLLOWS_PER_DAY, 86_400))) {
      const { secondsLeft } = await this.counter.peek(key);
      throw new AppError('RATE_LIMITED', 'Too many follow requests from this device', {
        limit: FOLLOWS_PER_DAY,
        retryAfterSeconds: Math.max(secondsLeft, 1),
      });
    }
    const municipalityId = await openIssueMunicipality(this.db, issueId);
    if (!municipalityId) throw new AppError('NOT_FOUND', 'No open public issue with this ID');
    await addFollower(this.db, this.env.MEDIA_URL_SECRET, { municipalityId, issueId, ...body });
  }

  unsubscribe(token: string): Promise<void> {
    return removeFollowerByToken(this.db, token);
  }
}
