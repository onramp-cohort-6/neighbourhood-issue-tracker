import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module.js';
import { DatabaseModule } from './infra/database/database.module.js';
import { RedisModule } from './infra/redis/redis.module.js';
import { GeoModule } from './modules/geo/geo.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { TenantsModule } from './modules/tenants/tenants.module.js';

/**
 * Modular monolith: each feature is a module under `modules/` that owns its
 * controllers, service and repository, and talks to other modules only through
 * their exported service. `infra/` holds the adapters (database, Redis, later
 * storage, mail and AI).
 */
@Module({
  imports: [ConfigModule, DatabaseModule, RedisModule, HealthModule, TenantsModule, GeoModule],
})
export class AppModule {}
