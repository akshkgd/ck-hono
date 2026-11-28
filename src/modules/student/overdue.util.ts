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
