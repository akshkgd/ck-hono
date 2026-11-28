import { pgTable, uuid, varchar, text, smallint, boolean, integer, jsonb, timestamp, pgEnum, date, index, uniqueIndex } from 'drizzle-orm/pg-core';
import type { AssignmentAttempt } from '../modules/student/assignment-history.util.js';

export const occupationTypeEnum = pgEnum('occupation_type', ['student', 'professional', 'academic', 'other']);
export const roleEnum = pgEnum('role', ['student', 'admin', 'user', 'moderator', 'teacher']);
export const statusEnum = pgEnum('status', ['active', 'inactive', 'suspended']);

export const batchTypeEnum = pgEnum('batch_type', ['cohort', 'live', 'webinar', 'callBooking', 'mentorship', 'recorded']);
export const batchStatusEnum = pgEnum('batch_status', ['active', 'private', 'completed']);

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  password: varchar('password', { length: 255 }),
  name: varchar('name', { length: 255 }),
  mobile: varchar('mobile', { length: 20 }),
  avatarUrl: text('avatar_url'),
  bio: text('bio'),
  linkedinUrl: text('linkedin_url'),
  githubUrl: text('github_url'),
  occupationType: occupationTypeEnum('occupation_type').default('other').notNull(),
  occupationTitle: varchar('occupation_title', { length: 100 }),
  organization: varchar('organization', { length: 150 }),
  experienceYears: smallint('experience_years'),
  role: roleEnum('role').default('student').notNull(),
  status: statusEnum('status').default('active').notNull(),
  googleId: varchar('google_id', { length: 255 }),
  emailVerified: boolean('email_verified').default(false).notNull(),
  xp: integer('xp').default(0).notNull(),
  currentStreak: integer('current_streak').default(0).notNull(),
  longestStreak: integer('longest_streak').default(0).notNull(),
  metadata: jsonb('metadata').default({}),
  lastActiveAt: timestamp('last_active_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('users_name_idx').on(table.name),
  index('users_mobile_idx').on(table.mobile),
  index('users_created_at_idx').on(table.createdAt),
  index('users_name_trgm_idx').using('gin', table.name.op('gin_trgm_ops')),
  index('users_email_trgm_idx').using('gin', table.email.op('gin_trgm_ops')),
]);

export const batches = pgTable('batches', {
  id: uuid('id').defaultRandom().primaryKey(),
  topic: varchar('topic', { length: 255 }),
  name: varchar('name', { length: 255 }).notNull(),
  description: varchar('description', { length: 255 }),
  slug: varchar('slug', { length: 255 }),
  price: integer('price'),
  renewalFee: integer('renewal_fee'),
  certificateFee: integer('certificate_fee').default(0).notNull(),
  limit: integer('limit').default(0),
  img: varchar('img', { length: 255 }),
  association: varchar('association', { length: 255 }),
  logo: varchar('logo', { length: 255 }),
  type: batchTypeEnum('type').default('cohort').notNull(),
  startDate: date('start_date').notNull(),
  endDate: date('end_date').notNull(),
  whatsAppLink: varchar('whatsapp_link', { length: 255 }),
  telegramLink: varchar('telegram_link', { length: 255 }),
  telegramBroadcast: varchar('telegram_broadcast', { length: 255 }),
  teacherId: uuid('teacher_id').references(() => users.id, { onDelete: 'set null' }),
  teacherPayment: boolean('teacher_payment').default(false).notNull(),
  meetingLink: varchar('meeting_link', { length: 255 }),
  nextClassTopic: varchar('next_class_topic', { length: 255 }),
  desc: varchar('desc', { length: 255 }),
  nextClass: timestamp('next_class'),
  status: batchStatusEnum('status').default('private').notNull(),
  metadata: jsonb('metadata').default({}),
  accessTillDate: date('access_till_date'),
  accessTillYear: integer('access_till_year').default(1),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
}, (table) => [
  index('batches_slug_idx').on(table.slug),
]);

