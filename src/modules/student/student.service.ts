import { StudentRepository } from './student.repository.js';
import { deriveAssignmentStatus } from './video-progress.util.js';
import { isLessonOverdue, getLessonDueDate, getSectionDueDate } from './overdue.util.js';
import { UserRepository } from '../users/user.repository.js';
import type { StudentProgressInput, StudentAssignmentInput, UpdateProfileInput } from './student.validation.js';
import { AdminLiveSessionsRepository } from '../admin/live-sessions/admin-live-sessions.repository.js';
import { generateBunnySignedUrl } from '../../utils/bunny-token.util.js';
import { isEnrollmentBlocked, BLOCKED_ENROLLMENT_MESSAGE } from '../enrollments/enrollment-access.js';
import { getAssignmentHistory, canSubmitNow, canResubmit } from './assignment-history.util.js';

export class StudentService {
  private studentRepository: StudentRepository;
  private userRepository: UserRepository;
  private liveSessionsRepository: AdminLiveSessionsRepository;

  constructor() {
    this.studentRepository = new StudentRepository();
    this.userRepository = new UserRepository();
    this.liveSessionsRepository = new AdminLiveSessionsRepository();
  }


  public async getEnrolledCourses(userId: string) {
    const courses = await this.studentRepository.findEnrolledCourses(userId);
    const now = new Date();
    const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    return courses.map(course => {
      const payable = course.amountPayable || 0;
      const paid = course.amountPaid || 0;
      const remaining = Math.max(0, payable - paid);

      const paidAtDate = course.paidAt ? new Date(course.paidAt) : null;
      const startDate = paidAtDate || (course.courseStartDate ? new Date(course.courseStartDate) : (course.enrolledAt ? new Date(course.enrolledAt) : new Date()));

      let endDate: Date;
      if (course.accessTill) {
        endDate = new Date(course.accessTill);
      } else {
        endDate = new Date(startDate);
        endDate.setFullYear(endDate.getFullYear() + 1);
      }

      const endDateMidnight = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
      const isAccessActive = !isEnrollmentBlocked(course.status) && todayMidnight.getTime() <= endDateMidnight.getTime();

      return {
        ...course,
        accessTill: course.accessTill || endDate,
        isAccessActive,
        amountPayable: payable,
        amountPaid: paid,
        amountRemaining: remaining
      };
    });
  }

