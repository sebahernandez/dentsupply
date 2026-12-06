export type CsvDelimiter = ',' | ';' | '\t';

/**
 * Decodes bytes as UTF-8 (a leading BOM is dropped) and, when they are not
 * valid UTF-8, as windows-1252 (a Latin-1 superset that keeps accents and ñ).
 * Valid UTF-8 is never altered.
 */
export function decodeCsvBytes(bytes: Uint8Array): string {
  let start = 0;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) start = 3;
  const body = bytes.subarray(start);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    return new TextDecoder('windows-1252').decode(body);
  }
}

/**
 * Splits delimited text into records. Quotes are honored (`""` escapes a
 * quote, delimiters and line breaks inside quotes are data); LF, CRLF and CR
 * end a record. A leading U+FEFF (BOM left in a string) is ignored.
 */
export function parseDelimited(
  input: string,
  delimiter: CsvDelimiter,
  maxRecords = Number.POSITIVE_INFINITY,
): string[][] {
  const text = input.startsWith('﻿') ? input.slice(1) : input;
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  let fieldStarted = false;
  let i = 0;
  const endField = () => {
    record.push(field);
    field = '';
    fieldStarted = false;
  };
  const endRecord = () => {
    endField();
    records.push(record);
    record = [];
  };
  while (i < text.length && records.length < maxRecords) {
    const char = text[i] as string;
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i += 1;
        continue;
      }
      field += char;
      i += 1;
      continue;
    }
    if (char === '"' && !fieldStarted) {
      quoted = true;
      fieldStarted = true;
      i += 1;
    } else if (char === delimiter) {
      endField();
      i += 1;
    } else if (char === '\r' || char === '\n') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      endRecord();
      i += 1;
    } else {
      field += char;
      fieldStarted = true;
      i += 1;
    }
  }
  if (
    records.length < maxRecords &&
    (fieldStarted || field !== '' || record.length > 0)
  ) {
    endRecord();
  }
  return records;
}

/**
 * Picks the delimiter (comma or semicolon; tab only when requested elsewhere)
 * whose column count is the most consistent over the first records. With no
 * clear winner it falls back to a comma.
 */
export function detectDelimiter(text: string): CsvDelimiter {
  const candidates: CsvDelimiter[] = [',', ';', '\t'];
  let best: CsvDelimiter = ',';
  let bestScore = 0;
  for (const candidate of candidates) {
    const sample = parseDelimited(text, candidate, 30).filter((record) =>
      record.some((cell) => cell.trim() !== ''),
    );
    if (sample.length === 0) continue;
    const counts = new Map<number, number>();
    for (const record of sample) {
      const width = record.length - 1;
      counts.set(width, (counts.get(width) ?? 0) + 1);
    }
    let modeWidth = 0;
    let modeRows = 0;
    for (const [width, rows] of counts) {
      if (width > 0 && rows > modeRows) {
        modeWidth = width;
        modeRows = rows;
      }
    }
    if (modeWidth === 0) continue;
    const score = modeRows * 1000 + modeWidth;
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
}
