import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ReviewService } from '@dentsupply/catalog';
import {
  CurrentIdentity,
  type AuthenticatedIdentity,
} from '../identity/http/identity-context.js';
import { uuidSchema } from '../identity/http/schemas.js';
import { RequirePlatformRole } from './platform-role.guard.js';
import { mapReviewErrors } from './review-errors.js';
import {
  linkCorrectionSchema,
  normalizationCorrectionSchema,
  queueQuerySchema,
  revertSchema,
  variantsQuerySchema,
  type QueueQuery,
} from './schemas.js';

/**
 * Catalog review for DentSupply staff (HU-029). Every route needs the
 * CATALOG_REVIEWER platform role; others get a 404. There is deliberately no
 * route that writes publication content or versions: originals are immutable.
 */
@ApiTags('catalog-review')
@Controller('catalog-review')
@RequirePlatformRole('CATALOG_REVIEWER')
export class CatalogReviewController {
  constructor(@Inject(ReviewService) private readonly review: ReviewService) {}

  @Get('queue')
  async queue(@Query({ schema: queueQuerySchema }) query: QueueQuery) {
    return this.review.listQueue({
      ...(query.limit !== undefined ? { limit: query.limit } : {}),
      cursor: query.cursor ?? null,
    });
  }

  @Get('variants')
  async variants(
    @Query({ schema: variantsQuerySchema }) query: { search?: string },
  ) {
    return { variants: await this.review.listVariants(query.search) };
  }

  @Get('publications/:publicationId')
  async publication(
    @Param('publicationId', { schema: uuidSchema }) publicationId: string,
  ) {
    return mapReviewErrors(() => this.review.getPublication(publicationId));
  }

  @Put('publications/:publicationId/link')
  async setLink(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('publicationId', { schema: uuidSchema }) publicationId: string,
    @Body({ schema: linkCorrectionSchema })
    body: {
      variantId: string | null;
      level?: 'EXACT' | 'POSSIBLE';
      reason: string;
    },
  ) {
    return mapReviewErrors(() =>
      this.review.setLink(
        identity.user.id,
        publicationId,
        body.variantId === null
          ? { variantId: null, reason: body.reason }
          : {
              variantId: body.variantId,
              level: body.level ?? 'EXACT',
              reason: body.reason,
            },
      ),
    );
  }

  @Put('publications/:publicationId/normalization')
  async correctNormalization(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('publicationId', { schema: uuidSchema }) publicationId: string,
    @Body({ schema: normalizationCorrectionSchema })
    body: Record<string, unknown>,
  ) {
    return mapReviewErrors(() =>
      this.review.correctNormalization(identity.user.id, publicationId, body),
    );
  }

  @Post('publications/:publicationId/revert')
  @HttpCode(HttpStatus.OK)
  async revert(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('publicationId', { schema: uuidSchema }) publicationId: string,
    @Body({ schema: revertSchema })
    body: { target: 'LINK' | 'NORMALIZATION'; reason: string },
  ) {
    return mapReviewErrors(() =>
      this.review.revert(identity.user.id, publicationId, body),
    );
  }
}
