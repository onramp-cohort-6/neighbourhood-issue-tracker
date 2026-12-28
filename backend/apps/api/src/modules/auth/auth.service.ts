import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  UNKNOWN_ACCOUNT_HASH,
  hashPassword,
  needsRehash,
  newId,
  verifyPassword,
  type Account,
} from '@nit/db';
import {
  LOGIN_FAILURE_WINDOW_SECONDS,
  LOGIN_MAX_FAILURES,
  REFRESH_TOKEN_TTL_DAYS,
  type ChangePasswordBody,
  type LoginBody,
  type SetupPasswordBody,
  type SignInResponse,
  type StaffProfile,
  type TokenPair,
  daysFromNow,
} from '@nit/shared';
import { createHash } from 'node:crypto';
import { AccessTokenService, type StaffPrincipal } from '../../common/auth/access-token.service.js';
import { AppError, fieldError } from '../../common/errors/app-error.js';
import { FixedWindowCounter } from '../../infra/redis/fixed-window-counter.js';
import { AccountsRepository } from '../accounts/accounts.repository.js';
import { hashSetupSecret, parseSetupToken, sameHash } from '../accounts/setup-token.js';
import { AuthRepository } from './auth.repository.js';
import {
  formatRefreshToken,
  hashRefreshSecret,
  newRefreshSecret,
  parseRefreshToken,
} from './refresh-token.js';
import { SignInAudit } from './sign-in-audit.service.js';

const invalidCredentials = () =>
  new AppError('INVALID_CREDENTIALS', 'Wrong email or password, or the account is disabled');
const sessionEnded = () => new AppError('UNAUTHENTICATED', 'Session expired or signed out');
const invalidSetupToken = () =>
  new AppError('INVALID_SETUP_TOKEN', 'Setup link is unknown, used, replaced or expired');

