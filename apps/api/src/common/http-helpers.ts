import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { ZodError } from 'zod';

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse();
    const req = ctx.getRequest();
    const correlationId = req.correlationId || req.headers['x-correlation-id'];

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';
    let details: unknown = undefined;

    if (exception instanceof ZodError) {
      status = HttpStatus.BAD_REQUEST;
      const firstMsg = exception.errors[0]?.message;
      message = firstMsg ? `Validation failed: ${firstMsg}` : 'Validation failed';
      details = exception.errors.map((e) => ({
        path: e.path.join('.'),
        message: e.message,
      }));
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const resp = exception.getResponse();
      if (typeof resp === 'string') {
        message = resp;
      } else if (typeof resp === 'object' && resp !== null) {
        const obj = resp as Record<string, unknown>;
        message = (obj.message as string) || exception.message;
        details = obj.details;
      }
    } else if (
      typeof exception === 'object' &&
      exception !== null &&
      'code' in exception &&
      typeof (exception as any).code === 'string' &&
      (exception as any).code.startsWith('P2')
    ) {
      const code = (exception as any).code;
      if (code === 'P2002') {
        status = HttpStatus.CONFLICT;
        const target = Array.isArray((exception as any).meta?.target)
          ? (exception as any).meta.target.join(', ')
          : 'field';
        message = `Duplicate value for unique ${target}`;
      } else if (code === 'P2003') {
        status = HttpStatus.BAD_REQUEST;
        message = 'Invalid relational reference (referenced record does not exist)';
      } else if (code === 'P2023') {
        status = HttpStatus.BAD_REQUEST;
        message = 'Invalid identifier format';
      } else if (code === 'P2025') {
        status = HttpStatus.NOT_FOUND;
        message = 'Requested record not found';
      }
    } else if (exception instanceof Error) {
      if (process.env.NODE_ENV !== 'production') {
        message = exception.message;
      }
      console.error(`[${correlationId}] Unhandled error:`, exception);
    }

    res.status(status).json({
      success: false,
      error: {
        statusCode: status,
        message,
        details,
        correlationId,
      },
    });
  }
}

export function parseWithZod<T>(schema: { parse: (v: unknown) => T }, input: unknown): T {
  try {
    return schema.parse(input);
  } catch (err) {
    if (err instanceof ZodError) {
      throw new BadRequestException({
        message: 'Validation failed',
        details: err.errors.map((e) => ({ path: e.path.join('.'), message: e.message })),
      });
    }
    throw err;
  }
}

export function sanitizeCustomer<T extends Record<string, any> | null | undefined>(
  customer: T,
): T {
  if (!customer || typeof customer !== 'object') return customer;
  const { panEncrypted: _pe, dobSelfEncrypted: _de, panHash: _ph, ...safe } = customer;
  return safe as T;
}
