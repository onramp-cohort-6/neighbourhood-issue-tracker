import { Inject, Injectable, Logger } from '@nestjs/common';
import { TenantDbProvider, recordAudit, type Account } from '@nit/db';
import type { AuditAction } from '@nit/shared';

type AccountAction = Extract<
  AuditAction,
  'staff.signed_in' | 'staff.password_set' | 'staff.password_changed'
>;

/** A sign-in waits this long for its audit entry at most. */
export const AUDIT_WAIT_MS = 2_000;

/**
 * Writes what staff do to their own account to their municipality's audit log.
 *
 * Accounts live in the main database and the log in the municipality's, so the two cannot
 * share a transaction. The entry is written after the fact, never throws and is not waited
 * for longer than `AUDIT_WAIT_MS`: a municipality database that is down or hangs must not
 * keep its staff from signing in.
 */
@Injectable()
export class SignInAudit {
  private readonly logger = new Logger(SignInAudit.name);

  constructor(@Inject(TenantDbProvider) private readonly tenants: TenantDbProvider) {}

  async record(
    owner: Pick<Account, 'id' | 'municipalityId'>,
    action: AccountAction,
  ): Promise<void> {
    // The platform admin belongs to no municipality, so there is no log to write to.
    if (!owner.municipalityId) return;
    let timer: NodeJS.Timeout | undefined;
    const waited = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, AUDIT_WAIT_MS);
    });
    await Promise.race([this.write(owner.id, owner.municipalityId, action), waited]);
    clearTimeout(timer);
  }

  private async write(
    accountId: string,
    municipalityId: string,
    action: AccountAction,
  ): Promise<void> {
    try {
      const db = await this.tenants.forMunicipality(municipalityId, [
        'active',
        'onboarding',
        'suspended',
      ]);
      await recordAudit(db, [{ action, actorId: accountId, targetId: accountId }]);
    } catch (error) {
      this.logger.warn(`Could not record ${action} of ${accountId}: ${String(error)}`);
    }
  }
}
