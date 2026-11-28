import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import 'dotenv/config';
import { eq, inArray } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import app from '../../../app.js';
import { db } from '../../../db/index.js';
import { users, contentLibrary, session as sessionSchema } from '../../../db/schema.js';
import { createContentLibrarySchema, updateContentLibrarySchema } from '../../content-library/content-library.validation.js';

describe('Content library validation defaults', () => {
  it('adds no values to an update', () => {
    expect(updateContentLibrarySchema.parse({})).toStrictEqual({});
    expect(updateContentLibrarySchema.parse({ xp: 15 })).toStrictEqual({ xp: 15 });
  });

  it('still fills the create defaults', () => {
    const required = { title: 'Intro to HTML', type: 'video' as const };

    expect(createContentLibrarySchema.parse(required)).toStrictEqual({
      ...required,
      contentType: 'primary',
      metadata: {},
    });
  });
});

describe('PUT /v1/admin/content-library/:id - partial updates', () => {
  const runId = `${Date.now()}-${uuidv4().slice(0, 8)}`;
  const itemIds: string[] = [];
  let adminId = '';
  let adminToken = '';
  let itemId = '';

  // Every defaulted field differs from the create default, so a reset is visible
  const stored = {
    title: `Stored lesson ${runId}`,
    desc: 'Stored description',
    type: 'assignment' as const,
    contentType: 'secondary' as const,
    videoLink: '/stored/playlist.m3u8',
    videoDuration: 600,
    assignment: 'Stored brief',
    xp: 10,
    solutionCode: 'console.log(1)',
    hints: ['first hint'],
    metadata: { note: 'stored' },
  };

  const update = (fields: Record<string, unknown>) =>
    app.request(`/v1/admin/content-library/${itemId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
      body: JSON.stringify(fields),
    });

  const savedItem = async () => {
    const [row] = await db.select().from(contentLibrary).where(eq(contentLibrary.id, itemId));
    const { updatedAt, ...rest } = row;
    return rest;
  };

  beforeAll(async () => {
    const [admin] = await db.insert(users).values({
      email: `admin_cl_upd_${runId}@example.com`,
      name: 'Content Library Update admin',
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
  });

  beforeEach(async () => {
    const [item] = await db.insert(contentLibrary).values(stored).returning();
    itemId = item.id;
    itemIds.push(item.id);
  });

  afterAll(async () => {
    if (itemIds.length) await db.delete(contentLibrary).where(inArray(contentLibrary.id, itemIds));
    if (adminId) await db.delete(users).where(eq(users.id, adminId));
  });

  it.each([
    { title: 'Renamed lesson' },
    { desc: null },
    { type: 'article' },
    { contentType: 'primary' },
    { videoLink: '/changed/playlist.m3u8' },
    { videoDuration: 900 },
    { assignment: 'Changed brief' },
    { xp: 15 },
    { solutionCode: 'console.log(2)' },
    { hints: ['second hint'] },
    { metadata: { note: 'replaced' } },
    // An explicit empty object is still saved
    { metadata: {} },
  ])('changes only the submitted field: %o', async (fields) => {
    const before = await savedItem();

    const res = await update(fields);

    expect(res.status).toBe(200);
    expect(await savedItem()).toStrictEqual({ ...before, ...fields });
  });

  it('keeps everything on an empty update', async () => {
    const before = await savedItem();

    const res = await update({});

    expect(res.status).toBe(200);
    expect(await savedItem()).toStrictEqual(before);
  });
});
