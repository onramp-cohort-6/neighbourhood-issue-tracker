import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, mainSchema, sql, type Account, type MainDb } from '@nit/db';
import { MAIN_DB } from '../../infra/database/database.module.js';

const { account, authSession } = mainSchema;

export interface SessionRow {
  id: string;
  accountId: string;
  tokenHash: string;
  previousTokenHash: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
}

/** Staff accounts and their sign-in sessions, in the main database. */
@Injectable()
export class AuthRepository {
  constructor(@Inject(MAIN_DB) private readonly db: MainDb) {}

  async findAccountByEmail(email: string): Promise<Account | null> {
    const [row] = await this.db.select().from(account).where(eq(account.email, email)).limit(1);
    return row ?? null;
  }

  async findAccountById(id: string): Promise<Account | null> {
    const [row] = await this.db.select().from(account).where(eq(account.id, id)).limit(1);
    return row ?? null;
  }

  async recordSignIn(accountId: string, newPasswordHash?: string): Promise<void> {
    await this.db
      .update(account)
      .set({
        lastSignInAt: sql`now()`,
        ...(newPasswordHash ? { passwordHash: newPasswordHash, updatedAt: sql`now()` } : {}),
      })
      .where(eq(account.id, accountId));
  }

  async createSession(session: {
    id: string;
    accountId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<void> {
    await this.db.insert(authSession).values(session);
  }

  async findSession(id: string): Promise<SessionRow | null> {
    const [row] = await this.db
      .select({
        id: authSession.id,
        accountId: authSession.accountId,
        tokenHash: authSession.tokenHash,
        previousTokenHash: authSession.previousTokenHash,
        expiresAt: authSession.expiresAt,
        revokedAt: authSession.revokedAt,
      })
      .from(authSession)
      .where(eq(authSession.id, id))
      .limit(1);
    return row ?? null;
  }

  /**
   * Swaps the refresh token, only if `currentHash` is still the current one. Returns
   * false when another request rotated it first.
   */
  async rotateSession(id: string, currentHash: string, nextHash: string): Promise<boolean> {
    const updated = await this.db
      .update(authSession)
      .set({ tokenHash: nextHash, previousTokenHash: currentHash, lastUsedAt: sql`now()` })
      .where(
        and(
          eq(authSession.id, id),
          eq(authSession.tokenHash, currentHash),
          isNull(authSession.revokedAt),
        ),
      )
      .returning({ id: authSession.id });
    return updated.length === 1;
  }

  async revokeSession(id: string): Promise<void> {
    await this.db
      .update(authSession)
      .set({ revokedAt: sql`now()` })
      .where(and(eq(authSession.id, id), isNull(authSession.revokedAt)));
  }
}
