import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { PrismaService } from '../prisma/prisma.module.js';
import { AuditService } from '../common/audit.service.js';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/auth.guards.js';
import { Permissions } from '@ivy/permissions';
import { DOCUMENT_STATUS_TRANSITIONS, DocumentStatus } from '@ivy/contracts';
import { sha256Buffer } from '@ivy/utilities';
import { nextSequenceNumber } from '@ivy/database';

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
]);

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.png', '.jpg', '.jpeg']);

function verifyFileSignature(mime: string, buf: Buffer): boolean {
  if (buf.length < 4) return false;
  if (mime === 'application/pdf') return buf.subarray(0, 4).toString('ascii') === '%PDF';
  if (mime === 'image/png') return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (mime === 'image/jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  return false;
}

@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(
    user: AuthUser,
    query: {
      entityType?: string;
      entityId?: string;
      status?: string;
      category?: string;
      insuranceCaseId?: string;
      customerId?: string;
      policyId?: string;
      claimId?: string;
      includeArchived?: string;
    },
  ) {
    const where: any = { organizationId: user.organizationId };
    if (query.entityType) where.entityType = query.entityType;
    if (query.entityId) where.entityId = query.entityId;
    if (query.status) {
      where.status = query.status;
    } else if (query.includeArchived !== 'true') {
      where.status = { not: 'ARCHIVED' };
    }
    if (query.category) where.category = query.category;
    if (query.insuranceCaseId || query.customerId || query.policyId || query.claimId) {
      where.links = {
        some: {
          insuranceCaseId: query.insuranceCaseId || undefined,
          customerId: query.customerId || undefined,
          policyId: query.policyId || undefined,
          claimId: query.claimId || undefined,
        },
      };
    }

    return this.prisma.document.findMany({
      where,
      include: { links: true },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async upload(
    user: AuthUser,
    file: Express.Multer.File,
    body: {
      category: string;
      title?: string;
      entityType?: string;
      entityId?: string;
      customerId?: string;
      insuranceCaseId?: string;
      assetId?: string;
      providerSubmissionId?: string;
      quotationId?: string;
      invoiceId?: string;
      paymentId?: string;
      policyId?: string;
      claimId?: string;
      renewalCaseId?: string;
      expiresAt?: string;
      verificationRemarks?: string;
      replaceDocumentId?: string;
    },
    correlationId?: string,
  ) {
    if (!file) throw new BadRequestException('File is required');
    const maxBytes = Number(process.env.MAX_UPLOAD_BYTES || 15 * 1024 * 1024);
    if (file.size > maxBytes) {
      throw new BadRequestException(`File exceeds maximum allowed size (${maxBytes} bytes)`);
    }
    const extMatch = (file.originalname || '').toLowerCase().match(/(\.[a-z0-9]+)$/);
    const ext = extMatch ? extMatch[1] : '';
    if (!ALLOWED_EXTENSIONS.has(ext) || !ALLOWED_MIME_TYPES.has(file.mimetype)) {
      throw new BadRequestException('Only PDF, PNG, JPG, and JPEG files are allowed.');
    }
    if (!verifyFileSignature(file.mimetype, file.buffer)) {
      throw new BadRequestException('File signature does not match declared PDF/PNG/JPEG format.');
    }
    const resolvedEntityType =
      body.entityType ||
      (body.paymentId
        ? 'PAYMENT'
        : body.invoiceId
        ? 'INVOICE'
        : body.insuranceCaseId
        ? 'INSURANCE_CASE'
        : body.claimId
        ? 'CLAIM'
        : body.policyId
        ? 'POLICY'
        : 'CUSTOMER');
    const resolvedEntityId =
      body.entityId ||
      body.paymentId ||
      body.invoiceId ||
      body.insuranceCaseId ||
      body.claimId ||
      body.policyId ||
      body.customerId;
    if (!body.category || !resolvedEntityId) {
      throw new BadRequestException('category and at least one relational target ID are required');
    }

    const sha256Hash = sha256Buffer(file.buffer);
    const duplicate = await this.prisma.document.findFirst({
      where: {
        organizationId: user.organizationId,
        sha256Hash,
        entityType: resolvedEntityType,
        entityId: resolvedEntityId,
        status: { not: 'ARCHIVED' },
        ...(body.replaceDocumentId ? { id: { not: body.replaceDocumentId } } : {}),
      },
      select: { id: true, documentNumber: true, originalFileName: true },
    });

    const linkData = {
      customerId: body.customerId || (resolvedEntityType === 'CUSTOMER' ? resolvedEntityId : null),
      insuranceCaseId:
        body.insuranceCaseId || (resolvedEntityType === 'INSURANCE_CASE' ? resolvedEntityId : null),
      assetId: body.assetId || null,
      providerSubmissionId: body.providerSubmissionId || null,
      quotationId: body.quotationId || null,
      invoiceId: body.invoiceId || null,
      paymentId: body.paymentId || null,
      policyId: body.policyId || (resolvedEntityType === 'POLICY' ? resolvedEntityId : null),
      claimId: body.claimId || (resolvedEntityType === 'CLAIM' ? resolvedEntityId : null),
      renewalCaseId: body.renewalCaseId || null,
    };

    const safeFileName =
      file.originalname
        .replace(/^.*[\\/]/, '')
        .replace(/[^\w.\-() ]+/g, '_')
        .slice(0, 180) || 'document';

    const created = await this.prisma.$transaction(async (tx) => {
      let versionNo = 1;
      let previousVersionId: string | null = null;
      if (body.replaceDocumentId) {
        const prevDoc = await tx.document.findFirst({
          where: { id: body.replaceDocumentId, organizationId: user.organizationId },
        });
        if (prevDoc) {
          versionNo = prevDoc.versionNo + 1;
          previousVersionId = prevDoc.id;
          await tx.document.update({
            where: { id: prevDoc.id },
            data: { status: 'ARCHIVED' },
          });
        }
      }

      const documentNumber = await nextSequenceNumber(tx, user.organizationId, 'IVY-DOC');
      const doc = await tx.document.create({
        data: {
          organizationId: user.organizationId,
          documentNumber,
          category: body.category,
          title: body.title?.trim() || safeFileName,
          originalFileName: safeFileName,
          mimeType: file.mimetype,
          sizeBytes: file.size,
          sha256Hash,
          status: 'RECEIVED',
          verificationRemarks: body.verificationRemarks?.trim() || null,
          expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
          entityType: resolvedEntityType,
          entityId: resolvedEntityId,
          uploadedById: user.userId,
          versionNo,
          previousVersionId,
          binary: {
            create: { content: new Uint8Array(file.buffer) },
          },
          links: {
            create: linkData,
          },
        },
        include: { links: true },
      });

      if (linkData.insuranceCaseId) {
        await tx.caseActivity.create({
          data: {
            insuranceCaseId: linkData.insuranceCaseId,
            actorUserId: user.userId,
            eventType: previousVersionId ? 'DOCUMENT_REPLACED' : 'DOCUMENT_UPLOADED',
            summary: previousVersionId
              ? `Replaced ${body.category} with ${documentNumber} (v${versionNo})`
              : `Uploaded ${body.category} (${documentNumber})`,
            relatedEntity: 'Document',
            relatedId: doc.id,
          },
        });
      }
      return doc;
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'DOCUMENT_UPLOAD',
      entityType: 'Document',
      entityId: created.id,
      newValues: { documentNumber: created.documentNumber, sha256Hash, sizeBytes: created.sizeBytes },
      correlationId,
    });

    return { document: created, duplicateMatch: duplicate };
  }

  async addLink(
    user: AuthUser,
    documentId: string,
    body: {
      customerId?: string;
      insuranceCaseId?: string;
      assetId?: string;
      policyId?: string;
      claimId?: string;
    },
  ) {
    const doc = await this.prisma.document.findFirst({
      where: { id: documentId, organizationId: user.organizationId },
    });
    if (!doc) throw new NotFoundException('Document not found');
    return this.prisma.documentLink.create({
      data: {
        documentId: doc.id,
        customerId: body.customerId || null,
        insuranceCaseId: body.insuranceCaseId || null,
        assetId: body.assetId || null,
        policyId: body.policyId || null,
        claimId: body.claimId || null,
      },
    });
  }

  async download(user: AuthUser, id: string, ipAddress?: string) {
    const doc = await this.prisma.document.findFirst({
      where: { id, organizationId: user.organizationId },
      include: { binary: true },
    });
    if (!doc || !doc.binary) {
      throw new NotFoundException('Document not found');
    }
    await this.prisma.documentAccessLog.create({
      data: {
        documentId: doc.id,
        actorId: user.userId,
        action: 'DOWNLOAD',
        ipAddress,
      },
    });
    return doc;
  }

  async updateStatus(
    user: AuthUser,
    id: string,
    nextStatus: DocumentStatus,
    remarks?: string,
    correlationId?: string,
  ) {
    const doc = await this.prisma.document.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!doc) throw new NotFoundException('Document not found');

    const current = doc.status as DocumentStatus;
    const allowed = DOCUMENT_STATUS_TRANSITIONS[current] || [];
    if (current !== nextStatus && !allowed.includes(nextStatus)) {
      throw new BadRequestException(`Invalid document transition from ${current} to ${nextStatus}`);
    }

    const updated = await this.prisma.document.update({
      where: { id },
      data: {
        status: nextStatus,
        verificationRemarks: remarks ?? doc.verificationRemarks,
        verifiedById: nextStatus === 'VERIFIED' || nextStatus === 'REJECTED' ? user.userId : doc.verifiedById,
        verifiedAt: nextStatus === 'VERIFIED' || nextStatus === 'REJECTED' ? new Date() : doc.verifiedAt,
      },
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'DOCUMENT_STATUS_UPDATE',
      entityType: 'Document',
      entityId: id,
      previousValues: { status: current },
      newValues: { status: nextStatus, remarks },
      correlationId,
    });

    return updated;
  }

  async softDelete(user: AuthUser, id: string, correlationId?: string) {
    const doc = await this.prisma.document.findFirst({
      where: { id, organizationId: user.organizationId },
      include: { links: true },
    });
    if (!doc) throw new NotFoundException('Document not found');
    if (doc.status === 'ARCHIVED') {
      return doc;
    }

    const archived = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.document.update({
        where: { id },
        data: { status: 'ARCHIVED' },
      });

      const caseIds = Array.from(
        new Set(doc.links.map((l) => l.insuranceCaseId).filter(Boolean) as string[]),
      );
      for (const caseId of caseIds) {
        await tx.caseActivity.create({
          data: {
            insuranceCaseId: caseId,
            actorUserId: user.userId,
            eventType: 'DOCUMENT_ARCHIVED',
            summary: `Removed ${doc.category} (${doc.documentNumber}) from active documents`,
            relatedEntity: 'Document',
            relatedId: doc.id,
          },
        });
      }
      return updated;
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'DOCUMENT_SOFT_DELETE',
      entityType: 'Document',
      entityId: id,
      previousValues: { status: doc.status },
      newValues: { status: 'ARCHIVED' },
      correlationId,
    });

    return archived;
  }
}

