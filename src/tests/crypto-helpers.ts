export {
  decryptSecret,
  encryptSecret,
  generateEncryptionKey,
  generateWebhookSecret,
  redactSecrets,
  safeEqualHex,
  sha256Hex,
} from '@/lib/crypto';

import { sha256Hex, safeEqualHex } from '@/lib/crypto';

export function verifySecretHashForTest(secret: string, storedHash: string): boolean {
  return safeEqualHex(sha256Hex(secret), storedHash);
}
