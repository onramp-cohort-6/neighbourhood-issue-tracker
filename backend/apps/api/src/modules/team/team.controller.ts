import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  createFieldRoleBodySchema,
  fieldRoleIdParamsSchema,
  fieldRoleSchema,
  staffMemberSchema,
  updateFieldRoleBodySchema,
  type CreateFieldRoleBody,
  type FieldRole,
  type StaffMember,
  type UpdateFieldRoleBody,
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
  active: true,
  memberCount: 2,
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
    access: ['field_officer', 'municipality_manager'],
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
}
