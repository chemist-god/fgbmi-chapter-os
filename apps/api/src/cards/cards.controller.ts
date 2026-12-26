import {
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  cardActionSchema,
  CardActionInput,
  cardExportQuery,
  CardExportQuery,
  cardListQuery,
  CardListQuery,
  cardPrintLogSchema,
  CardPrintLogInput,
  cardReplaceSchema,
  CardReplaceInput,
} from '@chapter-os/shared';
import { CardsService } from './cards.service';
import { ApiZodBody, ApiZodQuery, ZBody, ZQuery } from '../common/zod';
import { badRequest, forbidden } from '../common/errors';
import { AnyAuthenticated, CurrentActor, RequirePermission } from '../policy/decorators';
import type { Actor } from '../policy/policy';

@ApiTags('cards')
@Controller()
export class CardsController {
  constructor(private readonly cards: CardsService) {}

  @Get('cards')
  @RequirePermission('cards.read')
  @ApiZodQuery(cardListQuery)
  listAll(@CurrentActor() actor: Actor, @ZQuery(cardListQuery) q: CardListQuery) {
    return this.cards.list(actor, q);
  }

  @Post('cards/:id/replace')
  @RequirePermission('cards.manage')
  @ApiZodBody(cardReplaceSchema)
  replace(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(cardReplaceSchema) body: CardReplaceInput,
  ) {
    return this.cards.replace(actor, id, body);
  }

  @Post('cards/print-log')
  @HttpCode(200)
  @RequirePermission('cards.manage')
  @ApiZodBody(cardPrintLogSchema)
  printLog(@CurrentActor() actor: Actor, @ZBody(cardPrintLogSchema) body: CardPrintLogInput) {
    return this.cards.logPrint(actor, body);
  }

  @Get('members/:id/cards')
  @RequirePermission('cards.read')
  list(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.cards.listForMember(actor, id);
  }

  @Post('members/:id/cards')
  @RequirePermission('cards.manage')
  create(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.cards.create(actor, id);
  }

  @Patch('cards/:id')
  @RequirePermission('cards.manage')
  @ApiZodBody(cardActionSchema)
  act(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(cardActionSchema) body: CardActionInput,
  ) {
    return this.cards.act(actor, id, body);
  }

  @Get('cards/lookup')
  @RequirePermission('attendance.record')
  lookup(@CurrentActor() actor: Actor, @Query('token') token: string) {
    if (!token) throw badRequest('VALIDATION_ERROR', 'token is required');
    return this.cards.lookup(actor, token);
  }

  @Get('cards/print-export.csv')
  @RequirePermission('cards.manage')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="membership-cards.csv"')
  @Header('Cache-Control', 'private, no-store')
  @ApiZodQuery(cardExportQuery)
  printExport(@CurrentActor() actor: Actor, @ZQuery(cardExportQuery) q: CardExportQuery) {
    return this.cards.printExport(actor, q);
  }

  @Get('me/cards')
  @AnyAuthenticated()
  mine(@CurrentActor() actor: Actor) {
    if (!actor.memberId) throw forbidden('Your login is not linked to a member record');
    return this.cards.listForMember(actor, actor.memberId);
  }
}
