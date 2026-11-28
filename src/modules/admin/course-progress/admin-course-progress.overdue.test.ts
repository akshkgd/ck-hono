import { describe, it, expect, vi } from 'vitest';
import { AdminCourseProgressService } from './admin-course-progress.service.js';

describe('AdminCourseProgressService.getEnrollmentBatchProgress', () => {
  const daysAgo = (days: number) => new Date(Date.now() - days * 86400 * 1000 - 60_000);
  const dateIn = (from: Date, days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' })
    .format(new Date(from.getTime() + days * 86400 * 1000));
  const lastActiveAt = new Date('2026-06-10T09:30:00.000Z');

  const item = (id: string, sectionId: string, accessOn: number, progress: Record<string, unknown> | null = null, canSubmitAssignment = false) => ({
    id, contentId: id, sectionId, order: 1, accessOn, accessTill: 0, accessOnDate: null, accessTillDate: null,
    canSubmitAssignment, content: { type: 'video', title: id }, progress,
  });

  const view = async (batchType: string, enrollment: Record<string, unknown> = {}) => {
    const service = new AdminCourseProgressService();
    const repository = (service as any).repository;
    vi.spyOn(repository, 'getEnrollmentDetails').mockResolvedValue({
      id: 'e1', userId: 'u1', status: 1, paymentStatus: 'captured', startedAt: daysAgo(14), createdAt: daysAgo(14),
      lastActiveAt, courseStartDate: '2020-01-01', batch: { id: 'b1', type: batchType }, ...enrollment,
    });
    vi.spyOn(repository, 'getBatchSections').mockResolvedValue([{ id: 's1', title: 'One' }, { id: 's2', title: 'Two' }]);
    vi.spyOn(repository, 'getBatchContentWithProgress').mockResolvedValue([
      item('late', 's1', 7),
      item('done', 's1', 0, { status: 'completed' }),
      item('awaiting-assignment', 's1', 0, { status: 'completed' }, true),
      item('upcoming', 's2', 10),
    ]);
    return service.getEnrollmentBatchProgress('e1');
  };

  it('returns last active, overdue flags, the total and section due dates', async () => {
    const result = await view('mentorship');

    expect(result.lastActiveAt).toEqual(lastActiveAt);
    expect(result.totalOverdueLessons).toBe(2);
    expect(result.sections[0].contents.map((c) => [c.id, c.isOverdue]))
      .toEqual([['late', true], ['done', false], ['awaiting-assignment', true]]);
    expect(result.sections.map((s) => s.dueDate)).toEqual([dateIn(daysAgo(14), 14), dateIn(daysAgo(14), 17)]);
  });

  it('uses the same start date as the learner view when the enrollment has none', async () => {
    const result = await view('mentorship', { startedAt: null, paidAt: null });

    // Not the batch start date (2020), which would make everything overdue
    expect(result.totalOverdueLessons).toBe(2);
    expect(result.sections[1].dueDate).toBe(dateIn(daysAgo(14), 17));
  });

  it('reports nothing overdue for other batch types', async () => {
    const result = await view('cohort');

    expect(result.totalOverdueLessons).toBe(0);
    expect(result.sections.map((s) => s.dueDate)).toEqual([null, null]);
    expect(result.lastActiveAt).toEqual(lastActiveAt);
  });
});
