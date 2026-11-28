import { z } from 'zod';

// No defaults here: Zod keeps them through .partial(), so an update would reset unsent fields
const batchContentFields = z.object({
  batchId: z.string(),
  contentId: z.string(),
  sectionId: z.string(),
  order: z.number().int().optional().nullable(),
  accessOn: z.number().int().nonnegative(),
  accessTill: z.number().int().nonnegative(),
  accessOnDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD').optional().nullable(),
  accessTillDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD').optional().nullable(),
  canSubmitAssignment: z.boolean().optional().nullable(),
  metadata: z.record(z.string(), z.any()),
  dummyCount: z.number().int().nonnegative().optional().nullable(),
});

export const createBatchContentSchema = batchContentFields.extend({
  accessOn: batchContentFields.shape.accessOn.default(0),
  accessTill: batchContentFields.shape.accessTill.default(0),
  metadata: batchContentFields.shape.metadata.default({}),
});

export const updateBatchContentSchema = batchContentFields.partial();

export const batchContentSearchQuerySchema = z.object({
  batchId: z.string().optional(),
  sectionId: z.string().optional(),
  limit: z.preprocess((val) => val ? parseInt(val as string, 10) : undefined, z.number().int().min(1).max(500).default(200)),
  page: z.preprocess((val) => val ? parseInt(val as string, 10) : undefined, z.number().int().min(1).default(1)),
});

export const batchContentReorderSchema = z.object({
  orders: z.array(
    z.object({
      id: z.string(),
      order: z.number().int(),
    })
  ),
});

export type CreateBatchContentInput = z.infer<typeof createBatchContentSchema>;
export type UpdateBatchContentInput = z.infer<typeof updateBatchContentSchema>;
export type BatchContentSearchQueryInput = z.infer<typeof batchContentSearchQuerySchema>;
export type BatchContentReorderInput = z.infer<typeof batchContentReorderSchema>;

export const createBulkBatchContentSchema = z.object({
  batchId: z.string(),
  sectionId: z.string(),
  items: z.array(
    z.object({
      contentId: z.string(),
      accessOn: z.number().int().nonnegative().default(0),
      accessTill: z.number().int().nonnegative().default(0),
      canSubmitAssignment: z.boolean().optional().nullable(),
    })
  ).min(1, 'At least one item is required'),
});

export type CreateBulkBatchContentInput = z.infer<typeof createBulkBatchContentSchema>;

export const importBatchContentSchema = z.object({
  sourceBatchId: z.string().uuid(),
  targetBatchId: z.string().uuid(),
});

export type ImportBatchContentInput = z.infer<typeof importBatchContentSchema>;
