import type { Prisma } from '@dentsupply/db';

/** Plain, JSON-safe values only (the domain never holds Dates or Decimals). */
export const asJson = (value: unknown): Prisma.InputJsonValue =>
  value as Prisma.InputJsonValue;
