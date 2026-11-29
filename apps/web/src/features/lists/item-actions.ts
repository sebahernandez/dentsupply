import type { ItemFieldPatch, ListItemView } from '@/lib/api/types';
import type { ActionError } from './errors';

export type ItemOutcome =
  | { ok: true; item: ListItemView }
  | { ok: false; kind: 'fields'; fields: Record<string, string> }
  /** The item changed elsewhere (another tab): `current` is its latest state. */
  | { ok: false; kind: 'conflict'; current: ListItemView | null }
  | { ok: false; kind: 'error'; error: ActionError };

/** What the owner can do to one item of a draft (HU-020). */
export interface ItemActions {
  save: (
    item: ListItemView,
    version: number,
    patch: ItemFieldPatch,
  ) => Promise<ItemOutcome>;
  remove: (item: ListItemView, version: number) => Promise<ItemOutcome>;
  restore: (item: ListItemView, version: number) => Promise<ItemOutcome>;
  revert: (item: ListItemView, version: number) => Promise<ItemOutcome>;
  confirmReason: (
    item: ListItemView,
    code: string,
    version: number,
  ) => Promise<ItemOutcome>;
}
