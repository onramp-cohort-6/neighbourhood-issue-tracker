import { Inject, Injectable } from '@nestjs/common';
import type { LatLng, MunicipalitySummary } from '@nit/shared';
import { GeoRepository } from './geo.repository.js';

@Injectable()
export class GeoService {
  constructor(@Inject(GeoRepository) private readonly geo: GeoRepository) {}

  /**
   * Routing rules, in order:
   *   1. One municipality contains the point: route there.
   *   2. Several overlap: the smallest polygon wins.
   *   3. None, but one within 2 km in the same kaza: nearest, flagged "boundary uncertain". (todo)
   *   4. Nothing nearby: null, and the report goes to the unassigned pool in the main DB.
   */
  resolveMunicipality(point: LatLng): Promise<MunicipalitySummary | null> {
    return this.geo.findContaining(point);
  }
}
