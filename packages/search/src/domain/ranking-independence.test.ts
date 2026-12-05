import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Candidate } from './candidate.js';
import { rankCandidates } from './ranking.js';

const SRC = join(import.meta.dirname, '..');
const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : [];
  });

const candidate = (
  over: Partial<Candidate> & { groupId: string },
): Candidate => ({
  kind: 'VARIANT',
  name: 'Producto',
  brandSlug: 'marca-a',
  brandName: 'Marca A',
  attributes: null,
  codeMatch: false,
  score: 1,
  sourceIds: [],
  ...over,
});

describe('HU-055 La analítica no alimenta el ranking', () => {
  it('el ranking solo depende de código, relevancia, nombre e id: datos extra no lo cambian', () => {
    const base = [
      candidate({ groupId: 'a', score: 0.9, name: 'A' }),
      candidate({ groupId: 'b', score: 0.9, name: 'B' }),
      candidate({ groupId: 'c', score: 0.2, name: 'C' }),
    ];
    const popular = base.map((c) => ({
      ...c,
      appearances: c.groupId === 'c' ? 10_000 : 0,
      distinctPeople: c.groupId === 'c' ? 500 : 0,
    })) as Candidate[];
    expect(rankCandidates(popular).map((c) => c.groupId)).toEqual(
      rankCandidates(base).map((c) => c.groupId),
    );
  });

  it('ningún código del motor de búsqueda lee contadores de apariciones ni estadísticas semanales', () => {
    const forbidden =
      /analytics|appearance|publicationWeekStat|supplierWeekStat|analyticsWeek|week_stat/i;
    const offenders = sourceFiles(SRC).filter((file) =>
      forbidden.test(readFileSync(file, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
