import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import 'dotenv/config';
import { eq, inArray } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import app from '../../../app.js';
import { db } from '../../../db/index.js';
import { users, batches, batchEnrollments, session as sessionSchema } from '../../../db/schema.js';
import { createEnrollmentSchema, updateEnrollmentSchema } from '../../enrollments/enrollment.validation.js';

describe('Enrollment validation defaults', () => {
  it('adds no values to an update', () => {
    expect(updateEnrollmentSchema.parse({})).toStrictEqual({});
    expect(updateEnrollmentSchema.parse({ progress: 50 })).toStrictEqual({ progress: 50 });
  });

  it('still fills the create defaults', () => {
    const required = { userId: uuidv4(), batchId: uuidv4() };

    expect(createEnrollmentSchema.parse(required)).toStrictEqual({
      ...required,
      enrollmentType: 'oneTime',
      status: 0,
      progress: 0,
      timeSpentSeconds: 0,
      paymentStatus: 'created',
      notifyUser: true,
      metadata: {},
    });
  });
});

describe('PUT /v1/admin/enrollments/:id - partial updates', () => {
  const runId = `${Date.now()}-${uuidv4().slice(0, 8)}`;
  const userIds: string[] = [];
  let adminToken = '';
  let studentId = '';
  let batchId = '';
  let enrollmentId = '';

  // Every field here differs from the create default, so a reset is visible
  const stored = {
    amountPayable: 1000,
    amountPaid: 1000,
    paymentStatus: 'captured' as const,
    enrollmentType: 'Subscription' as const,
    status: 1,
    progress: 60,
    timeSpentSeconds: 3600,
    metadata: { razorpayOrderId: 'order_test_123' },
  };

  const createUser = async (role: 'admin' | 'student') => {
    const [user] = await db.insert(users).values({
      email: `${role}_enr_upd_${runId}@example.com`,
      name: `Enrollment Update ${role}`,
      role,
      status: 'active',
    }).returning();
    userIds.push(user.id);
    return user.id;
  };

  const update = (fields: Record<string, unknown>) =>
    app.request(`/v1/admin/enrollments/${enrollmentId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
      body: JSON.stringify(fields),
    });

  const savedEnrollment = async () => {
    const [row] = await db.select().from(batchEnrollments).where(eq(batchEnrollments.id, enrollmentId));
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

    studentId = await createUser('student');

    const [batch] = await db.insert(batches).values({
      name: `Enrollment Update Batch ${runId}`,
      price: 1000,
      type: 'cohort',
      status: 'private',
      startDate: '2026-07-01',
      endDate: '2026-10-01',
    }).returning();
    batchId = batch.id;
  });

  beforeEach(async () => {
    await db.delete(batchEnrollments).where(eq(batchEnrollments.batchId, batchId));
    const [enrollment] = await db.insert(batchEnrollments)
      .values({ userId: studentId, batchId, ...stored })
      .returning();
    enrollmentId = enrollment.id;
  });

  afterAll(async () => {
    // Enrollments are removed by cascade
    if (batchId) await db.delete(batches).where(eq(batches.id, batchId));
    if (userIds.length) await db.delete(users).where(inArray(users.id, userIds));
  });

  it.each([
    { accessTill: '2028-01-31' },
    { progress: 80 },
    { status: 0 },
    { timeSpentSeconds: 7200 },
    { enrollmentType: 'free' },
    { metadata: { note: 'replaced' } },
    { paymentStatus: 'refunded' },
  ])('changes only the submitted field: %o', async (fields) => {
    const res = await update(fields);

    expect(res.status).toBe(200);
    expect(await savedEnrollment()).toMatchObject({ ...stored, ...fields });
    // toMatchObject ignores extra keys inside metadata, so compare it exactly
    expect((await savedEnrollment()).metadata).toStrictEqual((fields as any).metadata ?? stored.metadata);
  });

  it('keeps everything on an empty update', async () => {
    const res = await update({});

    expect(res.status).toBe(200);
    expect(await savedEnrollment()).toMatchObject(stored);
  });
});
