import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  generateScheduleSchema,
  GenerateScheduleInput,
  meetingCreateSchema,
  MeetingCreateInput,
  meetingListQuery,
  MeetingListQuery,
  meetingUpdateSchema,
  MeetingUpdateInput,
} from '@chapter-os/shared';
import { MeetingsService } from './meetings.service';
import { ApiZodBody, ApiZodQuery, ZBody, ZQuery } from '../common/zod';
import { CurrentActor, RequirePermission } from '../policy/decorators';
import type { Actor } from '../policy/policy';

@ApiTags('meetings')
@Controller('meetings')
export class MeetingsController {
  constructor(private readonly meetings: MeetingsService) {}

  @Get()
  @RequirePermission('meetings.read')
  @ApiZodQuery(meetingListQuery)
  list(@CurrentActor() actor: Actor, @ZQuery(meetingListQuery) q: MeetingListQuery) {
    return this.meetings.list(actor, q);
  }

  @Post()
  @RequirePermission('meetings.manage')
  @ApiZodBody(meetingCreateSchema)
  create(@CurrentActor() actor: Actor, @ZBody(meetingCreateSchema) body: MeetingCreateInput) {
    return this.meetings.create(actor, body);
  }

  @Post('generate-schedule')
  @HttpCode(200)
  @RequirePermission('meetings.manage')
  @ApiZodBody(generateScheduleSchema)
  generate(
    @CurrentActor() actor: Actor,
    @ZBody(generateScheduleSchema) body: GenerateScheduleInput,
  ) {
    return this.meetings.generateSchedule(actor, body);
  }

  @Get(':id')
  @RequirePermission('meetings.read')
  get(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.meetings.get(actor, id);
  }

  @Patch(':id')
  @RequirePermission('meetings.manage')
  @ApiZodBody(meetingUpdateSchema)
  update(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(meetingUpdateSchema) body: MeetingUpdateInput,
  ) {
    return this.meetings.update(actor, id, body);
  }
}
