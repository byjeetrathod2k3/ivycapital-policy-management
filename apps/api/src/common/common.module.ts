import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit.service.js';
import { CacheService } from './cache.service.js';
import { EncryptionService } from './encryption.service.js';

@Global()
@Module({
  providers: [AuditService, CacheService, EncryptionService],
  exports: [AuditService, CacheService, EncryptionService],
})
export class CommonModule {}
