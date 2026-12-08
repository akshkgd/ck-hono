import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import 'dotenv/config';
import { eq, inArray } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import app from '../../app.js';
import { db } from '../../db/index.js';
import { batches, users, batchEnrollments } from '../../db/schema.js';
import { createRazorpayOrderSchema } from './razorpay.validation.js';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

describe('Checkout stores UTM attribution', () => {
  const runId = `${Date.now()}-${uuidv4().slice(0, 8)}`;
  const guestEmails: string[] = [];
  let batchId = '';
  let orderCount = 0;

  const createOrder = async (email: string, extra: Record<string, unknown> = {}, query = '') => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ id: `order_utm_${runId}_${orderCount++}`, amount: 100000, currency: 'INR' }),
    });
    const res = await app.request(`/v1/payments/razorpay/create-order${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentType: 'enrollment', batchId, email, phone: '9999999999', ...extra }),
    });
    const body: any = await res.json();
    return { res, body };
  };

  const newGuest = () => {
    const email = `utm_${runId}_${guestEmails.length}@example.com`;
    guestEmails.push(email);
    return email;
  };

  const savedEnrollment = async (id: string) => {
    const [row] = await db.select().from(batchEnrollments).where(eq(batchEnrollments.id, id));
    return row;
  };

  const utmOf = (row: { utmSource: string | null; utmMedium: string | null; utmCampaign: string | null }) =>
    ({ utmSource: row.utmSource, utmMedium: row.utmMedium, utmCampaign: row.utmCampaign });

  beforeAll(async () => {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_mockKeyId';
    process.env.RAZORPAY_KEY_SECRET = 'mockKeySecret';

    const [batch] = await db.insert(batches).values({
      name: `UTM Checkout Batch ${runId}`,
      price: 1000,
      type: 'cohort',
      status: 'active',
      startDate: '2026-07-18',
      endDate: '2027-07-18',
    }).returning();
    batchId = batch.id;
  });

  beforeEach(() => {
    mockFetch.mockReset();
  });

  afterAll(async () => {
    // Enrollments are removed by cascade
    if (batchId) await db.delete(batches).where(eq(batches.id, batchId));
    if (guestEmails.length) await db.delete(users).where(inArray(users.email, guestEmails));
  });

  it('saves UTM values on the new enrollment', async () => {
    const { res, body } = await createOrder(newGuest(), {
      utmSource: 'youtube', utmMedium: 'video', utmCampaign: 'launch-week',
    });

    expect(res.status).toBe(201);
    expect(utmOf(await savedEnrollment(body.data.enrollmentId))).toStrictEqual({
      utmSource: 'youtube', utmMedium: 'video', utmCampaign: 'launch-week',
    });
  });

  it('accepts utm_* names, including in the query string', async () => {
    const { body } = await createOrder(newGuest(), { utm_source: 'newsletter' }, '?utm_medium=email&utm_campaign=nov');

    expect(utmOf(await savedEnrollment(body.data.enrollmentId))).toStrictEqual({
      utmSource: 'newsletter', utmMedium: 'email', utmCampaign: 'nov',
    });
  });

  it('prefers camelCase over utm_* when both are sent', async () => {
    const { body } = await createOrder(newGuest(), { utmSource: 'a', utm_source: 'b' });

    expect((await savedEnrollment(body.data.enrollmentId)).utmSource).toBe('a');
  });

  it('leaves the columns empty when no UTM is sent', async () => {
    const { res, body } = await createOrder(newGuest());

    expect(res.status).toBe(201);
    expect(utmOf(await savedEnrollment(body.data.enrollmentId))).toStrictEqual({
      utmSource: null, utmMedium: null, utmCampaign: null,
    });
  });

  it('keeps the first touch and only fills columns that are still empty', async () => {
    const email = newGuest();
    const first = await createOrder(email, { utmSource: 'youtube' });
    const second = await createOrder(email, { utmSource: 'twitter', utmMedium: 'social', utmCampaign: 'retarget' });

    expect(second.body.data.enrollmentId).toBe(first.body.data.enrollmentId);
    expect(utmOf(await savedEnrollment(first.body.data.enrollmentId))).toStrictEqual({
      utmSource: 'youtube', utmMedium: 'social', utmCampaign: 'retarget',
    });
  });

  it('trims values, cuts them to the column limits and ignores blanks and non-text', async () => {
    const { res, body } = await createOrder(newGuest(), {
      utmSource: `  ${'s'.repeat(150)}  `, utmMedium: '   ', utmCampaign: 'c'.repeat(300),
    });

    expect(res.status).toBe(201);
    expect(utmOf(await savedEnrollment(body.data.enrollmentId))).toStrictEqual({
      utmSource: 's'.repeat(100), utmMedium: null, utmCampaign: 'c'.repeat(150),
    });

    const { res: res2, body: body2 } = await createOrder(newGuest(), { utmSource: 42, utmMedium: ['x'], utmCampaign: { a: 1 } });
    expect(res2.status).toBe(201);
    expect(utmOf(await savedEnrollment(body2.data.enrollmentId))).toStrictEqual({
      utmSource: null, utmMedium: null, utmCampaign: null,
    });
  });

  it('does not change attribution when paying a balance', async () => {
    const email = newGuest();
    const first = await createOrder(email, { utmSource: 'youtube' });
    const enrollmentId = first.body.data.enrollmentId;

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ id: `order_utm_${runId}_${orderCount++}`, amount: 100000, currency: 'INR' }),
    });
    const res = await app.request('/v1/payments/razorpay/create-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentType: 'pending_payment', enrollmentId, email, phone: '9999999999', utmSource: 'twitter', utmMedium: 'social' }),
    });

    expect(res.status).toBe(201);
    expect(utmOf(await savedEnrollment(enrollmentId))).toStrictEqual({
      utmSource: 'youtube', utmMedium: null, utmCampaign: null,
    });
  });
});

describe('createRazorpayOrderSchema UTM fields', () => {
  const base = { paymentType: 'enrollment', batchId: 'b1' };

  it('has no UTM values when none are sent', () => {
    expect(createRazorpayOrderSchema.parse(base)).toEqual(base);
  });

  it('exposes only the camelCase names', () => {
    const parsed = createRazorpayOrderSchema.parse({ ...base, utm_source: 'x' });

    expect(parsed).toEqual({ ...base, utmSource: 'x' });
    expect(parsed).not.toHaveProperty('utm_source');
  });
});

describe('create-order source validation', () => {
  it('accepts and trims source, drops blanks', () => {
    const base = { paymentType: 'enrollment', batchId: 'b1' };
    expect(createRazorpayOrderSchema.parse({ ...base, source: '  ashishshukla.dev ' }).source).toBe('ashishshukla.dev');
    expect(createRazorpayOrderSchema.parse({ ...base, source: '   ' }).source).toBeUndefined();
  });
});
