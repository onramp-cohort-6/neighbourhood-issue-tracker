import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { latLngSchema, type LatLng, type MunicipalitySummary } from '@nit/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { GeoService } from './geo.service.js';

@ApiTags('geo')
@Controller('geo')
export class GeoController {
  constructor(@Inject(GeoService) private readonly geo: GeoService) {}

  @Get('resolve')
  @ApiOperation({
    summary: 'Which municipality handles this location?',
    description: '`municipality` is null when the point is outside every onboarded municipality.',
  })
  @ApiQuery({ name: 'lat', type: Number, example: 33.98 })
  @ApiQuery({ name: 'lng', type: Number, example: 35.63 })
  async resolve(
    @Query(new ZodValidationPipe(latLngSchema)) point: LatLng,
  ): Promise<{ municipality: MunicipalitySummary | null }> {
    return { municipality: await this.geo.resolveMunicipality(point) };
  }
}
