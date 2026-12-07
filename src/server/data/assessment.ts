import { and, desc, eq } from 'drizzle-orm';
import type { StaffScope, StaffStudentAccess } from '../access/policy';
import { RUBRICS, type LearningDimension } from '../assessment/rubric';
import type { Db } from '../db/client';
import { LEARNING_DIMENSIONS, learningAssessments, PROJECT_STAGES } from '../db/schema';
import type { SqlDatabase } from '../db/sqlite';
import { notFound } from '../lib/http';

/**
 * STAFF-ONLY repository for internal learning telemetry.
 * Every function requires a capability minted by access/policy.ts (StaffStudentAccess for one student, StaffScope for
 * aggregates). Student route modules must never import this file (enforced by tests/api/telemetry-isolation.test.ts).
 *
 * Everything here is derived from persisted assessment records; nothing is estimated or filled in. Records produced by
 * the synthetic demo seed carry a model name starting with "synthetic" and are flagged as such in every response.
 */

const SYNTHETIC = (model: string | null) => Boolean(model && model.startsWith('synthetic'));

export async function getAssessmentSummary(db: Db, access: StaffStudentAccess) {
  const rows = await db
    .select({ createdAt: learningAssessments.createdAt })
    .from(learningAssessments)
    .where(and(eq(learningAssessments.studentId, access.studentId)))
    .orderBy(desc(learningAssessments.createdAt))
    .limit(1000)
    .all();
  return {
    records: rows.length,
    state: rows.length === 0 ? ('awaiting_evidence' as const) : ('has_records' as const),
    lastAssessedAt: rows[0]?.createdAt ?? null,
  };
}

/* ------------------------------ Shared helpers ------------------------------ */

interface Rec {
  id: string;
  studentId: string;
  projectId: string;
  dimension: LearningDimension;
  evidenceStatus: 'sufficient' | 'insufficient';
  rubricLevel: number | null;
  confidence: number;
  createdAt: number;
  model: string | null;
  rubricVersion: string;
  evidenceCount: number;
}

const REC_COLUMNS = `la.id, la.student_id AS studentId, la.project_id AS projectId, la.dimension, la.evidence_status AS evidenceStatus,
  la.rubric_level AS rubricLevel, la.confidence, la.created_at AS createdAt, la.model, la.assessment_version AS rubricVersion,
  (SELECT COUNT(*) FROM assessment_evidence e WHERE e.assessment_id = la.id) AS evidenceCount`;

export type GuidanceKind = 'low_level' | 'declining' | 'evidence_gap';

export interface GuidanceFlag {
  dimension: LearningDimension;
  kind: GuidanceKind;
  detail: string;
  latestLevel: number | null;
  sufficientRecords: number;
}

/** Thresholds for flags. A flag asks a human to look; it is never a judgement. */
export const GUIDANCE_RULES = {
  minConfidence: 0.6,
  lowLevel: 2,
  minRecordsForLowLevel: 2,
  minRecordsForEvidenceGap: 3,
} as const;

function levelName(rubricVersion: string, level: number) {
  return RUBRICS[rubricVersion]?.levelNames[level - 1] ?? `Level ${level}`;
}

/**
 * Deterministic guidance rules over one student's records (oldest first):
 *   low_level     the two most recent sufficient records are both ≤ Developing with confidence ≥ 0.6;
 *   declining     the latest sufficient level is lower than the previous one, both with confidence ≥ 0.6;
 *   evidence_gap  three or more records and none sufficient: not a difficulty, the conversations simply do not show it yet.
 */
