import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ReviewService } from '@dentsupply/catalog';
import { RequireAccountType } from '../identity/http/account-type.guard.js';
import {
  CurrentIdentity,
  type AuthenticatedIdentity,
} from '../identity/http/identity-context.js';
import { uuidSchema } from '../identity/http/schemas.js';
import { mapReviewErrors } from './review-errors.js';
import { reportSchema } from './schemas.js';

/**
 * Professional reports of an incorrect match (HU-029). Open to any verified
 * professional with a complete profile (the global IdentityGuard already
 * blocks incomplete profiles). The response is identical for a new report and
 * a repeated one, and never carries anyone's identity.
 */
@ApiTags('catalog')
@Controller('catalog/publications')
@RequireAccountType('PROFESSIONAL')
export class CatalogReportsController {
  constructor(@Inject(ReviewService) private readonly review: ReviewService) {}

  @Post(':publicationId/report')
  @HttpCode(HttpStatus.OK)
  async report(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('publicationId', { schema: uuidSchema }) publicationId: string,
    @Body({ schema: reportSchema }) body: { comment?: string },
  ) {
    if (!identity.user.emailVerified) throw new ForbiddenException();
    await mapReviewErrors(() =>
      this.review.reportMatch(identity.user.id, publicationId, body.comment),
    );
    return { reported: true };
  }
}
