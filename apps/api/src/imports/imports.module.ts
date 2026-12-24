import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import * as XLSX from 'xlsx';
import { PrismaService } from '../prisma/prisma.module.js';
import { AuditService } from '../common/audit.service.js';
import { EncryptionService } from '../common/encryption.service.js';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/auth.guards.js';
import { Permissions } from '@ivy/permissions';
import { EXCEL_33_FIELD_MAPPINGS } from '@ivy/contracts';
import {
  buildColumnLookup,
  buildCustomerDedupeKey,
  normalizeExcelRow,
  type NormalizedExcelRow,
} from '@ivy/utilities';
import { importNormalizedRowsIntoOrg } from '@ivy/database';

@Injectable()
export class ImportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly encryption: EncryptionService,
  ) {}

  getTemplateWorkbookBuffer(): Buffer {
    const headers = EXCEL_33_FIELD_MAPPINGS.map((m) => m.excelHeading);
    const ws = XLSX.utils.aoa_to_sheet([headers]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Insurance_Import');
    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  }

  async listBatches(user: AuthUser) {
    return this.prisma.importBatch.findMany({
      where: { organizationId: user.organizationId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async getBatch(user: AuthUser, id: string) {
    const batch = await this.prisma.importBatch.findFirst({
      where: { id, organizationId: user.organizationId },
      include: { rows: { orderBy: { rowNumber: 'asc' }, take: 500 } },
    });
    if (!batch) throw new NotFoundException('Import batch not found');
    return batch;
  }

  async preview(
    user: AuthUser,
    file: Express.Multer.File,
    columnMappingOverride?: Record<string, string>,
  ) {
    if (!file) throw new BadRequestException('Workbook file is required');
    const ext = file.originalname?.split('.').pop()?.toLowerCase() || '';
    const allowedMimes = new Set([
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel',
      'text/csv',
      'application/octet-stream',
    ]);
    if (!['xlsx', 'xls', 'csv'].includes(ext) && !allowedMimes.has(file.mimetype)) {
      throw new BadRequestException('Only .xlsx, .xls, or .csv files are supported');
    }
    const wb = XLSX.read(file.buffer, { type: 'buffer', cellDates: true });
    const firstSheetName = wb.SheetNames[0];
    if (!firstSheetName) throw new BadRequestException('Workbook has no sheets');
    const sheet = wb.Sheets[firstSheetName];

    // Propagate merged cell values from top-left cell to covered cells
    if (Array.isArray(sheet['!merges'])) {
      for (const merge of sheet['!merges']) {
        const topLeftRef = XLSX.utils.encode_cell(merge.s);
        const topLeftCell = sheet[topLeftRef];
        if (!topLeftCell) continue;
        for (let r = merge.s.r; r <= merge.e.r; r++) {
          for (let c = merge.s.c; c <= merge.e.c; c++) {
            if (r === merge.s.r && c === merge.s.c) continue;
            const ref = XLSX.utils.encode_cell({ r, c });
            if (!sheet[ref]) sheet[ref] = { ...topLeftCell };
          }
        }
      }
    }

    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

    const detectedHeaders =
      rows.length > 0
        ? Object.keys(rows[0])
        : (XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1 })[0] || []);

    const finalMapping = buildColumnLookup(
      detectedHeaders,
      EXCEL_33_FIELD_MAPPINGS.map((m) => m.excelHeading),
      columnMappingOverride,
    );

    const seenCustomers = new Set<string>();
    const evaluatedRows: Array<{
      rowNumber: number;
      legacyRefNo: string | null;
      rawData: Record<string, unknown>;
      normalizedData: NormalizedExcelRow;
      status: 'VALID' | 'ERROR' | 'DUPLICATE';
      errorMessage: string | null;
    }> = [];

    for (let i = 0; i < rows.length; i++) {
      const raw = rows[i];
      const normalized = normalizeExcelRow(raw, finalMapping, i + 2);
      if (normalized.isBlankRow) continue;

      const dedupeKey = buildCustomerDedupeKey(normalized);
      const isRepeatCustomer = seenCustomers.has(dedupeKey);
      seenCustomers.add(dedupeKey);

      const status: 'VALID' | 'ERROR' | 'DUPLICATE' =
        normalized.errors.length > 0
          ? 'ERROR'
          : isRepeatCustomer
            ? 'DUPLICATE'
            : 'VALID';

      const msgParts = [...normalized.errors, ...normalized.warnings];
      if (isRepeatCustomer && normalized.errors.length === 0) {
        msgParts.push('Repeat customer in sheet (will link policy/invoice to existing profile)');
      }

      evaluatedRows.push({
        rowNumber: i + 2,
        legacyRefNo: normalized.legacyRefNo,
        rawData: raw,
        normalizedData: normalized,
        status,
        errorMessage: msgParts.length > 0 ? msgParts.join('; ') : null,
      });
    }

    const batch = await this.prisma.importBatch.create({
      data: {
        organizationId: user.organizationId,
        fileName: file.originalname,
        uploadedById: user.userId,
        totalRows: evaluatedRows.length,
        validRows: evaluatedRows.filter((r) => r.status !== 'ERROR').length,
        errorRows: evaluatedRows.filter((r) => r.status === 'ERROR').length,
        dryRun: true,
        status: 'PREVIEWED',
        columnMapping: finalMapping as any,
      },
    });

    const CHUNK = 500;
    for (let i = 0; i < evaluatedRows.length; i += CHUNK) {
      const slice = evaluatedRows.slice(i, i + CHUNK);
      await this.prisma.importRow.createMany({
        data: slice.map((r) => ({
          batchId: batch.id,
          rowNumber: r.rowNumber,
          legacyRefNo: r.legacyRefNo,
          rawData: r.rawData as any,
          normalizedData: r.normalizedData as any,
          status: r.status,
          errorMessage: r.errorMessage,
        })),
      });
    }

    const previewBatch = await this.prisma.importBatch.findUnique({
      where: { id: batch.id },
      include: { rows: { orderBy: { rowNumber: 'asc' }, take: 200 } },
    });

    return { batch: previewBatch, detectedHeaders, expectedMappings: EXCEL_33_FIELD_MAPPINGS };
  }

  async execute(
    user: AuthUser,
    batchId: string,
    dryRun = false,
    correlationId?: string,
    runAsync = false,
  ) {
    const batch = await this.prisma.importBatch.findFirst({
      where: { id: batchId, organizationId: user.organizationId },
      include: { rows: { orderBy: { rowNumber: 'asc' } } },
    });
    if (!batch) throw new NotFoundException('Import batch not found');
    if (batch.status === 'IMPORTED' || batch.status === 'QUEUED') {
      throw new BadRequestException(`Import batch is already ${batch.status}`);
    }

    if (dryRun) {
      return { batch, message: 'Dry-run completed. No records persisted.' };
    }

    if (runAsync) {
      const job = await this.prisma.$transaction(async (tx) => {
        await tx.importBatch.update({
          where: { id: batch.id },
          data: { status: 'QUEUED' },
        });
        return tx.scheduledJob.create({
          data: {
            jobType: 'IMPORT_BATCH_EXECUTE',
            runAt: new Date(),
            idempotencyKey: `IMPORT_BATCH:${batch.id}`,
            payload: {
              batchId: batch.id,
              organizationId: user.organizationId,
              actorUserId: user.userId,
            },
          },
        });
      });
      return { queued: true, batchId: batch.id, jobId: job.id, status: 'QUEUED' };
    }

    const validRows = batch.rows.filter((r) => r.status !== 'ERROR');
    const preErrors = batch.rows.length - validRows.length;

    const execResult = await importNormalizedRowsIntoOrg({
      prisma: this.prisma,
      organizationId: user.organizationId,
      actorUserId: user.userId,
      rows: validRows.map((r) => ({
        rowId: r.id,
        rowNumber: r.rowNumber,
        normalized: r.normalizedData as unknown as NormalizedExcelRow,
      })),
    });

    const rowByNumber = new Map(validRows.map((r) => [r.rowNumber, r.id]));
    for (const outcome of execResult.outcomes) {
      const rowId = rowByNumber.get(outcome.rowNumber);
      if (!rowId) continue;
      await this.prisma.importRow.update({
        where: { id: rowId },
        data: {
          status: outcome.status,
          errorMessage: outcome.errorMessage,
          createdEntityIds: outcome.createdEntityIds as any,
        },
      });
    }

    const updatedBatch = await this.prisma.importBatch.update({
      where: { id: batch.id },
      data: {
        dryRun: false,
        importedRows: execResult.importedRows,
        errorRows: preErrors + execResult.errorRows,
        status: 'IMPORTED',
      },
      include: { rows: { orderBy: { rowNumber: 'asc' }, take: 200 } },
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'EXCEL_IMPORT_EXECUTE',
      entityType: 'ImportBatch',
      entityId: batch.id,
      newValues: {
        importedRows: execResult.importedRows,
        errorRows: preErrors + execResult.errorRows,
        customersCreated: execResult.customersCreated,
        policiesCreated: execResult.policiesCreated,
        invoicesCreated: execResult.invoicesCreated,
        paymentsCreated: execResult.paymentsCreated,
      },
      correlationId,
    });

    return { batch: updatedBatch, summary: execResult };
  }

  async rollback(user: AuthUser, batchId: string, correlationId?: string) {
    const batch = await this.prisma.importBatch.findFirst({
      where: { id: batchId, organizationId: user.organizationId },
      include: { rows: true },
    });
    if (!batch) throw new NotFoundException('Import batch not found');
    if (batch.status === 'ROLLED_BACK') {
      throw new BadRequestException('Batch already rolled back');
    }

    await this.prisma.$transaction(async (tx) => {
      for (const row of batch.rows) {
        const ids = row.createdEntityIds as {
          customerId?: string;
          leadId?: string;
          policyId?: string;
          invoiceId?: string;
          paymentId?: string;
        } | null;
        if (ids?.paymentId) {
          await tx.payment.deleteMany({ where: { id: ids.paymentId } });
        }
        if (ids?.invoiceId) {
          await tx.invoice.deleteMany({ where: { id: ids.invoiceId } });
        }
        if (ids?.policyId) {
          await tx.policy.deleteMany({ where: { id: ids.policyId } });
        }
        if (ids?.leadId) {
          await tx.lead.deleteMany({ where: { id: ids.leadId } });
        }
        if (ids?.customerId) {
          await tx.customer.deleteMany({ where: { id: ids.customerId } });
        }
      }
      await tx.importBatch.update({
        where: { id: batch.id },
        data: { status: 'ROLLED_BACK', rolledBackAt: new Date() },
      });
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'EXCEL_IMPORT_ROLLBACK',
      entityType: 'ImportBatch',
      entityId: batch.id,
      correlationId,
    });

    return { rolledBack: true, batchId: batch.id };
  }

  async listMigrationRuns(user: AuthUser) {
    return this.prisma.migrationRun.findMany({
      where: { organizationId: user.organizationId },
      orderBy: { startedAt: 'desc' },
      take: 25,
    });
  }

  async listReviewQueue(
    user: AuthUser,
    query: { status?: string; category?: string; severity?: string; page?: number; pageSize?: number },
  ) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 50));
    const where: any = { organizationId: user.organizationId };
    if (query.status) where.status = query.status;
    if (query.category) where.category = query.category;
    if (query.severity) where.severity = query.severity;

    const [items, total, openCount] = await Promise.all([
      this.prisma.reviewQueueItem.findMany({
        where,
        orderBy: [{ status: 'asc' }, { severity: 'asc' }, { createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.reviewQueueItem.count({ where }),
      this.prisma.reviewQueueItem.count({
        where: { organizationId: user.organizationId, status: 'OPEN' },
      }),
    ]);
    return { items, meta: { page, pageSize, total, openCount } };
  }

  async resolveReviewItem(
    user: AuthUser,
    id: string,
    body: { action: 'LINK' | 'KEEP_SEPARATE' | 'CORRECT' | 'DEFER' | 'UNDO'; note?: string },
    correlationId?: string,
  ) {
    const item = await this.prisma.reviewQueueItem.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!item) throw new NotFoundException('Review queue item not found');
    const history = Array.isArray(item.decisionHistory) ? [...(item.decisionHistory as any[])] : [];
    history.push({
      action: body.action,
      note: body.note || null,
      actorUserId: user.userId,
      at: new Date().toISOString(),
    });
    const nextStatus =
      body.action === 'UNDO'
        ? 'REVERSED'
        : body.action === 'DEFER'
          ? 'DEFERRED'
          : 'RESOLVED';
    const updated = await this.prisma.reviewQueueItem.update({
      where: { id: item.id },
      data: {
        status: nextStatus,
        resolutionAction: body.action,
        resolutionNote: body.note || null,
        resolvedById: user.userId,
        resolvedAt: new Date(),
        decisionHistory: history,
      },
    });
    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: `REVIEW_QUEUE_${body.action}`,
      entityType: 'ReviewQueueItem',
      entityId: item.id,
      previousValues: { status: item.status, resolutionAction: item.resolutionAction },
      newValues: { status: nextStatus, resolutionAction: body.action, note: body.note || null },
      correlationId,
    });
    return updated;
  }

  async listPayoutVouchers(user: AuthUser, financialYear?: string) {
    const where: any = { organizationId: user.organizationId };
    if (financialYear) where.financialYear = financialYear;
    return this.prisma.agentPayoutVoucher.findMany({
      where,
      include: { allocations: true },
      orderBy: [{ financialYear: 'desc' }, { transactionDate: 'desc' }],
      take: 300,
    });
  }
}

