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
  UnauthorizedException,
} from '@nestjs/common';
import argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.module.js';
import { AuditService } from '../common/audit.service.js';
import { EncryptionService } from '../common/encryption.service.js';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/auth.guards.js';
import { parseWithZod } from '../common/http-helpers.js';
import { buildPhoneContactOr, extractSearchVariants } from '../common/search-utils.js';
import { Permissions } from '@ivy/permissions';
import { createCustomerAssetSchema, createCustomerSchema } from '@ivy/validation';
import {
  getBusinessDateUtc,
  maskDob,
  maskPan,
  normalizeIndianPhone,
  normalizeVehicleNumber,
  sha256Text,
} from '@ivy/utilities';
import { nextSequenceNumber } from '@ivy/database';

@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly encryption: EncryptionService,
  ) {}

  private sanitizeCustomer<T extends Record<string, any>>(c: T): T {
    const copy: any = { ...c };
    delete copy.panEncrypted;
    delete copy.dobSelfEncrypted;
    delete copy.panHash;
    if (Array.isArray(copy.relatedPersons)) {
      copy.relatedPersons = copy.relatedPersons.map((rp: any) => {
        const { dobEncrypted, ...rest } = rp;
        return rest;
      });
    }
    return copy;
  }

  async list(
    user: AuthUser,
    query: {
      page?: string;
      pageSize?: string;
      search?: string;
      status?: string;
      customerType?: string;
      referralAgentId?: string;
      portfolio?: string;
      sortBy?: string;
    },
  ) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 25));
    const andFilters: any[] = [
      { organizationId: user.organizationId },
      { mergedIntoId: null },
    ];

    if (query.status) andFilters.push({ status: query.status });
    if (query.customerType) andFilters.push({ customerType: query.customerType });
    if (query.referralAgentId) andFilters.push({ referralAgentId: query.referralAgentId });

    const todayDate = getBusinessDateUtc(undefined, 'Asia/Kolkata');
    const activePolicyWhere = {
      startDate: { lte: todayDate },
      expiryDate: { gte: todayDate },
      status: { notIn: ['CANCELLED', 'VOID'] },
    };

    if (query.portfolio === 'WITH_POLICIES') {
      andFilters.push({ policies: { some: {} } });
    } else if (query.portfolio === 'ACTIVE_POLICIES') {
      andFilters.push({ policies: { some: activePolicyWhere } });
    } else if (query.portfolio === 'EXPIRED_ONLY') {
      andFilters.push({
        policies: {
          some: {
            expiryDate: { lt: todayDate },
            status: { notIn: ['RENEWED', 'REPLACED', 'CANCELLED', 'VOID'] },
            renewalOutcome: { notIn: ['RENEWED', 'REPLACED', 'PENDING_VERIFICATION', 'NON_RENEWABLE'] },
          },
        },
        NOT: { policies: { some: activePolicyWhere } },
      });
    } else if (query.portfolio === 'NO_POLICIES') {
      andFilters.push({ policies: { none: {} } });
    }

    if (query.search) {
      const { text: s, alnum } = extractSearchVariants(query.search);
      const contactOr = buildPhoneContactOr(query.search);
      andFilters.push({
        OR: [
          { customerCode: { contains: s, mode: 'insensitive' } },
          { fullName: { contains: s, mode: 'insensitive' } },
          { contacts: { some: { OR: [...contactOr, { email: { contains: s, mode: 'insensitive' } }] } } },
          { assets: { some: { registrationNumber: { contains: s, mode: 'insensitive' } } } },
          ...(alnum.length >= 4
            ? [{ assets: { some: { registrationNumber: { contains: alnum, mode: 'insensitive' as const } } } }]
            : []),
          { policies: { some: { policyNumber: { contains: s, mode: 'insensitive' } } } },
        ],
      });
    }

    const where: any = { AND: andFilters };
    const orderBy: any =
      query.sortBy === 'nameAsc'
        ? { fullName: 'asc' }
        : query.sortBy === 'policiesDesc'
          ? { policies: { _count: 'desc' } }
          : { createdAt: 'desc' };

    const baseOrgWhere = { organizationId: user.organizationId, mergedIntoId: null };

    const [items, total, totalCustomers, activeCustomers, withActivePolicies, agents] =
      await Promise.all([
        this.prisma.customer.findMany({
          where,
          include: {
            contacts: { where: { isPrimary: true }, take: 2 },
            referralAgent: { select: { id: true, agentCode: true, fullName: true } },
            _count: { select: { policies: true, claims: true, assets: true } },
          },
          orderBy,
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        this.prisma.customer.count({ where }),
        this.prisma.customer.count({ where: baseOrgWhere }),
        this.prisma.customer.count({ where: { ...baseOrgWhere, status: 'ACTIVE' } }),
        this.prisma.customer.count({
          where: {
            ...baseOrgWhere,
            policies: { some: { status: { in: ['ACTIVE', 'ISSUED', 'EXPIRING'] } } },
          },
        }),
        this.prisma.referralAgent.findMany({
          where: { organizationId: user.organizationId },
          select: { id: true, agentCode: true, fullName: true },
          orderBy: { fullName: 'asc' },
          take: 100,
        }),
      ]);

    return {
      items: items.map((c) => this.sanitizeCustomer(c)),
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
        summary: {
          totalCustomers,
          activeCustomers,
          withActivePolicies,
        },
        facets: {
          agents,
        },
      },
    };
  }

  async getCustomer360(user: AuthUser, id: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id, organizationId: user.organizationId },
      include: {
        contacts: true,
        addresses: true,
        relatedPersons: {
          include: {
            relatedCustomer: {
              select: {
                id: true,
                customerCode: true,
                fullName: true,
                contacts: { where: { isPrimary: true }, select: { phone: true, email: true } },
                policies: {
                  select: { id: true, policyNumber: true, status: true, expiryDate: true },
                  orderBy: { expiryDate: 'desc' },
                  take: 3,
                },
              },
            },
          },
        },
        linkedAsFamilyOf: {
          include: {
            customer: {
              select: {
                id: true,
                customerCode: true,
                fullName: true,
                contacts: { where: { isPrimary: true }, select: { phone: true } },
              },
            },
          },
        },
        referralAgent: true,
        assets: { orderBy: { createdAt: 'desc' }, take: 50 },
        leads: { orderBy: { createdAt: 'desc' }, take: 50 },
        requests: {
          include: {
            category: true,
            quotations: { include: { provider: true } },
            submissions: { include: { provider: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 50,
        },
        policies: {
          include: {
            provider: true,
            category: { select: { id: true, code: true, name: true } },
            asset: true,
            dispatches: true,
            renewalCase: {
              include: { milestones: { orderBy: { daysBeforeExpiry: 'desc' } } },
            },
          },
          orderBy: { expiryDate: 'desc' },
          take: 100,
        },
        invoices: {
          include: { payments: true },
          orderBy: { invoiceDate: 'desc' },
          take: 100,
        },
        payments: { orderBy: { receivedDate: 'desc' }, take: 100 },
        renewalCases: {
          include: {
            policy: {
              select: {
                id: true,
                policyNumber: true,
                startDate: true,
                expiryDate: true,
                totalPolicyAmount: true,
                status: true,
                previousPolicyId: true,
                provider: { select: { id: true, name: true } },
                category: { select: { id: true, code: true, name: true } },
                asset: { select: { id: true, displayName: true, registrationNumber: true } },
              },
            },
            milestones: { orderBy: { daysBeforeExpiry: 'desc' } },
          },
          orderBy: { expiryDate: 'desc' },
          take: 100,
        },
        claims: {
          include: { policy: true },
          orderBy: { createdAt: 'desc' },
          take: 50,
        },
        callLogs: { orderBy: { createdAt: 'desc' }, take: 25 },
        followUps: { orderBy: { scheduledAt: 'asc' }, take: 50 },
        communicationLogs: { orderBy: { createdAt: 'desc' }, take: 25 },
      },
    });
    if (!customer) throw new NotFoundException('Customer not found');

    const documents = await this.prisma.document.findMany({
      where: {
        organizationId: user.organizationId,
        OR: [
          { entityType: 'CUSTOMER', entityId: customer.id },
          { links: { some: { customerId: customer.id } } },
        ],
      },
      include: {
        links: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    return { ...this.sanitizeCustomer(customer), documents };
  }

  async create(
    user: AuthUser,
    input: ReturnType<typeof createCustomerSchema.parse>,
    correlationId?: string,
  ) {
    const phoneNorm = normalizeIndianPhone(input.phone);
    if (phoneNorm) {
      const existingByPhone = await this.prisma.customerContact.findFirst({
        where: {
          phoneNormalized: phoneNorm,
          customer: {
            organizationId: user.organizationId,
            mergedIntoId: null,
            status: { not: 'ARCHIVED' },
          },
        },
        include: { customer: { select: { customerCode: true, fullName: true } } },
      });
      if (existingByPhone) {
        throw new BadRequestException(
          `Customer with mobile number ${phoneNorm} already exists (${existingByPhone.customer.customerCode} — ${existingByPhone.customer.fullName}). Each customer must have a unique mobile number.`,
        );
      }
    }

    const cleanPan = input.pan ? input.pan.trim().toUpperCase() : null;
    const panHash = cleanPan ? sha256Text(cleanPan) : null;
    if (panHash) {
      const existingByPan = await this.prisma.customer.findFirst({
        where: { organizationId: user.organizationId, panHash, mergedIntoId: null },
      });
      if (existingByPan) {
        throw new BadRequestException(
          `Customer with this PAN already exists (${existingByPan.customerCode} — ${existingByPan.fullName})`,
        );
      }
    }

    const customer = await this.prisma.$transaction(async (tx) => {
      const customerCode = await nextSequenceNumber(tx, user.organizationId, 'IVY-CUST');
      const inferredType =
        cleanPan && cleanPan.length === 10 && ['C', 'H', 'F', 'A', 'B', 'G', 'J', 'L', 'T'].includes(cleanPan[3])
          ? 'CORPORATE'
          : input.customerType;
      const altPhoneNorm = input.alternatePhone ? normalizeIndianPhone(input.alternatePhone) : '';
      const contactsCreate = [
        {
          label: 'PRIMARY',
          phone: input.phone.trim(),
          phoneNormalized: normalizeIndianPhone(input.phone),
          email: input.email || null,
          isPrimary: true,
        },
        ...(altPhoneNorm && altPhoneNorm !== phoneNorm
          ? [
              {
                label: 'ALTERNATE',
                phone: input.alternatePhone!.trim(),
                phoneNormalized: altPhoneNorm,
                email: null,
                isPrimary: false,
              },
            ]
          : []),
      ];
      return tx.customer.create({
        data: {
          organizationId: user.organizationId,
          primaryBranchId: user.branchId ?? null,
          referralAgentId: input.referralAgentId ?? null,
          customerCode,
          customerType: inferredType,
          fullName: input.fullName.trim(),
          panEncrypted: cleanPan ? (this.encryption.encrypt(cleanPan) as any) : undefined,
          panMasked: cleanPan ? maskPan(cleanPan) : null,
          panHash,
          dobSelfEncrypted: input.dobSelf ? (this.encryption.encrypt(input.dobSelf) as any) : undefined,
          dobSelfMasked: input.dobSelf ? maskDob(input.dobSelf) : null,
          consentMessaging: input.consentMessaging,
          consentUpdatedAt: new Date(),
          remarks: input.remarks ?? null,
          contacts: {
            create: contactsCreate,
          },
          addresses: input.addressLine1
            ? {
                create: {
                  label: 'PRIMARY',
                  line1: input.addressLine1,
                  city: input.city || null,
                  state: input.state || null,
                  pincode: input.pincode || null,
                  isPrimary: true,
                },
              }
            : undefined,
          relatedPersons: input.dobSpouse
            ? {
                create: {
                  relationship: 'SPOUSE',
                  fullName: 'Spouse',
                  dobEncrypted: this.encryption.encrypt(input.dobSpouse) as any,
                  dobMasked: maskDob(input.dobSpouse),
                },
              }
            : undefined,
        },
        include: { contacts: true, addresses: true, relatedPersons: true },
      });
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'CUSTOMER_CREATE',
      entityType: 'Customer',
      entityId: customer.id,
      newValues: { customerCode: customer.customerCode, fullName: customer.fullName },
      correlationId,
    });

    return this.sanitizeCustomer(customer);
  }

  async update(user: AuthUser, id: string, body: any, correlationId?: string) {
    const existing = await this.prisma.customer.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!existing) throw new NotFoundException('Customer not found');

    const data: any = { version: { increment: 1 } };
    if (body.fullName) data.fullName = String(body.fullName).trim();
    if (body.remarks !== undefined) data.remarks = body.remarks;
    if (typeof body.consentMessaging === 'boolean') {
      data.consentMessaging = body.consentMessaging;
      data.consentUpdatedAt = new Date();
    }
    if (body.pan) {
      const cleanPan = String(body.pan).trim().toUpperCase();
      if (!/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(cleanPan)) {
        throw new BadRequestException('Invalid PAN format (expected e.g. ABCDE1234F)');
      }
      const nextPanHash = sha256Text(cleanPan);
      const dupPan = await this.prisma.customer.findFirst({
        where: {
          organizationId: user.organizationId,
          panHash: nextPanHash,
          mergedIntoId: null,
          id: { not: id },
        },
        select: { customerCode: true, fullName: true },
      });
      if (dupPan) {
        throw new BadRequestException(
          `Customer with this PAN already exists (${dupPan.customerCode} — ${dupPan.fullName})`,
        );
      }
      data.panEncrypted = this.encryption.encrypt(cleanPan);
      data.panMasked = maskPan(cleanPan);
      data.panHash = nextPanHash;
    }
    if (body.dobSelf) {
      data.dobSelfEncrypted = this.encryption.encrypt(String(body.dobSelf));
      data.dobSelfMasked = maskDob(String(body.dobSelf));
    }

    const updated = await this.prisma.customer.update({
      where: { id, version: existing.version },
      data,
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'CUSTOMER_UPDATE',
      entityType: 'Customer',
      entityId: id,
      previousValues: { fullName: existing.fullName },
      newValues: { fullName: updated.fullName },
      correlationId,
    });

    return this.sanitizeCustomer(updated);
  }

  async unmaskPii(
    user: AuthUser,
    id: string,
    password: string,
    correlationId?: string,
    ipAddress?: string,
  ) {
    if (!password) {
      throw new BadRequestException('Password re-authentication is required to unmask PII');
    }
    const actor = await this.prisma.user.findUnique({
      where: { id: user.userId },
      select: { passwordHash: true },
    });
    if (!actor || !(await argon2.verify(actor.passwordHash, password))) {
      throw new UnauthorizedException('Re-authentication failed: incorrect password');
    }
    const customer = await this.prisma.customer.findFirst({
      where: { id, organizationId: user.organizationId },
    });
    if (!customer) throw new NotFoundException('Customer not found');

    const pan = customer.panEncrypted ? this.encryption.decrypt(customer.panEncrypted) : null;
    const dobSelf = customer.dobSelfEncrypted
      ? this.encryption.decrypt(customer.dobSelfEncrypted)
      : null;

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'CUSTOMER_PII_UNMASK',
      entityType: 'Customer',
      entityId: customer.id,
      newValues: { fields: ['pan', 'dobSelf'] },
      correlationId,
      ipAddress,
    });

    return { pan, dobSelf };
  }

  async addAsset(user: AuthUser, customerId: string, body: unknown, correlationId?: string) {
    const input = parseWithZod(createCustomerAssetSchema, body);
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, organizationId: user.organizationId },
    });
    if (!customer) throw new NotFoundException('Customer not found');

    const isVehicle = input.assetType === 'VEHICLE';
    const isProperty = input.assetType === 'PROPERTY';
    const regRaw = isVehicle && input.registrationNumber ? input.registrationNumber.trim().toUpperCase() : null;
    const regNorm = regRaw ? normalizeVehicleNumber(regRaw) : null;

    if (regNorm) {
      const dupReg = await this.prisma.insuredAsset.findFirst({
        where: { customerId, registrationNumberNorm: regNorm },
        select: { id: true, displayName: true },
      });
      if (dupReg) {
        throw new BadRequestException(
          `Vehicle registration ${regNorm} is already linked to this customer (${dupReg.displayName})`,
        );
      }
    }

    const dupName = await this.prisma.insuredAsset.findFirst({
      where: {
        customerId,
        assetType: input.assetType,
        displayName: { equals: input.displayName.trim(), mode: 'insensitive' },
      },
      select: { id: true },
    });
    if (dupName) {
      throw new BadRequestException(
        `An asset named "${input.displayName.trim()}" (${input.assetType}) already exists for this customer`,
      );
    }

    const parsedYear =
      isVehicle && input.manufacturingYear !== undefined && input.manufacturingYear !== null && input.manufacturingYear !== ''
        ? Number(input.manufacturingYear)
        : null;
    const parsedRegDate =
      isVehicle && input.registrationDate ? new Date(input.registrationDate) : null;
    const validRegDate =
      parsedRegDate && !Number.isNaN(parsedRegDate.getTime()) ? parsedRegDate : null;
    const insuredValStr =
      input.insuredValue !== undefined && input.insuredValue !== null && String(input.insuredValue).trim() !== ''
        ? String(input.insuredValue).trim()
        : null;

    const asset = await this.prisma.$transaction(async (tx) => {
      const assetCode = await nextSequenceNumber(tx, user.organizationId, 'AST');
      return tx.insuredAsset.create({
        data: {
          assetCode,
          customerId,
          assetType: input.assetType,
          displayName: input.displayName.trim(),
          registrationNumber: regRaw,
          registrationNumberNorm: regNorm,
          make: isVehicle ? input.make?.trim() || null : null,
          model: isVehicle ? input.model?.trim() || null : null,
          manufacturingYear: parsedYear && Number.isInteger(parsedYear) ? parsedYear : null,
          registrationDate: validRegDate,
          fuelType: isVehicle ? input.fuelType?.trim() || null : null,
          propertyAddress: isProperty ? input.propertyAddress?.trim() || null : null,
          propertyType: isProperty ? input.propertyType?.trim() || null : null,
          occupancy: isProperty ? input.occupancy?.trim() || null : null,
          insuredValue: insuredValStr,
          attributes: (input.attributes ?? undefined) as any,
        },
      });
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'ASSET_CREATE',
      entityType: 'InsuredAsset',
      entityId: asset.id,
      newValues: { customerId, assetCode: asset.assetCode, assetType: asset.assetType, displayName: asset.displayName },
      correlationId,
    });

    return asset;
  }

  async listAssets(user: AuthUser, search?: string) {
    return this.prisma.insuredAsset.findMany({
      where: {
        customer: { organizationId: user.organizationId, mergedIntoId: null },
        OR: search
          ? [
              { displayName: { contains: search, mode: 'insensitive' } },
              { registrationNumber: { contains: search, mode: 'insensitive' } },
              { propertyAddress: { contains: search, mode: 'insensitive' } },
            ]
          : undefined,
      },
      include: {
        customer: { select: { id: true, customerCode: true, fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async mergeCustomers(
    user: AuthUser,
    sourceCustomerId: string,
    targetCustomerId: string,
    reason: string,
    correlationId?: string,
  ) {
    if (sourceCustomerId === targetCustomerId) {
      throw new BadRequestException('Source and target customer cannot be identical');
    }
    const [source, target] = await Promise.all([
      this.prisma.customer.findFirst({
        where: { id: sourceCustomerId, organizationId: user.organizationId, mergedIntoId: null },
      }),
      this.prisma.customer.findFirst({
        where: { id: targetCustomerId, organizationId: user.organizationId, mergedIntoId: null },
      }),
    ]);
    if (!source || !target) throw new NotFoundException('Source or target customer not found');

    await this.prisma.$transaction(async (tx) => {
      await tx.customerContact.updateMany({ where: { customerId: source.id }, data: { customerId: target.id, isPrimary: false } });
      await tx.customerAddress.updateMany({ where: { customerId: source.id }, data: { customerId: target.id, isPrimary: false } });
      await tx.insuredAsset.updateMany({ where: { customerId: source.id }, data: { customerId: target.id } });
      await tx.lead.updateMany({ where: { customerId: source.id }, data: { customerId: target.id } });
      await tx.insuranceRequest.updateMany({ where: { customerId: source.id }, data: { customerId: target.id } });
      await tx.policy.updateMany({ where: { customerId: source.id }, data: { customerId: target.id } });
      await tx.invoice.updateMany({ where: { customerId: source.id }, data: { customerId: target.id } });
      await tx.payment.updateMany({ where: { customerId: source.id }, data: { customerId: target.id } });
      await tx.claim.updateMany({ where: { customerId: source.id }, data: { customerId: target.id } });
      await tx.renewalCase.updateMany({ where: { customerId: source.id }, data: { customerId: target.id } });

      await tx.customer.update({
        where: { id: source.id },
        data: { status: 'MERGED', mergedIntoId: target.id },
      });
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'CUSTOMER_MERGE',
      entityType: 'Customer',
      entityId: target.id,
      previousValues: { mergedSourceId: source.id, sourceCode: source.customerCode },
      newValues: { targetCode: target.customerCode, reason },
      correlationId,
    });

    return { mergedIntoId: target.id };
  }

  async addFamilyMember(
    user: AuthUser,
    customerId: string,
    body: {
      relatedCustomerId?: string | null;
      relationship: string;
      fullName?: string;
      phone?: string;
      dob?: string;
      notifyOnRenewals?: boolean;
      notifyOnCalls?: boolean;
      notes?: string;
    },
    correlationId?: string,
  ) {
    const cust = await this.prisma.customer.findFirst({
      where: { id: customerId, organizationId: user.organizationId },
    });
    if (!cust) throw new NotFoundException('Customer not found');

    let resolvedName = body.fullName?.trim() || null;
    let resolvedPhone = body.phone ? normalizeIndianPhone(body.phone) : null;
    const resolvedRelatedId: string | null = body.relatedCustomerId || null;

    if (resolvedRelatedId) {
      if (resolvedRelatedId === customerId) {
        throw new BadRequestException('Cannot link a customer as their own family member');
      }
      const linked = await this.prisma.customer.findFirst({
        where: { id: resolvedRelatedId, organizationId: user.organizationId },
        include: { contacts: { where: { isPrimary: true }, take: 1 } },
      });
      if (!linked) throw new NotFoundException('Selected existing customer not found');
      resolvedName = resolvedName || linked.fullName;
      resolvedPhone = resolvedPhone || linked.contacts[0]?.phoneNormalized || null;
    }

    if (!resolvedName) {
      throw new BadRequestException('Family member name or linked existing customer is required');
    }

    const created = await this.prisma.customerRelatedPerson.create({
      data: {
        customerId,
        relatedCustomerId: resolvedRelatedId,
        relationship: (body.relationship || 'FAMILY').trim().toUpperCase(),
        fullName: resolvedName,
        phone: resolvedPhone,
        dobMasked: body.dob ? maskDob(body.dob) : null,
        dobEncrypted: body.dob ? (this.encryption.encrypt(body.dob) as any) : undefined,
        notifyOnRenewals: body.notifyOnRenewals ?? true,
        notifyOnCalls: body.notifyOnCalls ?? true,
        notes: body.notes?.trim() || null,
      },
      include: {
        relatedCustomer: {
          select: { id: true, customerCode: true, fullName: true },
        },
      },
    });

    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'CUSTOMER_FAMILY_ADD',
      entityType: 'CustomerRelatedPerson',
      entityId: created.id,
      newValues: { customerId, relationship: created.relationship, relatedCustomerId: resolvedRelatedId },
      correlationId,
    });
    return created;
  }

  async updateFamilyMember(
    user: AuthUser,
    customerId: string,
    memberId: string,
    body: { notifyOnRenewals?: boolean; notifyOnCalls?: boolean; relationship?: string; notes?: string },
  ) {
    const existing = await this.prisma.customerRelatedPerson.findFirst({
      where: { id: memberId, customerId, customer: { organizationId: user.organizationId } },
    });
    if (!existing) throw new NotFoundException('Family member record not found');
    return this.prisma.customerRelatedPerson.update({
      where: { id: memberId },
      data: {
        notifyOnRenewals: body.notifyOnRenewals ?? existing.notifyOnRenewals,
        notifyOnCalls: body.notifyOnCalls ?? existing.notifyOnCalls,
        relationship: body.relationship ? body.relationship.trim().toUpperCase() : existing.relationship,
        notes: body.notes !== undefined ? body.notes : existing.notes,
      },
    });
  }

  async removeFamilyMember(user: AuthUser, customerId: string, memberId: string) {
    const existing = await this.prisma.customerRelatedPerson.findFirst({
      where: { id: memberId, customerId, customer: { organizationId: user.organizationId } },
    });
    if (!existing) throw new NotFoundException('Family member record not found');
    await this.prisma.customerRelatedPerson.delete({ where: { id: memberId } });
    return { deleted: true };
  }

  async shareFamilyUpdate(
    user: AuthUser,
    customerId: string,
    memberId: string,
    body: { updateType: 'RENEWAL_NOTIFICATION' | 'CALL_LOG'; summary: string; outcome?: string },
    correlationId?: string,
  ) {
    const member = await this.prisma.customerRelatedPerson.findFirst({
      where: { id: memberId, customerId, customer: { organizationId: user.organizationId } },
      include: { customer: true },
    });
    if (!member) throw new NotFoundException('Family member record not found');
    const targetPhone = member.phone || 'N/A';

    if (body.updateType === 'CALL_LOG') {
      const call = await this.prisma.callLog.create({
        data: {
          customerId,
          actorUserId: user.userId,
          phoneDialed: targetPhone,
          outcome: body.outcome || 'ANSWERED',
          notes: `[Family: ${member.fullName} (${member.relationship})] ${body.summary}`,
        },
      });
      await this.audit.log({
        organizationId: user.organizationId,
        actorUserId: user.userId,
        action: 'FAMILY_CALL_LOG',
        entityType: 'CallLog',
        entityId: call.id,
        correlationId,
      });
      return { kind: 'CALL_LOG', record: call };
    }

    const comm = await this.prisma.communicationLog.create({
      data: {
        customerId,
        channel: 'INTERNAL_TASK',
        recipient: `${member.fullName} (${targetPhone})`,
        subject: `Family Renewal Update — ${member.relationship}`,
        bodyRendered: body.summary,
        status: 'RECORDED_MANUAL',
        sentById: user.userId,
      },
    });
    await this.audit.log({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      action: 'FAMILY_RENEWAL_SHARE',
      entityType: 'CommunicationLog',
      entityId: comm.id,
      correlationId,
    });
    return { kind: 'RENEWAL_NOTIFICATION', record: comm };
  }

  async checkDuplicate(user: AuthUser, phone?: string, pan?: string) {
    let phoneMatch: { id: string; customerCode: string; fullName: string } | null = null;
    let panMatch: { id: string; customerCode: string; fullName: string } | null = null;

    if (phone && phone.replace(/\D/g, '').length >= 10) {
      const phoneNorm = normalizeIndianPhone(phone);
      const contact = await this.prisma.customerContact.findFirst({
        where: {
          phoneNormalized: phoneNorm,
          customer: {
            organizationId: user.organizationId,
            mergedIntoId: null,
            status: { not: 'ARCHIVED' },
          },
        },
        include: { customer: { select: { id: true, customerCode: true, fullName: true } } },
      });
      if (contact) phoneMatch = contact.customer;
    }

    if (pan && /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(pan.trim().toUpperCase())) {
      const panHash = sha256Text(pan.trim().toUpperCase());
      const cust = await this.prisma.customer.findFirst({
        where: { organizationId: user.organizationId, panHash, mergedIntoId: null },
        select: { id: true, customerCode: true, fullName: true },
      });
      if (cust) panMatch = cust;
    }

    return { phoneMatch, panMatch };
  }
}

@Controller()
export class CustomersController {
  constructor(private readonly customersService: CustomersService) {}

  @RequirePermissions(Permissions.CUSTOMERS_READ)
  @Get('customers')
  async list(@CurrentUser() user: AuthUser, @Query() query: Record<string, string>) {
    const result = await this.customersService.list(user, query);
    return { success: true, data: result.items, meta: result.meta };
  }

  @RequirePermissions(Permissions.CUSTOMERS_READ)
  @Get('customers/check-duplicate')
  async checkDuplicate(
    @CurrentUser() user: AuthUser,
    @Query('phone') phone?: string,
    @Query('pan') pan?: string,
  ) {
    const data = await this.customersService.checkDuplicate(user, phone, pan);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.CUSTOMERS_READ)
  @Get('customers/:id')
  async get360(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const data = await this.customersService.getCustomer360(user, id);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.CUSTOMERS_CREATE)
  @Post('customers')
  async create(@CurrentUser() user: AuthUser, @Body() body: unknown, @Req() req: any) {
    const parsed = parseWithZod(createCustomerSchema, body);
    const data = await this.customersService.create(user, parsed, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.CUSTOMERS_UPDATE)
  @Patch('customers/:id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    const data = await this.customersService.update(user, id, body, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.CUSTOMERS_PII_UNMASK)
  @Post('customers/:id/unmask-pii')
  async unmaskPii(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { password?: string },
    @Req() req: any,
  ) {
    const data = await this.customersService.unmaskPii(
      user,
      id,
      body?.password || '',
      req.correlationId,
      req.ip,
    );
    return { success: true, data };
  }

  @RequirePermissions(Permissions.CUSTOMERS_UPDATE)
  @Post('customers/:id/assets')
  async addAsset(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    const data = await this.customersService.addAsset(user, id, body, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.CUSTOMERS_READ)
  @Get('assets')
  async listAssets(@CurrentUser() user: AuthUser, @Query('search') search?: string) {
    const data = await this.customersService.listAssets(user, search);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.CUSTOMERS_MERGE)
  @Post('customers/merge')
  async merge(
    @CurrentUser() user: AuthUser,
    @Body() body: { sourceCustomerId: string; targetCustomerId: string; reason: string },
    @Req() req: any,
  ) {
    const data = await this.customersService.mergeCustomers(
      user,
      body.sourceCustomerId,
      body.targetCustomerId,
      body.reason || 'Controlled merge',
      req.correlationId,
    );
    return { success: true, data };
  }

  @RequirePermissions(Permissions.CUSTOMERS_UPDATE)
  @Post('customers/:id/family-members')
  async addFamilyMember(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    const data = await this.customersService.addFamilyMember(user, id, body, req.correlationId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.CUSTOMERS_UPDATE)
  @Patch('customers/:id/family-members/:memberId')
  async updateFamilyMember(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('memberId') memberId: string,
    @Body() body: any,
  ) {
    const data = await this.customersService.updateFamilyMember(user, id, memberId, body);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.CUSTOMERS_UPDATE)
  @Delete('customers/:id/family-members/:memberId')
  async removeFamilyMember(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('memberId') memberId: string,
  ) {
    const data = await this.customersService.removeFamilyMember(user, id, memberId);
    return { success: true, data };
  }

  @RequirePermissions(Permissions.CUSTOMERS_UPDATE)
  @Post('customers/:id/family-members/:memberId/share-update')
  async shareFamilyUpdate(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('memberId') memberId: string,
    @Body() body: { updateType: 'RENEWAL_NOTIFICATION' | 'CALL_LOG'; summary: string; outcome?: string },
    @Req() req: any,
  ) {
    const data = await this.customersService.shareFamilyUpdate(
      user,
      id,
      memberId,
      body,
      req.correlationId,
    );
    return { success: true, data };
  }
}

@Module({
  controllers: [CustomersController],
  providers: [CustomersService],
  exports: [CustomersService],
})
export class CustomersModule {}
