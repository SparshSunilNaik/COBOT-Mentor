import { and, desc, eq } from 'drizzle-orm';
import type { StaffStudentAccess } from '../access/policy';
import type { Db } from '../db/client';
import { learningAssessments } from '../db/schema';

/**
 * STAFF-ONLY repository for internal learning telemetry.
 * Every function requires a StaffStudentAccess capability minted by access/policy.ts. Student route modules must never
 * import this file (enforced by tests/api/telemetry-isolation.test.ts).
 */

export async function getAssessmentSummary(db: Db, access: StaffStudentAccess) {
  const rows = await db
    .select({
      dimension: learningAssessments.dimension,
      evidenceStatus: learningAssessments.evidenceStatus,
      rubricLevel: learningAssessments.rubricLevel,
      confidence: learningAssessments.confidence,
      createdAt: learningAssessments.createdAt,
    })
    .from(learningAssessments)
    .where(and(eq(learningAssessments.studentId, access.studentId)))
    .orderBy(desc(learningAssessments.createdAt))
    .limit(200)
    .all();

  return {
    records: rows.length,
    state: rows.length === 0 ? ('awaiting_evidence' as const) : ('has_records' as const),
    latest: rows.slice(0, 16),
  };
}
