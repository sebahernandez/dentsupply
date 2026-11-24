import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@dentsupply/db';
import { PRISMA } from '../../database.module.js';
import type { Candidate } from '../domain/candidate.js';
import type { NormalizedQuery } from '../domain/query.js';

/** Hard cap on the groups scored for one query (a pilot-sized catalog). */
export const MAX_CANDIDATES = 5000;
/** A fuzzy token match must reach this trigram word similarity. */
const FUZZY_THRESHOLD = 0.45;
/** Only tokens at least this long get typo tolerance. */
const FUZZY_MIN_LENGTH = 4;

interface CandidateRow {
  group_id: string;
  kind: 'VARIANT' | 'UNCLASSIFIED';
  name: string;
  brand_slug: string | null;
  brand_name: string | null;
  attributes: Record<string, unknown> | null;
  code_match: boolean;
  score: number;
  source_ids: string[];
}

/**
 * The text-matching SQL of the search (HU-003), PostgreSQL only: `unaccent`
 * and `pg_trgm` through the immutable `search_fold` wrapper, so case, accents
 * and punctuation never matter.
 *
 * Neutrality (HU-003): nothing here reads the supplier kind, status or any
 * payment data. Relevance is the only input.
 *
 * A group is either a canonical variant that has at least one ACTIVE linked
 * publication (its document is the canonical text plus the text of its
 * publications) or one ACTIVE publication without a usable current link
 * ("sin clasificar").
 */
@Injectable()
export class SearchRepository {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async findCandidates(query: NormalizedQuery): Promise<Candidate[]> {
    const gtinKey = query.gtinKey;
    const rows = await this.prisma.$queryRaw<CandidateRow[]>(Prisma.sql`
      WITH q AS (
        SELECT (regexp_split_to_array(search_fold(${query.text}::text), ' '))[1:8] AS tokens
      ),
      cur AS (
        SELECT p.id AS pub_id, p."sourceId" AS source_id, p.title, p."brandRaw",
               p.sku, p.gtin, p."manufacturerCode",
               eb.slug AS brand_slug, eb.name AS brand_name,
               CASE WHEN cv.id IS NOT NULL AND cp.id IS NOT NULL
                    THEN cv.id END AS variant_id
        FROM publications p
        LEFT JOIN brands eb ON eb.id = COALESCE(p."overrideBrandId", p."brandId")
        LEFT JOIN publication_match_links l
               ON l."publicationId" = p.id AND l."validTo" IS NULL
              AND l."variantId" IS NOT NULL
        LEFT JOIN canonical_variants cv ON cv.id = l."variantId" AND cv.active
        LEFT JOIN canonical_products cp ON cp.id = cv."productId" AND cp.active
        WHERE p.status = 'ACTIVE'
      ),
      unclassified AS (
        SELECT c.pub_id::text AS group_id, 'UNCLASSIFIED'::text AS kind,
               COALESCE(c.title, '') AS name,
               c.brand_slug, c.brand_name, NULL::jsonb AS attributes,
               search_fold(concat_ws(' ', c.title, c."brandRaw", c.brand_name,
                                     c.sku, c.gtin, c."manufacturerCode")) AS doc,
               ARRAY[search_code_key(c.sku), search_code_key(c.gtin),
                     search_code_key(c."manufacturerCode")] AS codes,
               ARRAY[c.source_id] AS source_ids
        FROM cur c
        WHERE c.variant_id IS NULL
      ),
      variants AS (
        SELECT cv.id::text AS group_id, 'VARIANT'::text AS kind,
               cp.name AS name, cb.slug AS brand_slug, cb.name AS brand_name,
               cv.attributes,
               search_fold(concat_ws(' ', cp.name, cp."productLine", cb.name, cat.name,
                 (SELECT string_agg(
                           CASE jsonb_typeof(e.value)
                             WHEN 'string' THEN e.value #>> '{}'
                             WHEN 'object' THEN (e.value ->> 'amount') || ' ' || (e.value ->> 'unit')
                           END, ' ')
                    FROM jsonb_each(cv.attributes) e),
                 pubs.doc_text)) AS doc,
               pubs.codes AS codes,
               pubs.source_ids AS source_ids
        FROM canonical_variants cv
        JOIN canonical_products cp ON cp.id = cv."productId" AND cp.active
        JOIN brands cb ON cb.id = cp."brandId"
        JOIN canonical_categories cat ON cat.id = cp."categoryId"
        CROSS JOIN LATERAL (
          SELECT count(*) AS n,
                 string_agg(concat_ws(' ', c.title, c."brandRaw", c.brand_name,
                                      c.sku, c.gtin, c."manufacturerCode"), ' ') AS doc_text,
                 array_agg(DISTINCT c.source_id) AS source_ids,
                 (SELECT COALESCE(array_agg(DISTINCT k), '{}'::text[])
                    FROM (
                      SELECT search_code_key(x.sku) AS k FROM cur x WHERE x.variant_id = cv.id
                      UNION SELECT search_code_key(x.gtin) FROM cur x WHERE x.variant_id = cv.id
                      UNION SELECT search_code_key(x."manufacturerCode") FROM cur x WHERE x.variant_id = cv.id
                      UNION SELECT vi.value FROM variant_identifiers vi WHERE vi."variantId" = cv.id
                    ) ks WHERE k <> '') AS codes
          FROM cur c WHERE c.variant_id = cv.id
        ) pubs
        WHERE cv.active AND pubs.n > 0
      ),
      groups AS (
        SELECT * FROM unclassified UNION ALL SELECT * FROM variants
      ),
      scored AS (
        SELECT g.*,
               EXISTS (
                 SELECT 1 FROM unnest(g.codes) code
                 WHERE code = ${query.codeKey}::text
                    OR (${gtinKey}::text IS NOT NULL AND code ~ '^[0-9]+$'
                        AND ltrim(code, '0') = ${gtinKey}::text)
               ) AS code_match,
               tk.min_score, tk.avg_score
        FROM groups g
        CROSS JOIN LATERAL (
          SELECT min(s) AS min_score, avg(s) AS avg_score
          FROM (
            SELECT CASE
                     WHEN g.doc ~ ('(^| )' || t) THEN 1.0
                     WHEN length(t) >= ${Prisma.raw(String(FUZZY_MIN_LENGTH))}
                          AND word_similarity(t, g.doc) >= ${Prisma.raw(String(FUZZY_THRESHOLD))}
                       THEN word_similarity(t, g.doc)::numeric
                     ELSE 0
                   END AS s
            FROM q, unnest(q.tokens) AS t
            WHERE t <> ''
          ) per_token
        ) tk
      )
      SELECT group_id, kind, name, brand_slug, brand_name, attributes, code_match,
             round(COALESCE(avg_score, 0), 4)::float8 AS score,
             source_ids::text[] AS source_ids
      FROM scored
      WHERE code_match OR COALESCE(min_score, 0) > 0
      ORDER BY code_match DESC, score DESC, group_id
      LIMIT ${Prisma.raw(String(MAX_CANDIDATES))}
    `);
    return rows.map((row) => ({
      groupId: row.group_id,
      kind: row.kind,
      name: row.name,
      brandSlug: row.brand_slug,
      brandName: row.brand_name,
      attributes: row.attributes,
      codeMatch: row.code_match,
      score: Number(row.score),
      sourceIds: row.source_ids,
    }));
  }
}
