import { z } from 'zod';

// Attribution must never break checkout: blanks and non-text values are dropped, long text is cut to the column size
const utmField = (maxLength: number) =>
  z.preprocess((val) => {
    if (typeof val !== 'string') return undefined;
    return val.trim().slice(0, maxLength) || undefined;
  }, z.string().optional());

export const createRazorpayOrderSchema = z.object({
  paymentType: z.enum(['enrollment', 'pending_payment', 'renew']).default('enrollment'),
  batchId: z.coerce.string().optional(),
  enrollmentId: z.coerce.string().optional(),
  email: z.string().email().optional(),
  phone: z.string().min(10).max(15).optional(),
  name: z.string().max(255).optional(),
  source: utmField(100),
  utmSource: utmField(100),
  utmMedium: utmField(100),
  utmCampaign: utmField(150),
  utm_source: utmField(100),
  utm_medium: utmField(100),
  utm_campaign: utmField(150),
}).refine((data) => {
  if (data.paymentType === 'enrollment') {
    return data.batchId !== undefined && data.batchId.length > 0;
  }
  return true;
}, {
  message: 'batchId is required when paymentType is enrollment',
  path: ['batchId'],
}).refine((data) => {
  if (data.paymentType === 'pending_payment' || data.paymentType === 'renew') {
    return data.enrollmentId !== undefined && data.enrollmentId.length > 0;
  }
  return true;
}, {
  message: 'enrollmentId is required when paymentType is pending_payment or renew',
  path: ['enrollmentId'],
}).transform(({ utm_source, utm_medium, utm_campaign, ...input }) => ({
  ...input,
  // camelCase wins; utm_* are the names used in landing-page URLs
  utmSource: input.utmSource ?? utm_source,
  utmMedium: input.utmMedium ?? utm_medium,
  utmCampaign: input.utmCampaign ?? utm_campaign,
}));

export const verifyRazorpayPaymentSchema = z.object({
  enrollmentId: z.coerce.string(),
  razorpay_payment_id: z.string().min(1),
  razorpay_order_id: z.string().min(1),
  razorpay_signature: z.string().min(1),
});

export type CreateRazorpayOrderInput = z.infer<typeof createRazorpayOrderSchema>;
export type VerifyRazorpayPaymentInput = z.infer<typeof verifyRazorpayPaymentSchema>;
