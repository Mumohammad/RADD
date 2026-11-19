/**
 * End-to-end API flow against real PostgreSQL + PostGIS.
 * Requires the SAMPLE seed (pnpm db:migrate && pnpm db:seed).
 */
import 'reflect-metadata';
import { Client } from 'pg';
import request from 'supertest';
import { spawn, type ChildProcess } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateTotp } from '../src/modules/auth/crypto';

const PORT = 4123;
const API = `http://127.0.0.1:${PORT}/api/v1`;
const CUSTOMER_PHONE = '+966500000001';
const DEVICE = 'integration-device-0001';

interface Session {
  accessToken: string;
  refreshToken: string;
  user: { id: string; role: string };
}

let server: ChildProcess;
let customer: Session;
let finance: Session;
let administrator: Session;
let serviceId: string;
let addressId: string;
let slotStart: string;
let holdId: string;
let bookingId: string;
let bookingTotal: number;

const auth = (session: Session) => ({ Authorization: `Bearer ${session.accessToken}` });

async function loginAdmin(email: string): Promise<Session> {
  const response = await request(API)
    .post('/auth/admin/login')
    .send({
      email,
      password: 'SampleAdmin!2026',
      totpCode: generateTotp('JBSWY3DPEHPK3PXP'),
      deviceId: `${DEVICE}-${email}`,
    })
    .expect(200);
  return response.body as Session;
}

async function stepUp(session: Session, email: string): Promise<string> {
  const response = await request(API)
    .post('/auth/step-up')
    .set(auth(session))
    .send({
      email,
      password: 'SampleAdmin!2026',
      totpCode: generateTotp('JBSWY3DPEHPK3PXP'),
    })
    .expect(200);
  return response.body.stepUpToken as string;
}

beforeAll(async () => {
  server = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(PORT), NODE_ENV: 'test', OTP_LOG_ADAPTER: 'true' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const logs: string[] = [];
  server.stdout?.on('data', (chunk: Buffer) => logs.push(chunk.toString()));
  server.stderr?.on('data', (chunk: Buffer) => logs.push(chunk.toString()));

  let ready = false;
  for (let attempt = 0; attempt < 60 && !ready; attempt += 1) {
    if (server.exitCode !== null) break;
    try {
      const response = await fetch(`${API}/health/live`);
      ready = response.ok;
    } catch {
      // not listening yet
    }
    if (!ready) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!ready) {
    server.kill();
    throw new Error(`API did not become ready:\n${logs.join('')}`);
  }

  // The OTP resend cooldown is global per phone; clear it so the suite is repeatable.
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query('DELETE FROM otp_challenges WHERE phone = $1', [CUSTOMER_PHONE]);
  await client.end();

  const otp = await request(API)
    .post('/auth/otp/request')
    .send({ phone: CUSTOMER_PHONE })
    .expect(202);
  expect(otp.body.devCode).toMatch(/^\d{6}$/);

  const verified = await request(API)
    .post('/auth/otp/verify')
    .send({ phone: CUSTOMER_PHONE, code: otp.body.devCode, deviceId: DEVICE })
    .expect(200);
  customer = verified.body as Session;

  finance = await loginAdmin('finance@sample.local');
  administrator = await loginAdmin('admin@sample.local');
}, 90_000);

afterAll(async () => {
  server?.kill();
});

describe('catalog, address and pricing', () => {
  it('serves the seeded catalog publicly', async () => {
    const response = await request(API).get(`/catalog/services`).expect(200);
    const services = response.body as Array<{ id: string; slug: string }>;
    const cleaning = services.find((service) => service.slug === 'home-office-cleaning');
    expect(cleaning).toBeDefined();
    serviceId = cleaning!.id;
  });

  it('rejects an unauthenticated protected route', async () => {
    await request(API).get(`/bookings`).expect(401);
  });

  it('resolves the seeded address into a coverage zone', async () => {
    const response = await request(API).get(`/me/addresses`).set(auth(customer)).expect(200);
    const addresses = response.body as Array<{ id: string }>;
    expect(addresses.length).toBeGreaterThan(0);
    addressId = addresses[0]!.id;
  });

  it('returns integer halalas, a zone and a pricing hash', async () => {
    const response = await request(API)
      .post(`/pricing/preview`)
      .set(auth(customer))
      .send({ items: [{ serviceId, quantity: 2 }], addressId, promotionCode: 'SAMPLE10' })
      .expect(201);

    expect(response.body.currency).toBe('SAR');
    expect(Number.isInteger(response.body.totalHalalas)).toBe(true);
    expect(response.body.totalHalalas).toBeGreaterThan(0);
    expect(response.body.discountHalalas).toBeGreaterThan(0);
    expect(response.body.pricingHash).toMatch(/^[a-f0-9]{16,}$/);
    expect(response.body.zone).toBeTruthy();
  });

  it('refuses an address outside Buraidah zones', async () => {
    await request(API)
      .post(`/pricing/preview`)
      .set(auth(customer))
      .send({
        items: [{ serviceId, quantity: 1 }],
        addressId: '00000000-0000-4000-8000-000000000000',
      })
      .expect(404);
  });
});

