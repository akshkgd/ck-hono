import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import 'dotenv/config';
import { eq, inArray } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import app from '../../app.js';
import { db } from '../../db/index.js';
import {
  users, batches, batchSections, contentLibrary, batchContent, batchEnrollments, courseProgress, session as sessionSchema,
} from '../../db/schema.js';
import { getAssignmentHistory, canSubmitNow, addReview } from './assignment-history.util.js';

describe('assignment history rules', () => {
  const legacy = { assignmentStatus: 'rejected' as const, githubLink: 'https://github.com/a/old', teacherRemark: 'Fix the layout' };

  it('presents an older submission as its first attempt with unknown dates', () => {
    expect(getAssignmentHistory(legacy)).toMatchObject([
      { attempt: 1, status: 'rejected', submittedAt: null, reviewedAt: null, githubLink: legacy.githubLink, teacherRemark: 'Fix the layout' },
    ]);
    expect(getAssignmentHistory({ assignmentStatus: 'pending' })).toEqual([]);
    expect(getAssignmentHistory(null)).toEqual([]);
  });

  it('allows one resubmission after a rejection', () => {
    const [first] = getAssignmentHistory(legacy);
    expect(canSubmitNow('rejected', [first])).toBe(true);
    expect(canSubmitNow('rejected', [first, { ...first, attempt: 2 }])).toBe(false);
    expect(canSubmitNow('pending', [first, { ...first, attempt: 2 }])).toBe(true);
    for (const status of ['submitted', 'under review', 'approved'] as const) {
      expect(canSubmitNow(status, [first])).toBe(false);
    }
  });

  it('keeps the verdict when an admin reopens, but stores the remark', () => {
    const history = getAssignmentHistory(legacy);
    expect(addReview(history, 'pending', { teacherRemark: 'Try again' }, new Date()))
      .toMatchObject([{ status: 'rejected', reviewedAt: null, teacherRemark: 'Try again' }]);
  });
});

