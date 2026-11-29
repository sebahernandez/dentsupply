import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@dentsupply/db';
import { CatalogSearchEngine } from '@dentsupply/search';
import {
  CLOCK,
  type Clock,
} from '../../clinics/application/ports/clock.port.js';
import { PRISMA } from '../../database.module.js';
import { SearchRepository } from '../infrastructure/search-repository.js';

/** Nest binding of the shared search engine (see @dentsupply/search). */
@Injectable()
export class SearchEngine extends CatalogSearchEngine {
  constructor(
    @Inject(SearchRepository) repository: SearchRepository,
    @Inject(PRISMA) prisma: PrismaClient,
    @Inject(CLOCK) clock: Clock,
  ) {
    super(repository, prisma, clock);
  }
}
