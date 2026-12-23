import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, isNull, mainSchema, ne, sql, type Account, type MainDb } from '@nit/db';
import type { AccountStatus, AccountTokenPurpose, StaffRole } from '@nit/shared';
import { MAIN_DB } from '../../infra/database/database.module.js';

const { account, accountToken, authSession } = mainSchema;

const UNIQUE_VIOLATION = '23505';

export function isUniqueViolation(error: unknown, constraint: string): boolean {
  const cause = (error as { cause?: { code?: string; constraint?: string } }).cause;
  return cause?.code === UNIQUE_VIOLATION && cause.constraint === constraint;
}

export interface SetupTokenRow {
  id: string;
  accountId: string;
  purpose: AccountTokenPurpose;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
}

/** Accounts, setup links and sessions, in the main database. */
@Injectable()
export class AccountsRepository {
  constructor(@Inject(MAIN_DB) private readonly db: MainDb) {}

  async find(id: string): Promise<Account | null> {
    const [row] = await this.db.select().from(account).where(eq(account.id, id)).limit(1);
    return row ?? null;
  }

  async emailTaken(email: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: account.id })
      .from(account)
      .where(eq(account.email, email))
      .limit(1);
    return row !== undefined;
  }

  /** Throws a unique violation on `account_email_key` if the email is taken meanwhile. */
  async insert(input: {
    id: string;
    email: string;
    displayName: string;
    role: StaffRole;
    municipalityId: string | null;
    passwordHash: string;
  }): Promise<void> {
    await this.db.insert(account).values({ ...input, status: 'invited' });
  }

  async remove(id: string): Promise<void> {
    await this.db.delete(account).where(eq(account.id, id));
  }

  async update(
    id: string,
    set: { displayName?: string; role?: StaffRole; status?: AccountStatus; passwordHash?: string },
  ): Promise<void> {
    await this.db
      .update(account)
      .set({ ...set, updatedAt: sql`now()` })
      .where(eq(account.id, id));
  }

  /** Updates an account and, when asked, ends its sessions: both or neither. */
  async updateAndMaybeRevoke(
    id: string,
    set: { displayName?: string; role?: StaffRole; status?: AccountStatus },
    revoke: boolean,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .update(account)
        .set({ ...set, updatedAt: sql`now()` })
        .where(eq(account.id, id));
      if (revoke) {
        await tx
          .update(authSession)
          .set({ revokedAt: sql`now()` })
          .where(and(eq(authSession.accountId, id), isNull(authSession.revokedAt)));
      }
    });
  }

  /** Ends every session of an account, or every one but `keepSessionId`. */
  async revokeSessions(accountId: string, keepSessionId?: string): Promise<void> {
    await this.db
      .update(authSession)
      .set({ revokedAt: sql`now()` })
      .where(
        and(
          eq(authSession.accountId, accountId),
          isNull(authSession.revokedAt),
          keepSessionId ? ne(authSession.id, keepSessionId) : undefined,
        ),
      );
  }

  /** Voids the account's unused links, then stores the new one: only the newest works. */
  async replaceSetupToken(input: {
    id: string;
    accountId: string;
    purpose: AccountTokenPurpose;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .update(accountToken)
        .set({ usedAt: sql`now()` })
        .where(and(eq(accountToken.accountId, input.accountId), isNull(accountToken.usedAt)));
      await tx.insert(accountToken).values(input);
    });
  }

  async findSetupToken(id: string): Promise<SetupTokenRow | null> {
    const [row] = await this.db
      .select({
        id: accountToken.id,
        accountId: accountToken.accountId,
        purpose: accountToken.purpose,
        tokenHash: accountToken.tokenHash,
        expiresAt: accountToken.expiresAt,
        usedAt: accountToken.usedAt,
      })
      .from(accountToken)
      .where(eq(accountToken.id, id))
      .limit(1);
    return row ?? null;
  }

  /**
   * Uses a link and sets the password in one transaction. Returns false when the link
   * was used (or replaced) in the meantime, so a link can never work twice.
   */
  async useSetupToken(tokenId: string, accountId: string, passwordHash: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const used = await tx
        .update(accountToken)
        .set({ usedAt: sql`now()` })
        .where(
          and(
            eq(accountToken.id, tokenId),
            isNull(accountToken.usedAt),
            gt(accountToken.expiresAt, sql`now()`),
          ),
        )
        .returning({ id: accountToken.id });
      if (used.length === 0) return false;
      await tx
        .update(account)
        .set({ passwordHash, status: 'active', updatedAt: sql`now()` })
        .where(and(eq(account.id, accountId), ne(account.status, 'disabled')));
      await tx
        .update(authSession)
        .set({ revokedAt: sql`now()` })
        .where(and(eq(authSession.accountId, accountId), isNull(authSession.revokedAt)));
      return true;
    });
  }
}
