import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  breakfastEventCreateSchema,
  BreakfastEventCreateInput,
  breakfastEventUpdateSchema,
  BreakfastEventUpdateInput,
  breakfastListQuery,
  BreakfastListQuery,
  paymentCreateSchema,
  PaymentCreateInput,
  reasonSchema,
  ReasonInput,
  registrationCreateSchema,
  RegistrationCreateInput,
  registrationListQuery,
  RegistrationListQuery,
  ticketTypeCreateSchema,
  TicketTypeCreateInput,
  ticketTypeUpdateSchema,
  TicketTypeUpdateInput,
} from '@chapter-os/shared';
import { BreakfastService } from './breakfast.service';
import { ApiZodBody, ApiZodQuery, ZBody, ZQuery } from '../common/zod';
import { CurrentActor, RequirePermission } from '../policy/decorators';
import type { Actor } from '../policy/policy';

const Id = () => Param('id', ParseUUIDPipe);

@ApiTags('breakfast')
@Controller()
export class BreakfastController {
  constructor(private readonly breakfast: BreakfastService) {}

  @Get('breakfast-meetings')
  @RequirePermission('breakfast.read')
  @ApiZodQuery(breakfastListQuery)
  list(@CurrentActor() actor: Actor, @ZQuery(breakfastListQuery) q: BreakfastListQuery) {
    return this.breakfast.list(actor, q);
  }

  @Post('breakfast-meetings')
  @RequirePermission('breakfast.manage')
  @ApiZodBody(breakfastEventCreateSchema)
  create(
    @CurrentActor() actor: Actor,
    @ZBody(breakfastEventCreateSchema) body: BreakfastEventCreateInput,
  ) {
    return this.breakfast.create(actor, body);
  }

  @Get('breakfast-meetings/:id')
  @RequirePermission('breakfast.read')
  get(@CurrentActor() actor: Actor, @Id() id: string) {
    return this.breakfast.get(actor, id);
  }

  @Patch('breakfast-meetings/:id')
  @RequirePermission('breakfast.manage')
  @ApiZodBody(breakfastEventUpdateSchema)
  update(
    @CurrentActor() actor: Actor,
    @Id() id: string,
    @ZBody(breakfastEventUpdateSchema) body: BreakfastEventUpdateInput,
  ) {
    return this.breakfast.update(actor, id, body);
  }

  @Get('breakfast-meetings/:id/ticket-types')
  @RequirePermission('breakfast.read')
  ticketTypes(@CurrentActor() actor: Actor, @Id() id: string) {
    return this.breakfast.ticketTypes(actor, id);
  }

  @Post('breakfast-meetings/:id/ticket-types')
  @RequirePermission('breakfast.manage')
  @ApiZodBody(ticketTypeCreateSchema)
  createTicketType(
    @CurrentActor() actor: Actor,
    @Id() id: string,
    @ZBody(ticketTypeCreateSchema) body: TicketTypeCreateInput,
  ) {
    return this.breakfast.createTicketType(actor, id, body);
  }

  @Patch('ticket-types/:id')
  @RequirePermission('breakfast.manage')
  @ApiZodBody(ticketTypeUpdateSchema)
  updateTicketType(
    @CurrentActor() actor: Actor,
    @Id() id: string,
    @ZBody(ticketTypeUpdateSchema) body: TicketTypeUpdateInput,
  ) {
    return this.breakfast.updateTicketType(actor, id, body);
  }

  @Get('breakfast-meetings/:id/registrations')
  @RequirePermission('breakfast.read')
  @ApiZodQuery(registrationListQuery)
  registrations(
    @CurrentActor() actor: Actor,
    @Id() id: string,
    @ZQuery(registrationListQuery) q: RegistrationListQuery,
  ) {
    return this.breakfast.registrations(actor, id, q);
  }

  @Post('breakfast-meetings/:id/registrations')
  @RequirePermission('breakfast.manage')
  @ApiZodBody(registrationCreateSchema)
  register(
    @CurrentActor() actor: Actor,
    @Id() id: string,
    @ZBody(registrationCreateSchema) body: RegistrationCreateInput,
  ) {
    return this.breakfast.register(actor, id, body);
  }

  @Get('breakfast-meetings/:id/unpaid')
  @RequirePermission('breakfast.read')
  unpaid(@CurrentActor() actor: Actor, @Id() id: string) {
    return this.breakfast.unpaid(actor, id);
  }

  @Get('breakfast-registrations/:id')
  @RequirePermission('breakfast.read')
  ticket(@CurrentActor() actor: Actor, @Id() id: string) {
    return this.breakfast.ticket(actor, id);
  }

  @Post('breakfast-registrations/:id/cancel')
  @HttpCode(200)
  @RequirePermission('breakfast.manage')
  @ApiZodBody(reasonSchema)
  cancel(@CurrentActor() actor: Actor, @Id() id: string, @ZBody(reasonSchema) body: ReasonInput) {
    return this.breakfast.cancel(actor, id, body.reason);
  }

  @Get('members/:id/breakfast-registrations')
  @RequirePermission('breakfast.read')
  forMember(@CurrentActor() actor: Actor, @Id() id: string) {
    return this.breakfast.forMember(actor, id);
  }

  @Post('breakfast-registrations/:id/payments')
  @RequirePermission('ticket_payments.record')
  @ApiZodBody(paymentCreateSchema)
  pay(
    @CurrentActor() actor: Actor,
    @Id() id: string,
    @ZBody(paymentCreateSchema) body: PaymentCreateInput,
  ) {
    return this.breakfast.recordPayment(actor, id, body);
  }

  @Post('ticket-payments/:id/void')
  @HttpCode(200)
  @RequirePermission('ticket_payments.void')
  @ApiZodBody(reasonSchema)
  void(@CurrentActor() actor: Actor, @Id() id: string, @ZBody(reasonSchema) body: ReasonInput) {
    return this.breakfast.voidPayment(actor, id, body.reason);
  }

  @Post('ticket-payments/:id/verify')
  @HttpCode(200)
  @RequirePermission('ticket_payments.verify')
  verify(@CurrentActor() actor: Actor, @Id() id: string) {
    return this.breakfast.verifyPayment(actor, id);
  }
}
