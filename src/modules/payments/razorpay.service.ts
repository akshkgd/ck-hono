import { db } from '../../db/index.js';
import { batchEnrollments } from '../../db/schema.js';
import { UserRepository } from '../users/user.repository.js';
import { EnrollmentRepository } from '../enrollments/enrollment.repository.js';
import { PaymentRepository } from './payment.repository.js';
import { BatchRepository } from '../batches/batch.repository.js';
import type { CreateRazorpayOrderInput, VerifyRazorpayPaymentInput } from './razorpay.validation.js';
import argon2 from 'argon2';
import { v4 as uuidv4 } from 'uuid';
import crypto from 'crypto';
import { auth } from '../../lib/auth.js';
import { queuePaymentSuccessEmail, queueEnrollmentEmail, queueAccessGrantedEmail } from '../../queues/index.js';

export class RazorpayService {
  private userRepository: UserRepository;
  private enrollmentRepository: EnrollmentRepository;
  private paymentRepository: PaymentRepository;
  private batchRepository: BatchRepository;

  constructor() {
    this.userRepository = new UserRepository();
    this.enrollmentRepository = new EnrollmentRepository();
    this.paymentRepository = new PaymentRepository();
    this.batchRepository = new BatchRepository();
  }

  /**
   * Helper to perform authenticated HTTP requests to Razorpay API
   */
  private async callRazorpay(endpoint: string, method: 'GET' | 'POST' = 'GET', body?: any) {
    const keyId = process.env.RAZORPAY_KEY_ID?.trim().replace(/^["']|["']$/g, '');
    const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim().replace(/^["']|["']$/g, '');

    if (!keyId || !keySecret) {
      throw new Error('Razorpay API keys are not configured in environment variables');
    }

    const basicAuth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const url = `https://api.razorpay.com/v1${endpoint}`;
    
    try {
      const response = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Basic ${basicAuth}`,
        },
        body: body ? JSON.stringify(body) : undefined,
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Razorpay API Error (${response.status}): ${errorText}`);
      }

      return await response.json();
    } catch (err: any) {
      console.error('[Razorpay API Request Failed]', err);
      throw new Error(err.message || 'Razorpay service communication failure');
    }
  }

  /**
   * Create a Razorpay Order
   */
  public async createOrder(input: CreateRazorpayOrderInput, userFromContext: any | null) {
    let userId: string;
    
    if (!userFromContext) {
      // Guest payment flow
      if (!input.email || !input.phone) {
        throw new Error('Email and phone are required for guest checkout');
      }

      const cleanEmail = input.email.toLowerCase().trim();
      let user = await this.userRepository.findByEmail(cleanEmail);

      if (!user) {
        // Auto-create guest user
        const randomPassword = uuidv4();
        const hashedPassword = await argon2.hash(randomPassword);
        user = await this.userRepository.create({
          email: cleanEmail,
          password: hashedPassword,
          name: input.name?.trim() || cleanEmail.split('@')[0],
          mobile: input.phone,
          role: 'student',
          status: 'active',
          emailVerified: false,
        });
      }
      userId = user.id;
    } else {
      userId = userFromContext.id;
    }

    let enrollment: any;
    let targetBatch: any = null;
    let amountRupees = 0;
    // Attribution to add to an existing enrollment (first touch is kept)
    let utmToFill: { utmSource?: string; utmMedium?: string; utmCampaign?: string } = {};

    if (input.paymentType === 'enrollment') {
      const batchId = input.batchId!;
      targetBatch = await this.batchRepository.findById(batchId);
      if (!targetBatch) {
        throw new Error('Batch not found');
      }

      const price = targetBatch.price;
      if (price === null || price <= 0) {
        throw new Error('This batch price is invalid or not set');
      }

      // Check if user is already enrolled
      const existingEnrollment = await this.enrollmentRepository.findByUserAndBatch(userId, batchId);
      if (existingEnrollment) {
        if (existingEnrollment.paymentStatus === 'captured') {
          throw new Error('You are already enrolled in this course');
        }
        enrollment = existingEnrollment;
        utmToFill = {
          ...(input.utmSource && !existingEnrollment.utmSource && { utmSource: input.utmSource }),
          ...(input.utmMedium && !existingEnrollment.utmMedium && { utmMedium: input.utmMedium }),
          ...(input.utmCampaign && !existingEnrollment.utmCampaign && { utmCampaign: input.utmCampaign }),
        };
      } else {
        // Create new inactive enrollment
        enrollment = await this.enrollmentRepository.create({
          userId,
          batchId,
          amountPayable: price,
          amountPaid: 0,
          enrollmentType: 'oneTime',
          paymentStatus: 'created',
          status: 0,
          utmSource: input.utmSource,
          utmMedium: input.utmMedium,
          utmCampaign: input.utmCampaign,
        });
      }

      amountRupees = enrollment.amountPayable - enrollment.amountPaid;
    } else if (input.paymentType === 'pending_payment') {
      const enrollmentId = input.enrollmentId!;
      enrollment = await this.enrollmentRepository.findById(enrollmentId);
      if (!enrollment) {
        throw new Error('Enrollment not found');
      }

      targetBatch = await this.batchRepository.findById(enrollment.batchId);

      const remainingAmount = enrollment.amountPayable - enrollment.amountPaid;
      if (remainingAmount <= 0) {
        throw new Error('Payment already completed for this enrollment');
      }

      amountRupees = remainingAmount;
    } else if (input.paymentType === 'renew') {
      const enrollmentId = input.enrollmentId!;
      enrollment = await this.enrollmentRepository.findById(enrollmentId);
      if (!enrollment) {
        throw new Error('Enrollment not found');
      }

      targetBatch = await this.batchRepository.findById(enrollment.batchId);
      if (!targetBatch) {
        throw new Error('Batch not found');
      }

      const renewalFee = targetBatch.renewalFee;
      const price = (renewalFee !== null && renewalFee !== undefined) ? renewalFee : targetBatch.price;
      if (price === null || price <= 0) {
        throw new Error('Batch renewal price is invalid or not set');
      }

      amountRupees = price;
    }

    if (amountRupees <= 0) {
      throw new Error('Invalid payment amount calculated');
    }

    // Resolve user details for order notes
    let targetUser = userFromContext;
    if (!targetUser || !targetUser.name || !targetUser.email) {
      targetUser = await this.userRepository.findById(userId);
    }

    // Call Razorpay API to generate order
    const amountPaise = amountRupees * 100;
    const receipt = `r_${enrollment.id}`;
    const notes = {
      enrollmentId: enrollment.id.toString(),
      purpose: input.paymentType,
      userId,
      batchId: enrollment.batchId.toString(),
      name: targetUser?.name || '',
      email: targetUser?.email || '',
      batchName: targetBatch?.name || '',
    };

    const razorpayOrder = await this.callRazorpay('/orders', 'POST', {
      amount: amountPaise,
      currency: 'INR',
      receipt,
      notes,
    });

    // Update enrollment metadata with Razorpay details
    await this.enrollmentRepository.update(enrollment.id, {
      ...utmToFill,
      metadata: {
        ...(enrollment.metadata || {}),
        // Where checkout started (e.g. codekaro, ashishshukla.dev); first touch is kept
        ...(input.paymentType === 'enrollment' && input.source && !enrollment.metadata?.source && { source: input.source }),
        razorpayOrderId: razorpayOrder.id,
        razorpayOrderPurpose: input.paymentType,
        razorpayOrderAmount: amountRupees,
      },
    });

    return {
      keyId: process.env.RAZORPAY_KEY_ID?.trim().replace(/^["']|["']$/g, ''),
      orderId: razorpayOrder.id,
      amount: razorpayOrder.amount,
      currency: razorpayOrder.currency,
      enrollmentId: enrollment.id,
    };
  }

  /**
   * Verify checkout signature
   */
  public async verifyPayment(input: VerifyRazorpayPaymentInput) {
    const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim().replace(/^["']|["']$/g, '');
    if (!keySecret) {
      throw new Error('Razorpay secret key not configured');
    }

    // Verify signature
    const generatedSignature = crypto
      .createHmac('sha256', keySecret)
      .update(`${input.razorpay_order_id}|${input.razorpay_payment_id}`)
      .digest('hex');

    if (generatedSignature !== input.razorpay_signature) {
      throw new Error('Invalid signature verification failed');
    }

    // Fetch enrollment
    const enrollment = await this.enrollmentRepository.findById(input.enrollmentId);
    if (!enrollment) {
      throw new Error('Enrollment not found');
    }

    // Security check: order ID verification
    const metadataOrderId = enrollment.metadata?.razorpayOrderId;
    if (metadataOrderId !== input.razorpay_order_id) {
      throw new Error('Order ID mismatch or invalid request context');
    }

    // Fetch the payment details from Razorpay to get the actual amount paid and method
    const paymentDetails = await this.callRazorpay(`/payments/${input.razorpay_payment_id}`, 'GET');
    const amountPaise = paymentDetails.amount;
    const paymentMethod = paymentDetails.method || 'Razorpay';
    const purpose = enrollment.metadata?.razorpayOrderPurpose || 'enrollment';

    await this.processSuccessfulPayment(
      enrollment.id,
      input.razorpay_payment_id,
      amountPaise,
      paymentMethod,
      purpose
    );

    const user = await this.userRepository.findById(enrollment.userId);
    let token: string | undefined;
    let userProfile: any | undefined;

    // Security: Only auto-login if the role is student (prevent admin/teacher account takeover)
    if (user && user.role === 'student') {
      try {
        const api = auth.api as any;
        const session = await api.createSession({
          body: {
            userId: user.id,
          },
        });

        if (session) {
          token = session.token;
          userProfile = session.user || user;
        }
      } catch (err: any) {
        console.error('[Razorpay Auto-Login] Failed to create Better Auth session:', err?.message || err);
        const { password, ...userWithoutPassword } = user;
        userProfile = userWithoutPassword;
      }
    }

    const batch = await this.batchRepository.findById(enrollment.batchId);

    return {
      status: 'success',
      message: 'Payment successfully verified',
      data: {
        enrollmentId: enrollment.id,
        paymentId: input.razorpay_payment_id,
        orderId: input.razorpay_order_id,
        batchName: batch?.name || null,
        batchTopic: batch?.topic || null,
        paymentType: purpose,
        token,
        user: userProfile,
      },
    };
  }

  /**
   * Common process flow for successful payments (Verify + Webhook)
   */
  public async processSuccessfulPayment(
    enrollmentId: string,
    paymentId: string,
    amountPaise: number,
    paymentMethod: string,
    purpose: string
  ) {
    const existingPayment = await this.paymentRepository.findByTransactionId(paymentId);
    if (existingPayment) {
      return;
    }

    const enrollment = await this.enrollmentRepository.findById(enrollmentId);
    if (!enrollment) {
      throw new Error(`Enrollment ${enrollmentId} not found`);
    }

    const paymentAmountRupees = Math.round(amountPaise / 100);

    await db.transaction(async (tx) => {
      // 1. Log transaction in payments table
      await this.paymentRepository.create({
        batchEnrollmentId: enrollmentId,
        amount: paymentAmountRupees,
        paidAt: new Date(),
        paymentMethod: paymentMethod,
        transactionId: paymentId,
        invoiceId: `inv-rp-${paymentId}`,
        purpose: purpose,
        isGstApplicable: true,
        remarks: `Razorpay payment processed for ${purpose}`,
      }, tx);

      // 2. Recalculate amount paid
      await this.enrollmentRepository.recalculateAmountPaid(enrollmentId, tx);

      // 3. Update status & dates if captured
      const updatedEnrollment = await this.enrollmentRepository.findById(enrollmentId, tx);
      if (updatedEnrollment) {
        const updateData: any = {};
        
        if (updatedEnrollment.paymentStatus === 'captured') {
          updateData.status = 1; // Set Active
          if (!updatedEnrollment.startedAt) {
            updateData.startedAt = new Date();
          }
        }

        if (purpose === 'renew') {
          const now = new Date();
          let currentEnd = updatedEnrollment.accessTill ? new Date(updatedEnrollment.accessTill) : null;
          
          if (!currentEnd) {
            const started = updatedEnrollment.startedAt 
              ? new Date(updatedEnrollment.startedAt) 
              : (updatedEnrollment.paidAt ? new Date(updatedEnrollment.paidAt) : new Date(updatedEnrollment.createdAt));
            currentEnd = new Date(started);
            currentEnd.setFullYear(currentEnd.getFullYear() + 1);
          }

          const baseDate = currentEnd.getTime() > now.getTime() ? currentEnd : now;
          const newAccessTill = new Date(baseDate);
          newAccessTill.setFullYear(newAccessTill.getFullYear() + 1);
          
          updateData.accessTill = newAccessTill;
        }

        if (Object.keys(updateData).length > 0) {
          await this.enrollmentRepository.update(enrollmentId, updateData, tx);
        }
      }
    });

    // Queue asynchronous background notification emails (Payment Success + Enrollment/Access Granted)
    try {
      const user = await this.userRepository.findById(enrollment.userId);
      const batch = await this.batchRepository.findById(enrollment.batchId);

      if (user && user.email) {
        const studentName = user.name || user.email.split('@')[0];
        const itemName = batch?.name || 'Cohort Batch Enrollment';

        // 1. Payment Success Receipt Email
        await queuePaymentSuccessEmail(user.email, {
          studentName,
          itemName,
          amountPaid: paymentAmountRupees,
          currency: 'INR',
          transactionId: paymentId,
          invoiceId: `inv-rp-${paymentId}`,
          dashboardUrl: process.env.FRONTEND_URL || 'https://codingkampus.com/dashboard',
        });

        // 2. Enrollment / Access Granted Email
        if (purpose === 'renew') {
          await queueAccessGrantedEmail(user.email, {
            userName: studentName,
            resourceName: itemName,
            accessType: 'Batch Subscription Renewal',
            dashboardUrl: process.env.FRONTEND_URL || 'https://codingkampus.com/dashboard',
          });
        } else {
          const isCallBooking = batch?.type === 'callBooking';
          const defaultCallBookingUrl = 'https://cal.com/ashish-shukla-ye5ege/apply';

          await queueEnrollmentEmail(user.email, {
            studentName,
            courseName: itemName,
            startDate: batch?.startDate ? new Date(batch.startDate).toLocaleDateString() : 'Immediate',
            whatsappLink: batch?.whatsAppLink || undefined,
            telegramLink: batch?.telegramLink || undefined,
            meetingLink: batch?.meetingLink || undefined,
            callBookingLink: isCallBooking ? (batch?.meetingLink || defaultCallBookingUrl) : undefined,
            dashboardUrl: process.env.FRONTEND_URL || 'https://codingkampus.com/dashboard',
          });
        }
      }
    } catch (emailErr: any) {
      console.error('[Payment Process] Failed to queue notification emails:', emailErr);
    }
  }

  /**
   * Handle Webhook notifications from Razorpay
   */
  public async handleWebhook(rawBody: string, signature: string) {
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim().replace(/^["']|["']$/g, '');
    if (!webhookSecret) {
      throw new Error('Razorpay webhook secret not configured');
    }

    const expectedSignature = crypto
      .createHmac('sha256', webhookSecret)
      .update(rawBody)
      .digest('hex');

    if (expectedSignature !== signature) {
      throw new Error('Invalid webhook signature');
    }

    const event = JSON.parse(rawBody);

    if (event.event === 'payment.captured') {
      const payment = event.payload.payment.entity;
      const notes = payment.notes || {};
      const enrollmentId = String(notes.enrollmentId || '');
      
      if (!enrollmentId) {
        console.warn('[Razorpay Webhook] Received payment captured event without valid enrollmentId:', notes);
        return { status: 'ignored', reason: 'No enrollment ID in notes' };
      }

      const paymentId = payment.id;
      const amountPaise = payment.amount;
      const paymentMethod = payment.method || 'Razorpay';
      const purpose = notes.purpose || 'enrollment';

      await this.processSuccessfulPayment(
        enrollmentId,
        paymentId,
        amountPaise,
        paymentMethod,
        purpose
      );

      return { status: 'success' };
    }

    return { status: 'ignored', reason: 'Unhandled event type' };
  }
}
