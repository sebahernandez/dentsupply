import Link from 'next/link';
import { ConfirmButton } from '@/components/form/confirm-button';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import type { MyListRow } from '@/lib/api/types';
import { formatDateTime } from '@/lib/format';
import { FORMAT_LABELS, LIST_STATUS_LABELS } from './labels';

export const EMPTY_LISTS =
  'Aún no tienes listas. Sube tu primera lista para empezar.';

export const DELETE_LIST_WARNING =
  'Se eliminarán la lista, todas sus versiones y su archivo original de forma definitiva. No se puede deshacer.';

function countLabel(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "Mis listas" (HU-022): newest modification first, as the API sorts them. */
export function ListsView({
  lists,
  deletingId,
  onDelete,
}: {
  lists: MyListRow[];
  deletingId: string | null;
  onDelete: (list: MyListRow) => Promise<void>;
}) {
  if (lists.length === 0) {
    return (
      <p
        className="rounded-xl border p-6 text-sm text-muted-foreground"
        data-testid="lists-empty"
      >
        {EMPTY_LISTS}
      </p>
    );
  }
  return (
    <ul className="grid gap-3" aria-label="Mis listas">
      {lists.map((list) => (
        <li
          key={list.id}
          className="grid gap-2 rounded-xl border p-4"
          data-testid="list-row"
          data-status={list.status}
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <Link
              href={`/lists/${list.id}`}
              className="font-medium break-words underline-offset-4 hover:underline"
            >
              {list.name}
            </Link>
            <Badge
              variant={list.status === 'FAILED' ? 'destructive' : 'secondary'}
              data-testid="list-status"
            >
              {LIST_STATUS_LABELS[list.status]}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            {FORMAT_LABELS[list.format]}
            {' · '}
            {countLabel(list.itemCount, 'ítem', 'ítems')}
            {' · '}
            {countLabel(list.versionCount, 'versión', 'versiones')}
            {' · '}
            Modificada el {formatDateTime(list.updatedAt)}
          </p>
          <div className="flex flex-wrap gap-2">
            <Link
              href={`/lists/${list.id}`}
              className={buttonVariants({ size: 'sm', variant: 'outline' })}
              aria-label={`Abrir la lista «${list.name}»`}
            >
              Abrir
            </Link>
            <ConfirmButton
              label="Eliminar"
              ariaLabel={`Eliminar la lista «${list.name}»`}
              title={`¿Eliminar «${list.name}»?`}
              description={DELETE_LIST_WARNING}
              confirmLabel="Eliminar lista"
              disabled={deletingId === list.id}
              onConfirm={() => onDelete(list)}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
