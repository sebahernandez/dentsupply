import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { RequireAccountType } from '../../identity/http/account-type.guard.js';
import {
  CurrentIdentity,
  type AuthenticatedIdentity,
} from '../../identity/http/identity-context.js';
import { uuidSchema } from '../../identity/http/schemas.js';
import { ApprovalsService } from '../application/approvals.service.js';
import { ComparisonRunsService } from '../application/comparison-runs.service.js';
import { DraftsService } from '../application/drafts.service.js';
import { VariantChoicesService } from '../application/variant-choices.service.js';
import { SelectionsService } from '../application/selections.service.js';
import { quantityFixed } from './comparison-errors.js';
import {
  approveSchema,
  chooseVariantsSchema,
  generateDraftsSchema,
  openChannelSchema,
  setItemSchema,
  startSelectionSchema,
  updateDraftSchema,
  versionOnlySchema,
  versionOrDraftSchema,
} from './schemas.js';
import { versionNumberSchema } from '../../lists/http/schemas.js';

/**
 * Dual comparison, approvals, selection and RFQ drafts (HU-043..HU-050). Only
 * PROFESSIONAL accounts; every route is scoped to the caller's own lists, so a
 * list that is someone else's (a clinic ADMIN included) answers the same 404 as
 * one that does not exist. Nothing here sends anything to a supplier.
 */
@ApiTags('comparison')
@Controller('lists')
@RequireAccountType('PROFESSIONAL')
export class ComparisonController {
  constructor(
    @Inject(ComparisonRunsService) private readonly runs: ComparisonRunsService,
    @Inject(ApprovalsService) private readonly approvals: ApprovalsService,
    @Inject(VariantChoicesService)
    private readonly variantChoices: VariantChoicesService,
    @Inject(SelectionsService) private readonly selections: SelectionsService,
    @Inject(DraftsService) private readonly drafts: DraftsService,
  ) {}

  // -------------------------------------------------- runs (HU-043, HU-050)

  @Post(':listId/versions/:number/comparisons')
  @HttpCode(HttpStatus.CREATED)
  compare(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('number', { schema: versionOrDraftSchema }) number: number | 'draft',
  ) {
    return this.runs.compare(identity.user.id, listId, number);
  }

  @Get(':listId/comparisons')
  history(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
  ) {
    return this.runs.history(identity.user.id, listId);
  }

  @Get(':listId/comparisons/:runId')
  getRun(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('runId', { schema: uuidSchema }) runId: string,
  ) {
    return this.runs.get(identity.user.id, listId, runId);
  }

  @Delete(':listId/comparisons/:runId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeRun(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('runId', { schema: uuidSchema }) runId: string,
  ): Promise<void> {
    await this.runs.remove(identity.user.id, listId, runId);
  }

  // ------------------------------------- variant choices (HU-044, HU-046)

  @Get(':listId/versions/:number/variant-choices')
  listVariantChoices(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('number', { schema: versionNumberSchema }) number: number,
  ) {
    return this.variantChoices.list(identity.user.id, listId, number);
  }

  @Put(':listId/versions/:number/items/:itemId/variant-choices')
  @HttpCode(HttpStatus.OK)
  chooseVariants(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('number', { schema: versionNumberSchema }) number: number,
    @Param('itemId', { schema: uuidSchema }) itemId: string,
    @Body({ schema: chooseVariantsSchema }) body: { variantIds: string[] },
  ) {
    return this.variantChoices.set(
      identity.user.id,
      listId,
      number,
      itemId,
      body.variantIds,
    );
  }

  @Delete(':listId/versions/:number/items/:itemId/variant-choices')
  @HttpCode(HttpStatus.NO_CONTENT)
  async clearVariantChoices(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('number', { schema: versionNumberSchema }) number: number,
    @Param('itemId', { schema: uuidSchema }) itemId: string,
  ): Promise<void> {
    await this.variantChoices.clear(identity.user.id, listId, number, itemId);
  }

  // ------------------------------------------------ approvals (HU-046)

  @Get(':listId/versions/:number/approvals')
  listApprovals(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('number', { schema: versionNumberSchema }) number: number,
  ) {
    return this.approvals.list(identity.user.id, listId, number);
  }

  @Put(':listId/versions/:number/items/:itemId/approvals/:offerId')
  @HttpCode(HttpStatus.OK)
  approve(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('number', { schema: versionNumberSchema }) number: number,
    @Param('itemId', { schema: uuidSchema }) itemId: string,
    @Param('offerId', { schema: uuidSchema }) publicationId: string,
    @Body({ schema: approveSchema }) body: { confirmNotEquivalent?: boolean },
  ) {
    return this.approvals.approve(
      identity.user.id,
      listId,
      number,
      itemId,
      publicationId,
      body.confirmNotEquivalent === true,
    );
  }