export function guidanceFlags(records: Rec[]): GuidanceFlag[] {
  const flags: GuidanceFlag[] = [];
  for (const dim of LEARNING_DIMENSIONS) {
    const all = records.filter((r) => r.dimension === dim);
    const suff = all.filter((r) => r.evidenceStatus === 'sufficient' && r.rubricLevel !== null);
    const latest = suff.at(-1);
    const prev = suff.at(-2);
    const confident = (r: Rec | undefined) => Boolean(r && r.confidence >= GUIDANCE_RULES.minConfidence);
    if (latest && prev && confident(latest) && confident(prev) && latest.rubricLevel! <= GUIDANCE_RULES.lowLevel && prev.rubricLevel! <= GUIDANCE_RULES.lowLevel) {
      flags.push({
        dimension: dim,
        kind: 'low_level',
        detail: `The last ${GUIDANCE_RULES.minRecordsForLowLevel} assessments with evidence were at ${levelName(latest.rubricVersion, latest.rubricLevel!)} or below.`,
        latestLevel: latest.rubricLevel,
        sufficientRecords: suff.length,
      });
    } else if (latest && prev && confident(latest) && confident(prev) && latest.rubricLevel! < prev.rubricLevel!) {
      flags.push({
        dimension: dim,
        kind: 'declining',
        detail: `Dropped from ${levelName(prev.rubricVersion, prev.rubricLevel!)} to ${levelName(latest.rubricVersion, latest.rubricLevel!)} in the latest assessment.`,
        latestLevel: latest.rubricLevel,
        sufficientRecords: suff.length,
      });
    } else if (suff.length === 0 && all.length >= GUIDANCE_RULES.minRecordsForEvidenceGap) {
      flags.push({
        dimension: dim,
        kind: 'evidence_gap',
        detail: `${all.length} reviews found no clear evidence yet. This is not low proficiency; the conversations have not shown it.`,
        latestLevel: null,
        sufficientRecords: 0,
      });
    }
  }
  return flags;
}

export function rubricForClient(version?: string) {
  const versions = version ? [version] : Object.keys(RUBRICS);
  return versions
    .filter((v) => RUBRICS[v])
    .map((v) => {
      const r = RUBRICS[v]!;
      return {
        version: r.version,
        levelNames: r.levelNames,
        dimensions: LEARNING_DIMENSIONS.map((d) => ({ key: d, ...r.dimensions[d] })),
      };
    });
}

/* ------------------------------ One student ------------------------------ */

export function getLearningProfile(sql: SqlDatabase, access: StaffStudentAccess) {
  const h = sql.handle;
  const records = h.prepare(`SELECT ${REC_COLUMNS} FROM learning_assessments la WHERE la.student_id = ? ORDER BY la.created_at, la.id`).all(access.studentId) as unknown as Rec[];
  const dimensions = LEARNING_DIMENSIONS.map((dim) => {
    const all = records.filter((r) => r.dimension === dim);
    const suff = all.filter((r) => r.evidenceStatus === 'sufficient');
    const first = suff[0];
    const last = suff.at(-1);
    return {
      key: dim,
      points: all.map((r) => ({
        id: r.id,
        projectId: r.projectId,
        evidenceStatus: r.evidenceStatus,
        rubricLevel: r.rubricLevel,
        confidence: r.confidence,
        createdAt: r.createdAt,
        model: r.model,
        rubricVersion: r.rubricVersion,
        evidenceCount: r.evidenceCount,
        synthetic: SYNTHETIC(r.model),
      })),
      sufficientRecords: suff.length,
      insufficientRecords: all.length - suff.length,
      earliest: first ? { level: first.rubricLevel, createdAt: first.createdAt, confidence: first.confidence } : null,
      latest: last ? { level: last.rubricLevel, createdAt: last.createdAt, confidence: last.confidence } : null,
      change: first && last && first !== last ? last.rubricLevel! - first.rubricLevel! : null,
    };
  });
  const jobs = h
    .prepare('SELECT status, COUNT(*) AS n FROM assessment_jobs WHERE student_id = ? GROUP BY status')
    .all(access.studentId) as { status: string; n: number }[];
  const lastFailure = h
    .prepare("SELECT status, last_error AS lastError, updated_at AS updatedAt FROM assessment_jobs WHERE student_id = ? AND status IN ('failed','dead') ORDER BY updated_at DESC LIMIT 1")
    .get(access.studentId);
  return {
    rubrics: rubricForClient(),
    records: records.length,
    synthetic: records.some((r) => SYNTHETIC(r.model)),
    dimensions,
    guidance: guidanceFlags(records),
    jobs: { byStatus: Object.fromEntries(jobs.map((j) => [j.status, j.n])), lastFailure: lastFailure ?? null },
  };
}

