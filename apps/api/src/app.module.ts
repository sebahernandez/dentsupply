import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { DatabaseModule } from './database.module.js';
import { HealthController } from './health.controller.js';
import { pinoHttpOptions } from './logging.js';
import { CatalogReviewModule } from './catalog-review/catalog-review.module.js';
import { ClinicsModule } from './clinics/clinics.module.js';
import { IdentityModule } from './identity/identity.module.js';
import { IntegrationsModule } from './integrations/integrations.module.js';
import { ComparisonModule } from './comparison/comparison.module.js';
import { ListsModule } from './lists/lists.module.js';
import { SearchModule } from './search/search.module.js';
import { SourcesModule } from './sources/sources.module.js';
import { SuppliersModule } from './suppliers/suppliers.module.js';

@Module({
  imports: [
    LoggerModule.forRoot({ pinoHttp: pinoHttpOptions() }),
    DatabaseModule,
    IdentityModule,
    ClinicsModule,
    CatalogReviewModule,
    SearchModule,
    ListsModule,
    ComparisonModule,
    SuppliersModule,
    SourcesModule,
    IntegrationsModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
