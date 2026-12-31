import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  createStaffBodySchema,
  createdStaffSchema,
  setupLinkSchema,
  staffIdParamsSchema,
  updateStaffBodySchema,
  type CreateStaffBody,
  type CreatedStaff,
  type SetupLink,
  type UpdateStaffBody,
  createFieldRoleBodySchema,
  fieldRoleIdParamsSchema,
  fieldRoleSchema,
  staffMemberSchema,
  updateFieldRoleBodySchema,
  type CreateFieldRoleBody,
  type FieldRole,
  type StaffMember,
  type UpdateFieldRoleBody,
  TENANT_SCOPED_ROLES,
} from '@nit/shared';
import { z } from 'zod';
import type { StaffPrincipal } from '../../common/auth/access-token.service.js';
import { CurrentStaff } from '../../common/auth/current-staff.decorator.js';
import { ApiDoc } from '../../common/docs/api-doc.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { TeamService } from './team.service.js';

const ROLE_EXAMPLE = {
  id: 'rol_01jf3k8q2m7x9v4t6r1p0s5n8b',
  name: { en: 'Roads and sidewalks', ar: 'الطرقات والأرصفة' },
  description: { en: 'Potholes, damaged asphalt, broken sidewalks and missing traffic signs.' },
  categories: ['pothole', 'road_damage', 'sidewalk', 'traffic_sign'],
  machineTranslated: { name: [], description: [] },
  active: true,
  memberCount: 2,
};

const MEMBER_EXAMPLE = {
  id: 'acc_01jf3k8q2m7x9v4t6r1p0s5n8b',
  displayName: 'Roads Officer',
  email: 'roads@demo.test',
  role: 'field_officer',
  fieldRoleId: 'rol_01jf3k8q2m7x9v4t6r1p0s5n8b',
  active: true,
};

const SETUP_LINK_EXAMPLE = {
  setupToken: 'tok_01jf3k8q2m7x9v4t6r1p0s5n8b.Hc4pQ2nR8sT6uV1wX3yZ5aB7cD9eF0gH2iJ4kL6mN8o',
  purpose: 'invite',
  expiresAt: '2026-12-20T10:00:00.000Z',
};

@ApiTags('staff: team')
@Controller('staff')
export class TeamController {
  constructor(@Inject(TeamService) private readonly team: TeamService) {}

  @Get('field-roles')
  @ApiDoc({
    summary: "The municipality's field roles",
    description:
      'Every field role (team) of the municipality: name, what it covers, the categories it handles and how many active staff hold it.',
    whenToUse:
      'To show team names next to issues (`fieldRoleId`), fill the team filter of the issue list, and on the team management screen.',
    usedBy: ['staff-dashboard'],
    access: TENANT_SCOPED_ROLES,
    response: {
      description: 'All field roles, active and inactive. Short list, not paginated.',
      schema: z.object({ items: z.array(fieldRoleSchema) }),
      example: { items: [ROLE_EXAMPLE] },
    },
  })
  async listRoles(@CurrentStaff() staff: StaffPrincipal): Promise<{ items: FieldRole[] }> {
    return { items: await this.team.listRoles(staff) };
  }

  @Post('field-roles')
  @HttpCode(201)
  @ApiDoc({
    summary: 'Create a field role',
    description:
      'Adds a team. New issues are routed to teams by the AI, which reads the description and the categories: write the description as "what this team fixes".',
    whenToUse: 'On the team management screen.',
    usedBy: ['staff-dashboard'],
    access: ['municipality_manager'],
    body: createFieldRoleBodySchema,
    response: {
      status: 201,
      description: 'The new role.',
      schema: fieldRoleSchema,
      example: ROLE_EXAMPLE,
    },
    notes: [
      'Send the languages you have; missing ones will be machine-translated once the translator is connected.',
    ],
  })
  createRole(
    @CurrentStaff() staff: StaffPrincipal,
    @Body(new ZodValidationPipe(createFieldRoleBodySchema)) body: CreateFieldRoleBody,
  ): Promise<FieldRole> {
    return this.team.createRole(staff, body);
  }

  @Patch('field-roles/:fieldRoleId')
  @ApiDoc({
    summary: 'Change a field role',
    description:
      'Changes the name, description, categories or active flag. A text field you send replaces all its languages.',
    whenToUse:
      'On the team management screen. Deactivate a role instead of deleting it: past issues keep pointing at it.',
    usedBy: ['staff-dashboard'],
    access: ['municipality_manager'],
    params: fieldRoleIdParamsSchema,
    body: updateFieldRoleBodySchema,
    response: {
      description: 'The role after the change.',
      schema: fieldRoleSchema,
      example: ROLE_EXAMPLE,
    },
    errors: [{ code: 'NOT_FOUND', when: 'No such field role in this municipality.' }],
    notes: ['An inactive role gets no new issues; issues already routed to it stay.'],
  })
  updateRole(
    @CurrentStaff() staff: StaffPrincipal,
    @Param(new ZodValidationPipe(fieldRoleIdParamsSchema)) params: { fieldRoleId: string },
    @Body(new ZodValidationPipe(updateFieldRoleBodySchema)) body: UpdateFieldRoleBody,
  ): Promise<FieldRole> {
    return this.team.updateRole(staff, params.fieldRoleId, body);
  }

