import { z } from 'zod';

export const enrollmentTypeSchema = z.enum(['oneTime', 'Subscription', 'free']);
export const paymentStatusSchema = z.enum(['captured', 'failed', 'created', 'refunded']);
export const subscriptionStatusSchema = z.enum(['active', 'expired', 'pending']);

// Fields without defaults: Zod keeps defaults through .partial(), which would reset unsent fields on update
const enrollmentFieldsSchema = z.object({
  userId: z.string().uuid(),
  batchId: z.string(),
  amountPayable: z.number().int().nonnegative().optional().nullable(),
  enrollmentType: enrollmentTypeSchema,
  status: z.number().int().min(0).max(4),
  progress: z.number().int().min(0).max(100),
  timeSpentSeconds: z.number().int().nonnegative(),
  amountPaid: z.number().int().nonnegative().optional(),
  certificateFee: z.number().int().nonnegative().optional().nullable(),
  paymentStatus: paymentStatusSchema,
  paymentMethod: z.string().max(50).optional().nullable(),
  couponCode: z.string().max(100).optional().nullable(),
  transactionId: z.string().max(255).optional().nullable(),
  invoiceId: z.string().max(255).optional().nullable(),
  subscriptionId: z.string().max(255).optional().nullable(),
  subscriptionStatus: subscriptionStatusSchema.optional().nullable(),
  subscriptionActiveOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD').optional().nullable(),
  subscriptionExpiresOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD').optional().nullable(),
  paidAt: z.string().refine((val) => !val || !isNaN(Date.parse(val)), 'Must be valid date/time').optional().nullable(),
  certificateId: z.string().max(255).optional().nullable(),
  certificateGeneratedAt: z.string().refine((val) => !val || !isNaN(Date.parse(val)), 'Must be valid date/time').optional().nullable(),
  startedAt: z.string().refine((val) => !val || !isNaN(Date.parse(val)), 'Must be valid date/time').optional().nullable(),
  accessTill: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD').optional().nullable(),
  overrideAccessDays: z.number().int().nonnegative().optional().nullable(),
  utmSource: z.string().max(100).optional().nullable(),
  utmMedium: z.string().max(100).optional().nullable(),
  utmCampaign: z.string().max(150).optional().nullable(),
  remark: z.string().optional().nullable(),
  sequentialLearning: z.boolean().optional().nullable(),
  sequentialLearningWithAssignments: z.boolean().optional().nullable(),
  notifyUser: z.boolean().optional(),
  metadata: z.record(z.string(), z.any()),
});

const { shape } = enrollmentFieldsSchema;

export const createEnrollmentSchema = enrollmentFieldsSchema.extend({
  enrollmentType: shape.enrollmentType.default('oneTime'),
  status: shape.status.default(0),
  progress: shape.progress.default(0),
  timeSpentSeconds: shape.timeSpentSeconds.default(0),
  paymentStatus: shape.paymentStatus.default('created'),
  notifyUser: z.boolean().default(true).optional(),
  metadata: shape.metadata.default({}),
});

export const updateEnrollmentSchema = enrollmentFieldsSchema.partial();

export const enrollmentSearchQuerySchema = z.object({
  q: z.string().default(''),
  batchId: z.string().optional(),
  userId: z.string().uuid().optional(),
  paymentStatus: paymentStatusSchema.optional(),
  sortBy: z.enum(['createdAt', 'progress', 'amountPaid', 'timeSpentSeconds']).optional().default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).optional().default('desc'),
  limit: z.preprocess((val) => val ? parseInt(val as string, 10) : undefined, z.number().int().min(1).max(50).default(10)),
  page: z.preprocess((val) => val ? parseInt(val as string, 10) : undefined, z.number().int().min(1).default(1)),
});

export type CreateEnrollmentInput = z.infer<typeof createEnrollmentSchema>;
export type UpdateEnrollmentInput = z.infer<typeof updateEnrollmentSchema>;
export type EnrollmentSearchQueryInput = z.infer<typeof enrollmentSearchQuerySchema>;
