import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AccessGuard } from './common/auth/access.guard.js';
import { AuthCoreModule } from './common/auth/auth-core.module.js';
import { ConfigModule } from './config/config.module.js';
import { DatabaseModule } from './infra/database/database.module.js';
import { MailModule } from './infra/mail/mail.module.js';
import { MetricsModule } from './infra/metrics/metrics.module.js';
import { QueueModule } from './infra/queue/queue.module.js';
import { RedisModule } from './infra/redis/redis.module.js';
import { StorageModule } from './infra/storage/storage.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { DevicesModule } from './modules/devices/devices.module.js';
import { GeoModule } from './modules/geo/geo.module.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { AreasModule } from './modules/areas/areas.module.js';
import { BrandingModule } from './modules/branding/branding.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { DigestsModule } from './modules/digests/digests.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { IssuesModule } from './modules/issues/issues.module.js';
import { OverviewModule } from './modules/overview/overview.module.js';
import { TeamModule } from './modules/team/team.module.js';
import { MediaModule } from './modules/media/media.module.js';
import { ReportsModule } from './modules/reports/reports.module.js';
import { SupportModule } from './modules/support/support.module.js';
import { TenantsModule } from './modules/tenants/tenants.module.js';

/**
 * Modular monolith: each feature is a module under `modules/` that owns its
 * controllers, service and repository, and talks to other modules only through
 * their exported service. `infra/` holds the adapters (database, Redis, queues,
 * photo storage, mail and metrics).
 */
@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    RedisModule,
    QueueModule,
    StorageModule,
    MailModule,
    MetricsModule,
    AuthCoreModule,
    HealthModule,
    AuthModule,
    TenantsModule,
    BrandingModule,
    GeoModule,
    DevicesModule,
    ReportsModule,
    MediaModule,
    TeamModule,
    AreasModule,
    IssuesModule,
    OverviewModule,
    SupportModule,
    AdminModule,
    AuditModule,
    DigestsModule,
  ],
  // Enforces the access every route declares in its ApiDoc.
  providers: [{ provide: APP_GUARD, useClass: AccessGuard }],
})
export class AppModule {}
