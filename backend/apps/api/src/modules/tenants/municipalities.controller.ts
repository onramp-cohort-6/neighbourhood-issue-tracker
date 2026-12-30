import { Controller, Get, Inject } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { municipalityListItemSchema, type MunicipalityListItem } from '@nit/shared';
import { z } from 'zod';
import { ApiDoc } from '../../common/docs/api-doc.decorator.js';
import { TenantsService } from './tenants.service.js';

const listResponseSchema = z.object({
  items: z.array(municipalityListItemSchema).describe('Ordered by slug.'),
});

@ApiTags('municipalities')
@Controller('municipalities')
export class MunicipalitiesController {
  constructor(@Inject(TenantsService) private readonly tenants: TenantsService) {}

  @Get()
  @ApiDoc({
    summary: 'List the municipalities on the platform',
    description:
      'Every municipality that is live (status `active`), with its name in each language and its logo and colour.',
    whenToUse:
      'To show which municipalities are covered, or to fill a municipality picker. Not needed for reporting: use `GET /v1/geo/resolve` to find the municipality for a location.',
    usedBy: ['resident-app', 'admin-dashboard'],
    access: 'public',
    response: {
      description: 'All active municipalities. The list is short, so it is not paginated.',
      schema: listResponseSchema,
      example: {
        items: [
          {
            id: 'mun_demo',
            slug: 'demo',
            name: { en: 'Demo Municipality', ar: 'بلدية تجريبية' },
            branding: { themeColor: '#1b5e3c', logoUrl: null },
          },
        ],
      },
    },
  })
  async list(): Promise<{ items: MunicipalityListItem[] }> {
    return { items: await this.tenants.listActive() };
  }
}
