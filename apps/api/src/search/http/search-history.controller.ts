import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  UseFilters,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { RequireAccountType } from '../../identity/http/account-type.guard.js';
import {
  CurrentIdentity,
  type AuthenticatedIdentity,
} from '../../identity/http/identity-context.js';
import { uuidSchema } from '../../identity/http/schemas.js';
import { SearchService } from '../application/search.service.js';
import { historyQuerySchema } from './schemas.js';
import { SearchFailedFilter } from './search-failed.filter.js';

/**
 * The caller's private search history (HU-003). Every route is scoped to the
 * caller's own id; someone else's entry answers the same 404 as a missing one.
 * Entries never hold the results, and have no expiry (retention is open).
 */
@ApiTags('search')
@Controller('search/history')
@RequireAccountType('PROFESSIONAL')
@UseFilters(SearchFailedFilter)
export class SearchHistoryController {
  constructor(@Inject(SearchService) private readonly search: SearchService) {}

  @Get()
  list(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Query({ schema: historyQuerySchema }) query: { page?: number },
  ) {
    return this.search.listHistory(identity.user.id, query.page ?? 1);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeAll(
    @CurrentIdentity() identity: AuthenticatedIdentity,
  ): Promise<void> {
    await this.search.deleteAllHistory(identity.user.id);
  }

  @Delete(':entryId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('entryId', { schema: uuidSchema }) entryId: string,
  ): Promise<void> {
    await this.search.deleteHistoryEntry(identity.user.id, entryId);
  }

  /** Runs the entry again against today's catalog; it becomes a new entry. */
  @Post(':entryId/rerun')
  @HttpCode(HttpStatus.OK)
  async rerun(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('entryId', { schema: uuidSchema }) entryId: string,
  ) {
    const outcome = await this.search.rerun(identity.user.id, entryId);
    return {
      ...outcome.view,
      quota: null,
      historyEntryId: outcome.historyEntryId,
    };
  }
}
