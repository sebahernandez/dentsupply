import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmButton } from '@/components/form/confirm-button';
import type { ListSummaryView } from '@/lib/api/types';
import { formatDateTime } from '@/lib/format';
import { FORMAT_LABELS, LIST_STATUS_LABELS, describeBytes } from './labels';
import { ListName } from './rename-form';
import { DELETE_LIST_WARNING } from './lists-view';

/**
 * Name, status and the original document of a list. The original is always
 * reachable through a signed link issued after the owner is verified (HU-016).
 */
export function ListHeader({
  list,
  canRename,
  downloading,
  onRename,
  onDownload,
  onDelete,
}: {
  list: Pick<
    ListSummaryView,
    | 'name'
    | 'status'
    | 'format'
    | 'originalFilename'
    | 'sizeBytes'
    | 'createdAt'
    | 'updatedAt'
  >;
  canRename: boolean;
  downloading: boolean;
  onRename: (name: string) => Promise<string | null>;
  onDownload: () => void;
  onDelete: () => Promise<void>;
}) {
  return (
    <header className="grid gap-3">
      <ListName name={list.name} canRename={canRename} onRename={onRename} />
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <Badge
          variant={list.status === 'FAILED' ? 'destructive' : 'secondary'}
          data-testid="list-status"
        >
          {LIST_STATUS_LABELS[list.status]}
        </Badge>
        <span>
          {FORMAT_LABELS[list.format]}
          {list.originalFilename ? ` · ${list.originalFilename}` : ''}
          {' · '}
          {describeBytes(list.sizeBytes)}
          {' · '}
          Cargada el {formatDateTime(list.createdAt)}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={downloading}
          onClick={onDownload}
        >
          {downloading ? 'Preparando enlace…' : 'Abrir el documento original'}
        </Button>
        <ConfirmButton
          label="Eliminar lista"
          title={`¿Eliminar «${list.name}»?`}
          description={DELETE_LIST_WARNING}
          confirmLabel="Eliminar lista"
          onConfirm={onDelete}
        />
      </div>
    </header>
  );
}
