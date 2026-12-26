import { Inject, Injectable } from '@nestjs/common';
import {
  TenantDbProvider,
  databaseNameOf,
  dbRefFor,
  envSecretResolver,
  isValidBoundary,
  municipalityIdOf,
  provisionMunicipality,
  type MainDbHandle,
} from '@nit/db';
import type {
  AdminMunicipality,
  Boundary,
  CreateManagerBody,
  CreateMunicipalityBody,
  SetupLink,
  UpdateMunicipalityBody,
} from '@nit/shared';
import { AppError, fieldError } from '../../common/errors/app-error.js';
import { ENV, type Env } from '../../config/env.js';
import { MAIN_DB_HANDLE } from '../../infra/database/database.module.js';
import { StaffAccountsService } from '../accounts/staff-accounts.service.js';
import { AdminMunicipalitiesRepository } from './admin-municipalities.repository.js';

const notFound = () => new AppError('NOT_FOUND', 'Municipality not found');

/**
 * ONBOARDING A MUNICIPALITY (platform admin)
 *
 *   1. create it: its own database is created and migrated, status `onboarding`
 *   2. add its boundary and its first manager (who receives a setup link)
 *   3. activate it: from then on reports inside the boundary are routed to it
 *
 * Suspending stops new reports and locks its staff out; every API and worker process
 * notices within 30 seconds.
 */
@Injectable()
export class AdminMunicipalitiesService {
  constructor(
    @Inject(AdminMunicipalitiesRepository) private readonly repo: AdminMunicipalitiesRepository,
    @Inject(MAIN_DB_HANDLE) private readonly main: MainDbHandle,
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
    @Inject(StaffAccountsService) private readonly staffAccounts: StaffAccountsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  list(): Promise<AdminMunicipality[]> {
    return this.repo.list();
  }

  async create(body: CreateMunicipalityBody): Promise<AdminMunicipality> {
    const id = municipalityIdOf(body.slug);
    if (await this.repo.slugOrIdTaken(body.slug, id)) {
      throw fieldError('slug', 'ALREADY_EXISTS', 'A municipality already uses this slug');
    }
    if (body.boundary) await this.checkBoundary(body.boundary);

    await provisionMunicipality(this.main, envSecretResolver, {
      slug: body.slug,
      name: body.name,
      boundary: body.boundary,
      dbRef: dbRefFor(
        this.env.MAIN_DATABASE_URL,
        databaseNameOf(body.slug),
        this.env.TENANT_DB_PASSWORD_SECRET,
      ),
    });
    return (await this.repo.find(id)) as AdminMunicipality;
  }

  async update(id: string, body: UpdateMunicipalityBody): Promise<AdminMunicipality> {
    const current = await this.repo.find(id);
    if (!current) throw notFound();
    if (body.boundary) await this.checkBoundary(body.boundary);
    if (body.status === 'active' && !current.hasBoundary && !body.boundary) {
      throw fieldError('boundary', 'REQUIRED', 'Add a boundary before activating');
    }

    await this.repo.update(id, body);
    // This process at once; the others within the status cache lifetime.
    this.tenants.evict(id);
    return (await this.repo.find(id)) as AdminMunicipality;
  }

  async createManager(
    id: string,
    callerId: string,
    body: CreateManagerBody,
  ): Promise<{ accountId: string; setupLink: SetupLink }> {
    const current = await this.repo.find(id);
    if (!current || current.status === 'suspended') throw notFound();
    const db = await this.tenants.forMunicipality(id, ['active', 'onboarding']);
    const created = await this.staffAccounts.create(db, id, callerId, {
      ...body,
      role: 'municipality_manager',
      fieldRoleId: null,
    });
    return { accountId: created.member.id, setupLink: created.setupLink };
  }

  accountSetupLink(accountId: string, callerId: string): Promise<SetupLink> {
    return this.staffAccounts.setupLink(accountId, null, callerId);
  }

  private async checkBoundary(boundary: Boundary): Promise<void> {
    if (!(await isValidBoundary(this.main.db, boundary))) {
      throw fieldError('boundary', 'INVALID', 'The boundary crosses itself or is not a polygon');
    }
  }
}
