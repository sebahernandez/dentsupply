import { HttpStatus, type HttpException } from '@nestjs/common';
import { apiError } from '../../identity/http/api-error.js';

export const draftNotComparable = (): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'DRAFT_NOT_COMPARABLE',
    'Solo se comparan versiones confirmadas. Confirma la lista para compararla.',
  );

export const comparisonSearchInProgress = (): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'SEARCH_IN_PROGRESS',
    'Los resultados de esta versión se están buscando. Espera a que termine para compararla.',
  );

/** HU-045: offers stored before the search kept the supplier id. */
export const searchResultsOutdated = (offers: number): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'SEARCH_RESULTS_OUTDATED',
    'Los resultados guardados de esta versión no identifican a los proveedores registrados. Actualiza los resultados de la versión y vuelve a comparar.',
    { offersWithoutSupplier: offers },
  );

export const offerNotInResults = (): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'OFFER_NOT_IN_RESULTS',
    'Esa oferta no está entre los resultados guardados de este ítem.',
  );

export const offerAlreadyEligible = (): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'OFFER_ALREADY_ELIGIBLE',
    'Las ofertas EXACT participan sin aprobación.',
  );

export const alternativeConfirmationRequired = (): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'ALTERNATIVE_CONFIRMATION_REQUIRED',
    'Esta oferta es una alternativa y no es equivalente al producto buscado: no se asume equivalencia clínica. Confirma de forma explícita que quieres usarla en este ítem.',
  );

export const selectionExists = (version: number): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'SELECTION_EXISTS',
    'Esta comparación ya tiene una selección. Puedes reiniciarla desde la estrategia elegida.',
    { selectionVersion: version },
  );

export const noSelection = (): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'NO_SELECTION',
    'Primero elige una estrategia como punto de partida para crear la selección.',
  );

export const selectionChanged = (current: unknown): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'SELECTION_CHANGED',
    'La selección cambió desde que la abriste. Revisa la versión actual antes de volver a guardar.',
    { current },
  );

export const offerNotAssignable = (
  reason: 'NOT_ELIGIBLE_IN_RUN' | 'OTHER_CURRENCY',
): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'OFFER_NOT_ASSIGNABLE',
    reason === 'OTHER_CURRENCY'
      ? 'Esa oferta está en otra moneda y no se compara.'
      : 'Esa oferta no participó en esta comparación. Para usar una alternativa aprobada después, compara otra vez.',
    { reason },
  );

export const quantityFixed = (): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'QUANTITY_FIXED',
    'Las cantidades vienen de la versión de la lista y no se editan aquí. Crea una versión nueva para cambiarlas.',
  );

export const selectionEmpty = (): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'SELECTION_EMPTY',
    'La selección no tiene ítems asignados: no hay proveedores a quienes solicitar cotización.',
  );

export const regenerateConfirmationRequired = (): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'REGENERATE_CONFIRMATION_REQUIRED',
    'Volver a generar los borradores reemplazará su texto y se perderán las ediciones que hiciste. Confirma para continuar.',
  );

export const variantChoiceNotNeeded = (): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'VARIANT_CHOICE_NOT_NEEDED',
    'Este ítem tiene una sola variante en sus resultados: no requiere elegir variante.',
  );

export const variantNotInResults = (): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'VARIANT_NOT_IN_RESULTS',
    'Una de las variantes no está entre los resultados guardados de este ítem.',
  );
