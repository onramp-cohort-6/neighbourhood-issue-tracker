import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  AREAS_PER_MUNICIPALITY_MAX,
  TENANT_SCOPED_ROLES,
  areaIdParamsSchema,
  areaRemovedSchema,
  areaSchema,
  createAreaBodySchema,
  municipalityIdParamsSchema,
  updateAreaBodySchema,
  type Area,
  type CreateAreaBody,
  type UpdateAreaBody,
} from '@nit/shared';
import { z } from 'zod';
import type { StaffPrincipal } from '../../common/auth/access-token.service.js';
import { CurrentStaff } from '../../common/auth/current-staff.decorator.js';
import { ApiDoc } from '../../common/docs/api-doc.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { AreasService } from './areas.service.js';

const AREA_EXAMPLE = {
  id: 'are_01jf3k8q2m7x9v4t6r1p0s5n8b',
  name: { en: 'Old Souk', ar: 'السوق القديم' },
  boundary: {
    type: 'MultiPolygon',
    coordinates: [
      [
        [
          [35.6, 33.96],
          [35.61, 33.96],
          [35.61, 33.97],
          [35.6, 33.97],
          [35.6, 33.96],
        ],
      ],
    ],
  },
};
const NO_SUCH_AREA = { code: 'NOT_FOUND', when: 'No such area in this municipality.' } as const;

@ApiTags('staff: areas')
@Controller('staff/areas')
export class AreasController {
  constructor(@Inject(AreasService) private readonly areas: AreasService) {}

  @Get()
  @ApiDoc({
    summary: "The municipality's areas",
    description:
      'The named parts of the municipality (neighbourhoods, markets, a stretch of coast), each with its outline. An issue is in every area whose outline covers its point.',
    whenToUse:
      'To draw the areas on the staff map, fill an area filter, and on the screen where managers draw them.',
    usedBy: ['staff-dashboard'],
    access: TENANT_SCOPED_ROLES,
    response: {
      description: `All areas, oldest first. At most ${AREAS_PER_MUNICIPALITY_MAX}, not paginated.`,
      schema: z.object({ items: z.array(areaSchema) }),
      example: { items: [AREA_EXAMPLE] },
    },
  })
  async list(@CurrentStaff() staff: StaffPrincipal): Promise<{ items: Area[] }> {
    return { items: await this.areas.list(staff) };
  }

  @Post()
  @HttpCode(201)
  @ApiDoc({
    summary: 'Add an area',
    description:
      'Names a part of the municipality and stores its outline. Issues already inside it are in the area at once: nothing is stored on an issue.',
    whenToUse: 'When a manager has drawn a shape on the map and named it.',
    usedBy: ['staff-dashboard'],
    access: ['municipality_manager'],
    body: createAreaBodySchema,
    response: {
      status: 201,
      description: 'The new area. The outline always comes back as a MultiPolygon.',
      schema: areaSchema,
      example: AREA_EXAMPLE,
    },
    errors: [
      {
        code: 'BAD_REQUEST',
        when: `The municipality already has ${AREAS_PER_MUNICIPALITY_MAX} areas (\`details.reason\` is \`TOO_MANY_AREAS\`).`,
      },
    ],
    notes: [
      'An outline that crosses itself is refused with `INVALID` on `boundary`.',
      'Areas may overlap, for example a street inside a neighbourhood. Where one name is shown for an issue, it is the smallest area that covers it.',
      'Names are kept as written: a missing language is not machine-translated, the reader gets another one.',
    ],
  })
  create(
    @CurrentStaff() staff: StaffPrincipal,
    @Body(new ZodValidationPipe(createAreaBodySchema)) body: CreateAreaBody,
  ): Promise<Area> {
    return this.areas.create(staff, body);
  }

  @Patch(':areaId')
  @ApiDoc({
    summary: 'Rename or redraw an area',
    description:
      'Changes the name, the outline or both. Of the name, only the languages sent are rewritten; an outline replaces the old one whole.',
    whenToUse: 'On the screen where managers draw the areas.',
    usedBy: ['staff-dashboard'],
    access: ['municipality_manager'],
    params: areaIdParamsSchema,
    body: updateAreaBodySchema,
    response: {
      description: 'The area after the change.',
      schema: areaSchema,
      example: AREA_EXAMPLE,
    },
    errors: [NO_SUCH_AREA],
  })
  update(
    @CurrentStaff() staff: StaffPrincipal,
    @Param(new ZodValidationPipe(areaIdParamsSchema)) params: { areaId: string },
    @Body(new ZodValidationPipe(updateAreaBodySchema)) body: UpdateAreaBody,
  ): Promise<Area> {
    return this.areas.update(staff, params.areaId, body);
  }

  @Delete(':areaId')
  @ApiDoc({
    summary: 'Remove an area',
    description:
      'Removes the name and the outline. No issue changes: issues do not point at areas. Past weekly digests keep the name they were written with.',
    whenToUse: 'On the screen where managers draw the areas.',
    usedBy: ['staff-dashboard'],
    access: ['municipality_manager'],
    params: areaIdParamsSchema,
    response: { description: 'Removed.', schema: areaRemovedSchema, example: { removed: true } },
    errors: [NO_SUCH_AREA],
  })
  async remove(
    @CurrentStaff() staff: StaffPrincipal,
    @Param(new ZodValidationPipe(areaIdParamsSchema)) params: { areaId: string },
  ): Promise<{ removed: true }> {
    await this.areas.remove(staff, params.areaId);
    return { removed: true };
  }
}

@ApiTags('municipalities')
@Controller('municipalities/:municipalityId/areas')
export class PublicAreasController {
  constructor(@Inject(AreasService) private readonly areas: AreasService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=300')
  @ApiDoc({
    summary: 'The areas of a municipality',
    description:
      'The named parts of a municipality (neighbourhoods, markets, a stretch of coast) with their outlines, as its managers drew them.',
    whenToUse:
      'To offer a feed per neighbourhood (`GET /v1/issues` with `municipalityId` and `areaId`), draw the areas on the map, and show the name behind the `areaId` of an issue.',
    usedBy: ['resident-app'],
    access: 'public',
    params: municipalityIdParamsSchema,
    response: {
      description: `All areas, oldest first. At most ${AREAS_PER_MUNICIPALITY_MAX}, not paginated. Empty when the managers drew none.`,
      schema: z.object({ items: z.array(areaSchema) }),
      example: { items: [AREA_EXAMPLE] },
    },
    errors: [{ code: 'NOT_FOUND', when: 'No such municipality, or it is not live.' }],
    notes: ['Cached by browsers and proxies for 5 minutes.'],
  })
  async list(
    @Param(new ZodValidationPipe(municipalityIdParamsSchema)) params: { municipalityId: string },
  ): Promise<{ items: Area[] }> {
    return { items: await this.areas.listOf(params.municipalityId) };
  }
}
