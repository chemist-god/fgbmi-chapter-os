import {
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { MAX_UPLOAD_BYTES } from '../files/files.service';
import {
  memberCreateSchema,
  MemberCreateInput,
  memberListQuery,
  MemberListQuery,
  memberStatusChangeSchema,
  MemberStatusChangeInput,
  memberUpdateSchema,
  MemberUpdateInput,
} from '@chapter-os/shared';
import { MembersService } from './members.service';
import { ApiZodBody, ApiZodQuery, ZBody, ZQuery } from '../common/zod';
import { forbidden } from '../common/errors';
import { AnyAuthenticated, CurrentActor, RequirePermission } from '../policy/decorators';
import type { Actor } from '../policy/policy';

@ApiTags('members')
@Controller()
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @Get('members')
  @RequirePermission('members.read')
  @ApiZodQuery(memberListQuery)
  list(@CurrentActor() actor: Actor, @ZQuery(memberListQuery) q: MemberListQuery) {
    return this.members.list(actor, q);
  }

  @Post('members')
  @RequirePermission('members.create')
  @ApiZodBody(memberCreateSchema)
  create(@CurrentActor() actor: Actor, @ZBody(memberCreateSchema) body: MemberCreateInput) {
    return this.members.create(actor, body);
  }

  /** Upload or replace the photo (multipart field `file`). Re-encoded to JPEG, max 800 px. */
  @Put('members/:id/photo')
  @RequirePermission('members.update')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
  })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  setPhoto(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.members.setPhoto(actor, id, file);
  }

  @Delete('members/:id/photo')
  @RequirePermission('members.update')
  removePhoto(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.members.removePhoto(actor, id);
  }

  /** The photo bytes. PII rule applies: members.read_pii, or the member themself. */
  @Get('members/:id/photo')
  @AnyAuthenticated()
  @Header('Cache-Control', 'private, max-age=3600')
  photo(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.members.photo(actor, id);
  }

  @Get('members/:id')
  @RequirePermission('members.read')
  get(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.members.get(actor, id);
  }

  @Patch('members/:id')
  @RequirePermission('members.update')
  @ApiZodBody(memberUpdateSchema)
  update(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(memberUpdateSchema) body: MemberUpdateInput,
  ) {
    return this.members.update(actor, id, body);
  }

  @Get('members/:id/history')
  @RequirePermission('members.update')
  history(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.members.history(actor, id);
  }

  @Post('members/:id/status')
  @HttpCode(200)
  @RequirePermission('members.change_status')
  @ApiZodBody(memberStatusChangeSchema)
  changeStatus(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(memberStatusChangeSchema) body: MemberStatusChangeInput,
  ) {
    return this.members.changeStatus(actor, id, body);
  }

  @Get('members/:id/status-history')
  @RequirePermission('members.update')
  statusHistory(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.members.statusHistory(actor, id);
  }

  @Post('members/:id/archive')
  @HttpCode(200)
  @RequirePermission('members.archive')
  archive(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.members.archive(actor, id);
  }

  @Get('members/:id/export')
  @RequirePermission('members.export')
  export(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.members.export(actor, id);
  }

  @Post('members/:id/erase')
  @HttpCode(200)
  @RequirePermission('members.erase')
  erase(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.members.erase(actor, id);
  }

  @Get('me/profile')
  @AnyAuthenticated()
  me(@CurrentActor() actor: Actor) {
    if (!actor.memberId) throw forbidden('Your login is not linked to a member record');
    return this.members.get(actor, actor.memberId);
  }
}
