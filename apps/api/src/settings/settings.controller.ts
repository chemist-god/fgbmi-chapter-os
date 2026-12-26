import { Controller, Get, Patch } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { settingsUpdateSchema, SettingsUpdateInput } from '@chapter-os/shared';
import { SettingsService } from './settings.service';
import { ApiZodBody, ZBody } from '../common/zod';
import { CurrentActor, RequirePermission } from '../policy/decorators';
import type { Actor } from '../policy/policy';

@ApiTags('settings')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @RequirePermission('settings.manage')
  get(@CurrentActor() actor: Actor) {
    return this.settings.view(actor);
  }

  @Patch()
  @RequirePermission('settings.manage')
  @ApiZodBody(settingsUpdateSchema)
  update(@CurrentActor() actor: Actor, @ZBody(settingsUpdateSchema) body: SettingsUpdateInput) {
    return this.settings.update(actor, body);
  }
}
