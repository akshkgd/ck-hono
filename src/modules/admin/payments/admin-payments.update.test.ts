import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import 'dotenv/config';
import { eq, inArray } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import app from '../../../app.js';
import { db } from '../../../db/index.js';
import { users, batches, batchEnrollments, batchEnrollmentPayments, session as sessionSchema } from '../../../db/schema.js';
import { createPaymentSchema, updatePaymentSchema } from '../../payments/payment.validation.js';

describe('Payment validation defaults', () => {
  it('adds no values to an update', () => {
    expect(updatePaymentSchema.parse({})).toStrictEqual({});
    expect(updatePaymentSchema.parse({ amount: 50 })).toStrictEqual({ amount: 50 });
  });

  it('still fills the create defaults', () => {
    const required = { batchEnrollmentId: uuidv4(), amount: 500 };

    expect(createPaymentSchema.parse(required)).toStrictEqual({
      ...required,
      purpose: 'enrollment',
      isGstApplicable: true,
      metadata: {},
    });
  });
});

describe('PUT /v1/admin/enrollment-payments/:id - partial updates', () => {
  const runId = `${Date.now()}-${uuidv4().slice(0, 8)}`;
  const userIds: string[] = [];
  let adminToken = '';
  let batchId = '';
  let enrollmentId = '';
  let otherEnrollmentId = '';
  let refundId = '';

  // A refund row: every defaulted field differs from the create default, so a reset is visible
  const stored = {
    amount: 200,
    paidAt: new Date('2026-07-15T10:00:00.000Z'),
    paymentMethod: 'upi',
    transactionId: `tx_refund_${runId}`,
    invoiceId: `inv_refund_${runId}`,
    purpose: 'refund',
    isGstApplicable: false,
    remarks: 'Partial refund',
    metadata: { gatewayRefundId: 'rfnd_test_123' },
  };

  const createUser = async (role: 'admin' | 'student') => {
    const [user] = await db.insert(users).values({
      email: `${role}_pay_upd_${runId}@example.com`,
      name: `Payment Update ${role}`,
      role,
      status: 'active',
    }).returning();
    userIds.push(user.id);
    return user.id;
  };

  const update = (fields: Record<string, unknown>) =>
    app.request(`/v1/admin/enrollment-payments/${refundId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
      body: JSON.stringify(fields),
    });

  const savedPayment = async () => {
    const [row] = await db.select().from(batchEnrollmentPayments).where(eq(batchEnrollmentPayments.id, refundId));
    const { updatedAt, ...rest } = row;
    return rest;
  };

  const savedEnrollment = async (id: string) => {
    const [row] = await db.select().from(batchEnrollments).where(eq(batchEnrollments.id, id));
    return row;
  };

  beforeAll(async () => {
    const adminId = await createUser('admin');
    adminToken = uuidv4();
    await db.insert(sessionSchema).values({
      id: uuidv4(),
      userId: adminId,
      token: adminToken,
      expiresAt: new Date(Date.now() + 86400 * 1000),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const [batch] = await db.insert(batches).values({
      name: `Payment Update Batch ${runId}`,
      price: 1000,
      type: 'cohort',
      status: 'private',
      startDate: '2026-07-01',
      endDate: '2026-10-01',
    }).returning();
    batchId = batch.id;
  });

  beforeEach(async () => {
    // Payments are removed by cascade
    await db.delete(batchEnrollments).where(eq(batchEnrollments.batchId, batchId));
    const studentId = userIds[1] ?? await createUser('student');

    const enrollments = await db.insert(batchEnrollments)
      .values([
        { userId: studentId, batchId, amountPayable: 1000, amountPaid: 800, paymentStatus: 'created' },
        { userId: studentId, batchId, amountPayable: 1000, amountPaid: 0, paymentStatus: 'created' },
      ])
      .returning();
    [enrollmentId, otherEnrollmentId] = enrollments.map((e) => e.id);

    await db.insert(batchEnrollmentPayments).values({
      batchEnrollmentId: enrollmentId,
      amount: 1000,
      paidAt: new Date('2026-07-01T10:00:00.000Z'),
      purpose: 'enrollment',
    });
    const [refund] = await db.insert(batchEnrollmentPayments)
      .values({ batchEnrollmentId: enrollmentId, ...stored })
      .returning();
    refundId = refund.id;
  });

  afterAll(async () => {
    // Enrollments and payments are removed by cascade
    if (batchId) await db.delete(batches).where(eq(batches.id, batchId));
    if (userIds.length) await db.delete(users).where(inArray(users.id, userIds));
  });

  it.each([
    { amount: 300 },
    { paidAt: '2026-08-01T12:00:00.000Z' },
    { paymentMethod: 'cash' },
    { transactionId: `tx_changed_${runId}` },
    { invoiceId: `inv_changed_${runId}` },
    { purpose: 'upgrade' },
    { isGstApplicable: true },
    { remarks: 'Corrected remark' },
    { metadata: { note: 'replaced' } },
  ])('changes only the submitted field: %o', async (fields) => {
    const before = await savedPayment();

    const res = await update(fields);

    expect(res.status).toBe(200);
    const expected: Record<string, unknown> = { ...fields };
    if (typeof expected.paidAt === 'string') expected.paidAt = new Date(expected.paidAt);
    expect(await savedPayment()).toStrictEqual({ ...before, ...expected });
  });

  it('keeps the row and the enrollment totals on an empty update', async () => {
    const before = await savedPayment();

    const res = await update({});

    expect(res.status).toBe(200);
    expect(await savedPayment()).toStrictEqual(before);
    expect(await savedEnrollment(enrollmentId)).toMatchObject({ amountPaid: 800, paymentStatus: 'created' });
  });

  it('keeps a refund subtracted from the enrollment when its remarks are edited', async () => {
    const res = await update({ remarks: 'Corrected remark' });

    expect(res.status).toBe(200);
    expect(await savedEnrollment(enrollmentId)).toMatchObject({ amountPaid: 800, paymentStatus: 'created' });
  });

  it('moves a payment to another enrollment and recalculates both', async () => {
    const before = await savedPayment();

    const res = await update({ batchEnrollmentId: otherEnrollmentId });

    expect(res.status).toBe(200);
    expect(await savedPayment()).toStrictEqual({ ...before, batchEnrollmentId: otherEnrollmentId });
    expect(await savedEnrollment(enrollmentId)).toMatchObject({ amountPaid: 1000, paymentStatus: 'created' });
    expect(await savedEnrollment(otherEnrollmentId)).toMatchObject({ amountPaid: -200, paymentStatus: 'created' });
  });
});
