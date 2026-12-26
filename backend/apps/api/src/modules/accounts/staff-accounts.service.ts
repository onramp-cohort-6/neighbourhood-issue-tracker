import { Inject, Injectable, Logger } from '@nestjs/common';
import { TenantDbProvider, newId, recordAudit, type MunicipalityDb } from '@nit/db';
import {
  ACCOUNT_TOKEN_TTL_HOURS,
  type AccountTokenPurpose,
  type CreateStaffBody,
  type CreatedStaff,
  type SetupLink,
  type StaffMember,
  type UpdateStaffBody,
  hoursFromNow,
} from '@nit/shared';
import { AppError, fieldError } from '../../common/errors/app-error.js';
import { ENV, type Env } from '../../config/env.js';
import { Mailer } from '../../infra/mail/mailer.js';
import { AccountsRepository, isUniqueViolation } from './accounts.repository.js';
import {
  UNSET_PASSWORD_PREFIX,
  formatSetupToken,
  hashSetupSecret,
  newSetupSecret,
  unsetPasswordHash,
} from './setup-token.js';
import { setupEmail } from './setup-email.js';
import { StaffRowsRepository } from './staff-rows.repository.js';

const notFound = () => new AppError('NOT_FOUND', 'Staff member not found');

/**
 * STAFF ACCOUNT LIFECYCLE
 *
 * A staff member lives in two databases: the account (sign-in) in the main database,
 * the staff row (role in the municipality) in the municipality's own. There is no
 * transaction across the two, so every change is ordered to be safe if it stops half
 * way:
 * - create: account first (as `invited`, unable to sign in), then the staff row; if the
 *   staff row fails, the account is deleted again
 * - deactivate: staff row first (immediately locks the issue and team routes), then the
 *   account and its sessions
 * Both are safe to repeat.
 *
 * Each change is written to the municipality's audit log with the person who made it:
 * a manager, or the platform admin.
 *
 * Every new setup link is also emailed to the staff member. The link is returned to the
 * caller as well, so a failed email never blocks an invite: the manager can pass it on.
 */
@Injectable()
export class StaffAccountsService {
  private readonly logger = new Logger(StaffAccountsService.name);