  public async getCourseDetails(userId: string, batchId: string) {
    const enrollment = await this.studentRepository.findEnrollment(userId, batchId);
    if (!enrollment) {
      throw new Error('Enrollment not found for this course');
    }
    if (enrollment.paymentStatus !== 'captured') {
      throw new Error('Access denied: Course requires a captured enrollment payment');
    }
    if (isEnrollmentBlocked(enrollment.status)) {
      throw new Error(BLOCKED_ENROLLMENT_MESSAGE);
    }

    const startedAtDate = enrollment.startedAt ? new Date(enrollment.startedAt) : null;
    const paidAtDate = enrollment.paidAt ? new Date(enrollment.paidAt) : null;
    const startDate = startedAtDate || paidAtDate || enrollment.createdAt;

    // Determine end date: accessTill || (startDate + 1 year)
    let endDate: Date;
    if (enrollment.accessTill) {
      endDate = new Date(enrollment.accessTill);
    } else {
      endDate = new Date(startDate);
      endDate.setFullYear(endDate.getFullYear() + 1);
    }

    // Calculate days passed from start date to today
    const now = new Date();
    const diffTime = now.getTime() - startDate.getTime();
    const calculatedDaysPassed = Math.floor(diffTime / (1000 * 60 * 60 * 24));
    const daysPassed = enrollment.overrideAccessDays !== null && enrollment.overrideAccessDays !== undefined && enrollment.overrideAccessDays > 0
      ? Math.max(calculatedDaysPassed, enrollment.overrideAccessDays)
      : calculatedDaysPassed;

    // Check if access is active: today is less than or equal to accessTill date
    const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const endDateMidnight = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
    const isAccessActive = todayMidnight.getTime() <= endDateMidnight.getTime();

    const isLiveOrCohort = enrollment.batchType === 'live' || enrollment.batchType === 'cohort';

    // Fetch sections, content, and live sessions in parallel
    const [sections, contents, liveSessions] = await Promise.all([
      this.studentRepository.getBatchSections(batchId),
      this.studentRepository.getBatchContentWithProgress(batchId, userId, enrollment.id),
      isLiveOrCohort
        ? this.studentRepository.getBatchLiveSessionsWithProgress(batchId, userId, enrollment.id)
        : Promise.resolve([]),
    ]);

    // Map content items to their corresponding sections
    const sectionsMap = new Map<string, any[]>();
    for (const section of sections) {
      sectionsMap.set(String(section.id), []);
    }

    const unassignedContents: any[] = [];
    let lastVideoItem: any = null;

    for (const item of contents) {
      const progressStatus = item.progress?.status || 'not_started';

      let isSequentiallyLocked = false;
      if (enrollment.sequentialLearning || enrollment.sequentialLearningWithAssignments) {
        if (lastVideoItem) {
          const isPrevVideoCompleted = lastVideoItem.progress?.status === 'completed';
          let isPrevVideoAssignmentSatisfied = true;
          if (enrollment.sequentialLearningWithAssignments && lastVideoItem.canSubmitAssignment) {
            const assignmentStatus = lastVideoItem.progress?.assignmentStatus;
            isPrevVideoAssignmentSatisfied = assignmentStatus !== null && assignmentStatus !== undefined && assignmentStatus !== 'pending';
          }
          if (!isPrevVideoCompleted || !isPrevVideoAssignmentSatisfied) {
            isSequentiallyLocked = true;
          }
        }
      }

      if (item.content.type === 'video') {
        lastVideoItem = item;
      }

      const assignmentStatus = deriveAssignmentStatus({
        canSubmitAssignment: item.canSubmitAssignment,
        assignmentStatus: item.progress?.assignmentStatus,
        status: item.progress?.status,
      });

      const itemMapped = {
        id: item.id,
        contentId: item.contentId,
        sectionId: item.sectionId,
        order: item.order,
        accessOn: item.accessOn,
        accessTill: item.accessTill,
        accessOnDate: item.accessOnDate,
        accessTillDate: item.accessTillDate,
        canSubmitAssignment: item.canSubmitAssignment,
        isSequentiallyLocked,
        isOverdue: isLessonOverdue({
          batchType: enrollment.batchType,
          daysPassed,
          accessOn: item.accessOn,
          accessOnDate: item.accessOnDate,
          status: item.progress?.status,
          canSubmitAssignment: item.canSubmitAssignment,
          assignmentStatus,
        }),
        type: 'content_library',
        content: {
          ...item.content,
          videoLink: null,
        },
        progress: {
          status: progressStatus,
          timeSpent: item.progress?.timeSpent || 0,
          progress: item.progress?.progress || 0,
          lastWatchedPosition: item.progress?.lastWatchedPosition || 0,
          githubLink: item.progress?.githubLink || null,
          deployedLink: item.progress?.deployedLink || null,
          DeployedLink: item.progress?.deployedLink || null,
          assignmentStatus,
          teacherRemark: item.progress?.teacherRemark || null,
          videoFeedback: item.progress?.videoFeedback || null,
          assignmentHistory: getAssignmentHistory(item.progress),
          canResubmit: item.canSubmitAssignment !== false
            && canResubmit(assignmentStatus, getAssignmentHistory(item.progress)),
        }
      };

      const sId = item.sectionId ? String(item.sectionId) : null;
      if (sId !== null && sectionsMap.has(sId)) {
        sectionsMap.get(sId)!.push(itemMapped);
      } else {
        unassignedContents.push(itemMapped);
      }
    }

    for (const sessionItem of liveSessions) {
      const itemMapped = {
        id: sessionItem.id,
        sectionId: sessionItem.sectionId,
        order: sessionItem.order,
        isSequentiallyLocked: false,
        isOverdue: false,
        type: 'live_session',
        content: {
          title: sessionItem.topic,
          type: 'video',
          contentType: 'live_session',
          desc: sessionItem.desc,
          time: sessionItem.time,
          screenHlsVideo: sessionItem.screenHlsVideo,
          faceHlsVideo: sessionItem.faceHlsVideo,
          recordingHls: sessionItem.recordingHls,
          dummyCount: sessionItem.dummyCount,
          xp: 0
        },
        progress: {
          status: sessionItem.progress?.status || 'not_started',
          timeSpent: sessionItem.progress?.liveSessionTimeSpent || 0,
          liveSessionTimeSpent: sessionItem.progress?.liveSessionTimeSpent || 0,
          progress: sessionItem.progress?.progress || 0,
          lastWatchedPosition: 0,
          githubLink: null,
          deployedLink: null,
          DeployedLink: null,
          assignmentStatus: null,
          teacherRemark: null,
          videoFeedback: null,
        }
      };

      const sId = sessionItem.sectionId ? String(sessionItem.sectionId) : null;
      if (sId !== null && sectionsMap.has(sId)) {
        sectionsMap.get(sId)!.push(itemMapped);
      } else {
        unassignedContents.push(itemMapped);
      }
    }

    // Sort items inside each section by their 'order' property
    for (const [_, items] of sectionsMap.entries()) {
      items.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    }
    unassignedContents.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

    const sectionsWithContents = sections.map(section => {
      const items = sectionsMap.get(String(section.id)) || [];
      // Live sessions have no `accessOn`, so only course lessons set the due date
      const lessonDueDates = items
        .filter(item => item.type === 'content_library')
        .map(item => getLessonDueDate({
          batchType: enrollment.batchType,
          startDate,
          daysPassed,
          accessOn: item.accessOn,
          accessOnDate: item.accessOnDate,
        }));

      return {
        ...section,
        dueDate: getSectionDueDate(lessonDueDates),
        contents: items,
      };
    });

    const totalOverdueLessons = [...sectionsWithContents.flatMap(section => section.contents), ...unassignedContents]
      .filter(item => item.isOverdue).length;

    return {
      totalOverdueLessons,
      enrollment: {
        id: enrollment.id,
        status: enrollment.status,
        progress: enrollment.progress,
        timeSpentSeconds: enrollment.timeSpentSeconds,
        paymentStatus: enrollment.paymentStatus,
        startedAt: enrollment.startedAt || enrollment.paidAt || enrollment.createdAt,
        accessTill: enrollment.accessTill || endDate,
        daysPassed,
        isAccessActive,
        amountPayable: enrollment.amountPayable || 0,
        amountPaid: enrollment.amountPaid || 0,
        amountRemaining: Math.max(0, (enrollment.amountPayable || 0) - (enrollment.amountPaid || 0)),
        sequentialLearning: enrollment.sequentialLearning || false,
        sequentialLearningWithAssignments: enrollment.sequentialLearningWithAssignments || false,
      },
      sections: sectionsWithContents,
      ...(unassignedContents.length > 0 ? { unassignedContents } : {}),
    };
  }