/**
 * Staff sign-in rules:
 * - Wrong email and wrong password give the same answer in the same time.
 * - 10 failures for one email in 15 minutes lock that email for the rest of the window.
 * - Refresh tokens rotate on every use. Presenting an already-used one means it was
 *   copied: the whole session is revoked and the person must sign in again.
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @Inject(AuthRepository) private readonly repo: AuthRepository,
    @Inject(AccessTokenService) private readonly tokens: AccessTokenService,
    @Inject(FixedWindowCounter) private readonly counter: FixedWindowCounter,
    @Inject(AccountsRepository) private readonly accounts: AccountsRepository,
    @Inject(SignInAudit) private readonly audit: SignInAudit,
  ) {}

  async signIn({ email, password }: LoginBody): Promise<SignInResponse> {
    // Every attempt is counted before the password is checked, in one atomic step, so
    // parallel guesses cannot slip past the limit. A success clears the count.
    const failuresKey = this.failuresKey(email);
    const attempt = await this.counter.consume(
      failuresKey,
      LOGIN_MAX_FAILURES,
      LOGIN_FAILURE_WINDOW_SECONDS,
    );
    if (!attempt) {
      const { secondsLeft } = await this.counter.peek(failuresKey);
      throw new AppError('RATE_LIMITED', 'Too many failed sign-ins for this email', {
        limit: LOGIN_MAX_FAILURES,
        retryAfterSeconds: secondsLeft,
      });
    }

    const found = await this.repo.findAccountByEmail(email);
    const passwordOk = await verifyPassword(password, found?.passwordHash ?? UNKNOWN_ACCOUNT_HASH);
    if (!found || !passwordOk || found.status !== 'active') throw invalidCredentials();

    await this.counter.reset(failuresKey);
    await this.repo.recordSignIn(
      found.id,
      needsRehash(found.passwordHash) ? await hashPassword(password) : undefined,
    );
    const pair = await this.startSession(found);
    await this.audit.record(found, 'staff.signed_in');
    return { ...pair, staff: toProfile(found) };
  }

  async refresh(refreshToken: string): Promise<TokenPair> {
    const parsed = parseRefreshToken(refreshToken);
    if (!parsed) throw sessionEnded();
    const session = await this.repo.findSession(parsed.sessionId);
    if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now()) {
      throw sessionEnded();
    }

    const presented = hashRefreshSecret(parsed.secret);
    if (presented !== session.tokenHash) {
      if (presented === session.previousTokenHash) {
        this.logger.warn(`Refresh token reuse on session ${session.id}: session revoked`);
        await this.repo.revokeSession(session.id);
      }
      throw sessionEnded();
    }

    const owner = await this.repo.findAccountById(session.accountId);
    if (!owner || owner.status !== 'active') {
      await this.repo.revokeSession(session.id);
      throw sessionEnded();
    }

    const secret = newRefreshSecret();
    const rotated = await this.repo.rotateSession(session.id, presented, hashRefreshSecret(secret));
    // Lost a race with another refresh using the same token: one of them is a copy.
    if (!rotated) {
      await this.repo.revokeSession(session.id);
      throw sessionEnded();
    }
    const access = await this.tokens.issue(principalOf(owner, session.id));
    return {
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt.toISOString(),
      refreshToken: formatRefreshToken(session.id, secret),
      refreshTokenExpiresAt: session.expiresAt.toISOString(),
    };
  }

  /**
   * Chooses a password through a setup link (invitation or reset) and signs in.
   * The link works once; every other session of the account ends.
   */
  async setupPassword({ token, password }: SetupPasswordBody): Promise<SignInResponse> {
    const parsed = parseSetupToken(token);
    const row = parsed ? await this.accounts.findSetupToken(parsed.tokenId) : null;
    if (
      !parsed ||
      !row ||
      row.usedAt ||
      row.expiresAt.getTime() <= Date.now() ||
      !sameHash(hashSetupSecret(parsed.secret), row.tokenHash)
    ) {
      throw invalidSetupToken();
    }
    const owner = await this.accounts.find(row.accountId);
    if (!owner || owner.status === 'disabled') throw invalidSetupToken();

    const passwordHash = await hashPassword(password);
    if (!(await this.accounts.useSetupToken(row.id, owner.id, passwordHash))) {
      throw invalidSetupToken();
    }
    await this.counter.reset(this.failuresKey(owner.email));
    const active = { ...owner, status: 'active' as const, passwordHash };
    const pair = await this.startSession(active);
    await this.audit.record(active, 'staff.password_set');
    return { ...pair, staff: toProfile(active) };
  }

  /** Changes the caller's password. Their other sessions end; this one continues. */
  async changePassword(staff: StaffPrincipal, body: ChangePasswordBody): Promise<void> {
    const owner = await this.repo.findAccountById(staff.accountId);
    if (!owner || owner.status !== 'active') throw sessionEnded();

    // Same counter as sign-in: this route must not become a way around the lockout.
    const failuresKey = this.failuresKey(owner.email);
    const attempt = await this.counter.consume(
      failuresKey,
      LOGIN_MAX_FAILURES,
      LOGIN_FAILURE_WINDOW_SECONDS,
    );
    if (!attempt) {
      const { secondsLeft } = await this.counter.peek(failuresKey);
      throw new AppError('RATE_LIMITED', 'Too many wrong passwords', {
        limit: LOGIN_MAX_FAILURES,
        retryAfterSeconds: secondsLeft,
      });
    }
    if (!(await verifyPassword(body.currentPassword, owner.passwordHash))) {
      // A field error, not 401: the frontend must not sign the person out over a typo.
      throw fieldError('currentPassword', 'INVALID', 'Wrong password');
    }
    await this.counter.reset(failuresKey);
    await this.accounts.update(owner.id, { passwordHash: await hashPassword(body.newPassword) });
    await this.accounts.revokeSessions(owner.id, staff.sessionId);
    await this.audit.record(owner, 'staff.password_changed');
  }

  async signOut(staff: StaffPrincipal): Promise<void> {
    await this.repo.revokeSession(staff.sessionId);
  }

  async profile(staff: StaffPrincipal): Promise<StaffProfile> {
    const found = await this.repo.findAccountById(staff.accountId);
    if (!found || found.status !== 'active') throw sessionEnded();
    return toProfile(found);
  }

  private async startSession(owner: Account): Promise<TokenPair> {
    const sessionId = newId('session');
    const secret = newRefreshSecret();
    const expiresAt = daysFromNow(REFRESH_TOKEN_TTL_DAYS);
    await this.repo.createSession({
      id: sessionId,
      accountId: owner.id,
      tokenHash: hashRefreshSecret(secret),
      expiresAt,
    });
    const access = await this.tokens.issue(principalOf(owner, sessionId));
    return {
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt.toISOString(),
      refreshToken: formatRefreshToken(sessionId, secret),
      refreshTokenExpiresAt: expiresAt.toISOString(),
    };
  }

  /** Hashed so the Redis key does not hold the email. */
  private failuresKey(email: string): string {
    return `nit:login-failures:${createHash('sha256').update(email).digest('base64url')}`;
  }
}

function principalOf(owner: Account, sessionId: string): StaffPrincipal {
  return {
    accountId: owner.id,
    role: owner.role,
    municipalityId: owner.municipalityId,
    sessionId,
  };
}

function toProfile(owner: Account): StaffProfile {
  return {
    id: owner.id,
    email: owner.email,
    displayName: owner.displayName,
    role: owner.role,
    municipalityId: owner.municipalityId,
  };
}
