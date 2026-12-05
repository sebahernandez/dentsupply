import { SectionCard } from '@/components/layout/section-card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { SupplierAnalytics, WeekFigure } from '@/lib/api/types';
import {
  IN_PROGRESS_TEXT,
  describeFigure,
  figureValue,
  formatWeekStart,
} from './analytics-format';

/** Weekly total as a minimal bar: the text is always there, the bar only helps. */
function TotalBars({ total }: { total: WeekFigure[] }) {
  const max = Math.max(1, ...total.map((figure) => figureValue(figure) ?? 0));
  return (
    <ol className="grid gap-1.5" aria-label="Apariciones por semana">
      {total.map((figure) => {
        const value = figureValue(figure);
        return (
          <li
            key={figure.weekStart}
            className="grid grid-cols-[4.5rem_1fr_9rem] items-center gap-2 text-sm"
            data-testid="total-week"
            data-status={figure.status}
          >
            <span className="text-muted-foreground">
              {formatWeekStart(figure.weekStart)}
            </span>
            <span className="h-2 rounded bg-muted" aria-hidden="true">
              {value !== null ? (
                <span
                  className="block h-2 rounded bg-primary"
                  style={{ width: `${Math.max(2, (value / max) * 100)}%` }}
                />
              ) : null}
            </span>
            <span className="tabular-nums">{describeFigure(figure)}</span>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Last 12 closed weeks per publication and in total (HU-055). A week below the
 * privacy threshold, or whose counting failed, never shows a number; the open
 * week is "en curso" with no numbers.
 */
export function AnalyticsView({ data }: { data: SupplierAnalytics }) {
  return (
    <div className="grid gap-6">
      <p
        className="rounded-lg border p-3 text-sm text-muted-foreground"
        data-testid="analytics-note"
      >
        Los conteos son anónimos y agregados: cuentan apariciones de tus
        publicaciones en búsquedas interactivas, por semana. Una semana con
        menos de 5 personas distintas se muestra como «menos de 5». Nunca se
        muestran términos buscados, personas, clínicas ni posiciones, y la
        analítica no influye en el orden de los resultados.
      </p>
      <SectionCard
        title="Total del proveedor"
        description={`Últimas ${data.weeks.length} semanas cerradas (de lunes a domingo).`}
      >
        <TotalBars total={data.total} />
        <p className="text-sm" data-testid="open-week">
          Semana del {formatWeekStart(data.openWeek.weekStart)}:{' '}
          <span className="font-medium">{IN_PROGRESS_TEXT}</span>. Se informa
          cuando termina.
        </p>
      </SectionCard>
      <SectionCard title="Por publicación">
        {data.publications.length === 0 ? (
          <p
            className="text-sm text-muted-foreground"
            data-testid="analytics-empty"
          >
            Aún no hay apariciones registradas de tus publicaciones.
          </p>
        ) : (
          <div
            className="overflow-x-auto"
            role="region"
            aria-label="Apariciones por publicación y semana"
            tabIndex={0}
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Publicación</TableHead>
                  {data.weeks.map((week) => (
                    <TableHead key={week}>{formatWeekStart(week)}</TableHead>
                  ))}
                  <TableHead>
                    {formatWeekStart(data.openWeek.weekStart)}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.publications.map((publication) => (
                  <TableRow
                    key={publication.publicationId}
                    data-testid="analytics-publication"
                  >
                    <TableCell className="max-w-56 whitespace-normal font-medium">
                      {publication.title ?? 'Sin título'}
                      {publication.code ? (
                        <span className="block text-xs font-normal text-muted-foreground">
                          {publication.code}
                        </span>
                      ) : null}
                    </TableCell>
                    {publication.weeks.map((figure) => (
                      <TableCell
                        key={figure.weekStart}
                        className="tabular-nums"
                        data-status={figure.status}
                      >
                        {describeFigure(figure)}
                      </TableCell>
                    ))}
                    <TableCell className="text-muted-foreground">
                      {IN_PROGRESS_TEXT}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </SectionCard>
    </div>
  );
}
