import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import 'dotenv/config';
import { eq, inArray } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import app from '../../../app.js';
import { db } from '../../../db/index.js';
import { users, batches, batchEnrollments, batchEnrollmentPayments, session as sessionSchema } from '../../../db/schema.js';
import { queueEnrollmentEmail, queuePaymentSuccessEmail } from '../../../queues/index.js';

// Capture notification emails instead of pushing real jobs to Redis
vi.mock('../../../queues/index.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../queues/index.js')>()),
  queueEnrollmentEmail: vi.fn(),
  queuePaymentSuccessEmail: vi.fn(),
}));

describe('POST /v1/admin/enrollments - submitted statuses', () => {
  const runId = `${Date.now()}-${uuidv4().slice(0, 8)}`;
  const userIds: string[] = [];
  const batchIds: string[] = [];
  let adminToken = '';

  const createUserWithSession = async (role: 'admin' | 'student') => {
    const [user] = await db.insert(users).values({
      email: `${role}_enr_${runId}_${userIds.length}@example.com`,
      name: `Enrollment Create ${role}`,
      role,
      status: 'active',
    }).returning();
    userIds.push(user.id);

    const token = uuidv4();
    await db.insert(sessionSchema).values({
      id: uuidv4(),
      userId: user.id,
      token,
      expiresAt: new Date(Date.now() + 86400 * 1000),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return { id: user.id, token };
  };

  // Each case gets its own learner and batch so access checks are unambiguous
  const enroll = async (fields: Record<string, unknown>) => {
    const student = await createUserWithSession('student');
    const [batch] = await db.insert(batches).values({
      name: `Enrollment Create Batch ${runId} ${batchIds.length}`,
      price: 1000,
      type: 'cohort',
      status: 'private',
      startDate: '2026-07-01',
      endDate: '2026-10-01',
    }).returning();
    batchIds.push(batch.id);

    const res = await app.request('/v1/admin/enrollments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
      body: JSON.stringify({ userId: student.id, batchId: batch.id, ...fields }),
    });
    const body: any = await res.json();
    return { res, body, student, batchId: batch.id };
  };

  const savedEnrollment = async (id: string) => {
    const [row] = await db.select().from(batchEnrollments).where(eq(batchEnrollments.id, id));
    return row;
  };

  const savedPayments = (id: string) =>
    db.select().from(batchEnrollmentPayments).where(eq(batchEnrollmentPayments.batchEnrollmentId, id));

  const courseAccess = (batchId: string, token: string) =>
    app.request(`/v1/student/courses/${batchId}`, { headers: { 'Authorization': `Bearer ${token}` } });

  beforeAll(async () => {
    adminToken = (await createUserWithSession('admin')).token;
  });

  beforeEach(() => {
    vi.mocked(queueEnrollmentEmail).mockClear();
    vi.mocked(queuePaymentSuccessEmail).mockClear();
  });

  afterAll(async () => {
    // Enrollments and payments are removed by cascade
    if (batchIds.length) await db.delete(batches).where(inArray(batches.id, batchIds));
    if (userIds.length) await db.delete(users).where(inArray(users.id, userIds));
  });

  describe('Active + Captured', () => {
    it('persists both on a fully paid enrollment and grants access', async () => {
      const { res, body, student, batchId } = await enroll({
        enrollmentType: 'oneTime', amountPayable: 1000, amountPaid: 1000, paymentStatus: 'captured', status: 1,
      });

      expect(res.status).toBe(201);
      expect(body.data).toMatchObject({ status: 1, paymentStatus: 'captured', amountPaid: 1000 });
      expect(await savedEnrollment(body.data.id)).toMatchObject({ status: 1, paymentStatus: 'captured', amountPaid: 1000 });
      expect(await savedPayments(body.data.id)).toHaveLength(1);
      expect(queueEnrollmentEmail).toHaveBeenCalledTimes(1);
      expect(queuePaymentSuccessEmail).toHaveBeenCalledTimes(1);
      expect((await courseAccess(batchId, student.token)).status).toBe(200);
    });

    it('keeps captured when the amount paid is below the amount payable', async () => {
      const { res, body, student, batchId } = await enroll({
        amountPayable: 1000, amountPaid: 400, paymentStatus: 'captured', status: 1,
      });

      expect(res.status).toBe(201);
      expect(body.data).toMatchObject({ status: 1, paymentStatus: 'captured', amountPaid: 400 });
      const saved = await savedEnrollment(body.data.id);
      expect(saved).toMatchObject({ status: 1, paymentStatus: 'captured', amountPaid: 400 });

      const payments = await savedPayments(body.data.id);
      expect(payments).toHaveLength(1);
      expect(payments[0].amount).toBe(400);
      expect(saved.paidAt).toEqual(payments[0].paidAt);
      expect(queuePaymentSuccessEmail).toHaveBeenCalledTimes(1);
      expect((await courseAccess(batchId, student.token)).status).toBe(200);
    });

    it('keeps the submitted paidAt', async () => {
      const { body } = await enroll({
        amountPayable: 1000, amountPaid: 400, paymentStatus: 'captured', status: 1, paidAt: '2026-05-04T10:00:00.000Z',
      });

      expect((await savedEnrollment(body.data.id)).paidAt?.toISOString()).toBe('2026-05-04T10:00:00.000Z');
    });

    it('persists captured on a grant with no money paid, without a payment row or receipt', async () => {
      const { res, body, student, batchId } = await enroll({
        amountPayable: 1000, amountPaid: 0, paymentStatus: 'captured', status: 1,
      });

      expect(res.status).toBe(201);
      expect(await savedEnrollment(body.data.id)).toMatchObject({ status: 1, paymentStatus: 'captured', amountPaid: 0 });
      expect(await savedPayments(body.data.id)).toHaveLength(0);
      expect(queuePaymentSuccessEmail).not.toHaveBeenCalled();
      expect((await courseAccess(batchId, student.token)).status).toBe(200);
    });
  });

  describe('The admin decides the payment status', () => {
    const cases = ['captured', 'created', 'failed', 'refunded'].flatMap((status) =>
      [0, 400, 1000].map((amount) => [status, amount] as const));

    it.each(cases)('saves %s as submitted with %i paid', async (paymentStatus, amountPaid) => {
      const { res, body } = await enroll({ amountPayable: 1000, amountPaid, paymentStatus, status: 1 });

      expect(res.status).toBe(201);
      expect(body.data).toMatchObject({ status: 1, paymentStatus, amountPaid });
      expect(await savedEnrollment(body.data.id)).toMatchObject({ status: 1, paymentStatus, amountPaid });
      const rows = paymentStatus === 'captured' && amountPaid > 0 ? 1 : 0;
      expect(await savedPayments(body.data.id)).toHaveLength(rows);
    });
  });

  describe('Emails follow notifyUser only', () => {
    it.each(['captured', 'created', 'failed', 'refunded'])('sends welcome and receipt for %s', async (paymentStatus) => {
      await enroll({ amountPayable: 1000, amountPaid: 400, paymentStatus });

      expect(queueEnrollmentEmail).toHaveBeenCalledTimes(1);
      expect(queuePaymentSuccessEmail).toHaveBeenCalledTimes(1);
    });

    it('sends only the welcome email when nothing is paid', async () => {
      await enroll({ paymentStatus: 'created' });

      expect(queueEnrollmentEmail).toHaveBeenCalledTimes(1);
      expect(queuePaymentSuccessEmail).not.toHaveBeenCalled();
    });

    it('sends nothing when notifyUser is false', async () => {
      await enroll({ amountPayable: 1000, amountPaid: 1000, paymentStatus: 'captured', notifyUser: false });

      expect(queueEnrollmentEmail).not.toHaveBeenCalled();
      expect(queuePaymentSuccessEmail).not.toHaveBeenCalled();
    });
  });

  describe('Omitted fields', () => {
    it.each([0, 1000])('defaults to inactive and created with %i paid', async (amountPaid) => {
      const { res, body } = await enroll({ amountPayable: 1000, amountPaid });

      expect(res.status).toBe(201);
      expect(await savedEnrollment(body.data.id)).toMatchObject({
        status: 0, paymentStatus: 'created', amountPaid, enrollmentType: 'oneTime', paidAt: null,
      });
    });
  });

  describe('Later admin changes keep the payment status', () => {
    const setAmountPaid = (id: string, amountPaid: number) =>
      app.request(`/v1/admin/enrollments/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
        body: JSON.stringify({ amountPaid }),
      });

    it.each(['captured', 'created', 'failed'])('keeps %s when the amount paid changes', async (paymentStatus) => {
      const { body } = await enroll({ amountPayable: 1000, amountPaid: 400, paymentStatus });

      for (const amountPaid of [1000, 0]) {
        await setAmountPaid(body.data.id, amountPaid);
        expect(await savedEnrollment(body.data.id)).toMatchObject({ paymentStatus, amountPaid });
      }
    });

    it('keeps the status when a payment is added and deleted', async () => {
      const { body } = await enroll({ amountPayable: 1000, paymentStatus: 'captured' });
      const added = await app.request('/v1/admin/enrollment-payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
        body: JSON.stringify({ batchEnrollmentId: body.data.id, amount: 300, transactionId: `tx-${runId}`, paymentMethod: 'cash', purpose: 'enrollment' }),
      });
      expect(added.status).toBe(201);
      expect(await savedEnrollment(body.data.id)).toMatchObject({ paymentStatus: 'captured', amountPaid: 300 });

      const paymentId = ((await added.json()) as any).data.id;
      await app.request(`/v1/admin/enrollment-payments/${paymentId}`, {
        method: 'DELETE', headers: { 'Authorization': `Bearer ${adminToken}` },
      });
      expect(await savedEnrollment(body.data.id)).toMatchObject({ paymentStatus: 'captured', amountPaid: 0 });
    });
  });

  describe('Payments table holds only received money', () => {
    const update = (id: string, fields: Record<string, unknown>) =>
      app.request(`/v1/admin/enrollments/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
        body: JSON.stringify(fields),
      });
    const ledger = async (id: string) =>
      (await savedPayments(id)).map((p) => [p.purpose, p.amount]).sort();

    it('adds the row when a created enrollment is switched to captured', async () => {
      const { body } = await enroll({ amountPayable: 1000, amountPaid: 1000, paymentStatus: 'created', transactionId: `tx-switch-${runId}` });
      expect(await ledger(body.data.id)).toEqual([]);

      await update(body.data.id, { paymentStatus: 'captured' });
      expect(await ledger(body.data.id)).toEqual([['enrollment', 1000]]);
      expect((await savedPayments(body.data.id))[0].transactionId).toBe(`tx-switch-${runId}`);
      expect(await savedEnrollment(body.data.id)).toMatchObject({ paymentStatus: 'captured', amountPaid: 1000 });
    });

    it('records the full amount when it is changed while switching to captured', async () => {
      const { body } = await enroll({ amountPayable: 1000, amountPaid: 1000, paymentStatus: 'failed' });

      await update(body.data.id, { paymentStatus: 'captured', amountPaid: 600 });
      expect(await ledger(body.data.id)).toEqual([['enrollment', 600]]);
      expect(await savedEnrollment(body.data.id)).toMatchObject({ paymentStatus: 'captured', amountPaid: 600 });
    });

    it('adds no row for a new amount while not captured', async () => {
      const { body } = await enroll({ amountPayable: 1000, paymentStatus: 'created' });

      await update(body.data.id, { amountPaid: 500 });
      expect(await ledger(body.data.id)).toEqual([]);
      expect(await savedEnrollment(body.data.id)).toMatchObject({ paymentStatus: 'created', amountPaid: 500 });
    });

    it('adds the difference for a further payment, and a refund row when marked refunded', async () => {
      const { body } = await enroll({ amountPayable: 1000, amountPaid: 400, paymentStatus: 'captured' });

      await update(body.data.id, { amountPaid: 1000 });
      expect(await ledger(body.data.id)).toEqual([['enrollment', 400], ['enrollment', 600]]);

      await update(body.data.id, { paymentStatus: 'refunded', amountPaid: 0 });
      expect(await ledger(body.data.id)).toEqual([['enrollment', 400], ['enrollment', 600], ['refund', 1000]]);
      expect(await savedEnrollment(body.data.id)).toMatchObject({ paymentStatus: 'refunded', amountPaid: 0 });
    });

    it('does not add a row when an unrelated edit resends the same status', async () => {
      const { body } = await enroll({ amountPayable: 1000, amountPaid: 400, paymentStatus: 'captured' });

      await update(body.data.id, { paymentStatus: 'captured', amountPaid: 400, progress: 10 });
      expect(await ledger(body.data.id)).toEqual([['enrollment', 400]]);
    });
  });

  describe('Enrollment status and access', () => {
    it.each([[0, 200], [1, 200], [2, 403], [3, 403]])('status %i with captured gives %i', async (status, expected) => {
      const { student, batchId } = await enroll({ paymentStatus: 'captured', status });

      expect((await courseAccess(batchId, student.token)).status).toBe(expected);
    });
  });

  describe('Validation', () => {
    it.each([
      { paymentStatus: 'Captured' },
      { paymentStatus: 'paid' },
      { paymentStatus: null },
      { status: 5 },
      { status: '1' },
    ])('rejects %o', async (fields) => {
      const { res } = await enroll(fields);
      expect(res.status).toBe(400);
    });
  });
});
