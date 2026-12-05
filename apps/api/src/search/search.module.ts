import { Module } from '@nestjs/common';
import { AnalyticsModule } from '../analytics/analytics.module.js';
import { CLOCK } from '../clinics/application/ports/clock.port.js';
import { SystemClock } from '../clinics/infrastructure/system-clock.js';
import {
  IDENTITY_CONFIG,
  type IdentityConfig,
} from '../identity/identity.config.js';
import { IdentityCoreModule } from '../identity/identity-core.module.js';
import { ContactChannelsService } from './application/contact-channels.service.js';
import { AnonymousQuotaService } from './application/anonymous-quota.service.js';
import { PendingSearchService } from './application/pending-search.service.js';
import { SearchEngine } from './application/search-engine.js';
import { SearchHistoryService } from './application/search-history.service.js';
import { SearchService } from './application/search.service.js';
import { SearchHistoryController } from './http/search-history.controller.js';
import { SearchController } from './http/search.controller.js';
import { VisitorCookieService } from './http/visitor-cookie.service.js';
import { SearchRepository } from './infrastructure/search-repository.js';
import { SEARCH_CONFIG, loadSearchConfig } from './search.config.js';

/**
 * Search, anonymous quota, pending queries and history (HU-001..HU-006).
 * Reads the catalog through @dentsupply/catalog; the SQL lives in
 * SearchRepository.
 */
@Module({
  imports: [IdentityCoreModule, AnalyticsModule],
  controllers: [SearchController, SearchHistoryController],
  providers: [
    { provide: CLOCK, useClass: SystemClock },
    {
      provide: SEARCH_CONFIG,
      inject: [IDENTITY_CONFIG],
      useFactory: (identity: IdentityConfig) =>
        loadSearchConfig(process.env, identity.secureCookies),
    },
    ContactChannelsService,
    SearchRepository,
    SearchEngine,
    AnonymousQuotaService,
    PendingSearchService,
    SearchHistoryService,
    SearchService,
    VisitorCookieService,
  ],
})
export class SearchModule {}
