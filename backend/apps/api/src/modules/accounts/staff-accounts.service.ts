import { Inject, Injectable } from '@nestjs/common';
import { newId, type MunicipalityDb } from '@nit/db';
import {
  ACCOUNT_TOKEN_TTL_HOURS,
  type AccountTokenPurpose,
  type CreateStaffBody,
  type CreatedStaff,
  type SetupLink,
  type StaffMember,
  type UpdateStaffBody,
} from '@nit/shared';
import { AppError, fieldError } from '../../common/errors/app-error.js';
import { AccountsRepository, isUniqueViolation } from './accounts.repository.js';
import {
  UNSET_PASSWORD_PREFIX,
  formatSetupToken,
  hashSetupSecret,
  newSetupSecret,
  unsetPasswordHash,
} from './setup-token.js';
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
 */
@Injectable()
export class StaffAccountsService {
  constructor(
    @Inject(AccountsRepository) private readonly accounts: AccountsRepository,
    @Inject(StaffRowsRepository) private readonly rows: StaffRowsRepository,
  ) {}

  async create(
    db: MunicipalityDb,
    municipalityId: string,
    body: CreateStaffBody,
  ): Promise<CreatedStaff> {
    const fieldRoleId = body.role === 'municipality_manager' ? null : body.fieldRoleId;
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
      await this.rows.insert(db, {
        accountId,
        displayName: body.displayName,
        role: body.role,
        fieldRoleId,
      });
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
      setupLink: await this.newSetupLink(accountId, 'invite'),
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
    if (losesManager && (await this.rows.activeManagers(db)) <= 1) {
      throw new AppError('FORBIDDEN', 'A municipality needs at least one active manager', {
        reason: 'LAST_MANAGER',
      });
    }

    let fieldRoleId = body.fieldRoleId === undefined ? row.fieldRoleId : body.fieldRoleId;
    if (role === 'municipality_manager') fieldRoleId = null;
    if (
      fieldRoleId &&
      fieldRoleId !== row.fieldRoleId &&
      !(await this.rows.activeFieldRoleExists(db, fieldRoleId))
    ) {
      throw fieldError('fieldRoleId', 'INVALID_VALUE', 'No such active field role');
    }

    const active = body.active ?? row.active;
    await this.rows.update(db, accountId, {
      displayName: body.displayName,
      role,
      fieldRoleId,
      active,
    });
    const status = !active
      ? 'disabled'
      : owner.passwordHash.startsWith(UNSET_PASSWORD_PREFIX)
        ? 'invited'
        : 'active';
    await this.accounts.update(accountId, { displayName: body.displayName, role, status });
    if (!active) await this.accounts.revokeSessions(accountId);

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
  async setupLink(accountId: string, municipalityId: string | null): Promise<SetupLink> {
    const owner = await this.accounts.find(accountId);
    if (!owner || (municipalityId !== null && owner.municipalityId !== municipalityId)) {
      throw notFound();
    }
    if (owner.status === 'disabled') {
      throw new AppError('ACCOUNT_DISABLED', 'Reactivate the account before sending a link');
    }
    return this.newSetupLink(accountId, owner.status === 'invited' ? 'invite' : 'reset');
  }

  private async newSetupLink(accountId: string, purpose: AccountTokenPurpose): Promise<SetupLink> {
    const id = newId('accountToken');
    const secret = newSetupSecret();
    const expiresAt = new Date(Date.now() + ACCOUNT_TOKEN_TTL_HOURS[purpose] * 3_600_000);
    await this.accounts.replaceSetupToken({
      id,
      accountId,
      purpose,
      tokenHash: hashSetupSecret(secret),
      expiresAt,
    });
    return {
      setupToken: formatSetupToken(id, secret),
      purpose,
      expiresAt: expiresAt.toISOString(),
    };
  }
}
