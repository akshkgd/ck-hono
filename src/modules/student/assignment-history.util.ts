import type { AssignmentStatus } from './video-progress.util.js';

/** How many times a learner may submit again after a rejection. */
export const MAX_RESUBMISSIONS = 1;

export type CodeSubmittedStatus = 'Accepted' | 'rejected' | 'attempted';

/** One submission and its review, stored in `course_progress.assignment_history`. Dates are ISO strings. */
export interface AssignmentAttempt {
  attempt: number;
  /** Null for submissions made before history was recorded. */
  submittedAt: string | null;
  status: AssignmentStatus;
  githubLink: string | null;
  deployedLink: string | null;
  userRemark: string | null;
  codeSubmitted: string | null;
  /** When it was approved or rejected. */
  reviewedAt: string | null;
  teacherRemark: string | null;
  videoFeedback: string | null;
  codeSubmittedStatus: CodeSubmittedStatus | null;
}

type SubmissionFields = Pick<AssignmentAttempt, 'githubLink' | 'deployedLink' | 'userRemark' | 'codeSubmitted'>;
type ReviewFields = Pick<AssignmentAttempt, 'teacherRemark' | 'videoFeedback' | 'codeSubmittedStatus'>;

export type AssignmentRow = {
  assignmentStatus?: AssignmentStatus | null;
  assignmentHistory?: AssignmentAttempt[] | null;
} & { [K in keyof SubmissionFields]?: string | null } & {
  teacherRemark?: string | null;
  videoFeedback?: string | null;
  codeSubmittedStatus?: CodeSubmittedStatus | null;
};

/**
 * The stored history. A row submitted before history existed is presented as its single
 * first attempt, with unknown dates.
 */
export function getAssignmentHistory(row: AssignmentRow | null | undefined): AssignmentAttempt[] {
  if (!row) return [];
  if (row.assignmentHistory?.length) return row.assignmentHistory;
  if (!row.assignmentStatus || row.assignmentStatus === 'pending') return [];

  return [{
    attempt: 1,
    submittedAt: null,
    status: row.assignmentStatus,
    githubLink: row.githubLink ?? null,
    deployedLink: row.deployedLink ?? null,
    userRemark: row.userRemark ?? null,
    codeSubmitted: row.codeSubmitted ?? null,
    reviewedAt: null,
    teacherRemark: row.teacherRemark ?? null,
    videoFeedback: row.videoFeedback ?? null,
    codeSubmittedStatus: row.codeSubmittedStatus ?? null,
  }];
}

/** True when a rejected assignment still has its resubmission left. */
export function canResubmit(status: AssignmentStatus | null | undefined, history: AssignmentAttempt[]): boolean {
  return status === 'rejected' && history.length <= MAX_RESUBMISSIONS;
}

/** `pending` is a first submission, or one an admin reopened; `rejected` allows the resubmission. */
export function canSubmitNow(status: AssignmentStatus | null | undefined, history: AssignmentAttempt[]): boolean {
  return status === 'pending' || canResubmit(status, history);
}

export function addSubmission(history: AssignmentAttempt[], fields: SubmissionFields, at: Date): AssignmentAttempt[] {
  return [...history, {
    attempt: history.length + 1,
    submittedAt: at.toISOString(),
    status: 'submitted',
    ...fields,
    reviewedAt: null,
    teacherRemark: null,
    videoFeedback: null,
    codeSubmittedStatus: null,
  }];
}

/**
 * Records a grade on the latest attempt. Setting `pending` reopens the assignment: any feedback
 * sent is kept on that attempt, but its verdict stays as it was.
 */
export function addReview(
  history: AssignmentAttempt[],
  status: AssignmentStatus,
  feedback: Partial<ReviewFields>,
  at: Date
): AssignmentAttempt[] {
  const latest = history.at(-1);
  if (!latest) return history;

  const isVerdict = status === 'approved' || status === 'rejected';
  return [...history.slice(0, -1), {
    ...latest,
    status: status === 'pending' ? latest.status : status,
    reviewedAt: isVerdict ? at.toISOString() : latest.reviewedAt,
    // Feedback that was not sent keeps its stored value
    teacherRemark: feedback.teacherRemark !== undefined ? feedback.teacherRemark : latest.teacherRemark,
    videoFeedback: feedback.videoFeedback !== undefined ? feedback.videoFeedback : latest.videoFeedback,
    codeSubmittedStatus: feedback.codeSubmittedStatus !== undefined ? feedback.codeSubmittedStatus : latest.codeSubmittedStatus,
  }];
}