export const enrollmentTypeEnum = pgEnum('enrollment_type', ['oneTime', 'Subscription', 'free']);
export const paymentStatusEnum = pgEnum('payment_status', ['captured', 'failed', 'created', 'refunded']);
export const subscriptionStatusEnum = pgEnum('subscription_status', ['active', 'expired', 'pending']);

export const batchEnrollments = pgTable('batch_enrollments', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  batchId: uuid('batch_id').references(() => batches.id, { onDelete: 'cascade' }).notNull(),
  amountPayable: integer('amount_payable'),
  enrollmentType: enrollmentTypeEnum('enrollment_type').default('oneTime').notNull(),
  status: smallint('status').default(0).notNull(), // Active, Inactive, Cancelled, Suspended default inactive (0)
  progress: integer('progress').default(0).notNull(),
  timeSpentSeconds: integer('time_spent_seconds').default(0).notNull(),
  amountPaid: integer('amount_paid').default(0).notNull(),
  certificateFee: integer('certificate_fee'),
  paymentStatus: paymentStatusEnum('payment_status').default('created').notNull(),
  paymentMethod: varchar('payment_method', { length: 50 }),
  couponCode: varchar('coupon_code', { length: 100 }),
  transactionId: varchar('transaction_id', { length: 255 }),
  invoiceId: varchar('invoice_id', { length: 255 }),
  subscriptionId: varchar('subscription_id', { length: 255 }),
  subscriptionStatus: subscriptionStatusEnum('subscription_status'),
  subscriptionActiveOn: date('subscription_active_on'),
  subscriptionExpiresOn: date('subscription_expires_on'),
  paidAt: timestamp('paid_at'),
  certificateId: varchar('certificate_id', { length: 255 }).unique(),
  certificateGeneratedAt: timestamp('certificate_generated_at'),
  startedAt: timestamp('started_at'),
  accessTill: date('access_till'),
  overrideAccessDays: integer('override_access_days'),
  utmSource: varchar('utm_source', { length: 100 }),
  utmMedium: varchar('utm_medium', { length: 100 }),
  utmCampaign: varchar('utm_campaign', { length: 150 }),
  remark: text('remark'),
  sequentialLearning: boolean('sequential_learning'),
  sequentialLearningWithAssignments: boolean('sequential_learning_with_assignments'),
  metadata: jsonb('metadata').default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [ 
  index('enrollments_user_id_idx').on(table.userId),
  index('enrollments_batch_id_idx').on(table.batchId),
  index('enrollments_payment_status_idx').on(table.paymentStatus),
  index('enrollments_created_at_idx').on(table.createdAt),
]);

export const batchEnrollmentPayments = pgTable('batch_enrollment_payments', {
  id: uuid('id').defaultRandom().primaryKey(),
  batchEnrollmentId: uuid('batch_enrollment_id').references(() => batchEnrollments.id, { onDelete: 'cascade' }).notNull(),
  amount: integer('amount').notNull(),
  paidAt: timestamp('paid_at').notNull(),
  paymentMethod: varchar('payment_method', { length: 100 }),
  transactionId: varchar('transaction_id', { length: 255 }).unique(),
  invoiceId: varchar('invoice_id', { length: 255 }),
  purpose: varchar('purpose', { length: 50 }).default('enrollment').notNull(),
  isGstApplicable: boolean('is_gst_applicable').default(true).notNull(),
  remarks: text('remarks'),
  metadata: jsonb('metadata').default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('batch_payments_paid_at_idx').on(table.paidAt),
  index('batch_payments_batch_enrollment_id_idx').on(table.batchEnrollmentId),
]);

