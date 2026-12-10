import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  latLngSchema,
  municipalitySummarySchema,
  type LatLng,
  type MunicipalitySummary,
} from '@nit/shared';
import { z } from 'zod';
import { ApiDoc } from '../../common/docs/api-doc.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { GeoService } from './geo.service.js';

const resolveResponseSchema = z.object({
  municipality: municipalitySummarySchema
    .nullable()
    .describe('The municipality that handles this location, or null if none does.'),
});

@ApiTags('geo')
@Controller('geo')
export class GeoController {
  constructor(@Inject(GeoService) private readonly geo: GeoService) {}

  @Get('resolve')
  @ApiDoc({
    summary: 'Which municipality handles this location?',
    description:
      'Finds the municipality whose boundary contains a point. Where boundaries overlap, the smallest one wins.',
    whenToUse:
      'After the location of a report is known (from the photo, GPS or a dropped pin) and before submitting, to tell the resident which municipality will receive it.',
    usedBy: ['resident-app'],
    access: 'public',
    query: latLngSchema,
    response: {
      description:
        'The municipality, or `null` when the point is outside every municipality on the platform. `null` is not an error: the report can still be submitted and goes to the unassigned pool.',
      schema: resolveResponseSchema,
      example: {
        municipality: {
          id: 'mun_demo',
          slug: 'demo',
          name: { en: 'Demo Municipality', ar: 'بلدية تجريبية' },
        },
      },
    },
    notes: ['Only municipalities with status `active` are considered.'],
  })
  async resolve(
    @Query(new ZodValidationPipe(latLngSchema)) point: LatLng,
  ): Promise<{ municipality: MunicipalitySummary | null }> {
    return { municipality: await this.geo.resolveMunicipality(point) };
  }
}
