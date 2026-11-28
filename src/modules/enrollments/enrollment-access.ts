/**
 * Enrollment `status`: 0 inactive, 1 active, 2 and above cancelled/suspended.
 * Content access needs a captured payment; cancelled/suspended blocks it even then.
 * Status 0 is still let through because many paid enrollments carry it.
 */
export function isEnrollmentBlocked(status: number | null | undefined): boolean {
  return (status ?? 0) >= 2;
}

export const BLOCKED_ENROLLMENT_MESSAGE = 'Access denied: Enrollment is cancelled or suspended';