  public async checkContentAccess(
    userId: string,
    batchContentId: string,
    options: {
      /** Already-fetched details, to avoid repeating the same join. */
      details?: Awaited<ReturnType<StudentRepository['getBatchContentAccessDetails']>>;
      /** Skip the previous-video gate (content the student has already started). */
      skipSequentialCheck?: boolean;
    } = {}
  ) {
    const details = options.details ?? await this.studentRepository.getBatchContentAccessDetails(batchContentId, userId);
    if (!details) {
      // Check if ID belongs to a live session
      const liveDetails = await this.studentRepository.getLiveSessionAccessDetails(batchContentId, userId);
      if (!liveDetails) {
        throw new Error('Batch content not found');
      }

      const enrollment = liveDetails.enrollment;
      if (!enrollment) {
        throw new Error('Access denied: You are not enrolled in this course');
      }

      if (enrollment.paymentStatus !== 'captured') {
        throw new Error('Access denied: Course requires a captured enrollment payment');
      }
      if (isEnrollmentBlocked(enrollment.status)) {
        throw new Error(BLOCKED_ENROLLMENT_MESSAGE);
      }

      const startedAtDate = enrollment.startedAt ? new Date(enrollment.startedAt) : null;
      const paidAtDate = enrollment.paidAt ? new Date(enrollment.paidAt) : null;
      const startDate = startedAtDate || paidAtDate || (enrollment.createdAt ? new Date(enrollment.createdAt) : new Date());

      let endDate: Date;
      if (enrollment.accessTill) {
        endDate = new Date(enrollment.accessTill);
      } else {
        endDate = new Date(startDate);
        endDate.setFullYear(endDate.getFullYear() + 1);
      }

      const now = new Date();
      const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const endDateMidnight = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());

      if (todayMidnight.getTime() > endDateMidnight.getTime()) {
        return { allowed: false, reason: 'Course access has expired' };
      }

      // Check if recorded video is available
      if (liveDetails.recordingHls && liveDetails.recordingHls.trim() !== '') {
        const signedResult = generateBunnySignedUrl(liveDetails.recordingHls);
        if (signedResult) {
          return {
            allowed: true,
            contentType: 'live',
            signedUrl: signedResult.signedUrl,
            expiresAt: signedResult.expiresAt,
          };
        }
        return {
          allowed: true,
          contentType: 'live',
          signedUrl: liveDetails.recordingHls,
          videoLink: liveDetails.recordingHls,
        };
      }

      // Recording not available -> Return live session URL and metadata
      return {
        allowed: true,
        contentType: 'live',
        liveSessionUrl: `https://live.codekaro.in/s/${liveDetails.id}`,
        title: liveDetails.topic,
        desc: liveDetails.desc,
        time: liveDetails.time,
      };
    }

