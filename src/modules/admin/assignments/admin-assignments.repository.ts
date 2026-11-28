import { db } from '../../../db/index.js';
import { courseProgress, users, batchContent, batches, contentLibrary, batchEnrollments } from '../../../db/schema.js';
import { eq, and, desc, sql, ilike, isNotNull, or } from 'drizzle-orm';
import { getAssignmentHistory, addReview } from '../../student/assignment-history.util.js';

export class AdminAssignmentsRepository {
  public async getAssignmentsList(
    start: Date,
    end: Date,
    status?: 'pending' | 'submitted' | 'under review' | 'approved' | 'rejected',
    batchId?: string,
    email?: string,
    limit: number = 50,
    offset: number = 0,
    name?: string,
    q?: string
  ) {
    const whereConditions = [
      sql`${courseProgress.updatedAt} >= ${start}`,
      sql`${courseProgress.updatedAt} <= ${end}`,
      isNotNull(courseProgress.assignmentStatus), // Only return progress records that are assignments
    ];

    if (status) {
      whereConditions.push(eq(courseProgress.assignmentStatus, status));
    }
    if (batchId) {
      whereConditions.push(eq(batchContent.batchId, batchId));
    }
    if (email) {
      whereConditions.push(ilike(users.email, `%${email}%`));
    }
    if (name) {
      whereConditions.push(ilike(users.name, `%${name}%`));
    }
    if (q) {
      whereConditions.push(or(ilike(users.email, `%${q}%`), ilike(users.name, `%${q}%`))!);
    }

    const rows = await db
      .select({
        id: courseProgress.id,
        enrollmentId: courseProgress.enrollmentId,
        timeSpent: courseProgress.timeSpent,
        progress: courseProgress.progress,
        status: courseProgress.status,
        githubLink: courseProgress.githubLink,
        deployedLink: courseProgress.deployedLink,
        assignmentStatus: courseProgress.assignmentStatus,
        userRemark: courseProgress.userRemark,
        teacherRemark: courseProgress.teacherRemark,
        videoFeedback: courseProgress.videoFeedback,
        codeSubmitted: courseProgress.codeSubmitted,
        codeSubmittedStatus: courseProgress.codeSubmittedStatus,
        assignmentHistory: courseProgress.assignmentHistory,
        updatedAt: courseProgress.updatedAt,
        user: {
          id: users.id,
          name: users.name,
          email: users.email,
        },
        batch: {
          id: batches.id,
          name: batches.name,
        },
        content: {
          id: contentLibrary.id,
          title: contentLibrary.title,
          type: contentLibrary.type,
        }
      })
      .from(courseProgress)
      .innerJoin(users, eq(courseProgress.userId, users.id))
      .innerJoin(batchContent, eq(courseProgress.batchContentId, batchContent.id))
      .innerJoin(batches, eq(batchContent.batchId, batches.id))
      .innerJoin(contentLibrary, eq(batchContent.contentId, contentLibrary.id))
      .where(and(...whereConditions))
      .orderBy(desc(courseProgress.updatedAt))
      .limit(limit)
      .offset(offset);

    return rows.map((row) => ({ ...row, assignmentHistory: getAssignmentHistory(row) }));
  }

  public async countAssignmentsTotal(
    start: Date,
    end: Date,
    status?: 'pending' | 'submitted' | 'under review' | 'approved' | 'rejected',
    batchId?: string,
    email?: string,
    name?: string,
    q?: string
  ): Promise<number> {
    const whereConditions = [
      sql`${courseProgress.updatedAt} >= ${start}`,
      sql`${courseProgress.updatedAt} <= ${end}`,
      isNotNull(courseProgress.assignmentStatus),
    ];

    if (status) {
      whereConditions.push(eq(courseProgress.assignmentStatus, status));
    }
    if (batchId) {
      whereConditions.push(eq(batchContent.batchId, batchId));
    }
    if (email) {
      whereConditions.push(ilike(users.email, `%${email}%`));
    }
    if (name) {
      whereConditions.push(ilike(users.name, `%${name}%`));
    }
    if (q) {
      whereConditions.push(or(ilike(users.email, `%${q}%`), ilike(users.name, `%${q}%`))!);
    }

    const results = await db
      .select({ count: sql<number>`cast(count(*) as integer)` })
      .from(courseProgress)
      .innerJoin(users, eq(courseProgress.userId, users.id))
      .innerJoin(batchContent, eq(courseProgress.batchContentId, batchContent.id))
      .where(and(...whereConditions));

    return results[0]?.count || 0;
  }

