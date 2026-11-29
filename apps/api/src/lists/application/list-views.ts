import {
  REVIEW_REASON_MESSAGES,
  contentOf,
  evidenceOf,
  failureMessage,
  hasOpenReasons,
  reasonsOf,
  snapshotFromJson,
  type ItemReason,
  type StoredItem,
} from '@dentsupply/ingestion';

export function reasonView(reason: ItemReason) {
  return {
    code: reason.code,
    message: REVIEW_REASON_MESSAGES[reason.code],
    status: reason.status,
    resolution: reason.resolution ?? null,
    detail: reason.detail ?? null,
  };
}

export function itemView(row: StoredItem) {
  const reasons = reasonsOf(row);
  const original = snapshotFromJson(row.extracted);
  return {
    id: row.id,
    position: row.position,
    source: row.source,
    ...contentOf(row),
    reasons: reasons.map(reasonView),
    needsReview: !row.deletedAt && hasOpenReasons(reasons),
    original: original
      ? { ...original, reasons: original.reasons.map(reasonView) }
      : null,
    evidence: evidenceOf(row),
    deleted: row.deletedAt !== null,
    version: row.version,
  };
}

interface ListRow {
  id: string;
  name: string;
  status: string;
  format: string;
  originalFilename: string | null;
  sizeBytes: number;
  progressDone: number | null;
  progressTotal: number | null;
  progressUnit: string | null;
  failureCode: string | null;
  failureReference: string | null;
  notices: unknown;
  createdAt: Date;
  updatedAt: Date;
}

const NOTICE_MESSAGES: Record<string, string> = {
  NO_RECOGNIZABLE_HEADERS:
    'Se ignoró la hoja «{sheet}» porque no tiene encabezados reconocibles.',
  NOT_FIRST_RECOGNIZABLE_SHEET:
    'Se ignoró la hoja «{sheet}»: solo se procesa la primera hoja con encabezados reconocibles.',
};

export function listView(
  row: ListRow,
  extra: { versionCount: number; latestVersion: number | null },
) {
  const notices = Array.isArray(row.notices)
    ? (row.notices as { code: string; sheet: string; reason: string }[]).map(
        (notice) => ({
          ...notice,
          message: (NOTICE_MESSAGES[notice.reason] ?? '').replace(
            '{sheet}',
            notice.sheet,
          ),
        }),
      )
    : [];
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    format: row.format,
    originalFilename: row.originalFilename,
    sizeBytes: row.sizeBytes,
    progress:
      row.progressDone !== null && row.progressTotal !== null
        ? {
            done: row.progressDone,
            total: row.progressTotal,
            unit: row.progressUnit,
          }
        : null,
    failure: row.failureCode
      ? {
          code: row.failureCode,
          message: failureMessage(row.failureCode),
          reference: row.failureReference,
        }
      : null,
    notices,
    versionCount: extra.versionCount,
    latestVersion: extra.latestVersion,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function warningView(row: {
  id: string;
  code: string;
  page: number | null;
  resolvedAt: Date | null;
}) {
  return {
    id: row.id,
    code: row.code,
    page: row.page,
    message:
      row.page !== null
        ? `No se pudo leer la página ${row.page}`
        : 'No se pudo leer una parte del documento',
    resolved: row.resolvedAt !== null,
  };
}
