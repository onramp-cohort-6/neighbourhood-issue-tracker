import { Inject, Injectable } from '@nestjs/common';
import { newId, toLocalizedText, type MunicipalityDb, type StaffRow } from '@nit/db';
import type {
  CreateFieldRoleBody,
  CreateStaffBody,
  CreatedStaff,
  FieldRole,
  SetupLink,
  StaffMember,
  UpdateFieldRoleBody,
  UpdateStaffBody,
} from '@nit/shared';
import type { StaffPrincipal } from '../../common/auth/access-token.service.js';
import { AppError } from '../../common/errors/app-error.js';
import type { TenantStaff } from '../../common/auth/current-staff.decorator.js';
import { TenantDb } from '../../common/tenancy/tenant-db.service.js';
import { JobQueue } from '../../infra/queue/job-queue.js';
import { StaffAccountsService } from '../accounts/staff-accounts.service.js';
import { TeamRepository, type FieldRoleWithCount } from './team.repository.js';

function toFieldRole(row: FieldRoleWithCount): FieldRole {
  return {
    id: row.id,
    name: toLocalizedText({ en: row.nameEn, ar: row.nameAr, fr: row.nameFr, i18n: row.nameI18n }),
    description: toLocalizedText({
      en: row.descriptionEn,
      ar: row.descriptionAr,
      fr: row.descriptionFr,
      i18n: row.descriptionI18n,
    }),
    categories: row.categories,
    active: row.active,
    memberCount: row.memberCount,
  } as FieldRole;
}

/** A municipality's field roles and staff. */
@Injectable()
export class TeamService {
  constructor(
    @Inject(TeamRepository) private readonly repo: TeamRepository,
    @Inject(TenantDb) private readonly tenants: TenantDb,
    @Inject(StaffAccountsService) private readonly staffAccounts: StaffAccountsService,
    @Inject(JobQueue) private readonly jobs: JobQueue,
  ) {}

  /**
   * The caller's own staff row. Missing or inactive: they may not act here. A role that
   * differs from the token's means the token predates a role change: the caller must
   * sign in again, so an old token can never act with a role the person no longer has.
   */
  async activeMember(
    db: MunicipalityDb,
    caller: { accountId: string; role: string },
  ): Promise<StaffRow> {
    const member = await this.repo.member(db, caller.accountId);
    if (!member || !member.active) {
      throw new AppError('FORBIDDEN', 'Not an active staff member of this municipality');
    }
    if (member.role !== caller.role) {
      throw new AppError('UNAUTHENTICATED', 'Your role changed; sign in again', {
        reason: 'ROLE_CHANGED',
      });
    }
    return member;
  }

  /** A staff row by account, for assignment checks. Null if missing or inactive. */
  async findActiveMember(db: MunicipalityDb, accountId: string): Promise<StaffRow | null> {
    const member = await this.repo.member(db, accountId);
    return member?.active ? member : null;
  }

  async roleExists(db: MunicipalityDb, id: string, mustBeActive = true): Promise<boolean> {
    const role = await this.repo.role(db, id);
    return role !== null && (!mustBeActive || role.active);
  }

  /** The caller's municipality database, once they are confirmed an active member. */
  private async activeScope(caller: StaffPrincipal): Promise<MunicipalityDb> {
    return (await this.scope(caller)).db;
  }

  private async scope(caller: StaffPrincipal): Promise<{ db: MunicipalityDb; staff: TenantStaff }> {
    const scoped = await this.tenants.for(caller);
    await this.activeMember(scoped.db, scoped.staff);
    return scoped;
  }

  async createMember(caller: StaffPrincipal, body: CreateStaffBody): Promise<CreatedStaff> {
    const { db, staff } = await this.scope(caller);
    return this.staffAccounts.create(db, staff.municipalityId, body);
  }

  async updateMember(
    caller: StaffPrincipal,
    accountId: string,
    body: UpdateStaffBody,
  ): Promise<StaffMember> {
    const { db, staff } = await this.scope(caller);
    return this.staffAccounts.update(db, staff.municipalityId, staff.accountId, accountId, body);
  }

  async memberSetupLink(caller: StaffPrincipal, accountId: string): Promise<SetupLink> {
    const { staff } = await this.scope(caller);
    return this.staffAccounts.setupLink(accountId, staff.municipalityId);
  }

  async listRoles(caller: StaffPrincipal): Promise<FieldRole[]> {
    const db = await this.activeScope(caller);
    return (await this.repo.listRoles(db)).map(toFieldRole);
  }

  async createRole(caller: StaffPrincipal, body: CreateFieldRoleBody): Promise<FieldRole> {
    const { db, staff } = await this.scope(caller);
    const id = newId('fieldRole');
    await this.repo.insertRole(db, { id, ...body });
    await this.jobs.requestTranslation(staff.municipalityId, 'field_role', id);
    return toFieldRole((await this.repo.role(db, id)) as FieldRoleWithCount);
  }

  async updateRole(
    caller: StaffPrincipal,
    id: string,
    body: UpdateFieldRoleBody,
  ): Promise<FieldRole> {
    const { db, staff } = await this.scope(caller);
    if (!(await this.repo.updateRole(db, id, body))) {
      throw new AppError('NOT_FOUND', 'Field role not found');
    }
    if (body.name || body.description) {
      await this.jobs.requestTranslation(staff.municipalityId, 'field_role', id);
    }
    return toFieldRole((await this.repo.role(db, id)) as FieldRoleWithCount);
  }

  async listMembers(caller: StaffPrincipal): Promise<StaffMember[]> {
    const db = await this.activeScope(caller);
    return (await this.repo.listMembers(db)).map((member) => ({
      id: member.accountId,
      displayName: member.displayName,
      email: member.email,
      role: member.role,
      fieldRoleId: member.fieldRoleId,
      active: member.active,
    }));
  }
}