@Controller('documents')
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

  @RequirePermissions(Permissions.DOCUMENTS_READ)
  @Get()
  async list(@CurrentUser() user: AuthUser, @Query() query: Record<string, string>) {
    const data = await this.documentsService.list(user, query);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.DOCUMENTS_UPLOAD)
  @Post('upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 15 * 1024 * 1024 } }))
  async upload(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: any,
    @Req() req: any,
  ) {
    const data = await this.documentsService.upload(user, file, body, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.DOCUMENTS_DOWNLOAD)
  @Get(':id/download')
  async download(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() req: any, @Res() res: any) {
    const doc = await this.documentsService.download(user, id, req.ip);
    res.setHeader('Content-Type', doc.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${doc.originalFileName.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
    );
    res.send(Buffer.from(doc.binary!.content));
  }

  @RequirePermissions(Permissions.DOCUMENTS_VERIFY)
  @Patch(':id/status')
  async updateStatus(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { status: DocumentStatus; remarks?: string },
    @Req() req: any,
  ) {
    const data = await this.documentsService.updateStatus(
      user,
      id,
      body.status,
      body.remarks,
      req.correlationId,
    );
    return { success: true, data };
  }

  @RequirePermissions(Permissions.DOCUMENTS_UPLOAD)
  @Post(':id/links')
  async addLink(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: any,
  ) {
    const data = await this.documentsService.addLink(user, id, body);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.DOCUMENTS_UPLOAD)
  @Delete(':id')
  async softDelete(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: any,
  ) {
    const data = await this.documentsService.softDelete(user, id, req.correlationId);
    return { success: true, data };
  }
}

@Module({
  controllers: [DocumentsController],
  providers: [DocumentsService],
  exports: [DocumentsService],
})
export class DocumentsModule {}
