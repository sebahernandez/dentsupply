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
import {
  HOUR_MS,
  ManualSyncService,
  SourceRegistryService,
  SupplierNotificationService,
} from '@dentsupply/catalog';
import { RequirePlatformRole } from '../../catalog-review/platform-role.guard.js';
import {
  CurrentIdentity,
  type AuthenticatedIdentity,
} from '../../identity/http/identity-context.js';
import { uuidSchema } from '../../identity/http/schemas.js';
import { manualSyncHttpError } from '../../integrations/application/supplier-integrations.service.js';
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
    @Inject(ManualSyncService) private readonly manualSync: ManualSyncService,
    @Inject(SupplierNotificationService)
    private readonly notifier: SupplierNotificationService,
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
    const source = await mapSourceErrors(() =>
      this.sources.pause(identity.user.id, sourceId, body.reason),
    );
    await this.notifyOwners(sourceId, 'PAUSED', body.reason);
    return { source };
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

  /** Staff removes a source: REVOKED, publications not current, secrets gone. */
  @Post(':sourceId/revoke')
  @HttpCode(HttpStatus.OK)
  async revoke(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('sourceId', { schema: uuidSchema }) sourceId: string,
    @Body({ schema: sourceReasonSchema }) body: { reason: string },
  ) {
    const source = await mapSourceErrors(() =>
      this.sources.revoke(identity.user.id, sourceId, body.reason),
    );
    await this.notifyOwners(sourceId, 'REVOKED', body.reason);
    return { source };
  }

  /** The recent sync runs of the source (HU-058). */
  @Get(':sourceId/runs')
  async runs(@Param('sourceId', { schema: uuidSchema }) sourceId: string) {
    return { runs: await mapSourceErrors(() => this.sources.runs(sourceId)) };
  }

  /**
   * Staff "sync now": a public source once per 24 hours, a private one once
   * per hour. A run in progress or already queued is returned instead.
   */
  @Post(':sourceId/sync')
  @HttpCode(HttpStatus.ACCEPTED)
  async sync(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('sourceId', { schema: uuidSchema }) sourceId: string,
    @Body({ schema: sourceReasonSchema }) body: { reason: string },
  ) {
    try {
      const result = await this.manualSync.request({
        sourceId,
        actorUserId: identity.user.id,
        action: 'source.manual_sync',
        reason: body.reason,
        minIntervalMs: (source) =>
          source.isPrivateIntegration ? HOUR_MS : 24 * HOUR_MS,
      });
      return {
        outcome: result.outcome,
        ...('runId' in result ? { runId: result.runId } : {}),
        ...('requestId' in result ? { requestId: result.requestId } : {}),
        at: ('startedAt' in result
          ? result.startedAt
          : result.requestedAt
        ).toISOString(),
      };
    } catch (error) {
      throw manualSyncHttpError(error);
    }
  }

  /** Mail never blocks the staff action: failures are swallowed here. */
  private async notifyOwners(
    sourceId: string,
    action: 'PAUSED' | 'REVOKED',
    reason: string,
  ): Promise<void> {
    try {
      await this.notifier.notifyStaffAction(sourceId, action, reason);
    } catch {
      // The action already happened and is audited.
    }
  }
}