  @Delete(':listId/versions/:number/items/:itemId/approvals/:offerId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revoke(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('number', { schema: versionNumberSchema }) number: number,
    @Param('itemId', { schema: uuidSchema }) itemId: string,
    @Param('offerId', { schema: uuidSchema }) publicationId: string,
  ): Promise<void> {
    await this.approvals.revoke(
      identity.user.id,
      listId,
      number,
      itemId,
      publicationId,
    );
  }

  // ------------------------------------------------ selection (HU-047)

  /** 201 when created, 200 when an existing selection was restarted. */
  @Post(':listId/comparisons/:runId/selection')
  @HttpCode(HttpStatus.OK)
  async startSelection(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('runId', { schema: uuidSchema }) runId: string,
    @Body({ schema: startSelectionSchema })
    body: { strategy: 'MIN_COST' | 'MIN_SUPPLIERS'; replaceExisting?: boolean },
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.selections.start(
      identity.user.id,
      listId,
      runId,
      body.strategy,
      body.replaceExisting === true,
    );
    if (result.created) response.status(HttpStatus.CREATED);
    return { selection: result.selection };
  }

  @Get(':listId/comparisons/:runId/selection')
  getSelection(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('runId', { schema: uuidSchema }) runId: string,
  ) {
    return this.selections.get(identity.user.id, listId, runId);
  }

  @Put(':listId/comparisons/:runId/selection/items/:itemId')
  setSelectionItem(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('runId', { schema: uuidSchema }) runId: string,
    @Param('itemId', { schema: uuidSchema }) itemId: string,
    @Body({ schema: setItemSchema })
    body: { version: number; publicationId: string | null; quantity?: unknown },
  ) {
    if (body.quantity !== undefined) throw quantityFixed();
    return this.selections.setItem(
      identity.user.id,
      listId,
      runId,
      itemId,
      body.publicationId,
      body.version,
    );
  }

  @Post(':listId/comparisons/:runId/selection/items/:itemId/suggestion')
  @HttpCode(HttpStatus.OK)
  revertSelectionItem(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('runId', { schema: uuidSchema }) runId: string,
    @Param('itemId', { schema: uuidSchema }) itemId: string,
    @Body({ schema: versionOnlySchema }) body: { version: number },
  ) {
    return this.selections.revertItem(
      identity.user.id,
      listId,
      runId,
      itemId,
      body.version,
    );
  }

  @Post(':listId/comparisons/:runId/selection/reset')
  @HttpCode(HttpStatus.OK)
  resetSelection(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('runId', { schema: uuidSchema }) runId: string,
    @Body({ schema: versionOnlySchema }) body: { version: number },
  ) {
    return this.selections.reset(identity.user.id, listId, runId, body.version);
  }

  // ------------------------------------------- RFQ drafts (HU-048, HU-049)

  @Post(':listId/comparisons/:runId/drafts')
  @HttpCode(HttpStatus.CREATED)
  generateDrafts(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('runId', { schema: uuidSchema }) runId: string,
    @Body({ schema: generateDraftsSchema })
    body: { confirmRegenerate?: boolean },
  ) {
    return this.drafts.generate(
      identity.user.id,
      listId,
      runId,
      body.confirmRegenerate === true,
    );
  }

  @Get(':listId/comparisons/:runId/drafts')
  listDrafts(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('runId', { schema: uuidSchema }) runId: string,
  ) {
    return this.drafts.list(identity.user.id, listId, runId);
  }

  @Get(':listId/comparisons/:runId/drafts/:draftId')
  getDraft(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('runId', { schema: uuidSchema }) runId: string,
    @Param('draftId', { schema: uuidSchema }) draftId: string,
  ) {
    return this.drafts.get(identity.user.id, listId, runId, draftId);
  }

  @Patch(':listId/comparisons/:runId/drafts/:draftId')
  updateDraft(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('runId', { schema: uuidSchema }) runId: string,
    @Param('draftId', { schema: uuidSchema }) draftId: string,
    @Body({ schema: updateDraftSchema })
    body: { subject?: string; body?: string },
  ) {
    return this.drafts.update(identity.user.id, listId, runId, draftId, body);
  }

  @Get(':listId/comparisons/:runId/drafts/:draftId/channels')
  draftChannels(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('runId', { schema: uuidSchema }) runId: string,
    @Param('draftId', { schema: uuidSchema }) draftId: string,
  ) {
    return this.drafts.channels(identity.user.id, listId, runId, draftId);
  }

  @Post(':listId/comparisons/:runId/drafts/:draftId/links')
  @HttpCode(HttpStatus.OK)
  takeDraftLink(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('runId', { schema: uuidSchema }) runId: string,
    @Param('draftId', { schema: uuidSchema }) draftId: string,
    @Body({ schema: openChannelSchema })
    body: { channelId: string; withoutText?: boolean },
  ) {
    return this.drafts.open(
      identity.user.id,
      listId,
      runId,
      draftId,
      body.channelId,
      body.withoutText === true,
    );
  }
}
