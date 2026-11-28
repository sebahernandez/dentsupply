import type {
  ContactChannelKind,
  DataOrigin,
  SearchLevel,
} from '@/lib/api/types';
import { fieldLabel } from '@/features/catalog-review/labels';

export interface LevelCopy {
  label: string;
  /** Plain-language explanation shown next to the label (HU-004). */
  explanation: string;
}

export const LEVEL_COPY: Record<SearchLevel, LevelCopy> = {
  EXACT: {
    label: 'Coincidencia exacta',
    explanation:
      'Es el mismo producto: coincide por un identificador fuerte o por marca, línea y todos sus atributos clínicos.',
  },
  POSSIBLE: {
    label: 'Coincidencia posible',
    explanation:
      'Misma marca y línea, pero la fuente no declara algunos atributos. Confirma las diferencias antes de usarlo.',
  },
  ALTERNATIVE: {
    label: 'Alternativa',
    explanation:
      'Es de otra línea o marca de la misma categoría funcional. No es un equivalente clínico: evalúalo tú.',
  },
};

export const UNCLASSIFIED_COPY: LevelCopy = {
  label: 'Sin clasificar',
  explanation:
    'Aún no está asociado a un producto del catálogo, por eso no tiene un nivel de coincidencia.',
};

export const ALTERNATIVES_WARNING =
  'Estas alternativas son de la misma categoría funcional, pero no son un equivalente clínico del producto buscado. Evalúalas como profesional antes de usarlas.';

/**
 * Origin of the data of an offer (HU-042): reliability information only.
 * Nothing in the app says which suppliers pay or subscribe.
 */
export const DATA_ORIGIN_LABELS: Record<DataOrigin, string> = {
  SUPPLIER_STORE: 'Datos de la tienda del proveedor',
  PUBLIC_SITE: 'Datos públicos del sitio',
};

export const STALE_LABEL = 'Desactualizado';

/** Label of a matched field ("attribute:shade" -> "Tono"). */
export function evidenceFieldLabel(field: string): string {
  return fieldLabel(field.startsWith('attribute:') ? field.slice(10) : field);
}

export const CHANNEL_LABELS: Record<ContactChannelKind, string> = {
  WHATSAPP: 'WhatsApp',
  EMAIL: 'Correo',
  PHONE: 'Teléfono',
  PRODUCT_PAGE: 'Página del producto',
};

/**
 * Shown after the user clicks a channel (HU-005). It only says the channel was
 * opened: nothing here can know whether a message was ever sent or received.
 */
export const CHANNEL_OPENED: Record<ContactChannelKind, string> = {
  WHATSAPP:
    'Se abrió WhatsApp con un mensaje prellenado. Puedes editarlo allí antes de continuar.',
  EMAIL:
    'Se abrió tu aplicación de correo con un mensaje prellenado. Puedes editarlo allí antes de continuar.',
  PHONE: 'Se abrió tu aplicación de llamadas con el número del proveedor.',
  PRODUCT_PAGE: 'Se abrió la página del producto en otra pestaña.',
};

export const NO_CHANNELS = 'Sin canal de contacto registrado';

export function describeQuota(quota: {
  limit: number;
  remaining: number;
}): string {
  if (quota.remaining <= 0) {
    return `Ya usaste tus ${quota.limit} búsquedas gratuitas.`;
  }
  return `Te ${quota.remaining === 1 ? 'queda' : 'quedan'} ${quota.remaining} de ${quota.limit} búsquedas gratuitas.`;
}

export function describeResultCount(total: number): string {
  return total === 1 ? '1 resultado' : `${total} resultados`;
}
