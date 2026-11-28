import { APP_TIMEZONE } from '../../utils/date-range.js';
import type { AssignmentStatus, ProgressStatus } from './video-progress.util.js';

/** Days a learner gets after a lesson opens (`accessOn`) before it counts as overdue. */
export const OVERDUE_GRACE_DAYS = 7;

export interface OverdueInput {
  batchType?: string | null;
  /** Days since the enrollment start date (including any `overrideAccessDays`). */
  daysPassed: number;
  accessOn: number;
  accessOnDate?: string | null;
  status?: ProgressStatus | null;
  canSubmitAssignment?: boolean | null;
  /** The derived assignment status (see `deriveAssignmentStatus`). */
  assignmentStatus?: AssignmentStatus | null;
  today?: Date;
}

/**
 * Mentorship only. A lesson is overdue once `daysPassed >= accessOn + 7` and it is not done.
 * Done means completed and, when it accepts assignments, an assignment has been submitted.
 */
export function isLessonOverdue(input: OverdueInput): boolean {
  if (input.batchType !== 'mentorship') return false;
  if (input.daysPassed < input.accessOn + OVERDUE_GRACE_DAYS) return false;

  // A lesson that has not opened by calendar date yet cannot be late
  if (input.accessOnDate) {
    const opensOn = new Date(input.accessOnDate);
    const today = input.today ?? new Date();
    if (new Date(today.getFullYear(), today.getMonth(), today.getDate()) < new Date(opensOn.getFullYear(), opensOn.getMonth(), opensOn.getDate())) {
      return false;
    }
  }

  const assignmentSubmitted = !!input.assignmentStatus && input.assignmentStatus !== 'pending';
  const isDone = input.status === 'completed' && (!input.canSubmitAssignment || assignmentSubmitted);
  return !isDone;
}

export interface DueDateInput {
  batchType?: string | null;
  /** Enrollment start date. */
  startDate: Date;
  daysPassed: number;
  accessOn: number;
  accessOnDate?: string | null;
  today?: Date;
}

// en-CA formats as YYYY-MM-DD
const dateFormat = new Intl.DateTimeFormat('en-CA', { timeZone: APP_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

/** Mentorship only (otherwise null): the date a lesson becomes overdue if not done, as YYYY-MM-DD. */
export function getLessonDueDate(input: DueDateInput): string | null {
  if (input.batchType !== 'mentorship') return null;

  const daysAllowed = input.accessOn + OVERDUE_GRACE_DAYS;
  let due = new Date(input.startDate.getTime() + daysAllowed * 86400 * 1000);

  // `overrideAccessDays` can make a lesson due before its calendar date arrives
  const today = input.today ?? new Date();
  if (input.daysPassed >= daysAllowed && due > today) due = today;

  const dueDate = dateFormat.format(due);
  // Never before the lesson's own opening date
  return input.accessOnDate && input.accessOnDate > dueDate ? input.accessOnDate : dueDate;
}

/** A section is due when its last lesson is. Null when it has no lesson with a due date. */
export function getSectionDueDate(lessonDueDates: (string | null)[]): string | null {
  return lessonDueDates.reduce<string | null>((latest, date) => (date && (!latest || date > latest) ? date : latest), null);
}