    const enrollment = details.enrollment;
    if (!enrollment) {
      throw new Error('Access denied: You are not enrolled in this course');
    }

    if (enrollment.paymentStatus !== 'captured') {
      throw new Error('Access denied: Course requires a captured enrollment payment');
    }
    if (isEnrollmentBlocked(enrollment.status)) {
      throw new Error(BLOCKED_ENROLLMENT_MESSAGE);
    }

    const startedAtDate = enrollment.startedAt ? new Date(enrollment.startedAt) : null;
    const paidAtDate = enrollment.paidAt ? new Date(enrollment.paidAt) : null;
    const startDate = startedAtDate || paidAtDate || (enrollment.createdAt ? new Date(enrollment.createdAt) : new Date());

    // Determine access limit date: accessTill || (startDate + 1 year)
    let endDate: Date;
    if (enrollment.accessTill) {
      endDate = new Date(enrollment.accessTill);
    } else {
      endDate = new Date(startDate);
      endDate.setFullYear(endDate.getFullYear() + 1);
    }

    const now = new Date();
    const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const endDateMidnight = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());

    // 1. Overall enrollment expiration check
    if (todayMidnight.getTime() > endDateMidnight.getTime()) {
      return { allowed: false, reason: 'Course access has expired' };
    }

    const diffTime = now.getTime() - startDate.getTime();
    const calculatedDaysPassed = Math.floor(diffTime / (1000 * 60 * 60 * 24));
    const daysPassed = enrollment.overrideAccessDays !== null && enrollment.overrideAccessDays !== undefined && enrollment.overrideAccessDays > 0
      ? Math.max(calculatedDaysPassed, enrollment.overrideAccessDays)
      : calculatedDaysPassed;

    // 2. Relative unlock day check (accessOn)
    if (daysPassed < details.accessOn) {
      return { allowed: false, reason: `Content unlocks in ${details.accessOn - daysPassed} days` };
    }

    // 3. Relative expiry day check (accessTill)
    if (details.accessTill > 0 && daysPassed > details.accessTill) {
      return { allowed: false, reason: 'Content access period has closed' };
    }

    // 4. Calendar date unlock check (accessOnDate)
    if (details.accessOnDate) {
      const accessOnDateObj = new Date(details.accessOnDate);
      const accessOnMidnight = new Date(accessOnDateObj.getFullYear(), accessOnDateObj.getMonth(), accessOnDateObj.getDate());
      if (todayMidnight.getTime() < accessOnMidnight.getTime()) {
        return { allowed: false, reason: `Content unlocks on ${details.accessOnDate}` };
      }
    }

    // 5. Calendar date expiry check (accessTillDate)
    if (details.accessTillDate) {
      const accessTillDateObj = new Date(details.accessTillDate);
      const accessTillMidnight = new Date(accessTillDateObj.getFullYear(), accessTillDateObj.getMonth(), accessTillDateObj.getDate());
      if (todayMidnight.getTime() > accessTillMidnight.getTime()) {
        return { allowed: false, reason: 'Content access date has passed' };
      }
    }

    // 6. Sequential Learning Checks
    if (!options.skipSequentialCheck && (enrollment.sequentialLearning || enrollment.sequentialLearningWithAssignments)) {
      const contents = await this.studentRepository.getBatchContentWithProgress(details.batchId, userId, enrollment.id!);
      
      let lastVideoItem: any = null;
      for (const item of contents) {
        if (item.id === batchContentId) {
          if (lastVideoItem) {
            const isPrevVideoCompleted = lastVideoItem.progress?.status === 'completed';
            let isPrevVideoAssignmentSatisfied = true;
            if (enrollment.sequentialLearningWithAssignments && lastVideoItem.canSubmitAssignment) {
              const assignmentStatus = lastVideoItem.progress?.assignmentStatus;
              isPrevVideoAssignmentSatisfied = assignmentStatus !== null && assignmentStatus !== undefined && assignmentStatus !== 'pending';
            }
            if (!isPrevVideoCompleted || !isPrevVideoAssignmentSatisfied) {
              return {
                allowed: false,
                reason: enrollment.sequentialLearningWithAssignments
                  ? 'Access denied: Complete the previous video and submit its assignment to unlock this content'
                  : 'Access denied: Complete the previous video to unlock this content'
              };
            }
          }
          break;
        }

        if (item.content.type === 'video') {
          lastVideoItem = item;
        }
      }
    }

    if (details.videoLink) {
      const signedResult = generateBunnySignedUrl(details.videoLink);
      if (signedResult) {
        return {
          allowed: true,
          signedUrl: signedResult.signedUrl,
          expiresAt: signedResult.expiresAt,
        };
      }
      return {
        allowed: true,
        signedUrl: details.videoLink,
        videoLink: details.videoLink,
      };
    }

    return { allowed: true };
  }

  public async updateStudentProgress(userId: string, input: StudentProgressInput) {
    // 1. Verify content and active captured enrollment
    const details = await this.studentRepository.getBatchContentAccessDetails(input.batchContentId, userId);
    if (!details) {
      throw new Error('Batch content not found');
    }

    const enrollment = details.enrollment;
    if (!enrollment) {
      throw new Error('Access denied: You are not enrolled in the course associated with this content');
    }

    if (enrollment.paymentStatus !== 'captured') {
      throw new Error('Access denied: Course requires a captured enrollment payment');
    }
    if (isEnrollmentBlocked(enrollment.status)) {
      throw new Error(BLOCKED_ENROLLMENT_MESSAGE);
    }

    // Reuse the details already fetched above. Once the student has actually started this content
    // (a row that is not just a placeholder, e.g. the 'not_started' row created by unlock-assignments),
    // the "previous video completed" gate is not re-evaluated on every ping.
    const access = await this.checkContentAccess(userId, input.batchContentId, {
      details,
      skipSequentialCheck: !!details.progressId && !!details.progressStatus && details.progressStatus !== 'not_started',
    });
    if (!access.allowed) {
      throw new Error(`Access denied: ${access.reason}`);
    }

    const enrollmentId = enrollment.id!;

    // 2. Record the heartbeat atomically (row upsert + enrollment aggregates + XP in one transaction).
    //    Watch time is credited server-side; the client's `timeSpent` is only an upper bound.
    return this.studentRepository.recordVideoHeartbeat({
      userId,
      enrollmentId,
      batchId: details.batchId,
      batchContentId: input.batchContentId,
      claimedTimeSpent: input.timeSpent,
      progress: input.progress,
      status: input.status,
      position: input.lastWatchedPosition,
      videoDuration: details.videoDuration,
      canSubmitAssignment: details.canSubmitAssignment,
      xp: details.xp,
    });
  }

  public async submitAssignment(userId: string, batchContentId: string, input: StudentAssignmentInput) {
    // 1. Verify content and active captured enrollment
    const details = await this.studentRepository.getBatchContentAccessDetails(batchContentId, userId);
    if (!details) {
      throw new Error('Batch content not found');
    }

    if (details.canSubmitAssignment === false) {
      throw new Error('Access denied: Assignment submission is disabled for this content item');
    }

    const effectiveAssignmentStatus = deriveAssignmentStatus({
      canSubmitAssignment: details.canSubmitAssignment,
      assignmentStatus: details.assignmentStatus,
      status: details.progressStatus,
    });
    const history = getAssignmentHistory(details);
    if (!canSubmitNow(effectiveAssignmentStatus, history)) {
      throw new Error(effectiveAssignmentStatus === 'rejected'
        ? 'Access denied: You have already used your resubmission for this assignment'
        : 'Access denied: You can only submit when assignment status is pending or rejected');
    }

    const enrollment = details.enrollment;
    if (!enrollment) {
      throw new Error('Access denied: You are not enrolled in the course associated with this content');
    }

    if (enrollment.paymentStatus !== 'captured') {
      throw new Error('Access denied: Course requires a captured enrollment payment');
    }
    if (isEnrollmentBlocked(enrollment.status)) {
      throw new Error(BLOCKED_ENROLLMENT_MESSAGE);
    }

    const access = await this.checkContentAccess(userId, batchContentId);
    if (!access.allowed) {
      throw new Error(`Access denied: ${access.reason}`);
    }

    const enrollmentId = enrollment.id!;

    // 2. Perform atomic assignment submission (Query 1)
    const progressRecord = await this.studentRepository.upsertAssignmentSubmission(
      userId,
      enrollmentId,
      batchContentId,
      input
    );

    // 3. Re-derive enrollment aggregates (assignment submission adds no time, but updates completion progress)
    await this.studentRepository.updateEnrollmentAggregates(enrollmentId);

    return progressRecord;
  }

  public async getPaymentsHistory(userId: string) {
    return this.studentRepository.getStudentPayments(userId);
  }

  public async updateProfile(userId: string, input: UpdateProfileInput) {
    const updatedUser = await this.studentRepository.updateUserProfile(userId, input);
    if (!updatedUser) {
      throw new Error('User not found');
    }
    const { password, ...userWithoutPassword } = updatedUser;
    return userWithoutPassword;
  }

  public async getActiveSessions(userId: string) {
    const sessionsList = await this.userRepository.findActiveSessions(userId);
    return sessionsList.map((s) => ({
      sessionId: s.id,
      token: s.token,
      expiresAt: s.expiresAt.toISOString(),
      ipAddress: s.ipAddress,
      userAgent: s.userAgent,
      country: s.country,
      city: s.city,
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
    }));
  }

  public async deleteSession(userId: string, sessionId: string) {
    const deleted = await this.userRepository.deleteSessionById(sessionId, userId);
    if (!deleted) {
      throw new Error('Session not found or access denied');
    }
    return { success: true };
  }

  public async deleteAllSessions(userId: string) {
    await this.userRepository.deleteSessions(userId);
    return { success: true };
  }
}
