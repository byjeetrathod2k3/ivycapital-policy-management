import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.module.js';

const SENSITIVE_KEYS = new Set([
  'password',
  'passwordHash',
  'secret',
  'secretEncrypted',
  'panEncrypted',
  'mfaSecretEncrypted',
  'token',
  'refreshToken',
  'accessToken',
]);

function redactObject(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(redactObject);
  if (typeof value === 'object') {
    if (typeof (value as { toJSON?: () => unknown }).toJSON === 'function') {
      return (value as { toJSON: () => unknown }).toJSON();
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEYS.has(k) ? '[REDACTED]' : redactObject(v);
    }
    return out;
  }
  return value;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async log(params: {
    organizationId: string;
    actorUserId?: string | null;
    action: string;
    entityType: string;
    entityId?: string | null;
    previousValues?: unknown;
    newValues?: unknown;
    correlationId?: string;
    outcome?: 'SUCCESS' | 'DENIED' | 'FAILURE';
    ipAddress?: string;
  }) {
    await this.prisma.auditEvent.create({
      data: {
        organizationId: params.organizationId,
        actorUserId: params.actorUserId ?? null,
        action: params.action,
        entityType: params.entityType,
        entityId: params.entityId ?? null,
        previousValues: params.previousValues ? (redactObject(params.previousValues) as any) : undefined,
        newValues: params.newValues ? (redactObject(params.newValues) as any) : undefined,
        correlationId: params.correlationId,
        outcome: params.outcome ?? 'SUCCESS',
        ipAddress: params.ipAddress,
      },
    });
  }
}
