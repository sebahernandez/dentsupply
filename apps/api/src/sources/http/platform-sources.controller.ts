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
import { SourceRegistryService } from '@dentsupply/catalog';
import { RequirePlatformRole } from '../../catalog-review/platform-role.guard.js';
import {
  CurrentIdentity,
  type AuthenticatedIdentity,
} from '../../identity/http/identity-context.js';
import { uuidSchema } from '../../identity/http/schemas.js';
import { mapSourceErrors } from './source-errors.js';
import {
  publicUrlListSchema,
  recordEvidenceSchema,
  registerSourceSchema,
  sourceListQuerySchema,
  sourceReasonSchema,
  type PublicUrlListBody,
  type RecordEvidenceBody,
  type RegisterSourceBody,
  type SourceListQuery,
} from './schemas.js';

/**
 * Staff routes of the sources registry (HU-030). The PLATFORM_ADMIN role is
 * read from the database on every request; anyone without it gets a 404
 * identical to a nonexistent route, so nothing reveals that sources exist.
 * No response ever carries credentials: only whether some are stored.
 */
@ApiTags('platform')
@Controller('platform/sources')
@RequirePlatformRole('PLATFORM_ADMIN')
export class PlatformSourcesController {
  constructor(
    @Inject(SourceRegistryService)
    private readonly sources: SourceRegistryService,
  ) {}

  @Get()
  async list(@Query({ schema: sourceListQuerySchema }) query: SourceListQuery) {
    return { sources: await this.sources.list(query) };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async register(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body({ schema: registerSourceSchema }) body: RegisterSourceBody,
  ) {
    return {
      source: await mapSourceErrors(() =>
        this.sources.register(identity.user.id, {
          supplierId: body.supplierId,
          name: body.name,
          kind: body.kind,
          domain: body.domain,
          ...(body.productPaths ? { productPaths: body.productPaths } : {}),
        }),
      ),
    };
  }

  @Get(':sourceId')
  async detail(@Param('sourceId', { schema: uuidSchema }) sourceId: string) {
    return {
      source: await mapSourceErrors(() => this.sources.detail(sourceId)),
    };
  }

  /** Records the permission evidence of a PUBLIC source and activates it. */
  @Post(':sourceId/activate')
  @HttpCode(HttpStatus.OK)
  async activate(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('sourceId', { schema: uuidSchema }) sourceId: string,
    @Body({ schema: recordEvidenceSchema }) body: RecordEvidenceBody,
  ) {
    return {
      source: await mapSourceErrors(() =>
        this.sources.recordEvidence(identity.user.id, sourceId, {
          basis: body.basis,
          reference: body.reference,
          ...(body.verifiedAt ? { verifiedAt: body.verifiedAt } : {}),
        }),
      ),
    };
  }

  /** The URLs the staff registered to be indexed instead of the sitemap. */
  @Get(':sourceId/urls')
  async urlList(@Param('sourceId', { schema: uuidSchema }) sourceId: string) {
    return mapSourceErrors(() => this.sources.getUrlList(sourceId));
  }

  /** Replaces the list (https, exact domain of the source); audited. */
  @Put(':sourceId/urls')
  @HttpCode(HttpStatus.OK)
  async replaceUrlList(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('sourceId', { schema: uuidSchema }) sourceId: string,
    @Body({ schema: publicUrlListSchema }) body: PublicUrlListBody,
  ) {
    return mapSourceErrors(() =>
      this.sources.setUrlList(identity.user.id, sourceId, body.urls),
    );
  }

  @Post(':sourceId/pause')
  @HttpCode(HttpStatus.OK)
  async pause(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('sourceId', { schema: uuidSchema }) sourceId: string,
    @Body({ schema: sourceReasonSchema }) body: { reason: string },
  ) {
    return {
      source: await mapSourceErrors(() =>
        this.sources.pause(identity.user.id, sourceId, body.reason),
      ),
    };
  }

  @Post(':sourceId/resume')
  @HttpCode(HttpStatus.OK)
  async resume(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('sourceId', { schema: uuidSchema }) sourceId: string,
    @Body({ schema: sourceReasonSchema }) body: { reason: string },
  ) {
    return {
      source: await mapSourceErrors(() =>
        this.sources.resume(identity.user.id, sourceId, body.reason),
      ),
    };
  }
}