@Controller('imports')
export class ImportsController {
  constructor(private readonly importsService: ImportsService) {}

  @RequirePermissions(Permissions.LEADS_IMPORT)
  @Get('field-map')
  async fieldMap() {
    return { success: true, data: EXCEL_33_FIELD_MAPPINGS };
  }

  @RequirePermissions(Permissions.LEADS_IMPORT)
  @Get('template')
  async downloadTemplate(@Res() res: any) {
    const buf = this.importsService.getTemplateWorkbookBuffer();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', 'attachment; filename="ivy-capital-import-template.xlsx"');
    res.send(buf);
  }

  @RequirePermissions(Permissions.LEADS_IMPORT)
  @Get('batches')
  async listBatches(@CurrentUser() user: AuthUser) {
    const data = await this.importsService.listBatches(user);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.LEADS_IMPORT)
  @Get('batches/:id')
  async getBatch(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const data = await this.importsService.getBatch(user, id);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.LEADS_IMPORT)
  @Post('preview')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async preview(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { columnMapping?: string },
  ) {
    let mapping: Record<string, string> | undefined;
    if (body?.columnMapping) {
      try {
        const parsed = JSON.parse(body.columnMapping);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('Must be an object');
        }
        mapping = parsed;
      } catch {
        throw new BadRequestException('Invalid columnMapping JSON');
      }
    }
    const data = await this.importsService.preview(user, file, mapping);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.LEADS_IMPORT)
  @Post(':batchId/execute')
  async execute(
    @CurrentUser() user: AuthUser,
    @Param('batchId') batchId: string,
    @Body() body: { dryRun?: boolean; async?: boolean },
    @Req() req: any,
  ) {
    const data = await this.importsService.execute(
      user,
      batchId,
      Boolean(body?.dryRun),
      req.correlationId,
      Boolean(body?.async),
    );
    return { success: true, data };
  }

  @RequirePermissions(Permissions.LEADS_IMPORT)
  @Post(':batchId/rollback')
  async rollback(
    @CurrentUser() user: AuthUser,
    @Param('batchId') batchId: string,
    @Req() req: any,
  ) {
    const data = await this.importsService.rollback(user, batchId, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.LEADS_IMPORT)
  @Get('migration-runs')
  async listMigrationRuns(@CurrentUser() user: AuthUser) {
    const data = await this.importsService.listMigrationRuns(user);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.LEADS_IMPORT)
  @Get('review-queue')
  async listReviewQueue(
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
    @Query('category') category?: string,
    @Query('severity') severity?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const result = await this.importsService.listReviewQueue(user, {
      status,
      category,
      severity,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
    });
    return { success: true, data: result.items, meta: result.meta };
  }

  @RequirePermissions(Permissions.LEADS_IMPORT)
  @Post('review-queue/:id/resolve')
  async resolveReviewItem(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { action: 'LINK' | 'KEEP_SEPARATE' | 'CORRECT' | 'DEFER' | 'UNDO'; note?: string },
    @Req() req: any,
  ) {
    const data = await this.importsService.resolveReviewItem(user, id, body, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.FINANCE_READ)
  @Get('payouts')
  async listPayoutVouchers(
    @CurrentUser() user: AuthUser,
    @Query('financialYear') financialYear?: string,
  ) {
    const data = await this.importsService.listPayoutVouchers(user, financialYear);
    return { success: true, data };
  }
}

@Module({
  controllers: [ImportsController],
  providers: [ImportsService],
})
export class ImportsModule {}
