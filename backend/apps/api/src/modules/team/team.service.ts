import { Inject, Injectable } from '@nestjs/common';
import { newId, toLocalizedText, type MunicipalityDb, type StaffRow } from '@nit/db';
import type { CreateFieldRoleBody, FieldRole, StaffMember, UpdateFieldRoleBody } from '@nit/shared';
import type { StaffPrincipal } from '../../common/auth/access-token.service.js';
import { AppError } from '../../common/errors/app-error.js';
import { TenantDb } from '../../common/tenancy/tenant-db.service.js';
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
  ) {}

  /** The caller's own staff row. Missing or inactive: they may not act here. */
  async activeMember(db: MunicipalityDb, accountId: string): Promise<StaffRow> {
    const member = await this.repo.member(db, accountId);
    if (!member || !member.active) {
      throw new AppError('FORBIDDEN', 'Not an active staff member of this municipality');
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
    const { db, staff } = await this.tenants.for(caller);
    await this.activeMember(db, staff.accountId);
    return db;
  }

  async listRoles(caller: StaffPrincipal): Promise<FieldRole[]> {
    const db = await this.activeScope(caller);
    return (await this.repo.listRoles(db)).map(toFieldRole);
  }

  async createRole(caller: StaffPrincipal, body: CreateFieldRoleBody): Promise<FieldRole> {
    const db = await this.activeScope(caller);
    const id = newId('fieldRole');
    await this.repo.insertRole(db, { id, ...body });
    return toFieldRole((await this.repo.role(db, id)) as FieldRoleWithCount);
  }

  async updateRole(
    caller: StaffPrincipal,
    id: string,
    body: UpdateFieldRoleBody,
  ): Promise<FieldRole> {
    const db = await this.activeScope(caller);
    if (!(await this.repo.updateRole(db, id, body))) {
      throw new AppError('NOT_FOUND', 'Field role not found');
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