describe('assignment resubmission flow', () => {
  let userIds: string[] = [];
  let batchId = '';
  let contentId = '';
  let batchContentId = '';
  let progressId = '';
  let studentId = '';
  let studentToken = '';
  let adminToken = '';
  let enrollmentId = '';

  const createUser = async (role: 'admin' | 'student') => {
    const [user] = await db.insert(users).values({
      email: `${role}_resub_${uuidv4()}@example.com`, name: `Resubmit ${role}`, role, status: 'active',
    }).returning();
    userIds.push(user.id);
    const token = uuidv4();
    await db.insert(sessionSchema).values({
      id: uuidv4(), userId: user.id, token, expiresAt: new Date(Date.now() + 86400 * 1000), createdAt: new Date(), updatedAt: new Date(),
    });
    return { id: user.id, token };
  };

  beforeEach(async () => {
    userIds = [];
    ({ id: studentId, token: studentToken } = await createUser('student'));
    adminToken = (await createUser('admin')).token;
    const [batch] = await db.insert(batches).values({
      name: `Resubmit ${uuidv4()}`, price: 1000, type: 'cohort', status: 'private', startDate: '2026-07-01', endDate: '2027-10-01',
    }).returning();
    batchId = batch.id;
    const [section] = await db.insert(batchSections).values({ batchId, title: 'One', order: 1 }).returning();
    const [content] = await db.insert(contentLibrary).values({ title: 'Landing page', type: 'assignment' }).returning();
    contentId = content.id;
    const [link] = await db.insert(batchContent).values({ batchId, contentId, sectionId: section.id, canSubmitAssignment: true }).returning();
    batchContentId = link.id;
    const [enrollment] = await db.insert(batchEnrollments).values({
      userId: studentId, batchId, paymentStatus: 'captured', status: 1, startedAt: new Date(),
    }).returning();
    enrollmentId = enrollment.id;
    const [progress] = await db.insert(courseProgress).values({
      userId: studentId, enrollmentId, batchContentId, status: 'completed', progress: 100, assignmentStatus: 'pending',
    }).returning();
    progressId = progress.id;
  });

  afterEach(async () => {
    await db.delete(batches).where(eq(batches.id, batchId));
    await db.delete(contentLibrary).where(eq(contentLibrary.id, contentId));
    await db.delete(users).where(inArray(users.id, userIds));
  });

  const post = (url: string, token: string, body: unknown) => app.request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const submit = (body: Record<string, unknown>) =>
    post(`/v1/student/courses/content/${batchContentId}/assignment`, studentToken, body);
  const grade = (body: Record<string, unknown>) =>
    post(`/v1/admin/assignments/${progressId}/grade`, adminToken, body);
  const row = async () => (await db.select().from(courseProgress).where(eq(courseProgress.id, progressId)))[0];
  const xp = async () => (await db.select({ xp: users.xp }).from(users).where(eq(users.id, studentId)))[0].xp;
  const learnerProgress = async () => {
    const res = await app.request(`/v1/student/courses/${batchId}`, { headers: { 'Authorization': `Bearer ${studentToken}` } });
    return ((await res.json()) as any).data.sections[0].contents[0].progress;
  };

  it('records both attempts with their dates and feedback, and allows only one resubmission', async () => {
    expect((await submit({ githubLink: 'https://github.com/a/v1', userRemark: 'First try' })).status).toBe(200);
    const xpAfterFirst = await xp();

    // Not allowed while waiting for review
    expect((await submit({ githubLink: 'https://github.com/a/early' })).status).toBe(403);

    await grade({ assignmentStatus: 'rejected', teacherRemark: 'Header is broken' });
    expect(await learnerProgress()).toMatchObject({ assignmentStatus: 'rejected', canResubmit: true });

    expect((await submit({ githubLink: 'https://github.com/a/v2', userRemark: 'Fixed' })).status).toBe(200);
    // The row shows the new attempt without the old feedback
    expect(await row()).toMatchObject({ assignmentStatus: 'submitted', githubLink: 'https://github.com/a/v2', teacherRemark: null });
    expect(await xp()).toBe(xpAfterFirst);

    await grade({ assignmentStatus: 'rejected', teacherRemark: 'Still broken' });
    const progress = await learnerProgress();
    expect(progress.canResubmit).toBe(false);
    expect(progress.assignmentHistory).toMatchObject([
      { attempt: 1, status: 'rejected', githubLink: 'https://github.com/a/v1', userRemark: 'First try', teacherRemark: 'Header is broken' },
      { attempt: 2, status: 'rejected', githubLink: 'https://github.com/a/v2', userRemark: 'Fixed', teacherRemark: 'Still broken' },
    ]);
    for (const attempt of progress.assignmentHistory) {
      expect(Date.parse(attempt.submittedAt)).not.toBeNaN();
      expect(Date.parse(attempt.reviewedAt)).toBeGreaterThanOrEqual(Date.parse(attempt.submittedAt));
    }

    const third = await submit({ githubLink: 'https://github.com/a/v3' });
    expect(third.status).toBe(403);
    expect(((await third.json()) as any).message).toContain('already used your resubmission');
  });

  it('keeps an older rejected submission as attempt one when it is resubmitted', async () => {
    await db.update(courseProgress)
      .set({ assignmentStatus: 'rejected', githubLink: 'https://github.com/a/old', teacherRemark: 'Old feedback' })
      .where(eq(courseProgress.id, progressId));

    expect((await submit({ githubLink: 'https://github.com/a/new' })).status).toBe(200);

    expect((await row()).assignmentHistory).toMatchObject([
      { attempt: 1, status: 'rejected', submittedAt: null, githubLink: 'https://github.com/a/old', teacherRemark: 'Old feedback' },
      { attempt: 2, status: 'submitted', githubLink: 'https://github.com/a/new', teacherRemark: null },
    ]);
  });

  it('uses up the resubmission once when two requests arrive together', async () => {
    await submit({ githubLink: 'https://github.com/a/v1' });
    await grade({ assignmentStatus: 'rejected' });

    const responses = await Promise.all([submit({ userRemark: 'a' }), submit({ userRemark: 'b' })]);

    expect(responses.map((r) => r.status).sort()).toEqual([200, 403]);
    expect((await row()).assignmentHistory).toHaveLength(2);
  });

  it('shows the history to admins', async () => {
    await submit({ githubLink: 'https://github.com/a/v1' });
    await grade({ assignmentStatus: 'approved', teacherRemark: 'Great' });
    const get = async (url: string) =>
      ((await (await app.request(url, { headers: { 'Authorization': `Bearer ${adminToken}` } })).json()) as any).data;
    const expected = [{ attempt: 1, status: 'approved', teacherRemark: 'Great' }];

    expect((await get(`/v1/admin/assignments/${progressId}`)).assignmentHistory).toMatchObject(expected);
    expect((await get(`/v1/admin/assignments/enrollments/${enrollmentId}`)).assignments[0].assignmentHistory).toMatchObject(expected);
    expect((await get(`/v1/admin/course-progress/enrollments/${enrollmentId}`)).sections[0].contents[0].progress.assignmentHistory)
      .toMatchObject(expected);
  });
});
