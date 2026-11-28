import { describe, it, expect, vi } from 'vitest';
import { StudentService } from './student.service.js';
import { isLessonOverdue, getLessonDueDate, getSectionDueDate, type OverdueInput, type DueDateInput } from './overdue.util.js';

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

describe('due dates', () => {
  const startDate = new Date('2026-06-01T06:00:00.000Z');
  const due = (fields: Partial<DueDateInput> = {}) => getLessonDueDate({
    batchType: 'mentorship', startDate, daysPassed: 0, accessOn: 0, today: startDate, ...fields,
  });

  it.each([[0, '2026-06-08'], [7, '2026-06-15'], [14, '2026-06-22'], [30, '2026-07-08']])(
    'accessOn %i is due on %s', (accessOn, expected) => {
      expect(due({ accessOn })).toBe(expected);
    });

  it('uses the app timezone for the calendar date', () => {
    expect(due({ startDate: new Date('2026-06-01T20:00:00.000Z') })).toBe('2026-06-09');
  });

  it('is null outside mentorship', () => {
    expect(due({ batchType: 'cohort' })).toBeNull();
  });

  it('is never later than today once overrideAccessDays has made it due', () => {
    expect(due({ accessOn: 14, daysPassed: 40 })).toBe('2026-06-01');
  });

  it('is never earlier than the opening date', () => {
    expect(due({ accessOnDate: '2026-07-01' })).toBe('2026-07-01');
  });

  it('takes the last lesson for a section', () => {
    expect(getSectionDueDate(['2026-06-15', '2026-06-22', null, '2026-06-08'])).toBe('2026-06-22');
    expect(getSectionDueDate([])).toBeNull();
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

  it('returns the total first and flags each lesson', async () => {
    const result = await details('mentorship');

    expect(Object.keys(result)[0]).toBe('totalOverdueLessons');
    expect(result.totalOverdueLessons).toBe(2);
    expect(result).not.toHaveProperty('overdue');
    expect(result.sections[0].contents.map((c) => [c.id, c.isOverdue])).toEqual([['late', true], ['done', false]]);
    expect(result.sections[1].contents.map((c) => [c.id, c.isOverdue])).toEqual([['upcoming', false]]);
    expect(result.unassignedContents?.map((c) => [c.id, c.isOverdue])).toEqual([['loose', true]]);
  });

  it('dates each section by its last lesson', async () => {
    const result = await details('mentorship');
    const inDays = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' })
      .format(new Date(daysAgo(14).getTime() + days * 86400 * 1000));

    // s1 holds accessOn 7 and 0; s2 holds accessOn 10
    expect(result.sections.map((s) => s.dueDate)).toEqual([inDays(14), inDays(17)]);
  });

  it('reports nothing for other batch types', async () => {
    const result = await details('cohort');

    expect(result.totalOverdueLessons).toBe(0);
    expect(result.sections.map((s) => s.dueDate)).toEqual([null, null]);
    expect(result.sections[0].contents.every((c) => c.isOverdue === false)).toBe(true);
  });
});