  public async getAssignmentAnalytics(
    start: Date,
    end: Date,
    batchId?: string,
    email?: string,
    name?: string,
    q?: string
  ) {
    const whereConditions = [
      sql`${courseProgress.updatedAt} >= ${start}`,
      sql`${courseProgress.updatedAt} <= ${end}`,
      isNotNull(courseProgress.assignmentStatus),
    ];

    if (batchId) {
      whereConditions.push(eq(batchContent.batchId, batchId));
    }
    if (email) {
      whereConditions.push(ilike(users.email, `%${email}%`));
    }
    if (name) {
      whereConditions.push(ilike(users.name, `%${name}%`));
    }
    if (q) {
      whereConditions.push(or(ilike(users.email, `%${q}%`), ilike(users.name, `%${q}%`))!);
    }

    const results = await db
      .select({
        totalSubmissions: sql<number>`cast(count(*) as integer)`,
        pendingReview: sql<number>`cast(sum(case when ${courseProgress.assignmentStatus} in ('submitted', 'under review') then 1 else 0 end) as integer)`,
        approved: sql<number>`cast(sum(case when ${courseProgress.assignmentStatus} = 'approved' then 1 else 0 end) as integer)`,
        rejected: sql<number>`cast(sum(case when ${courseProgress.assignmentStatus} = 'rejected' then 1 else 0 end) as integer)`,
      })
      .from(courseProgress)
      .innerJoin(users, eq(courseProgress.userId, users.id))
      .innerJoin(batchContent, eq(courseProgress.batchContentId, batchContent.id))
      .where(and(...whereConditions));

    return {
      totalSubmissions: results[0]?.totalSubmissions || 0,
      pendingReview: results[0]?.pendingReview || 0,
      approved: results[0]?.approved || 0,
      rejected: results[0]?.rejected || 0,
    };
  }

