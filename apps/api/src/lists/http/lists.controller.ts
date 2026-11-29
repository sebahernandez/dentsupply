import {
  Body,
  Catch,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  PayloadTooLargeException,
  Post,
  Query,
  Res,
  UploadedFile,
  UseFilters,
  UseInterceptors,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  MAX_FILE_BYTES,
  UPLOAD_REJECTION_MESSAGES,
  type ItemPatch,
} from '@dentsupply/ingestion';
import { RequireAccountType } from '../../identity/http/account-type.guard.js';
import {
  CurrentIdentity,
  type AuthenticatedIdentity,
} from '../../identity/http/identity-context.js';
import { uuidSchema } from '../../identity/http/schemas.js';
import { validationException } from '../../identity/http/validation.js';
import { ItemsService } from '../application/items.service.js';
import { ListsService } from '../application/lists.service.js';
import { VersionsService } from '../application/versions.service.js';
import { uploadRejected } from './list-errors.js';
import {
  addItemSchema,
  listQuerySchema,
  optionalVersionSchema,
  pastedTextSchema,
  renameSchema,
  reprocessSchema,
  updateItemSchema,
  uploadFieldsSchema,
  versionNumberSchema,
  versionQuerySchema,
} from './schemas.js';

/** multer answers 413 when a file exceeds its limit: same body as HU-016. */
@Catch(PayloadTooLargeException)
export class UploadTooLargeFilter implements ExceptionFilter {
  catch(_exception: PayloadTooLargeException, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    response.status(HttpStatus.PAYLOAD_TOO_LARGE).json({
      statusCode: HttpStatus.PAYLOAD_TOO_LARGE,
      code: 'FILE_TOO_LARGE',
      message: UPLOAD_REJECTION_MESSAGES.FILE_TOO_LARGE,
    });
  }
}

interface UploadedFileLike {
  originalname: string;
  buffer: Buffer;
}

/**
 * Private product lists (HU-016..HU-023). Only PROFESSIONAL accounts; every
 * route is scoped to the caller's own id, so a list that is someone else's
 * (a clinic ADMIN included) answers the same 404 as one that does not exist.
 */
@ApiTags('lists')
@Controller('lists')
@RequireAccountType('PROFESSIONAL')
@UseFilters(UploadTooLargeFilter)
export class ListsController {
  constructor(
    @Inject(ListsService) private readonly lists: ListsService,
    @Inject(ItemsService) private readonly items: ItemsService,
    @Inject(VersionsService) private readonly versions: VersionsService,
  ) {}

  // ------------------------------------------------------------ upload

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(
    FileInterceptor('file', {
      // One byte over the limit is enough to know the file is too big.
      limits: { fileSize: MAX_FILE_BYTES + 1, files: 1, fields: 5 },
    }),
  )
  async upload(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @UploadedFile() file: UploadedFileLike | undefined,
    @Body() body: unknown,
  ) {
    const fields = uploadFieldsSchema.safeParse(body ?? {});
    if (!fields.success) throw validationException(fields.error.issues);
    if (!file) throw uploadRejected('FILE_EMPTY');
    return this.lists.createFromFile(identity.user.id, file, fields.data.name);
  }

  @Post('text')
  @HttpCode(HttpStatus.CREATED)
  createFromText(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body({ schema: pastedTextSchema }) body: { text: string; name?: string },
  ) {
    return this.lists.createFromText(identity.user.id, body.text, body.name);
  }

  // --------------------------------------------------------------- lists

  @Get()
  listMine(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.lists.listMine(identity.user.id);
  }

  @Get(':listId')
  get(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Query({ schema: listQuerySchema }) query: { filter?: 'needs_review' },
  ) {
    return this.lists.get(
      identity.user.id,
      listId,
      query.filter === 'needs_review',
    );
  }

  @Patch(':listId')
  rename(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Body({ schema: renameSchema }) body: { name: string },
  ) {
    return this.lists.rename(identity.user.id, listId, body.name);
  }

  @Delete(':listId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
  ): Promise<void> {
    await this.lists.remove(identity.user.id, listId);
  }

  @Get(':listId/file')
  downloadLink(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
  ) {
    return this.lists.downloadLink(identity.user.id, listId);
  }

