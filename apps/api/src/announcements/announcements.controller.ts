import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  announcementCreateSchema,
  AnnouncementCreateInput,
  announcementListQuery,
  AnnouncementListQuery,
  announcementPublishSchema,
  AnnouncementPublishInput,
  announcementUpdateSchema,
  AnnouncementUpdateInput,
} from '@chapter-os/shared';
import { AnnouncementsService } from './announcements.service';
import { ApiZodBody, ApiZodQuery, ZBody, ZQuery } from '../common/zod';
import { AnyAuthenticated, CurrentActor, RequirePermission } from '../policy/decorators';
import type { Actor } from '../policy/policy';

const Id = () => Param('id', ParseUUIDPipe);

/**
 * Announcements (DL-049, DL-074). Any login reads its feed; `view=manage` and every write need
 * the Secretary's permissions, checked here or in the service.
 */
@ApiTags('announcements')
@Controller('announcements')
export class AnnouncementsController {
  constructor(private readonly announcements: AnnouncementsService) {}

  @Get()
  @AnyAuthenticated()
  @ApiZodQuery(announcementListQuery)
  list(@CurrentActor() actor: Actor, @ZQuery(announcementListQuery) q: AnnouncementListQuery) {
    return this.announcements.list(actor, q);
  }

  @Get(':id')
  @AnyAuthenticated()
  get(@CurrentActor() actor: Actor, @Id() id: string) {
    return this.announcements.get(actor, id);
  }

  @Post()
  @RequirePermission('announcements.manage')
  @ApiZodBody(announcementCreateSchema)
  create(
    @CurrentActor() actor: Actor,
    @ZBody(announcementCreateSchema) body: AnnouncementCreateInput,
  ) {
    return this.announcements.create(actor, body);
  }

  @Patch(':id')
  @RequirePermission('announcements.manage')
  @ApiZodBody(announcementUpdateSchema)
  update(
    @CurrentActor() actor: Actor,
    @Id() id: string,
    @ZBody(announcementUpdateSchema) body: AnnouncementUpdateInput,
  ) {
    return this.announcements.update(actor, id, body);
  }

  @Post(':id/publish')
  @HttpCode(200)
  @RequirePermission('announcements.publish')
  @ApiZodBody(announcementPublishSchema)
  publish(
    @CurrentActor() actor: Actor,
    @Id() id: string,
    @ZBody(announcementPublishSchema) body: AnnouncementPublishInput,
  ) {
    return this.announcements.publish(actor, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission('announcements.manage')
  archive(@CurrentActor() actor: Actor, @Id() id: string) {
    return this.announcements.archive(actor, id);
  }
}
