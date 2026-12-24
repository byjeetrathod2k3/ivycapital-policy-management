import { Injectable, InternalServerErrorException } from '@nestjs/common';
import {
  decryptSensitiveValue,
  encryptSensitiveValue,
  EncryptedPayload,
} from '@ivy/utilities';

@Injectable()
export class EncryptionService {
  private getKeyForVersion(version: string): string {
    const envName = `ENCRYPTION_MASTER_KEY_${version.toUpperCase()}`;
    const key = process.env[envName] || process.env.ENCRYPTION_MASTER_KEY_V1;
    if (!key || !/^[0-9a-fA-F]{64}$/.test(key.trim())) {
      throw new InternalServerErrorException(
        'Encryption master key is not properly configured in environment',
      );
    }
    return key.trim();
  }

  getActiveKeyVersion(): string {
    return process.env.ENCRYPTION_ACTIVE_KEY_VERSION || 'v1';
  }

  encrypt(plaintext: string): EncryptedPayload {
    const version = this.getActiveKeyVersion();
    return encryptSensitiveValue(plaintext, this.getKeyForVersion(version), version);
  }

  decrypt(payload: unknown): string {
    if (!payload || typeof payload !== 'object') {
      throw new InternalServerErrorException('Invalid encrypted payload');
    }
    const p = payload as EncryptedPayload;
    return decryptSensitiveValue(p, this.getKeyForVersion(p.keyVersion || 'v1'));
  }
}
