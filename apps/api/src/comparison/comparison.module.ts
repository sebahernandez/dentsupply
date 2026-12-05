import { Module } from '@nestjs/common';
import { CLOCK } from '../clinics/application/ports/clock.port.js';
import { SystemClock } from '../clinics/infrastructure/system-clock.js';
import { ApprovalsService } from './application/approvals.service.js';
import { ComparisonRunsService } from './application/comparison-runs.service.js';
import { DraftsService } from './application/drafts.service.js';
import { VariantChoicesService } from './application/variant-choices.service.js';
import { SelectionsService } from './application/selections.service.js';
import { ComparisonController } from './http/comparison.controller.js';

/**
 * Dual comparison of a confirmed list version, approvals of alternatives,
 * editable selection and RFQ drafts (HU-043..HU-050). Everything is computed
 * inside the request from the offers stored in the version; there is no
 * worker and nothing is ever sent to a supplier.
 */
@Module({
  controllers: [ComparisonController],
  providers: [
    { provide: CLOCK, useClass: SystemClock },
    ComparisonRunsService,
    ApprovalsService,
    VariantChoicesService,
    SelectionsService,
    DraftsService,
  ],
})
export class ComparisonModule {}