  @Get('members')
  @ApiDoc({
    summary: "The municipality's staff",
    description:
      'Everyone who works for the municipality on the platform, with their role and field role.',
    whenToUse: 'On the team screen, and to fill the "assign to" picker on an issue.',
    usedBy: ['staff-dashboard'],
    access: ['municipality_manager'],
    response: {
      description: 'All staff, ordered by name. Short list, not paginated.',
      schema: z.object({ items: z.array(staffMemberSchema) }),
      example: {
        items: [
          {
            id: 'acc_01jf3k8q2m7x9v4t6r1p0s5n8b',
            displayName: 'Roads Officer',
            email: 'roads@demo.test',
            role: 'field_officer',
            fieldRoleId: 'rol_01jf3k8q2m7x9v4t6r1p0s5n8b',
            active: true,
          },
        ],
      },
    },
  })
  async listMembers(@CurrentStaff() staff: StaffPrincipal): Promise<{ items: StaffMember[] }> {
    return { items: await this.team.listMembers(staff) };
  }

  @Post('members')
  @HttpCode(201)
  @ApiDoc({
    summary: 'Add a staff member',
    description:
      'Creates a staff account in the municipality and returns a one-time setup link. The person opens it and chooses their password; until then they cannot sign in.',
    whenToUse:
      'On the team screen. Show the setup link once, with a "copy" button, to hand to the person.',
    usedBy: ['staff-dashboard'],
    access: ['municipality_manager'],
    body: createStaffBodySchema,
    response: {
      status: 201,
      description: 'Created. `setupLink.setupToken` is shown this once only.',
      schema: createdStaffSchema,
      example: { member: MEMBER_EXAMPLE, setupLink: SETUP_LINK_EXAMPLE },
    },
    notes: [
      'An email already used by any account is `VALIDATION_FAILED` on `email` with `ALREADY_EXISTS`.',
      'An unknown or inactive field role is `VALIDATION_FAILED` on `fieldRoleId` with `INVALID_VALUE`.',
      'Managers have no field role: `fieldRoleId` is ignored for them.',
    ],
  })
  createMember(
    @CurrentStaff() staff: StaffPrincipal,
    @Body(new ZodValidationPipe(createStaffBodySchema)) body: CreateStaffBody,
  ): Promise<CreatedStaff> {
    return this.team.createMember(staff, body);
  }

  @Patch('members/:accountId')
  @ApiDoc({
    summary: 'Change a staff member',
    description:
      'Changes name, role, field role, or deactivates / reactivates. Deactivating signs the person out everywhere and stops them signing in.',
    whenToUse: 'On the team screen.',
    usedBy: ['staff-dashboard'],
    access: ['municipality_manager'],
    params: staffIdParamsSchema,
    body: updateStaffBodySchema,
    response: {
      description: 'The member after the change.',
      schema: staffMemberSchema,
      example: MEMBER_EXAMPLE,
    },
    errors: [
      { code: 'NOT_FOUND', when: 'No such staff member in this municipality.' },
      {
        code: 'FORBIDDEN',
        when: '`details.reason` `SELF`: a manager cannot demote or deactivate themselves. `LAST_MANAGER`: the municipality would have no active manager.',
      },
    ],
    notes: ['Issues already assigned to a deactivated person stay assigned: reassign them.'],
  })
  updateMember(
    @CurrentStaff() staff: StaffPrincipal,
    @Param(new ZodValidationPipe(staffIdParamsSchema)) params: { accountId: string },
    @Body(new ZodValidationPipe(updateStaffBodySchema)) body: UpdateStaffBody,
  ): Promise<StaffMember> {
    return this.team.updateMember(staff, params.accountId, body);
  }

  @Post('members/:accountId/setup-link')
  @HttpCode(201)
  @ApiDoc({
    summary: 'New setup link',
    description:
      'A new one-time link for a staff member: to finish an invitation that expired, or to reset a forgotten password. Older links stop working.',
    whenToUse: 'When someone cannot sign in. Hand the link to them as on creation.',
    usedBy: ['staff-dashboard'],
    access: ['municipality_manager'],
    params: staffIdParamsSchema,
    response: {
      status: 201,
      description: 'The link. Shown this once only.',
      schema: setupLinkSchema,
      example: SETUP_LINK_EXAMPLE,
    },
    errors: [
      { code: 'NOT_FOUND', when: 'No such staff member in this municipality.' },
      { code: 'ACCOUNT_DISABLED', when: 'The person is deactivated: reactivate them first.' },
      {
        code: 'FORBIDDEN',
        when: 'A password reset for another manager (`reason: PEER_ACCOUNT`): only the platform admin can send one.',
      },
    ],
    notes: ['The password stays as it was until the link is used.'],
  })
  memberSetupLink(
    @CurrentStaff() staff: StaffPrincipal,
    @Param(new ZodValidationPipe(staffIdParamsSchema)) params: { accountId: string },
  ): Promise<SetupLink> {
    return this.team.memberSetupLink(staff, params.accountId);
  }
}
