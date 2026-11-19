import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  generateTotp,
  hashOtp,
  hashPassword,
  hmacSha256Hex,
  randomOtp,
  verifyPassword,
  verifyTotp,
} from './crypto';

describe('passwords', () => {
  it('hashes with argon2id and verifies without leaking the password', async () => {
    const hash = await hashPassword('SampleAdmin!2026');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(hash).not.toContain('SampleAdmin');
    expect(await verifyPassword('SampleAdmin!2026', hash)).toBe(true);
    expect(await verifyPassword('wrong-password', hash)).toBe(false);
  });
});

describe('OTP', () => {
  it('produces six digits and a stable phone-bound hash', () => {
    const code = randomOtp();
    expect(code).toMatch(/^\d{6}$/);
    expect(hashOtp('+966500000001', '123456', 'secret')).toBe(
      hashOtp('+966500000001', '123456', 'secret'),
    );
    expect(hashOtp('+966500000001', '123456', 'secret')).not.toBe(
      hashOtp('+966500000002', '123456', 'secret'),
    );
  });
});

describe('TOTP (RFC 6238)', () => {
  it('matches the published SHA-1 test vector truncated to six digits', () => {
    // RFC 6238 secret "12345678901234567890" in base32; at 59s the 8-digit value is 94287082.
    expect(base32Decode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ').toString()).toBe(
      '12345678901234567890',
    );
    expect(generateTotp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59_000)).toBe('287082');
  });

  it('accepts the current step and rejects a wrong code', () => {
    const now = Date.UTC(2026, 10, 18, 9, 0, 0);
    const code = generateTotp('JBSWY3DPEHPK3PXP', now);
    expect(verifyTotp('JBSWY3DPEHPK3PXP', code, now)).toBe(true);
    expect(verifyTotp('JBSWY3DPEHPK3PXP', '000000', now)).toBe(false);
  });
});

describe('webhook signatures', () => {
  it('produces a deterministic HMAC', () => {
    expect(hmacSha256Hex('secret', 'payload')).toBe(hmacSha256Hex('secret', 'payload'));
  });
});
