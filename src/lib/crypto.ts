import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;

export interface EncryptedSecret {
  ciphertext: string;
  iv: string;
  tag: string;
}

function decodeKey(raw: string): Buffer {
  const trimmed = raw.trim();
  let key: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    key = Buffer.from(trimmed, 'hex');
  } else {
    key = Buffer.from(trimmed, 'base64');
  }
  if (key.length !== 32) {
    throw new Error('BOT_TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes (base64 or hex)');
  }
  return key;
}

/**
 * Encrypt a secret with AES-256-GCM using the server-managed key.
 * The key must be supplied by the caller so this module stays testable without env access.
 */
export function encryptSecret(plaintext: string, keyMaterial: string, aad?: string): EncryptedSecret {
  const key = decodeKey(keyMaterial);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  if (aad) cipher.setAAD(Buffer.from(aad, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
  };
}

export function decryptSecret(secret: EncryptedSecret, keyMaterial: string, aad?: string): string {
  const key = decodeKey(keyMaterial);
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(secret.iv, 'base64'));
  if (aad) decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(Buffer.from(secret.tag, 'base64'));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(secret.ciphertext, 'base64')), decipher.final()]);
  return decrypted.toString('utf8');
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Constant-time comparison of two hex digests of equal length. */
export function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  if (!/^[0-9a-fA-F]+$/.test(a) || !/^[0-9a-fA-F]+$/.test(b)) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

/** Generate a random URL-safe secret for Telegram webhook secret_token. */
export function generateWebhookSecret(): string {
  // Telegram allows A-Z, a-z, 0-9, _ and - (max 256 chars).
  return randomBytes(32).toString('base64url');
}

/** Generate an encryption-key-compatible value (base64 of 32 random bytes). */
export function generateEncryptionKey(): string {
  return randomBytes(32).toString('base64');
}

/**
 * Redact token-like secrets from a text before logging or storing errors.
 * Telegram tokens look like "<digits>:<35 chars>".
 */
export function redactSecrets(text: string): string {
  return text
    .replace(/\b\d{5,}:[A-Za-z0-9_-]{30,}\b/g, '[redacted-token]')
    .replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]');
}
