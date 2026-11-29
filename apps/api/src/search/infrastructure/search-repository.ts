import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@dentsupply/db';
import { CatalogSearchRepository } from '@dentsupply/search';
import { PRISMA } from '../../database.module.js';

/** Nest binding of the shared search SQL (see @dentsupply/search). */
@Injectable()
export class SearchRepository extends CatalogSearchRepository {
  constructor(@Inject(PRISMA) prisma: PrismaClient) {
    super(prisma);
  }
}