  constructor(
    @Inject(AccountsRepository) private readonly accounts: AccountsRepository,
    @Inject(StaffRowsRepository) private readonly rows: StaffRowsRepository,
    @Inject(Mailer) private readonly mailer: Mailer,
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async create(
    db: MunicipalityDb,
    municipalityId: string,
    callerId: string,
    body: CreateStaffBody,
  ): Promise<CreatedStaff> {
    // Only a field officer belongs to a team.
    const fieldRoleId = body.role === 'field_officer' ? body.fieldRoleId : null;
    if (fieldRoleId && !(await this.rows.activeFieldRoleExists(db, fieldRoleId))) {
      throw fieldError('fieldRoleId', 'INVALID_VALUE', 'No such active field role');
    }
    if (await this.accounts.emailTaken(body.email)) {
      throw fieldError('email', 'ALREADY_EXISTS', 'An account already uses this email');
    }

    const accountId = newId('account');
    try {
      await this.accounts.insert({
        id: accountId,
        email: body.email,
        displayName: body.displayName,
        role: body.role,
        municipalityId,
        passwordHash: unsetPasswordHash(),
      });
    } catch (error) {
      if (isUniqueViolation(error, 'account_email_key')) {
        throw fieldError('email', 'ALREADY_EXISTS', 'An account already uses this email');
      }
      throw error;
    }
    try {
      await this.rows.insert(
        db,
        { accountId, displayName: body.displayName, role: body.role, fieldRoleId },
        callerId,
      );
    } catch (error) {
      await this.accounts.remove(accountId);
      throw error;
    }

    return {
      member: {
        id: accountId,
        displayName: body.displayName,
        email: body.email,
        role: body.role,
        fieldRoleId,
        active: true,
      },
      setupLink: await this.newSetupLink(
        { id: accountId, email: body.email, displayName: body.displayName },
        'invite',
      ),
    };
  }

  async update(
    db: MunicipalityDb,
    municipalityId: string,
    callerId: string,
    accountId: string,
    body: UpdateStaffBody,
  ): Promise<StaffMember> {
    const [row, owner] = await Promise.all([
      this.rows.find(db, accountId),
      this.accounts.find(accountId),
    ]);
    if (!row || !owner || owner.municipalityId !== municipalityId) throw notFound();

    const role = body.role ?? row.role;
    const losesManager =
      row.role === 'municipality_manager' &&
      row.active &&
      (role !== 'municipality_manager' || body.active === false);
    if (accountId === callerId && losesManager) {
      throw new AppError('FORBIDDEN', 'Managers cannot demote or deactivate themselves', {
        reason: 'SELF',
      });
    }
    let fieldRoleId = body.fieldRoleId === undefined ? row.fieldRoleId : body.fieldRoleId;
    if (role !== 'field_officer') fieldRoleId = null;
    if (
      fieldRoleId &&
      fieldRoleId !== row.fieldRoleId &&
      !(await this.rows.activeFieldRoleExists(db, fieldRoleId))
    ) {
      throw fieldError('fieldRoleId', 'INVALID_VALUE', 'No such active field role');
    }

    const active = body.active ?? row.active;
    const displayName = body.displayName ?? row.displayName;
    const after = { displayName, role, fieldRoleId, active };
    const changed = (Object.keys(after) as (keyof typeof after)[]).filter(
      (field) => after[field] !== row[field],
    );
    const outcome = await this.rows.updateKeepingAManager(db, accountId, after, losesManager, {
      actorId: callerId,
      changed,
    });
    if (outcome === 'last_manager') {
      throw new AppError('FORBIDDEN', 'A municipality needs at least one active manager', {
        reason: 'LAST_MANAGER',
      });
    }
    const status = !active
      ? 'disabled'
      : owner.passwordHash.startsWith(UNSET_PASSWORD_PREFIX)
        ? 'invited'
        : 'active';
    // Deactivation and a role change both end every session: tokens carry the role.
    await this.accounts.updateAndMaybeRevoke(
      accountId,
      { displayName: body.displayName, role, status },
      !active || role !== row.role,
    );

    return {
      id: accountId,
      displayName: body.displayName ?? row.displayName,
      email: owner.email,
      role,
      fieldRoleId,
      active,
    };
  }

  /**
   * A new setup link for an account the caller manages. `municipalityId` null: the
   * platform admin, who may reach any account.
   */
  async setupLink(
    accountId: string,
    municipalityId: string | null,
    callerId: string,
  ): Promise<SetupLink> {
    const owner = await this.accounts.find(accountId);
    if (!owner || (municipalityId !== null && owner.municipalityId !== municipalityId)) {
      throw notFound();
    }
    if (owner.status === 'disabled') {
      throw new AppError('ACCOUNT_DISABLED', 'Reactivate the account before sending a link');
    }
    const purpose = owner.status === 'invited' ? 'invite' : 'reset';
    // A reset link hands over the account, so it is never given for a peer: a manager
    // cannot take over another manager, nor the platform admin another platform admin.
    const peerRole = municipalityId === null ? 'master_admin' : 'municipality_manager';
    if (purpose === 'reset' && owner.role === peerRole) {
      throw new AppError('FORBIDDEN', 'A reset link for this account must come from above', {
        reason: 'PEER_ACCOUNT',
      });
    }
    const link = await this.newSetupLink(owner, purpose);
    if (owner.municipalityId) {
      // Suspended too: the admin's action on its staff is still that municipality's record.
      const db = await this.tenants.forMunicipality(owner.municipalityId, [
        'active',
        'onboarding',
        'suspended',
      ]);
      await recordAudit(db, [
        {
          action: 'staff.setup_link_sent',
          actorId: callerId,
          targetId: accountId,
          data: { purpose },
        },
      ]);
    }
    return link;
  }

  private async newSetupLink(
    to: { id: string; email: string; displayName: string },
    purpose: AccountTokenPurpose,
  ): Promise<SetupLink> {
    const accountId = to.id;
    const id = newId('accountToken');
    const secret = newSetupSecret();
    const expiresAt = hoursFromNow(ACCOUNT_TOKEN_TTL_HOURS[purpose]);
    await this.accounts.replaceSetupToken({
      id,
      accountId,
      purpose,
      tokenHash: hashSetupSecret(secret),
      expiresAt,
    });
    const link: SetupLink = {
      setupToken: formatSetupToken(id, secret),
      purpose,
      expiresAt: expiresAt.toISOString(),
    };
    await this.sendSetupEmail(to, link);
    return link;
  }

  private async sendSetupEmail(
    to: { email: string; displayName: string },
    link: SetupLink,
  ): Promise<void> {
    try {
      await this.mailer.send(setupEmail(to, link, this.env.STAFF_SETUP_URL));
    } catch (error) {
      this.logger.warn(`Could not email a ${link.purpose} link: ${String(error)}`);
    }
  }
}
