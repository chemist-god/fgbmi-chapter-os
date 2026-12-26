import { Controller, Get, Header, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { FilesService } from './files.service';
import { Public } from '../policy/decorators';
import { ZQuery } from '../common/zod';

const signedQuery = z.object({
  exp: z.coerce.number().int(),
  sig: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

@ApiTags('files')
@Controller('files')
export class FilesController {
  constructor(private readonly files: FilesService) {}

  /** Signed link: no login, valid until `exp`. Any failure is a plain 404. */
  @Get(':id')
  @Public()
  @Header('Cache-Control', 'private, no-store')
  async signed(
    @Param('id', ParseUUIDPipe) id: string,
    @ZQuery(signedQuery) q: z.output<typeof signedQuery>,
  ) {
    const file = await this.files.verifySigned(id, q.exp, q.sig);
    return this.files.streamable(file);
  }
}
