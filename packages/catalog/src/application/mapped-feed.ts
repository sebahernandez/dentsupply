import { mapRecord, type ConnectorMapper } from '../domain/mapper.js';
import type { SourceInfo } from '../domain/types.js';
import type {
  FeedReport,
  FeedStream,
  PublicationFeed,
  RawFeed,
} from './ports.js';

/**
 * Connector pipeline (HU-037): a RawFeed fetches the originals; this feed
 * hands them, UNTOUCHED, to the ingestion as `raw` (stored in the immutable
 * version) and derives the structured fields with the versioned mapper. An
 * item the mapper cannot read keeps its original, is flagged invalid and is
 * counted as an item error: the run continues (HU-036).
 */
export class MappedFeed implements PublicationFeed {
  constructor(
    private readonly raw: RawFeed,
    private readonly mapper: ConnectorMapper,
  ) {}

  async open(source: SourceInfo): Promise<FeedStream> {
    const stream = await this.raw.open(source);
    const mapper = this.mapper;
    const mappingErrors: { code: string }[] = [];
    return {
      get complete() {
        return stream.complete;
      },
      async *batches() {
        for await (const records of stream.batches()) {
          yield records.map((record) => {
            const mapped = mapRecord(mapper, record);
            if (mapped.errorCode)
              mappingErrors.push({ code: mapped.errorCode });
            return mapped.item;
          });
        }
      },
      report(): FeedReport {
        const rawReport = stream.report?.();
        return {
          itemErrors: [...mappingErrors, ...(rawReport?.itemErrors ?? [])],
          unreadablePages: rawReport?.unreadablePages ?? 0,
          stop: rawReport?.stop ?? null,
          details: rawReport?.details,
        };
      },
    };
  }
}
