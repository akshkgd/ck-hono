import { sql } from 'drizzle-orm';
import { batchEnrollments } from '../../db/schema.js';

/**
 * Marketing attribution columns for enrollment selects: the UTM columns plus
 * `source` (where checkout started), which is stored in `metadata.source`.
 */
export const attributionColumns = {
  utmSource: batchEnrollments.utmSource,
  utmMedium: batchEnrollments.utmMedium,
  utmCampaign: batchEnrollments.utmCampaign,
  source: sql<string | null>`${batchEnrollments.metadata}->>'source'`,
};