export function getAssessmentDetail(sql: SqlDatabase, access: StaffStudentAccess, assessmentId: string) {
  const h = sql.handle;
  const rec = h
    .prepare(
      `SELECT ${REC_COLUMNS}, la.rationale, la.job_id AS jobId, la.provider, p.title AS projectTitle, j.trigger, j.from_seq AS fromSeq, j.to_seq AS toSeq, j.conversation_id AS conversationId
       FROM learning_assessments la JOIN projects p ON p.id = la.project_id JOIN assessment_jobs j ON j.id = la.job_id
       WHERE la.id = ? AND la.student_id = ?`,
    )
    .get(assessmentId, access.studentId) as (Rec & { rationale: string; jobId: string; provider: string | null; projectTitle: string; trigger: string; fromSeq: number; toSeq: number; conversationId: string | null }) | undefined;
  if (!rec) throw notFound('Assessment');
  // Evidence is shown only if the cited message still belongs to this student and project.
  const evidence = h
    .prepare(
      `SELECT e.message_id AS messageId, m.seq, m.content, m.created_at AS createdAt, c.id AS conversationId, c.title AS conversationTitle
       FROM assessment_evidence e
       JOIN messages m ON m.id = e.message_id
       JOIN conversations c ON c.id = m.conversation_id
       WHERE e.assessment_id = ? AND m.sender = 'student' AND c.student_id = ? AND m.project_id = ?
       ORDER BY m.seq`,
    )
    .all(rec.id, access.studentId, rec.projectId);
  const rubric = RUBRICS[rec.rubricVersion];
  return {
    ...rec,
    synthetic: SYNTHETIC(rec.model),
    levelName: rec.rubricLevel ? levelName(rec.rubricVersion, rec.rubricLevel) : null,
    levelDescriptor: rubric && rec.rubricLevel ? rubric.dimensions[rec.dimension].levels[rec.rubricLevel - 1] : null,
    evidence,
  };
}

/* ------------------------------ Aggregates ------------------------------ */

interface ScopedStudent {
  id: string;
  name: string;
  rollNumber: string | null;
  facultyId: string | null;
  facultyName: string | null;
}

export function studentsInScope(sql: SqlDatabase, scope: StaffScope, facultyFilter?: string): ScopedStudent[] {
  const faculty = scope.facultyId ?? facultyFilter ?? null;
  return sql.handle
    .prepare(
      `SELECT u.id, u.name, u.roll_number AS rollNumber, a.faculty_id AS facultyId, f.name AS facultyName
       FROM users u
       LEFT JOIN faculty_student_assignments a ON a.student_id = u.id AND a.status = 'active'
       LEFT JOIN users f ON f.id = a.faculty_id
       WHERE u.department_id = ? AND u.role = 'student' AND u.status = 'active' AND (? IS NULL OR a.faculty_id = ?)
       ORDER BY u.name`,
    )
    .all(scope.departmentId, faculty, faculty) as unknown as ScopedStudent[];
}

function recordsFor(sql: SqlDatabase, studentIds: string[]): Map<string, Rec[]> {
  const out = new Map<string, Rec[]>(studentIds.map((id) => [id, []]));
  if (!studentIds.length) return out;
  const rows = sql.handle
    .prepare(
      `SELECT ${REC_COLUMNS} FROM learning_assessments la
       WHERE la.student_id IN (SELECT value FROM json_each(?)) ORDER BY la.created_at, la.id`,
    )
    .all(JSON.stringify(studentIds)) as unknown as Rec[];
  for (const r of rows) out.get(r.studentId)?.push(r);
  return out;
}