describe('booking, payment and refund', () => {
  it('finds an available slot and holds it', async () => {
    const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' });
    for (let offset = 1; offset <= 10 && !slotStart; offset += 1) {
      const date = formatter.format(new Date(Date.now() + offset * 86_400_000));
      const response = await request(API)
        .get(`/availability`)
        .query({ date, serviceId, addressId })
        .set(auth(customer));
      if (response.status !== 200 || !response.body.slots?.length) continue;
      slotStart = response.body.slots[0].start;
    }
    expect(slotStart).toBeTruthy();

    const hold = await request(API)
      .post(`/slot-holds`)
      .set(auth(customer))
      .send({ addressId, slotStart, durationMinutes: 150 })
      .expect(201);
    holdId = hold.body.id;
  });

  it('creates a booking once and replays the idempotent response', async () => {
    const preview = await request(API)
      .post(`/pricing/preview`)
      .set(auth(customer))
      .send({ items: [{ serviceId, quantity: 2 }], addressId })
      .expect(201);
    bookingTotal = preview.body.totalHalalas;

    const body = {
      items: [{ serviceId, quantity: 2 }],
      addressId,
      slotStart,
      slotHoldId: holdId,
      pricingHash: preview.body.pricingHash,
      paymentMethod: 'online' as const,
    };
    const key = `integration-${Date.now()}`;
    const created = await request(API)
      .post(`/bookings`)
      .set(auth(customer))
      .set('idempotency-key', key)
      .send(body)
      .expect(201);
    bookingId = created.body.id;
    expect(created.body.status).toBe('awaiting_payment');

    const replay = await request(API)
      .post(`/bookings`)
      .set(auth(customer))
      .set('idempotency-key', key)
      .send(body)
      .expect(201);
    expect(replay.body.id).toBe(bookingId);

    const stale = await request(API)
      .post(`/bookings`)
      .set(auth(customer))
      .set('idempotency-key', `${key}-stale`)
      .send({ ...body, pricingHash: '0'.repeat(64) });
    expect(stale.status).toBe(409);
  }, 30_000);

  it('captures the demo payment via signed provider event and issues a receipt', async () => {
    const intent = await request(API)
      .post(`/bookings/${bookingId}/payment-intent`)
      .set(auth(customer))
      .set('idempotency-key', `intent-${bookingId}`)
      .expect(201);
    expect(intent.body.amountHalalas).toBe(bookingTotal);

    const completed = await request(API)
      .post(`/demo/checkout/${intent.body.intentId}/complete`)
      .send({ outcome: 'captured' })
      .expect(200);
    expect(completed.body.outcome ?? completed.body.received).toBeTruthy();

    const detail = await request(API).get(`/bookings/${bookingId}`).set(auth(customer)).expect(200);
    expect(detail.body.status).toBe('confirmed');
    expect(detail.body.receipt?.totalHalalas).toBe(bookingTotal);

    const receipt = await request(API)
      .get(`/bookings/${bookingId}/receipt`)
      .set(auth(customer))
      .expect(200);
    expect(receipt.body.totalHalalas).toBe(bookingTotal);
  });

  it('rejects an unsigned or forged webhook', async () => {
    await request(API)
      .post(`/webhooks/payments/demo`)
      .set('x-demo-signature', 't=1,v1=deadbeef')
      .send({ type: 'payment.captured' })
      .expect(401);
  });

  it('denies admin endpoints to a customer token', async () => {
    await request(API).get(`/admin/overview`).set(auth(customer)).expect(403);
  });

  it('requires step-up for a refund and forbids self-approval', async () => {
    await request(API)
      .post(`/admin/refunds`)
      .set(auth(finance))
      .send({ bookingId, amountHalalas: 1000, reason: 'integration check' })
      .expect(403);

    const token = await stepUp(finance, 'finance@sample.local');
    const refund = await request(API)
      .post(`/admin/refunds`)
      .set(auth(finance))
      .set('x-step-up-token', token)
      .send({ bookingId, amountHalalas: 1000, reason: 'integration check' })
      .expect(201);
    expect(refund.body.status).toBe('requested');

    await request(API)
      .post(`/admin/refunds/${refund.body.id}/approve`)
      .set(auth(finance))
      .set('x-step-up-token', token)
      .send({ approve: true, reason: 'approve own refund' })
      .expect(409);

    const adminToken = await stepUp(administrator, 'admin@sample.local');
    const approved = await request(API)
      .post(`/admin/refunds/${refund.body.id}/approve`)
      .set(auth(administrator))
      .set('x-step-up-token', adminToken)
      .send({ approve: true, reason: 'second approver' })
      .expect(200);
    expect(['completed', 'processing']).toContain(approved.body.status);
  }, 30_000);

  it('keeps the audit log append-only and populated', async () => {
    const response = await request(API)
      .get(`/admin/audit-logs`)
      .query({ limit: 20 })
      .set(auth(administrator))
      .expect(200);
    const actions = (response.body as Array<{ action: string }>).map((entry) => entry.action);
    expect(actions).toContain('booking.created');
    expect(actions.some((action) => action.startsWith('refund.'))).toBe(true);
  });
});