  public async gradeAssignment(
    progressId: string,
    data: {
      assignmentStatus: 'pending' | 'submitted' | 'under review' | 'approved' | 'rejected';
      teacherRemark?: string | null;
      videoFeedback?: string | null;
      codeSubmittedStatus?: 'Accepted' | 'rejected' | 'attempted' | null;
    }
  ) {
    return db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(courseProgress)
        .where(eq(courseProgress.id, progressId))
        .limit(1)
        .for('update');
      if (!current) return null;

      const now = new Date();
      const history = getAssignmentHistory(current);
      const results = await tx
        .update(courseProgress)
        .set({
          assignmentStatus: data.assignmentStatus,
          teacherRemark: data.teacherRemark,
          videoFeedback: data.videoFeedback,
          codeSubmittedStatus: data.codeSubmittedStatus,
          assignmentHistory: history.length ? addReview(history, data.assignmentStatus, data, now) : undefined,
          updatedAt: now,
        })
        .where(eq(courseProgress.id, progressId))
        .returning();
      return results[0] || null;
    });
  }

  public async findProgressById(progressId: string) {
    const results = await db
      .select({
        progress: courseProgress,
        xp: contentLibrary.xp,
        batchContentId: courseProgress.batchContentId,
        batchId: batchContent.batchId,
        user: {
          id: users.id,
          name: users.name,
          email: users.email,
        },
        content: {
          title: contentLibrary.title,
        },
      })
      .from(courseProgress)
      .innerJoin(users, eq(courseProgress.userId, users.id))
      .innerJoin(batchContent, eq(courseProgress.batchContentId, batchContent.id))
      .innerJoin(contentLibrary, eq(batchContent.contentId, contentLibrary.id))
      .where(eq(courseProgress.id, progressId))
      .limit(1);
    return results[0] || null;
  }

  public async getEnrollmentAssignments(enrollmentId: string) {
    const results = await db
      .select({
        enrollmentId: batchEnrollments.id,
        paidAt: batchEnrollments.paidAt,
        startedAt: batchEnrollments.startedAt,
        createdAt: batchEnrollments.createdAt,
        batchName: batches.name,
        progressId: courseProgress.id,
        timeSpent: courseProgress.timeSpent,
        progress: courseProgress.progress,
        status: courseProgress.status,
        githubLink: courseProgress.githubLink,
        deployedLink: courseProgress.deployedLink,
        assignmentStatus: courseProgress.assignmentStatus,
        userRemark: courseProgress.userRemark,
        teacherRemark: courseProgress.teacherRemark,
        videoFeedback: courseProgress.videoFeedback,
        codeSubmitted: courseProgress.codeSubmitted,
        codeSubmittedStatus: courseProgress.codeSubmittedStatus,
        assignmentHistory: courseProgress.assignmentHistory,
        updatedAt: courseProgress.updatedAt,
        content: {
          id: contentLibrary.id,
          title: contentLibrary.title,
          type: contentLibrary.type,
        }
      })
      .from(batchEnrollments)
      .innerJoin(batches, eq(batchEnrollments.batchId, batches.id))
      .leftJoin(
        courseProgress,
        and(
          eq(courseProgress.enrollmentId, batchEnrollments.id),
          isNotNull(courseProgress.assignmentStatus)
        )
      )
      .leftJoin(batchContent, eq(courseProgress.batchContentId, batchContent.id))
      .leftJoin(contentLibrary, eq(batchContent.contentId, contentLibrary.id))
      .where(eq(batchEnrollments.id, enrollmentId))
      .orderBy(desc(courseProgress.updatedAt));

    if (results.length === 0) {
      return null;
    }

    const first = results[0];
    const assignments = results
      .filter(row => row.progressId !== null)
      .map(row => ({
        id: row.progressId,
        timeSpent: row.timeSpent,
        progress: row.progress,
        status: row.status,
        githubLink: row.githubLink,
        deployedLink: row.deployedLink,
        assignmentStatus: row.assignmentStatus,
        userRemark: row.userRemark,
        teacherRemark: row.teacherRemark,
        videoFeedback: row.videoFeedback,
        codeSubmitted: row.codeSubmitted,
        codeSubmittedStatus: row.codeSubmittedStatus,
        assignmentHistory: getAssignmentHistory(row),
        updatedAt: row.updatedAt,
        content: row.content,
      }));

    return {
      batchName: first.batchName,
      enrollment: {
        id: first.enrollmentId,
        paidAt: first.paidAt,
        startedAt: first.startedAt || first.paidAt || first.createdAt,
      },
      assignments,
    };
  }

  public async getAssignmentDetailsById(progressId: string) {
    const results = await db
      .select({
        id: courseProgress.id,
        timeSpent: courseProgress.timeSpent,
        progress: courseProgress.progress,
        status: courseProgress.status,
        githubLink: courseProgress.githubLink,
        deployedLink: courseProgress.deployedLink,
        assignmentStatus: courseProgress.assignmentStatus,
        userRemark: courseProgress.userRemark,
        teacherRemark: courseProgress.teacherRemark,
        videoFeedback: courseProgress.videoFeedback,
        codeSubmitted: courseProgress.codeSubmitted,
        codeSubmittedStatus: courseProgress.codeSubmittedStatus,
        assignmentHistory: courseProgress.assignmentHistory,
        updatedAt: courseProgress.updatedAt,
        createdAt: courseProgress.createdAt,
        user: {
          id: users.id,
          name: users.name,
          email: users.email,
        },
        batch: {
          id: batches.id,
          name: batches.name,
        },
        content: {
          id: contentLibrary.id,
          title: contentLibrary.title,
          type: contentLibrary.type,
          assignment: contentLibrary.assignment,
        }
      })
      .from(courseProgress)
      .innerJoin(users, eq(courseProgress.userId, users.id))
      .innerJoin(batchContent, eq(courseProgress.batchContentId, batchContent.id))
      .innerJoin(batches, eq(batchContent.batchId, batches.id))
      .innerJoin(contentLibrary, eq(batchContent.contentId, contentLibrary.id))
      .where(and(eq(courseProgress.id, progressId), isNotNull(courseProgress.assignmentStatus)))
      .limit(1);

    const row = results[0];
    return row ? { ...row, assignmentHistory: getAssignmentHistory(row) } : null;
  }
}
