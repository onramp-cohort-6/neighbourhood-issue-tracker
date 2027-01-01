import { Inject, Injectable } from '@nestjs/common';
import {
  createArea,
  deleteArea,
  findArea,
  isValidBoundary,
  listAreas,
  newId,
  updateArea,
  TenantDbProvider,
  type MunicipalityDb,
} from '@nit/db';
import {
  AREAS_PER_MUNICIPALITY_MAX,
  type Area,
  type Boundary,
  type CreateAreaBody,
  type UpdateAreaBody,
} from '@nit/shared';
import type { StaffPrincipal } from '../../common/auth/access-token.service.js';
import { AppError, fieldError } from '../../common/errors/app-error.js';
import { TenantDb } from '../../common/tenancy/tenant-db.service.js';
import { TeamService } from '../team/team.service.js';

/** The named areas of the caller's own municipality. */
@Injectable()
export class AreasService {
  constructor(
    @Inject(TenantDb) private readonly tenants: TenantDb,
    @Inject(TeamService) private readonly team: TeamService,
    @Inject(TenantDbProvider) private readonly municipalities: TenantDbProvider,
  ) {}

  /** What anyone may see: the areas of an active municipality. */
  async listOf(municipalityId: string): Promise<Area[]> {
    return listAreas(await this.municipalities.forMunicipality(municipalityId));
  }

  async list(caller: StaffPrincipal): Promise<Area[]> {
    const { db } = await this.scope(caller);
    return listAreas(db);
  }

  async create(caller: StaffPrincipal, body: CreateAreaBody): Promise<Area> {
    const { db, actorId } = await this.scope(caller);
    await this.checkOutline(db, body.boundary);
    const id = newId('area');
    if (!(await createArea(db, { id, ...body }, actorId))) {
      throw new AppError(
        'BAD_REQUEST',
        `A municipality has at most ${AREAS_PER_MUNICIPALITY_MAX} areas`,
        { reason: 'TOO_MANY_AREAS', maximum: AREAS_PER_MUNICIPALITY_MAX },
      );
    }
    return (await findArea(db, id)) as Area;
  }

  async update(caller: StaffPrincipal, id: string, body: UpdateAreaBody): Promise<Area> {
    const { db, actorId } = await this.scope(caller);
    if (body.boundary) await this.checkOutline(db, body.boundary);
    if (!(await updateArea(db, id, body, actorId))) throw new AppError('NOT_FOUND', 'No such area');
    return (await findArea(db, id)) as Area;
  }

  async remove(caller: StaffPrincipal, id: string): Promise<void> {
    const { db, actorId } = await this.scope(caller);
    if (!(await deleteArea(db, id, actorId))) throw new AppError('NOT_FOUND', 'No such area');
  }

  private async scope(caller: StaffPrincipal): Promise<{ db: MunicipalityDb; actorId: string }> {
    const { db, staff } = await this.tenants.for(caller);
    await this.team.activeMember(db, staff);
    return { db, actorId: staff.accountId };
  }

  private async checkOutline(db: MunicipalityDb, boundary: Boundary): Promise<void> {
    if (!(await isValidBoundary(db, boundary))) {
      throw fieldError('boundary', 'INVALID', 'The outline crosses itself or is not a polygon');
    }
  }
}
