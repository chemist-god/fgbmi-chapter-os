import { Controller, Get, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { tenantCreateSchema, TenantCreateInput } from '@chapter-os/shared';
import { PrismaService } from '../prisma/prisma.service';
import { PlatformAdminOnly } from '../policy/decorators';
import { ApiZodBody, ZBody } from '../common/zod';
import { provisionStructureTenant, provisionTenant } from './provision';
import { badRequest } from '../common/errors';

/** Platform super-admin endpoints (internal use only). */
@ApiTags('platform')
@Controller('platform/tenants')
export class TenancyController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @PlatformAdminOnly()
  list() {
    return this.prisma.tenant.findMany({ orderBy: { createdAt: 'asc' } });
  }

  @Post()
  @PlatformAdminOnly()
  @ApiZodBody(tenantCreateSchema)
  async create(@ZBody(tenantCreateSchema) body: TenantCreateInput) {
    try {
      if ((body.level ?? 'chapter') !== 'chapter')
        return await provisionStructureTenant(this.prisma, body);
      const { tenant } = await provisionTenant(this.prisma, body);
      return tenant;
    } catch (e) {
      if (e instanceof Error && /cannot sit under|not found/.test(e.message))
        throw badRequest('INVALID_PARENT', e.message);
      throw e;
    }
  }
}
