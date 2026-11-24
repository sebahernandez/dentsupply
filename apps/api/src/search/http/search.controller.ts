import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
  UseFilters,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { OptionalAuth } from '@thallesp/nestjs-better-auth';
import type { Request, Response } from 'express';
import { RequireAccountType } from '../../identity/http/account-type.guard.js';
import {
  CurrentIdentity,
  type AuthenticatedIdentity,
  type IdentityRequest,
} from '../../identity/http/identity-context.js';
import {
  emailNotVerified,
  pendingNotFound,
} from '../application/search-errors.js';
import { SearchService } from '../application/search.service.js';
import { searchBodySchema, type SearchBody } from './schemas.js';
import { newVisitorId } from '../domain/visitor-cookie.js';
import { SearchFailedFilter } from './search-failed.filter.js';
import { VisitorCookieService } from './visitor-cookie.service.js';

function identityOf(request: Request): AuthenticatedIdentity | null {
  return (request as IdentityRequest).identity ?? null;
}

/**
 * Search (HU-001, HU-002, HU-003). The query travels in a POST body, never in
 * the URL: URLs end up in access logs, bodies are never logged.
 *
 * Anonymous callers are limited by the signed visitor cookie and by their
 * network (see AnonymousQuotaService); authenticated callers are not.
 * SUPPLIER accounts search without quota and without history.
 */
@ApiTags('search')
@Controller('search')
@UseFilters(SearchFailedFilter)
export class SearchController {
  constructor(
    @Inject(SearchService) private readonly search: SearchService,
    @Inject(VisitorCookieService)
    private readonly visitors: VisitorCookieService,
  ) {}

  @Post()
  @OptionalAuth()
  @HttpCode(HttpStatus.OK)
  async run(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body({ schema: searchBodySchema }) body: SearchBody,
  ) {
    const identity = identityOf(request);
    const page = body.page ?? 1;
    if (identity?.user.accountType === 'SUPPLIER') {
      // A supplier account searches like a signed-in user (no quota) but has
      // no private history: nothing about its searches is stored.
      const view = await this.search.searchWithoutHistory(
        body.query,
        body.filters,
        page,
      );
      return { ...view, quota: null, historyEntryId: null };
    }
    if (identity) {
      const outcome = await this.search.searchAuthenticated(
        identity.user.id,
        body.query,
        body.filters,
        page,
      );
      return {
        ...outcome.view,
        quota: null,
        historyEntryId: outcome.historyEntryId,
      };
    }
    const visitor = this.visitors.resolve(request);
    // Issued before the search runs so a refusal (403) carries it as well: the
    // pending query it saves is bound to this visitor.
    if (visitor.isNew) this.visitors.issue(response, visitor.id);
    const outcome = await this.search.searchAnonymous(
      this.visitors.caller(request, visitor.id),
      body.query,
      body.filters,
      page,
    );
    return { ...outcome.view, quota: outcome.quota, historyEntryId: null };
  }

  /** Remaining anonymous searches of this browser; null for signed-in users. */
  @Get('quota')
  @OptionalAuth()
  async quota(@Req() request: Request) {
    if (identityOf(request)) return { quota: null };
    const visitorId = this.visitors.read(request) ?? newVisitorId();
    return {
      quota: await this.search.quotaFor(
        this.visitors.caller(request, visitorId),
      ),
    };
  }

  /**
   * The query this browser could not run, offered to a verified signed-in
   * user (HU-002). It is never executed by this call.
   */
  @Get('pending')
  @RequireAccountType('PROFESSIONAL')
  async pending(
    @Req() request: Request,
    @CurrentIdentity() identity: AuthenticatedIdentity,
  ) {
    this.assertVerified(identity);
    const visitorId = this.visitors.read(request);
    return {
      pending: visitorId ? await this.search.offerPending(visitorId) : null,
    };
  }

  /** The user accepted: executes the query (page 1), saves it in the history. */
  @Post('pending/accept')
  @RequireAccountType('PROFESSIONAL')
  @HttpCode(HttpStatus.OK)
  async accept(
    @Req() request: Request,
    @CurrentIdentity() identity: AuthenticatedIdentity,
  ) {
    this.assertVerified(identity);
    const visitorId = this.visitors.read(request);
    const outcome = visitorId
      ? await this.search.acceptPending(identity.user.id, visitorId)
      : null;
    if (!outcome) throw pendingNotFound();
    return {
      ...outcome.view,
      quota: null,
      historyEntryId: outcome.historyEntryId,
    };
  }

  @Delete('pending')
  @RequireAccountType('PROFESSIONAL')
  @HttpCode(HttpStatus.NO_CONTENT)
  async dismiss(
    @Req() request: Request,
    @CurrentIdentity() identity: AuthenticatedIdentity,
  ): Promise<void> {
    this.assertVerified(identity);
    const visitorId = this.visitors.read(request);
    if (visitorId) await this.search.dismissPending(visitorId);
  }

  /** Pending queries are only handled for verified accounts (HU-002). */
  private assertVerified(identity: AuthenticatedIdentity): void {
    if (!identity.user.emailVerified) throw emailNotVerified();
  }
}