/** Students in scope with their guidance flags, separating possible difficulties from missing evidence. */
export function guidanceForScope(sql: SqlDatabase, scope: StaffScope, facultyFilter?: string) {
  const students = studentsInScope(sql, scope, facultyFilter);
  const recs = recordsFor(
    sql,
    students.map((s) => s.id),
  );
  const items = students.map((s) => {
    const r = recs.get(s.id) ?? [];
    const flags = guidanceFlags(r);
    return {
      student: s,
      records: r.length,
      sufficientRecords: r.filter((x) => x.evidenceStatus === 'sufficient').length,
      lastAssessedAt: r.at(-1)?.createdAt ?? null,
      synthetic: r.some((x) => SYNTHETIC(x.model)),
      flags,
    };
  });
  return {
    rules: GUIDANCE_RULES,
    needsGuidance: items.filter((i) => i.flags.some((f) => f.kind !== 'evidence_gap')),
    evidenceGaps: items.filter((i) => i.flags.some((f) => f.kind === 'evidence_gap') && !i.flags.some((f) => f.kind !== 'evidence_gap')),
    notYetAssessed: items.filter((i) => i.records === 0).map((i) => i.student),
    students: items.length,
  };
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

const monthKey = (t: number) => new Date(t).toISOString().slice(0, 7);

/**
 * Learning distribution and trend for a set of students. Each student contributes ONE value per dimension (their latest
 * sufficient level, or their latest in a month for the trend), so students with many assessments do not outweigh those
 * with few; sample sizes are always returned with the values.
 */
export function learningAggregate(recs: Map<string, Rec[]>, months = 6, now = Date.now()) {
  const monthList: string[] = [];
  const d = new Date(now);
  for (let i = months - 1; i >= 0; i--) monthList.push(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
  return LEARNING_DIMENSIONS.map((dim) => {
    const levels = { 1: 0, 2: 0, 3: 0, 4: 0 } as Record<1 | 2 | 3 | 4, number>;
    let insufficientOnly = 0;
    let notAssessed = 0;
    const perMonth = new Map<string, number[]>(monthList.map((m) => [m, []]));
    for (const list of recs.values()) {
      const mine = list.filter((r) => r.dimension === dim);
      const suff = mine.filter((r) => r.evidenceStatus === 'sufficient' && r.rubricLevel !== null);
      if (!mine.length) notAssessed++;
      else if (!suff.length) insufficientOnly++;
      else levels[suff.at(-1)!.rubricLevel as 1 | 2 | 3 | 4]++;
      const latestInMonth = new Map<string, number>();
      for (const r of suff) latestInMonth.set(monthKey(r.createdAt), r.rubricLevel!);
      for (const [m, v] of latestInMonth) perMonth.get(m)?.push(v);
    }
    return {
      key: dim,
      distribution: levels,
      studentsWithEvidence: levels[1] + levels[2] + levels[3] + levels[4],
      insufficientOnly,
      notAssessed,
      trend: monthList.map((m) => ({ month: m, median: median(perMonth.get(m)!), students: perMonth.get(m)!.length })),
    };
  });
}

export function jobHealth(sql: SqlDatabase, departmentId: string) {
  const h = sql.handle;
  const byStatus = Object.fromEntries(
    (
      h
        .prepare('SELECT j.status, COUNT(*) AS n FROM assessment_jobs j JOIN users u ON u.id = j.student_id WHERE u.department_id = ? GROUP BY j.status')
        .all(departmentId) as { status: string; n: number }[]
    ).map((r) => [r.status, r.n]),
  );
  const oldestPending = h
    .prepare("SELECT MIN(j.created_at) AS t FROM assessment_jobs j JOIN users u ON u.id = j.student_id WHERE u.department_id = ? AND j.status IN ('pending','failed','running')")
    .get(departmentId) as { t: number | null };
  const lastSuccess = h
    .prepare("SELECT MAX(j.updated_at) AS t FROM assessment_jobs j JOIN users u ON u.id = j.student_id WHERE u.department_id = ? AND j.status = 'succeeded'")
    .get(departmentId) as { t: number | null };
  return {
    byStatus: { pending: 0, running: 0, succeeded: 0, failed: 0, dead: 0, ...byStatus },
    oldestOpenJobAt: oldestPending.t,
    lastSucceededAt: lastSuccess.t,
  };
}

export function listAssessmentJobs(sql: SqlDatabase, scope: StaffScope, status: string | undefined, limit = 50) {
  if (scope.viewerRole !== 'hod') throw notFound('Resource');
  return sql.handle
    .prepare(
      `SELECT j.id, j.status, j.trigger, j.attempts, j.max_attempts AS maxAttempts, j.last_error AS lastError, j.next_attempt_at AS nextAttemptAt,
              j.from_seq AS fromSeq, j.to_seq AS toSeq, j.created_at AS createdAt, j.updated_at AS updatedAt,
              u.id AS studentId, u.name AS studentName, p.title AS projectTitle
       FROM assessment_jobs j JOIN users u ON u.id = j.student_id JOIN projects p ON p.id = j.project_id
       WHERE u.department_id = ? AND (? IS NULL OR j.status = ?)
       ORDER BY j.updated_at DESC LIMIT ?`,
    )
    .all(scope.departmentId, status ?? null, status ?? null, limit);
}

/** HOD action: put a failed or dead job back in the queue with fresh attempts. */
export function requeueAssessmentJob(sql: SqlDatabase, scope: StaffScope, jobId: string) {
  if (scope.viewerRole !== 'hod') throw notFound('Assessment job');
  const now = Date.now();
  const res = sql.handle
    .prepare(
      `UPDATE assessment_jobs SET status = 'pending', attempts = 0, locked_until = NULL, next_attempt_at = ?, last_error = NULL, updated_at = ?
       WHERE id = ? AND status IN ('failed','dead') AND student_id IN (SELECT id FROM users WHERE department_id = ?)`,
    )
    .run(now, now, jobId, scope.departmentId);
  return Number(res.changes) === 1;
}

/** Department-wide analytics for the HOD (StaffScope with facultyId null). */
export function departmentAnalytics(sql: SqlDatabase, scope: StaffScope) {
  if (scope.viewerRole !== 'hod') throw notFound('Resource');
  const h = sql.handle;
  const dept = scope.departmentId;
  const students = studentsInScope(sql, scope);
  const recs = recordsFor(
    sql,
    students.map((s) => s.id),
  );

  const faculty = h
    .prepare(
      `SELECT f.id, f.name, f.title,
              (SELECT COUNT(*) FROM faculty_student_assignments a WHERE a.faculty_id = f.id AND a.status = 'active') AS students,
              (SELECT COUNT(*) FROM projects p JOIN faculty_student_assignments a ON a.student_id = p.student_id AND a.status = 'active' WHERE a.faculty_id = f.id) AS activeProjects
       FROM users f WHERE f.department_id = ? AND f.role = 'faculty' AND f.status = 'active' ORDER BY f.name`,
    )
    .all(dept) as { id: string; name: string; title: string | null; students: number; activeProjects: number }[];
  const facultyOverview = faculty.map((f) => {
    const mine = students.filter((s) => s.facultyId === f.id);
    let assessed = 0;
    let needsGuidance = 0;
    for (const s of mine) {
      const r = recs.get(s.id) ?? [];
      if (r.some((x) => x.evidenceStatus === 'sufficient')) assessed++;
      if (guidanceFlags(r).some((g) => g.kind !== 'evidence_gap')) needsGuidance++;
    }
    return { ...f, studentsWithEvidence: assessed, needsGuidance };
  });

  const stageRows = h
    .prepare(
      `SELECT p.stage, COUNT(*) AS n FROM projects p JOIN users u ON u.id = p.student_id JOIN project_assignments pa ON pa.id = p.assignment_id
       WHERE u.department_id = ? AND pa.status = 'active' GROUP BY p.stage`,
    )
    .all(dept) as { stage: string; n: number }[];
  const stages = Object.fromEntries(PROJECT_STAGES.map((s) => [s, stageRows.find((r) => r.stage === s)?.n ?? 0]));
  const milestoneRows = h
    .prepare(
      `SELECT ms.stage, ms.status, COUNT(*) AS n FROM milestones ms JOIN projects p ON p.id = ms.project_id JOIN users u ON u.id = p.student_id
       WHERE u.department_id = ? GROUP BY ms.stage, ms.status`,
    )
    .all(dept) as { stage: string; status: string; n: number }[];
  const lifecycle = PROJECT_STAGES.map((stage) => ({
    stage,
    projects: stages[stage] ?? 0,
    milestones: {
      planned: milestoneRows.find((r) => r.stage === stage && r.status === 'planned')?.n ?? 0,
      in_progress: milestoneRows.find((r) => r.stage === stage && r.status === 'in_progress')?.n ?? 0,
      done: milestoneRows.find((r) => r.stage === stage && r.status === 'done')?.n ?? 0,
    },
  }));
  const activity = h
    .prepare(
      `SELECT COUNT(DISTINCT c.student_id) AS studentsMentored, COUNT(DISTINCT c.id) AS conversations,
              (SELECT COUNT(*) FROM messages m JOIN conversations c2 ON c2.id = m.conversation_id JOIN users u2 ON u2.id = c2.student_id
               WHERE u2.department_id = ? AND m.sender = 'student' AND m.created_at > ?) AS studentMessages30d
       FROM conversations c JOIN users u ON u.id = c.student_id WHERE u.department_id = ?`,
    )
    .get(dept, Date.now() - 30 * 86_400_000, dept) as { studentsMentored: number; conversations: number; studentMessages30d: number };

  const allRecs = [...recs.values()].flat();
  return {
    students: {
      total: students.length,
      unassigned: students.filter((s) => !s.facultyId).length,
      withEvidence: students.filter((s) => (recs.get(s.id) ?? []).some((r) => r.evidenceStatus === 'sufficient')).length,
      notYetAssessed: students.filter((s) => (recs.get(s.id) ?? []).length === 0).length,
      needsGuidance: students.filter((s) => guidanceFlags(recs.get(s.id) ?? []).some((g) => g.kind !== 'evidence_gap')).length,
    },
    facultyOverview,
    stageDistribution: stages,
    lifecycle,
    activity,
    learning: learningAggregate(recs),
    records: allRecs.length,
    synthetic: allRecs.some((r) => SYNTHETIC(r.model)),
    jobs: jobHealth(sql, dept),
  };
}

/** HOD drill-down into one faculty member: their students with stage and evidence summary. */
export function facultyDrillDown(sql: SqlDatabase, scope: StaffScope, facultyId: string) {
  if (scope.viewerRole !== 'hod') throw notFound('Faculty');
  const f = sql.handle
    .prepare("SELECT id, name, email, title, status FROM users WHERE id = ? AND role = 'faculty' AND department_id = ?")
    .get(facultyId, scope.departmentId);
  if (!f) throw notFound('Faculty');
  const guidance = guidanceForScope(sql, scope, facultyId);
  const students = studentsInScope(sql, scope, facultyId);
  const projects = sql.handle
    .prepare(
      `SELECT p.student_id AS studentId, p.title, p.stage, p.updated_at AS updatedAt FROM projects p
       WHERE p.student_id IN (SELECT value FROM json_each(?)) ORDER BY p.updated_at DESC`,
    )
    .all(JSON.stringify(students.map((s) => s.id))) as { studentId: string; title: string; stage: string; updatedAt: number }[];
  const recs = recordsFor(
    sql,
    students.map((s) => s.id),
  );
  return {
    faculty: f,
    students: students.map((s) => {
      const r = recs.get(s.id) ?? [];
      return {
        ...s,
        project: projects.find((p) => p.studentId === s.id) ?? null,
        records: r.length,
        sufficientRecords: r.filter((x) => x.evidenceStatus === 'sufficient').length,
        flags: guidanceFlags(r),
      };
    }),
    learning: learningAggregate(recs),
    guidanceCounts: { needsGuidance: guidance.needsGuidance.length, evidenceGaps: guidance.evidenceGaps.length, notYetAssessed: guidance.notYetAssessed.length },
  };
}
