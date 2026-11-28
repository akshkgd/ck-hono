import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import 'dotenv/config';
import { eq, inArray } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import app from '../../../app.js';
import { db } from '../../../db/index.js';
import { users, batches, batchSections, batchContent, contentLibrary, session as sessionSchema } from '../../../db/schema.js';
import { createBatchContentSchema, updateBatchContentSchema } from '../../batch-content/batch-content.validation.js';

describe('Batch content validation defaults', () => {
  it('adds no values to an update', () => {
    expect(updateBatchContentSchema.parse({})).toStrictEqual({});
    expect(updateBatchContentSchema.parse({ order: 2 })).toStrictEqual({ order: 2 });
  });

  it('still fills the create defaults', () => {
    const required = { batchId: uuidv4(), contentId: uuidv4(), sectionId: uuidv4() };

    expect(createBatchContentSchema.parse(required)).toStrictEqual({
      ...required,
      accessOn: 0,
      accessTill: 0,
      metadata: {},
    });
  });
});

describe('PUT /v1/admin/batch-contents/:id - partial updates', () => {
  const runId = `${Date.now()}-${uuidv4().slice(0, 8)}`;
  let adminId = '';
  let adminToken = '';
  let batchId = '';
  const sectionIds: string[] = [];
  const contentIds: string[] = [];
  let linkId = '';

  // Every defaulted field differs from the create default, so a reset is visible
  const stored = {
    order: 3,
    accessOn: 7,
    accessTill: 30,
    accessOnDate: '2026-07-08',
    accessTillDate: '2026-07-31',
    canSubmitAssignment: true,
    metadata: { note: 'stored' },
  };

  const update = (fields: Record<string, unknown>) =>
    app.request(`/v1/admin/batch-contents/${linkId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
      body: JSON.stringify(fields),
    });

  const savedLink = async () => {
    const [row] = await db.select().from(batchContent).where(eq(batchContent.id, linkId));
    const { updatedAt, ...rest } = row;
    return rest;
  };

  beforeAll(async () => {
    const [admin] = await db.insert(users).values({
      email: `admin_bc_upd_${runId}@example.com`,
      name: 'Batch Content Update admin',
      role: 'admin',
      status: 'active',
    }).returning();
    adminId = admin.id;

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
      name: `Batch Content Update Batch ${runId}`,
      price: 1000,
      type: 'cohort',
      status: 'private',
      startDate: '2026-07-01',
      endDate: '2026-10-01',
    }).returning();
    batchId = batch.id;

    const sections = await db.insert(batchSections)
      .values([{ title: 'First', batchId }, { title: 'Second', batchId }])
      .returning();
    sectionIds.push(...sections.map((s) => s.id));

    const contents = await db.insert(contentLibrary)
      .values([
        { title: `First lesson ${runId}`, type: 'video' as const },
        { title: `Second lesson ${runId}`, type: 'video' as const },
      ])
      .returning();
    contentIds.push(...contents.map((c) => c.id));
  });

  beforeEach(async () => {
    await db.delete(batchContent).where(eq(batchContent.batchId, batchId));
    const [link] = await db.insert(batchContent)
      .values({ batchId, sectionId: sectionIds[0], contentId: contentIds[0], ...stored })
      .returning();
    linkId = link.id;
  });

  afterAll(async () => {
    // Sections and content links are removed by cascade
    if (batchId) await db.delete(batches).where(eq(batches.id, batchId));
    if (contentIds.length) await db.delete(contentLibrary).where(inArray(contentLibrary.id, contentIds));
    if (adminId) await db.delete(users).where(eq(users.id, adminId));
  });

  it.each([
    { order: 9 },
    { accessOn: 14 },
    { accessTill: 60 },
    { accessOnDate: '2026-08-01' },
    { accessTillDate: '2026-08-31' },
    { canSubmitAssignment: false },
    { metadata: { note: 'replaced' } },
    // Explicit zero and empty values are still saved
    { accessOn: 0 },
    { accessTill: 0 },
    { metadata: {} },
  ])('changes only the submitted field: %o', async (fields) => {
    const before = await savedLink();

    const res = await update(fields);

    expect(res.status).toBe(200);
    expect(await savedLink()).toStrictEqual({ ...before, ...fields });
  });

  it.each(['sectionId', 'contentId'] as const)('changes only the submitted %s', async (field) => {
    const before = await savedLink();
    const fields = { [field]: field === 'sectionId' ? sectionIds[1] : contentIds[1] };

    const res = await update(fields);

    expect(res.status).toBe(200);
    expect(await savedLink()).toStrictEqual({ ...before, ...fields });
  });

  it('keeps everything on an empty update', async () => {
    const before = await savedLink();

    const res = await update({});

    expect(res.status).toBe(200);
    expect(await savedLink()).toStrictEqual(before);
  });
});
