import { Module } from '@nestjs/common';
import { CLOCK } from '../clinics/application/ports/clock.port.js';
import { SystemClock } from '../clinics/infrastructure/system-clock.js';
import {
  PdfJsReader,
  S3ObjectStorage,
  loadS3StorageConfig,
} from '@dentsupply/ingestion';
import { ItemsService } from './application/items.service.js';
import { ListsService } from './application/lists.service.js';
import { VersionsService } from './application/versions.service.js';
import { ListsController } from './http/lists.controller.js';
import { OBJECT_STORAGE, PDF_READER } from './lists.config.js';

/**
 * Private lists: upload, review, confirmation and history (HU-016..HU-023).
 * Extraction and the offer search of confirmed versions run in the worker
 * (`apps/worker`); this module stores the file, queues the runs through the
 * database outbox and edits the result.
 */
@Module({
  controllers: [ListsController],
  providers: [
    { provide: CLOCK, useClass: SystemClock },
    {
      provide: OBJECT_STORAGE,
      useFactory: async () => {
        const config = loadS3StorageConfig(process.env);
        const storage = new S3ObjectStorage(config);
        // Local development only; production buckets are provisioned.
        if (config.autoCreateBucket) await storage.ensureBucket();
        return storage;
      },
    },
    { provide: PDF_READER, useFactory: () => new PdfJsReader() },
    ListsService,
    ItemsService,
    VersionsService,
  ],
})
export class ListsModule {}
