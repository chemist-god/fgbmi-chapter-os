import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import {
  financeCategoryCreateSchema,
  FinanceCategoryCreateInput,
  financeCategoryUpdateSchema,
  FinanceCategoryUpdateInput,
  financeCorrectionSchema,
  FinanceCorrectionInput,
  financeEntryCreateSchema,
  FinanceEntryCreateInput,
  financeEntryListQuery,
  FinanceEntryListQuery,
  financeSummaryQuery,
  FinanceSummaryQuery,
  reasonSchema,
  ReasonInput,
} from '@chapter-os/shared';
import { FinanceService } from './finance.service';
import { MAX_UPLOAD_BYTES } from '../files/files.service';
import { ApiZodBody, ApiZodQuery, ZBody, ZQuery } from '../common/zod';
import { CurrentActor, RequirePermission } from '../policy/decorators';
import type { Actor } from '../policy/policy';

const Id = () => Param('id', ParseUUIDPipe);

/** The chapter's manual ledger (Brief-2 Module 11). Never a bank balance (DL-046). */
@ApiTags('finance')
@Controller('finance')
export class FinanceController {
  constructor(private readonly finance: FinanceService) {}

  @Get('categories')
  @RequirePermission('finance.read')
  categories(@CurrentActor() actor: Actor) {
    return this.finance.categories(actor);
  }

  @Post('categories')
  @RequirePermission('finance_categories.manage')
  @ApiZodBody(financeCategoryCreateSchema)
  createCategory(
    @CurrentActor() actor: Actor,
    @ZBody(financeCategoryCreateSchema) body: FinanceCategoryCreateInput,
  ) {
    return this.finance.createCategory(actor, body);
  }

  @Patch('categories/:id')
  @RequirePermission('finance_categories.manage')
  @ApiZodBody(financeCategoryUpdateSchema)
  updateCategory(
    @CurrentActor() actor: Actor,
    @Id() id: string,
    @ZBody(financeCategoryUpdateSchema) body: FinanceCategoryUpdateInput,
  ) {
    return this.finance.updateCategory(actor, id, body);
  }

  @Get('transactions')
  @RequirePermission('finance.read')
  @ApiZodQuery(financeEntryListQuery)
  list(@CurrentActor() actor: Actor, @ZQuery(financeEntryListQuery) q: FinanceEntryListQuery) {
    return this.finance.list(actor, q);
  }

  @Get('summary')
  @RequirePermission('finance.read')
  @ApiZodQuery(financeSummaryQuery)
  summary(@CurrentActor() actor: Actor, @ZQuery(financeSummaryQuery) q: FinanceSummaryQuery) {
    return this.finance.summary(actor, q);
  }

  @Get('transactions/:id')
  @RequirePermission('finance.read')
  get(@CurrentActor() actor: Actor, @Id() id: string) {
    return this.finance.get(actor, id);
  }

  @Post('transactions')
  @RequirePermission('finance_entries.record')
  @ApiZodBody(financeEntryCreateSchema)
  record(
    @CurrentActor() actor: Actor,
    @ZBody(financeEntryCreateSchema) body: FinanceEntryCreateInput,
  ) {
    return this.finance.record(actor, body);
  }

  @Post('transactions/:id/verify')
  @HttpCode(200)
  @RequirePermission('finance_entries.verify')
  verify(@CurrentActor() actor: Actor, @Id() id: string) {
    return this.finance.verify(actor, id);
  }

  /** Recorder of an unverified entry (finance_entries.record), or finance_entries.correct. */
  @Post('transactions/:id/void')
  @HttpCode(200)
  @RequirePermission('finance_entries.record')
  @ApiZodBody(reasonSchema)
  void(@CurrentActor() actor: Actor, @Id() id: string, @ZBody(reasonSchema) body: ReasonInput) {
    return this.finance.void(actor, id, body.reason);
  }

  @Post('transactions/:id/correct')
  @RequirePermission('finance_entries.correct')
  @ApiZodBody(financeCorrectionSchema)
  correct(
    @CurrentActor() actor: Actor,
    @Id() id: string,
    @ZBody(financeCorrectionSchema) body: FinanceCorrectionInput,
  ) {
    return this.finance.correct(actor, id, body);
  }

  @Post('transactions/:id/attachment')
  @HttpCode(200)
  @RequirePermission('finance_entries.record')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
  })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  attach(
    @CurrentActor() actor: Actor,
    @Id() id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.finance.attach(actor, id, file);
  }

  @Get('transactions/:id/attachment')
  @RequirePermission('finance.read')
  attachment(@CurrentActor() actor: Actor, @Id() id: string) {
    return this.finance.attachment(actor, id);
  }
}
