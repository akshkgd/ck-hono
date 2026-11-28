import { z } from 'zod';

export const contentLibraryTypeSchema = z.enum(['video', 'coding lab', 'assignment', 'article']);
export const contentTypeClassSchema = z.enum(['primary', 'secondary']);

// No defaults here: Zod keeps them through .partial(), so an update would reset unsent fields
const contentLibraryFields = z.object({
  title: z.string().min(1).max(255),
  desc: z.string().optional().nullable(),
  type: contentLibraryTypeSchema,
  contentType: contentTypeClassSchema,
  videoLink: z.string().max(255).optional().nullable(),
  videoDuration: z.number().int().nonnegative().optional().nullable(),
  assignment: z.string().optional().nullable(),
  xp: z.number().int().nonnegative().optional().nullable(),
  solutionCode: z.string().optional().nullable(),
  hints: z.any().optional().nullable(),
  metadata: z.record(z.string(), z.any()),
});

export const createContentLibrarySchema = contentLibraryFields.extend({
  contentType: contentLibraryFields.shape.contentType.default('primary'),
  metadata: contentLibraryFields.shape.metadata.default({}),
});

export const updateContentLibrarySchema = contentLibraryFields.partial();

export const contentLibrarySearchQuerySchema = z.object({
  q: z.string().default(''),
  type: contentLibraryTypeSchema.optional(),
  contentType: contentTypeClassSchema.optional(),
  limit: z.preprocess((val) => val ? parseInt(val as string, 10) : undefined, z.number().int().min(1).max(500).default(200)),
  page: z.preprocess((val) => val ? parseInt(val as string, 10) : undefined, z.number().int().min(1).default(1)),
});

export type CreateContentLibraryInput = z.infer<typeof createContentLibrarySchema>;
export type UpdateContentLibraryInput = z.infer<typeof updateContentLibrarySchema>;
export type ContentLibrarySearchQueryInput = z.infer<typeof contentLibrarySearchQuerySchema>;