export const batchSections = pgTable('batch_sections', {
  id: uuid('id').defaultRandom().primaryKey(),
  title: varchar('title', { length: 255 }).notNull(),
  batchId: uuid('batch_id').references(() => batches.id, { onDelete: 'cascade' }),
  order: integer('order'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('batch_sections_batch_id_idx').on(table.batchId),
]);

export const contentLibraryTypeEnum = pgEnum('content_library_type', ['video', 'coding lab', 'assignment', 'article']);
export const contentTypeClassEnum = pgEnum('content_type_class', ['primary', 'secondary']);

export const contentLibrary = pgTable('content_library', {
  id: uuid('id').defaultRandom().primaryKey(),
  title: varchar('title', { length: 255 }).notNull(),
  desc: text('desc'),
  type: contentLibraryTypeEnum('type').notNull(),
  contentType: contentTypeClassEnum('content_type').default('primary').notNull(),
  videoLink: varchar('video_link', { length: 255 }),
  videoDuration: integer('video_duration'),
  assignment: text('assignment'),
  xp: integer('xp'),
  solutionCode: text('solution_code'),
  hints: jsonb('hints'),
  metadata: jsonb('metadata').default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('content_library_type_idx').on(table.type),
  index('content_library_content_type_idx').on(table.contentType),
  index('content_library_title_idx').on(table.title),
]);

export const batchContent = pgTable('batch_content', {
  id: uuid('id').defaultRandom().primaryKey(),
  batchId: uuid('batch_id').references(() => batches.id, { onDelete: 'cascade' }).notNull(),
  contentId: uuid('content_id').references(() => contentLibrary.id, { onDelete: 'cascade' }).notNull(),
  sectionId: uuid('section_id').references(() => batchSections.id, { onDelete: 'cascade' }).notNull(),
  order: integer('order'),
  accessOn: integer('access_on').default(0).notNull(),
  accessTill: integer('access_till').default(0).notNull(),
  accessOnDate: date('access_on_date'),
  accessTillDate: date('access_till_date'),
  canSubmitAssignment: boolean('can_submit_assignment'),
  metadata: jsonb('metadata').default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('batch_content_batch_id_idx').on(table.batchId),
  index('batch_content_content_id_idx').on(table.contentId),
  index('batch_content_section_id_idx').on(table.sectionId),
]);

export const userStatusEnum = pgEnum('user_status', ['not_started', 'learning', 'completed']);
export const assignmentStatusEnum = pgEnum('assignment_status', ['pending', 'submitted', 'under review', 'approved', 'rejected']);
export const codeSubmittedStatusEnum = pgEnum('code_submitted_status', ['Accepted', 'rejected', 'attempted']);

export const courseProgress = pgTable('course_progress', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  enrollmentId: uuid('enrollment_id').references(() => batchEnrollments.id, { onDelete: 'cascade' }).notNull(),
  batchContentId: uuid('batch_content_id').references(() => batchContent.id, { onDelete: 'cascade' }),
  batchLiveSessionId: uuid('batch_live_session_id').references(() => batchLiveSessions.id, { onDelete: 'cascade' }),
  timeSpent: integer('time_spent').default(0).notNull(),
  liveSessionTimeSpent: integer('live_session_time_spent').default(0).notNull(),
  progress: integer('progress').default(0).notNull(),
  status: userStatusEnum('status').default('not_started').notNull(),
  githubLink: varchar('github_link', { length: 255 }),
  deployedLink: varchar('deployed_link', { length: 255 }),
  assignmentStatus: assignmentStatusEnum('assignment_status'),
  userRemark: text('user_remark'),
  teacherRemark: text('teacher_remark'),
  videoFeedback: text('video_feedback'),
  codeSubmitted: text('code_submitted'),
  codeSubmittedStatus: codeSubmittedStatusEnum('code_submitted_status'),
  // One entry per submission (see assignment-history.util.ts); the columns above hold the latest one
  assignmentHistory: jsonb('assignment_history').$type<AssignmentAttempt[]>(),
  lastWatchedPosition: integer('last_watched_position').default(0).notNull(),
  // Server-side timestamp of the last heartbeat; anchors time credit so pings never overlap.
  lastPingAt: timestamp('last_ping_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('course_progress_batch_content_id_idx').on(table.batchContentId),
  index('course_progress_batch_live_session_id_idx').on(table.batchLiveSessionId),
  uniqueIndex('course_progress_enrollment_content_uniq_idx').on(table.enrollmentId, table.batchContentId),
  uniqueIndex('course_progress_enrollment_live_session_uniq_idx').on(table.enrollmentId, table.batchLiveSessionId),
  index('course_progress_user_id_idx').on(table.userId),
  index('course_progress_assignment_status_updated_at_idx').on(table.assignmentStatus, table.updatedAt),
]);

export const jobStatusEnum = pgEnum('job_status', ['pending', 'processing', 'completed', 'failed']);

export const jobAuditLogs = pgTable('job_audit_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  jobId: varchar('job_id', { length: 255 }).notNull(),
  queueName: varchar('queue_name', { length: 100 }).notNull(),
  jobName: varchar('job_name', { length: 100 }).notNull(),
  status: jobStatusEnum('status').default('pending').notNull(),
  payload: jsonb('payload').default({}),
  result: jsonb('result').default({}),
  error: text('error'),
  durationMs: integer('duration_ms'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('job_audit_logs_job_id_idx').on(table.jobId),
  index('job_audit_logs_queue_name_idx').on(table.queueName),
  index('job_audit_logs_status_idx').on(table.status),
  index('job_audit_logs_created_at_idx').on(table.createdAt),
]);

export const systemSettings = pgTable('system_settings', {
  key: varchar('key', { length: 100 }).primaryKey(),
  value: jsonb('value').notNull(),
  description: text('description'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const learnerWatchlist = pgTable('learner_watchlist', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  enrollmentId: uuid('enrollment_id').references(() => batchEnrollments.id, { onDelete: 'cascade' }).notNull(),
  batchId: uuid('batch_id').references(() => batches.id, { onDelete: 'cascade' }).notNull(),
  reason: text('reason'),
  lastFollowup: timestamp('last_followup'),
  addedBy: uuid('added_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('learner_watchlist_user_batch_uniq_idx').on(table.userId, table.batchId),
  index('learner_watchlist_batch_id_idx').on(table.batchId),
  index('learner_watchlist_user_id_idx').on(table.userId),
  index('learner_watchlist_enrollment_id_idx').on(table.enrollmentId),
  index('learner_watchlist_created_at_idx').on(table.createdAt),
]);

// --- BETTER AUTH SCHEMA TABLES ---

export const user = users;

export const session = pgTable('session', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  token: text('token').notNull().unique(),
  expiresAt: timestamp('expires_at').notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  country: text('country'),
  city: text('city'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const account = pgTable('account', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at'),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
  scope: text('scope'),
  password: text('password'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const verification = pgTable('verification', {
  id: uuid('id').defaultRandom().primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const bugStatusEnum = pgEnum('bug_status', ['pending', 'investigating', 'resolved', 'closed']);
export const bugSeverityEnum = pgEnum('bug_severity', ['low', 'medium', 'high', 'critical']);

export const reportedBugs = pgTable('reported_bugs', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  description: text('description').notNull(),
  url: varchar('url', { length: 1024 }),
  severity: bugSeverityEnum('severity').default('medium').notNull(),
  status: bugStatusEnum('status').default('pending').notNull(),
  deviceInfo: jsonb('device_info').default({}),
  screenshotUrl: varchar('screenshot_url', { length: 255 }),
  remarks: text('remarks'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('reported_bugs_user_id_idx').on(table.userId),
  index('reported_bugs_status_idx').on(table.status),
  index('reported_bugs_created_at_idx').on(table.createdAt),
]);

export const batchLiveSessions = pgTable('batch_live_sessions', {
  id: uuid('id').defaultRandom().primaryKey(),
  batchId: uuid('batch_id').references(() => batches.id, { onDelete: 'cascade' }).notNull(),
  sectionId: uuid('section_id').references(() => batchSections.id, { onDelete: 'cascade' }),
  topic: varchar('topic', { length: 255 }).notNull(),
  desc: text('desc'),
  time: timestamp('time').notNull(),
  screenHlsVideo: varchar('screen_hls_video', { length: 255 }),
  faceHlsVideo: varchar('face_hls_video', { length: 255 }),
  recordingHls: varchar('recording_hls', { length: 255 }),
  order: integer('order').default(0).notNull(),
  dummyCount: integer('dummy_count'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('batch_live_sessions_batch_id_idx').on(table.batchId),
  index('batch_live_sessions_section_id_idx').on(table.sectionId),
]);