  @Post(':listId/reprocess')
  @HttpCode(HttpStatus.ACCEPTED)
  reprocess(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Body({ schema: reprocessSchema }) body: { confirmReplace?: boolean },
  ) {
    return this.lists.reprocess(
      identity.user.id,
      listId,
      body.confirmReplace === true,
    );
  }

  @Post(':listId/manual')
  @HttpCode(HttpStatus.OK)
  continueManually(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
  ) {
    return this.lists.continueManually(identity.user.id, listId);
  }

  // --------------------------------------------------------------- items

  @Post(':listId/items')
  @HttpCode(HttpStatus.CREATED)
  addItem(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Body({ schema: addItemSchema }) body: ItemPatch,
  ) {
    return this.items.add(identity.user.id, listId, body);
  }

  @Patch(':listId/items/:itemId')
  updateItem(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('itemId', { schema: uuidSchema }) itemId: string,
    @Body({ schema: updateItemSchema }) body: ItemPatch & { version: number },
  ) {
    const { version, ...patch } = body;
    return this.items.update(identity.user.id, listId, itemId, version, patch);
  }

  @Delete(':listId/items/:itemId')
  removeItem(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('itemId', { schema: uuidSchema }) itemId: string,
    @Query({ schema: versionQuerySchema }) query: { version?: number },
  ) {
    return this.items.remove(identity.user.id, listId, itemId, query.version);
  }

  @Post(':listId/items/:itemId/restore')
  @HttpCode(HttpStatus.OK)
  restoreItem(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('itemId', { schema: uuidSchema }) itemId: string,
    @Body({ schema: optionalVersionSchema }) body: { version?: number },
  ) {
    return this.items.restore(identity.user.id, listId, itemId, body.version);
  }

  @Post(':listId/items/:itemId/revert')
  @HttpCode(HttpStatus.OK)
  revertItem(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('itemId', { schema: uuidSchema }) itemId: string,
    @Body({ schema: optionalVersionSchema }) body: { version?: number },
  ) {
    return this.items.revert(identity.user.id, listId, itemId, body.version);
  }

  @Post(':listId/items/:itemId/reasons/:code/resolve')
  @HttpCode(HttpStatus.OK)
  confirmReason(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('itemId', { schema: uuidSchema }) itemId: string,
    @Param('code') code: string,
    @Body({ schema: optionalVersionSchema }) body: { version?: number },
  ) {
    return this.items.confirmReason(
      identity.user.id,
      listId,
      itemId,
      code,
      body.version,
    );
  }

  @Post(':listId/warnings/:warningId/resolve')
  @HttpCode(HttpStatus.OK)
  resolveWarning(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('warningId', { schema: uuidSchema }) warningId: string,
  ) {
    return this.items.resolveWarning(identity.user.id, listId, warningId);
  }

  // ------------------------------------------- confirmation and versions

  @Post(':listId/confirm')
  @HttpCode(HttpStatus.CREATED)
  confirm(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
  ) {
    return this.versions.confirm(identity.user.id, listId);
  }

  @Get(':listId/versions')
  listVersions(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
  ) {
    return this.versions.listVersions(identity.user.id, listId);
  }

  /** 201 when a draft was created, 200 when the existing draft is returned. */
  @Post(':listId/versions')
  @HttpCode(HttpStatus.OK)
  async newVersion(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const outcome = await this.versions.newVersion(identity.user.id, listId);
    if (outcome.created) response.status(HttpStatus.CREATED);
    return {
      created: outcome.created,
      ...(await this.lists.get(identity.user.id, listId)),
    };
  }

  @Get(':listId/versions/:number')
  getVersion(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('number', { schema: versionNumberSchema }) number: number,
  ) {
    return this.versions.getVersion(identity.user.id, listId, number);
  }

  @Post(':listId/versions/:number/refresh-results')
  @HttpCode(HttpStatus.ACCEPTED)
  refreshResults(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('listId', { schema: uuidSchema }) listId: string,
    @Param('number', { schema: versionNumberSchema }) number: number,
  ) {
    return this.versions.refreshResults(identity.user.id, listId, number);
  }
}
