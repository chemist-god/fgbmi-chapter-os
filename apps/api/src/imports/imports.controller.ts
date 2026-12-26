import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  importCommitSchema,
  ImportCommitInput,
  importMappingSchema,
  ImportMappingInput,
  IMPORT_ROW_OUTCOMES,
  paginationQuery,
} from '@chapter-os/shared';
import { ImportsService } from './imports.service';
import { ApiZodBody, ApiZodQuery, ZBody, ZQuery } from '../common/zod';
import { CurrentActor, RequirePermission } from '../policy/decorators';
import type { Actor } from '../policy/policy';

const previewQuery = paginationQuery.extend({ outcome: z.enum(IMPORT_ROW_OUTCOMES).optional() });
const uploadBody = z.object({ kind: z.enum(['members']).default('members') });

@ApiTags('imports')
@Controller('imports')
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  @Get()
  @RequirePermission('members.import')
  list(@CurrentActor() actor: Actor) {
    return this.imports.list(actor);
  }

  @Post()
  @RequirePermission('members.import')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        kind: { type: 'string', enum: ['members'] },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  upload(
    @CurrentActor() actor: Actor,
    @UploadedFile() file: Express.Multer.File | undefined,
    @ZBody(uploadBody) body: z.output<typeof uploadBody>,
  ) {
    return this.imports.upload(actor, body.kind, file);
  }

  @Get(':id')
  @RequirePermission('members.import')
  get(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.imports.get(actor, id);
  }

  @Put(':id/mapping')
  @RequirePermission('members.import')
  @ApiZodBody(importMappingSchema)
  mapping(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(importMappingSchema) body: ImportMappingInput,
  ) {
    return this.imports.applyMapping(actor, id, body);
  }

  @Get(':id/preview')
  @RequirePermission('members.import')
  @ApiZodQuery(previewQuery)
  preview(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @ZQuery(previewQuery) q: z.output<typeof previewQuery>,
  ) {
    return this.imports.preview(actor, id, q);
  }

  @Post(':id/commit')
  @HttpCode(200)
  @RequirePermission('members.import')
  @ApiZodBody(importCommitSchema)
  commit(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(importCommitSchema) body: ImportCommitInput,
  ) {
    return this.imports.commit(actor, id, body);
  }

  @Post(':id/revert')
  @HttpCode(200)
  @RequirePermission('members.import')
  revert(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.imports.revert(actor, id);
  }
}
