'use client';

import { useRef, type FormEvent } from 'react';
import { TextField } from '@/components/form/fields';
import { Pagination } from '@/components/layout/pagination';
import { SectionCard } from '@/components/layout/section-card';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { AuditPage } from '@/lib/api/types';
import { formatDateTime } from '@/lib/format';
import { describeAction, describeActor, describeResult } from './audit-format';

export interface AuditFilterValues {
  /** AAAA-MM-DD (date inputs). */
  from: string;
  to: string;
  action: string;
  targetType: string;
}

export const EMPTY_AUDIT_FILTERS: AuditFilterValues = {
  from: '',
  to: '',
  action: '',
  targetType: '',
};

/** Filters by date, action and target (HU-059). Submitting returns to page 1. */
export function AuditFilters({
  value,
  onApply,
}: {
  value: AuditFilterValues;
  onApply: (values: AuditFilterValues) => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    onApply({
      from: text('from'),
      to: text('to'),
      action: text('action'),
      targetType: text('targetType'),
    });
  }
  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      aria-label="Filtros de la auditoría"
      className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
    >
      <TextField
        name="from"
        type="date"
        label="Desde"
        defaultValue={value.from}
      />
      <TextField name="to" type="date" label="Hasta" defaultValue={value.to} />
      <TextField
        name="action"
        label="Acción"
        placeholder="source."
        hint="Prefijo de la acción, por ejemplo supplier.member."
        defaultValue={value.action}
      />
      <TextField
        name="targetType"
        label="Objetivo"
        placeholder="source"
        hint="Tipo de objetivo, por ejemplo source o supplier."
        defaultValue={value.targetType}
      />
      <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
        <Button type="submit" size="sm">
          Filtrar
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            formRef.current?.reset();
            onApply(EMPTY_AUDIT_FILTERS);
          }}
        >
          Limpiar filtros
        </Button>
      </div>
    </form>
  );
}

function metadataText(metadata: Record<string, unknown>): string {
  const entries = Object.entries(metadata);
  if (entries.length === 0) return '—';
  return entries
    .map(
      ([key, value]) =>
        `${key}: ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`,
    )
    .join(' · ');
}

/** The audit events of one page: when, who, what, result and target. */
export function AuditTable({
  data,
  onPage,
}: {
  data: AuditPage;
  onPage: (page: number) => void;
}) {
  return (
    <SectionCard title="Eventos">
      {data.events.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="audit-empty">
          No hay eventos con estos filtros.
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Fecha</TableHead>
              <TableHead>Quién</TableHead>
              <TableHead>Acción</TableHead>
              <TableHead>Resultado</TableHead>
              <TableHead>Objetivo</TableHead>
              <TableHead>Detalle</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.events.map((event) => (
              <TableRow key={event.id} data-testid="audit-row">
                <TableCell>{formatDateTime(event.at)}</TableCell>
                <TableCell>{describeActor(event.actor)}</TableCell>
                <TableCell>
                  {describeAction(event.action)}
                  <span className="block text-xs text-muted-foreground">
                    {event.action}
                  </span>
                </TableCell>
                <TableCell>{describeResult(event.result)}</TableCell>
                <TableCell className="break-all">
                  {event.target.type}
                  {event.target.id ? ` · ${event.target.id}` : ''}
                </TableCell>
                <TableCell className="break-words">
                  {metadataText(event.metadata)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <Pagination
        page={data.page}
        totalPages={data.totalPages}
        total={data.total}
        onPage={onPage}
      />
    </SectionCard>
  );
}
