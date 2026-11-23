import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SessionsService } from '../application/sessions.service.js';
import {
  AllowIncompleteProfile,
  CurrentIdentity,
  type AuthenticatedIdentity,
} from './identity-context.js';
import { uuidSchema } from './schemas.js';

@ApiTags('sessions')
@AllowIncompleteProfile()
@Controller('sessions')
export class SessionsController {
  constructor(
    @Inject(SessionsService) private readonly sessions: SessionsService,
  ) {}

  @Get()
  async list(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return {
      sessions: await this.sessions.list(identity.user.id, identity.session.id),
    };
  }

  @Post('revoke-others')
  @HttpCode(HttpStatus.OK)
  async revokeOthers(@CurrentIdentity() identity: AuthenticatedIdentity) {
    const revoked = await this.sessions.revokeOthers(
      identity.user.id,
      identity.session.id,
    );
    return { revoked };
  }

  @Delete(':sessionId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revoke(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('sessionId', { schema: uuidSchema }) sessionId: string,
  ): Promise<void> {
    await this.sessions.revoke(identity.user.id, sessionId);
  }
}
