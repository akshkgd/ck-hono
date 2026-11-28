import { describe, it, expect, vi } from 'vitest';
import { StudentService } from './student.service.js';
import { isLessonOverdue, type OverdueInput } from './overdue.util.js';

const lesson = (fields: Partial<OverdueInput> = {}): OverdueInput => ({
  batchType: 'mentorship', daysPassed: 14, accessOn: 7, status: 'not_started', canSubmitAssignment: false, ...fields,
});

describe('isLessonOverdue', () => {
  it.each([
    [0, 6, false], [0, 7, true],
    [7, 13, false], [7, 14, true],
    [14, 20, false], [14, 21, true],
  ])('accessOn %i with %i days passed: %s', (accessOn, daysPassed, expected) => {
    expect(isLessonOverdue(lesson({ accessOn, daysPassed }))).toBe(expected);
  });

  it.each(['cohort', 'live', 'recorded', 'webinar', 'callBooking', null])('never applies to %s batches', (batchType) => {
    expect(isLessonOverdue(lesson({ batchType }))).toBe(false);
  });

  it('counts a partly watched lesson', () => {
    expect(isLessonOverdue(lesson({ status: 'learning' }))).toBe(true);
  });

  it('clears a completed lesson without assignments', () => {
    expect(isLessonOverdue(lesson({ status: 'completed' }))).toBe(false);
  });

  it('keeps a completed lesson overdue while its assignment is pending', () => {
    expect(isLessonOverdue(lesson({ status: 'completed', canSubmitAssignment: true, assignmentStatus: 'pending' }))).toBe(true);
  });

  it.each(['submitted', 'under review', 'approved', 'rejected'] as const)('clears it once the assignment is %s', (assignmentStatus) => {
    expect(isLessonOverdue(lesson({ status: 'completed', canSubmitAssignment: true, assignmentStatus }))).toBe(false);
  });

  it('skips a lesson whose opening date is still ahead', () => {
    expect(isLessonOverdue(lesson({ accessOnDate: '2026-06-20', today: new Date(2026, 5, 19) }))).toBe(false);
    expect(isLessonOverdue(lesson({ accessOnDate: '2026-06-20', today: new Date(2026, 5, 20) }))).toBe(true);
  });
});

describe('StudentService.getCourseDetails - overdue lessons', () => {
  const daysAgo = (days: number) => new Date(Date.now() - days * 86400 * 1000 - 60_000);

  const item = (id: string, sectionId: string | null, accessOn: number, progress: Record<string, unknown> | null = null) => ({
    id, contentId: id, sectionId, order: 1, accessOn, accessTill: 0, accessOnDate: null, accessTillDate: null,
    canSubmitAssignment: false, content: { type: 'video', title: id }, progress,
  });

  const details = async (batchType: string) => {
    const service = new StudentService();
    const repository = (service as any).studentRepository;
    vi.spyOn(repository, 'findEnrollment').mockResolvedValue({
      id: 'e1', status: 1, paymentStatus: 'captured', startedAt: daysAgo(14), createdAt: daysAgo(14), batchType,
    });
    vi.spyOn(repository, 'getBatchSections').mockResolvedValue([{ id: 's1', title: 'One' }, { id: 's2', title: 'Two' }]);
    vi.spyOn(repository, 'getBatchContentWithProgress').mockResolvedValue([
      item('late', 's1', 7),
      item('done', 's1', 0, { status: 'completed' }),
      item('upcoming', 's2', 10),
      item('loose', null, 0),
    ]);
    vi.spyOn(repository, 'getBatchLiveSessionsWithProgress').mockResolvedValue([]);
    return service.getCourseDetails('user-1', 'batch-1');
  };

  it('returns the total first, flags each lesson and lists the overdue ones by chapter', async () => {
    const result = await details('mentorship');

    expect(Object.keys(result)[0]).toBe('totalOverdueLessons');
    expect(result.totalOverdueLessons).toBe(2);
    expect(result.overdue.sections.map((s) => [s.id, s.contents.map((c) => c.id)])).toEqual([['s1', ['late']]]);
    expect(result.overdue.unassignedContents.map((c) => c.id)).toEqual(['loose']);
    // Lessons stay in their normal sections
    expect(result.sections[0].contents.map((c) => [c.id, c.isOverdue])).toEqual([['late', true], ['done', false]]);
    expect(result.sections[1].contents.map((c) => [c.id, c.isOverdue])).toEqual([['upcoming', false]]);
  });

  it('reports nothing for other batch types', async () => {
    const result = await details('cohort');

    expect(result.totalOverdueLessons).toBe(0);
    expect(result.overdue).toEqual({ sections: [], unassignedContents: [] });
    expect(result.sections[0].contents.every((c) => c.isOverdue === false)).toBe(true);
  });
});
