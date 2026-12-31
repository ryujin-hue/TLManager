import { describe, expect, it } from 'vitest';
import {
  decryptSecret,
  encryptSecret,
  generateEncryptionKey,
  generateWebhookSecret,
  redactSecrets,
  safeEqualHex,
  sha256Hex,
  verifySecretHashForTest,
} from './crypto-helpers';

describe('secret encryption', () => {
  it('round-trips a bot token with AAD', () => {
    const key = generateEncryptionKey();
    const secret = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw';
    const encrypted = encryptSecret(secret, key, 'bot-id-1');
    expect(encrypted.ciphertext).not.toContain('AAHdq');
    expect(decryptSecret(encrypted, key, 'bot-id-1')).toBe(secret);
  });

  it('fails with the wrong AAD', () => {
    const key = generateEncryptionKey();
    const encrypted = encryptSecret('secret-value', key, 'bot-1');
    expect(() => decryptSecret(encrypted, key, 'bot-2')).toThrow();
  });

  it('fails with the wrong key', () => {
    const encrypted = encryptSecret('secret-value', generateEncryptionKey(), 'bot-1');
    expect(() => decryptSecret(encrypted, generateEncryptionKey(), 'bot-1')).toThrow();
  });

  it('rejects keys that are not 32 bytes', () => {
    expect(() => encryptSecret('x', 'c2hvcnQ=')).toThrow(/32 bytes/);
  });

  it('uses a fresh IV for every encryption', () => {
    const key = generateEncryptionKey();
    const a = encryptSecret('same', key);
    const b = encryptSecret('same', key);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });
});

describe('hashes and comparisons', () => {
  it('compares digests in constant time safely', () => {
    const hash = sha256Hex('webhook-secret');
    expect(safeEqualHex(hash, sha256Hex('webhook-secret'))).toBe(true);
    expect(safeEqualHex(hash, sha256Hex('webhook-secreT'))).toBe(false);
    expect(safeEqualHex(hash, 'abc')).toBe(false);
  });

  it('verifies stored webhook secret hashes', () => {
    const secret = generateWebhookSecret();
    const stored = sha256Hex(secret);
    expect(verifySecretHashForTest(secret, stored)).toBe(true);
    expect(verifySecretHashForTest('wrong', stored)).toBe(false);
  });

  it('generates webhook secrets valid for Telegram', () => {
    const secret = generateWebhookSecret();
    expect(secret).toMatch(/^[A-Za-z0-9_-]{20,256}$/);
  });
});

describe('redaction', () => {
  it('removes bot tokens from logs', () => {
    const text = 'Failed https://api.telegram.org/bot123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw/getMe token 987654321:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghi';
    const redacted = redactSecrets(text);
    expect(redacted).not.toContain('AAHdq');
    expect(redacted).not.toContain('ABCDEFGHIJ');
    expect(redacted).toContain('[redacted');
  });
});
