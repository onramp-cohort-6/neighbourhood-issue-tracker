import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  adminMunicipalitySchema,
  createManagerBodySchema,
  createMunicipalityBodySchema,
  createdManagerSchema,
  municipalityIdParamsSchema,
  setupLinkSchema,
  staffIdParamsSchema,
  updateMunicipalityBodySchema,
  type AdminMunicipality,
  type CreateManagerBody,
  type CreateMunicipalityBody,
  type SetupLink,
  type UpdateMunicipalityBody,
} from '@nit/shared';
import { z } from 'zod';
import type { StaffPrincipal } from '../../common/auth/access-token.service.js';
import { CurrentStaff } from '../../common/auth/current-staff.decorator.js';
import { ApiDoc } from '../../common/docs/api-doc.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { AdminMunicipalitiesService } from './admin-municipalities.service.js';

const MUNICIPALITY_EXAMPLE = {
  id: 'mun_jounieh',
  slug: 'jounieh',
  name: { en: 'Jounieh', ar: 'جونية', fr: 'Jounieh' },
  status: 'onboarding',
  hasBoundary: true,
  staffCount: 1,
  createdAt: '2026-12-13T09:00:00.000Z',
};

const SETUP_LINK_EXAMPLE = {
  setupToken: 'tok_01jf3k8q2m7x9v4t6r1p0s5n8b.Hc4pQ2nR8sT6uV1wX3yZ5aB7cD9eF0gH2iJ4kL6mN8o',
  purpose: 'invite',
  expiresAt: '2026-12-20T10:00:00.000Z',
};

const ADMIN = ['master_admin'] as const;

@ApiTags('admin')
@Controller('admin')
export class AdminController {
  constructor(
    @Inject(AdminMunicipalitiesService) private readonly municipalities: AdminMunicipalitiesService,
  ) {}

  @Get('municipalities')
  @ApiDoc({
    summary: 'All municipalities',
    description: 'Every municipality on the platform, in every status, with its staff count.',
    whenToUse: 'The municipalities screen of the admin dashboard.',
    usedBy: ['admin-dashboard'],
    access: ADMIN,
    response: {
      description: 'All municipalities, by slug. Short list, not paginated.',
      schema: z.object({ items: z.array(adminMunicipalitySchema) }),
      example: { items: [MUNICIPALITY_EXAMPLE] },
    },
  })
  async list(): Promise<{ items: AdminMunicipality[] }> {
    return { items: await this.municipalities.list() };
  }

  @Post('municipalities')
  @HttpCode(201)
  @ApiDoc({
    summary: 'Add a municipality',
    description:
      'Registers a municipality and creates its own database. It starts as `onboarding`: its manager can set up the team, but residents cannot report to it until it is activated.',
    whenToUse: 'When a municipality joins the platform.',
    usedBy: ['admin-dashboard'],
    access: ADMIN,
    body: createMunicipalityBodySchema,
    response: {
      status: 201,
      description: 'Created and ready for onboarding.',
      schema: adminMunicipalitySchema,
      example: MUNICIPALITY_EXAMPLE,
    },
    notes: [
      'A slug already in use is `VALIDATION_FAILED` on `slug` with `ALREADY_EXISTS`.',
      'A boundary that crosses itself is `VALIDATION_FAILED` on `boundary` with `INVALID`.',
      'Takes a few seconds: it creates and migrates a database.',
    ],
  })
  create(
    @Body(new ZodValidationPipe(createMunicipalityBodySchema)) body: CreateMunicipalityBody,
  ): Promise<AdminMunicipality> {
    return this.municipalities.create(body);
  }

  @Patch('municipalities/:municipalityId')
  @ApiDoc({
    summary: 'Change a municipality',
    description: 'Changes its name or boundary, or activates or suspends it.',
    whenToUse:
      'To finish onboarding (`status: active`), to correct the boundary, or to suspend a municipality.',
    usedBy: ['admin-dashboard'],
    access: ADMIN,
    params: municipalityIdParamsSchema,
    body: updateMunicipalityBodySchema,
    response: {
      description: 'The municipality after the change.',
      schema: adminMunicipalitySchema,
      example: { ...MUNICIPALITY_EXAMPLE, status: 'active' },
    },
    errors: [{ code: 'NOT_FOUND', when: 'No such municipality.' }],
    notes: [
      'Activating without a boundary is `VALIDATION_FAILED` on `boundary` with `REQUIRED`.',
      'Suspending locks its staff out and stops new reports within 30 seconds; nothing is deleted.',
    ],
  })
  update(
    @Param(new ZodValidationPipe(municipalityIdParamsSchema)) params: { municipalityId: string },
    @Body(new ZodValidationPipe(updateMunicipalityBodySchema)) body: UpdateMunicipalityBody,
  ): Promise<AdminMunicipality> {
    return this.municipalities.update(params.municipalityId, body);
  }

  @Post('municipalities/:municipalityId/managers')
  @HttpCode(201)
  @ApiDoc({
    summary: 'Add a manager to a municipality',
    description:
      'Creates a municipality manager account and returns a one-time setup link. The manager then adds the rest of the team from the staff dashboard.',
    whenToUse: 'During onboarding, or when a municipality has lost its manager.',
    usedBy: ['admin-dashboard'],
    access: ADMIN,
    params: municipalityIdParamsSchema,
    body: createManagerBodySchema,
    response: {
      status: 201,
      description: 'Created. The setup link is shown this once only.',
      schema: createdManagerSchema,
      example: { accountId: 'acc_01jf3k8q2m7x9v4t6r1p0s5n8b', setupLink: SETUP_LINK_EXAMPLE },
    },
    errors: [{ code: 'NOT_FOUND', when: 'No such municipality, or it is suspended.' }],
    notes: [
      'An email already used by any account is `VALIDATION_FAILED` on `email` with `ALREADY_EXISTS`.',
    ],
  })
  createManager(
    @CurrentStaff() admin: StaffPrincipal,
    @Param(new ZodValidationPipe(municipalityIdParamsSchema)) params: { municipalityId: string },
    @Body(new ZodValidationPipe(createManagerBodySchema)) body: CreateManagerBody,
  ): Promise<{ accountId: string; setupLink: SetupLink }> {
    return this.municipalities.createManager(params.municipalityId, admin.accountId, body);
  }

  @Post('accounts/:accountId/setup-link')
  @HttpCode(201)
  @ApiDoc({
    summary: 'New setup link for any account',
    description:
      'A new one-time link for any staff account, e.g. a manager who forgot their password. Older links stop working.',
    whenToUse: 'When a manager cannot sign in.',
    usedBy: ['admin-dashboard'],
    access: ADMIN,
    params: staffIdParamsSchema,
    response: {
      status: 201,
      description: 'The link. Shown this once only.',
      schema: setupLinkSchema,
      example: { ...SETUP_LINK_EXAMPLE, purpose: 'reset' },
    },
    errors: [
      { code: 'NOT_FOUND', when: 'No such account.' },
      { code: 'ACCOUNT_DISABLED', when: 'The account is deactivated.' },
      {
        code: 'FORBIDDEN',
        when: 'A password reset for another platform admin (`reason: PEER_ACCOUNT`).',
      },
    ],
  })
  accountSetupLink(
    @CurrentStaff() admin: StaffPrincipal,
    @Param(new ZodValidationPipe(staffIdParamsSchema)) params: { accountId: string },
  ): Promise<SetupLink> {
    return this.municipalities.accountSetupLink(params.accountId, admin.accountId);
  }
}
