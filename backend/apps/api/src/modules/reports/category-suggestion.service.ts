import { Inject, Injectable, Logger } from '@nestjs/common';
import { TenantDbProvider, and, eq, localizedFrom, municipalitySchema, sql } from '@nit/db';
import {
  CATEGORY_SUGGESTIONS_PER_MINUTE,
  type CategorySuggestion,
  type CategorySuggestionBody,
  type IssueCategory,
  type LatLng,
} from '@nit/shared';
import { deviceKey } from '../../common/auth/device-id.js';
import { AppError } from '../../common/errors/app-error.js';
import { CategorySuggester } from '../../infra/ai/category-suggester.js';
import { FixedWindowCounter } from '../../infra/redis/fixed-window-counter.js';
import { GeoService } from '../geo/geo.service.js';

const { fieldRole } = municipalitySchema;

const WINDOW_SECONDS = 60;

/**
 * Category suggestions for the report form. Each one may cost a call to a model, so a
 * device gets a fixed number per minute: plenty for typing, too few to use the route
 * as a free classifier.
 */
@Injectable()
export class CategorySuggestionService {
  private readonly logger = new Logger(CategorySuggestionService.name);

  constructor(
    @Inject(CategorySuggester) private readonly suggester: CategorySuggester,
    @Inject(FixedWindowCounter) private readonly counter: FixedWindowCounter,
    @Inject(GeoService) private readonly geo: GeoService,
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
  ) {}

  async suggest(deviceId: string, body: CategorySuggestionBody): Promise<CategorySuggestion> {
    const key = `nit:category-suggestion:${deviceKey(deviceId)}`;
    const counted = await this.counter.consume(
      key,
      CATEGORY_SUGGESTIONS_PER_MINUTE,
      WINDOW_SECONDS,
    );
    if (!counted) {
      const { secondsLeft } = await this.counter.peek(key);
      throw new AppError('RATE_LIMITED', 'Too many category suggestions in a minute', {
        limit: CATEGORY_SUGGESTIONS_PER_MINUTE,
        retryAfterSeconds: Math.max(secondsLeft, 1),
      });
    }
    const suggestion = await this.suggester.suggest(body.description, body.locale);
    const place =
      body.lat === undefined || body.lng === undefined ? null : { lat: body.lat, lng: body.lng };
    const team =
      suggestion.category && place ? await this.teamFor(suggestion.category, place) : null;
    return { ...suggestion, team };
  }

  /**
   * The one active team that lists the category, in the municipality the place is in.
   * Null when none or several do: naming one of them would be a guess. Never throws: a
   * suggestion must not fail because the team could not be looked up.
   */
  private async teamFor(
    category: IssueCategory,
    place: LatLng,
  ): Promise<CategorySuggestion['team']> {
    try {
      const municipality = await this.geo.resolveMunicipality(place);
      if (!municipality) return null;
      const db = await this.tenants.forMunicipality(municipality.id);
      const teams = await db
        .select()
        .from(fieldRole)
        .where(
          and(
            eq(fieldRole.active, true),
            sql`${fieldRole.categories} @> array[${category}]::text[]`,
          ),
        )
        .limit(2);
      const [only] = teams;
      if (!only || teams.length !== 1) return null;
      return { name: localizedFrom(only, 'name') } as CategorySuggestion['team'];
    } catch (error) {
      // The name of the failure only: a query error quotes its values.
      this.logger.warn(`team lookup failed: ${error instanceof Error ? error.name : 'unknown'}`);
      return null;
    }
  }
}
