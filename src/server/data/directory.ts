import { and, eq, inArray } from 'drizzle-orm';
import type { Context } from 'hono';
import type { Db } from '../db/client';
import type { Param, SqlDatabase } from '../db/sqlite';
import {
  facultyStudentAssignments,
  problemStatements,
  projectAssignments,
  projectMemory,
  projects,
  users,
} from '../db/schema';
import type { AppEnv, SessionUser } from '../env';
import { uuid } from '../lib/crypto';
import { ApiError, notFound, parseJsonArray } from '../lib/http';
import { auditInsert } from '../security/audit';
import { hashPassword } from '../security/password';
import { PROJECT_STAGE_ORDER, type ProjectStage } from '../../shared/roles';

/* ----------------------------- Aggregates ----------------------------- */

export type StageCounts = Record<ProjectStage, number>;

export function emptyStageCounts(): StageCounts {
  return Object.fromEntries(PROJECT_STAGE_ORDER.map((s) => [s, 0])) as StageCounts;
}

export async function stageDistributionForDepartment(d1: SqlDatabase, departmentId: string) {
  const { results } = await d1
    .prepare(
      `SELECT p.stage AS stage, COUNT(*) AS n FROM projects p
       JOIN users s ON s.id = p.student_id
       WHERE s.department_id = ?1 GROUP BY p.stage`,
    )
    .bind(departmentId)
    .all<{ stage: ProjectStage; n: number }>();
  const counts = emptyStageCounts();
  for (const r of results) counts[r.stage] = r.n;
  return counts;
}

export async function stageDistributionForFaculty(d1: SqlDatabase, facultyId: string) {
  const { results } = await d1
    .prepare(
      `SELECT p.stage AS stage, COUNT(*) AS n FROM projects p
       JOIN faculty_student_assignments a ON a.student_id = p.student_id AND a.status = 'active'
       WHERE a.faculty_id = ?1 GROUP BY p.stage`,
    )
    .bind(facultyId)
    .all<{ stage: ProjectStage; n: number }>();
  const counts = emptyStageCounts();
  for (const r of results) counts[r.stage] = r.n;
  return counts;
}

/* ------------------------------- Users -------------------------------- */

export async function createUser(
  db: Db,
  c: Context<AppEnv>,
  creator: SessionUser,
  input: {
    role: 'faculty' | 'student';
    name: string;
    email: string;
    password: string;
    title?: string | undefined;
    rollNumber?: string | undefined;
    cohort?: string | undefined;
  },
) {
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, input.email)).get();
  if (existing) throw new ApiError('conflict', 'An account with this email already exists');

  const now = Date.now();
  const id = uuid();
  await db.batch([
    db.insert(users).values({
      id,
      departmentId: creator.departmentId,
      email: input.email,
      name: input.name,
      role: input.role,
      passwordHash: await hashPassword(input.password),
      title: input.title ?? null,
      rollNumber: input.rollNumber ?? null,
      cohort: input.cohort ?? null,
      createdAt: now,
      updatedAt: now,
    }),
    auditInsert(db, c, { action: 'user.create', targetType: 'user', targetId: id, metadata: { role: input.role } }),
  ]);
  return { id, name: input.name, email: input.email, role: input.role };
}

/** Student list rows with their active mentor and project summary. */
export async function listStudents(
  d1: SqlDatabase,
  opts: { departmentId: string; facultyId?: string; limit: number; afterName?: string; afterId?: string },
) {
  const params: Param[] = [opts.departmentId];
  let facultyFilter = '';
  if (opts.facultyId) {
    params.push(opts.facultyId);
    facultyFilter = `AND a.faculty_id = ?${params.length}`;
  }
  let cursorFilter = '';
  if (opts.afterName !== undefined && opts.afterId !== undefined) {
    params.push(opts.afterName, opts.afterId);
    cursorFilter = `AND (u.name > ?${params.length - 1} OR (u.name = ?${params.length - 1} AND u.id > ?${params.length}))`;
  }
  params.push(opts.limit + 1);
  const join = opts.facultyId ? 'JOIN' : 'LEFT JOIN';

  const { results } = await d1
    .prepare(
      `SELECT u.id, u.name, u.email, u.roll_number AS rollNumber, u.cohort, u.status,
              a.faculty_id AS facultyId, f.name AS facultyName,
              (SELECT COUNT(*) FROM projects p WHERE p.student_id = u.id) AS projectCount,
              (SELECT p.stage FROM projects p WHERE p.student_id = u.id ORDER BY p.updated_at DESC LIMIT 1) AS latestStage,
              (SELECT p.title FROM projects p WHERE p.student_id = u.id ORDER BY p.updated_at DESC LIMIT 1) AS latestProject
       FROM users u
       ${join} faculty_student_assignments a ON a.student_id = u.id AND a.status = 'active'
       LEFT JOIN users f ON f.id = a.faculty_id
       WHERE u.department_id = ?1 AND u.role = 'student' ${facultyFilter} ${cursorFilter}
       ORDER BY u.name, u.id
       LIMIT ?${params.length}`,
    )
    .bind(...params)
    .all<{
      id: string;
      name: string;
      email: string;
      rollNumber: string | null;
      cohort: string | null;
      status: string;
      facultyId: string | null;
      facultyName: string | null;
      projectCount: number;
      latestStage: ProjectStage | null;
      latestProject: string | null;
    }>();

  const hasMore = results.length > opts.limit;
  const items = results.slice(0, opts.limit);
  const last = items.at(-1);
  return {
    items,
    nextCursor: hasMore && last ? encodeCursor([last.name, last.id]) : null,
  };
}

export function encodeCursor(parts: string[]): string {
  return btoa(encodeURIComponent(JSON.stringify(parts)));
}

export function decodeCursor(cursor: string | undefined, size: number): string[] | null {
  if (!cursor) return null;
  try {
    const parts: unknown = JSON.parse(decodeURIComponent(atob(cursor)));
    if (Array.isArray(parts) && parts.length === size && parts.every((p) => typeof p === 'string')) {
      return parts as string[];
    }
  } catch {
    /* fall through */
  }
  throw new ApiError('bad_request', 'Invalid cursor');
}

/* --------------------------- Problem statements --------------------------- */

export function serializeProblem(p: typeof problemStatements.$inferSelect) {
  return {
    id: p.id,
    title: p.title,
    summary: p.summary,
    description: p.description,
    domain: p.domain,
    difficulty: p.difficulty,
    expectedOutcomes: parseJsonArray(p.expectedOutcomes),
    constraints: parseJsonArray(p.constraints),
    status: p.status,
    createdBy: p.createdBy,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

/**
 * Assign a published problem statement to students. For each student, atomically creates the assignment, the project
 * and its empty project memory, plus an audit record. Already-assigned students are skipped (idempotent).
 */
export async function assignProblemToStudents(
  db: Db,
  c: Context<AppEnv>,
  actor: SessionUser,
  problemId: string,
  studentIds: string[],
) {
  const problem = await db.select().from(problemStatements).where(eq(problemStatements.id, problemId)).get();
  if (!problem || problem.departmentId !== actor.departmentId) throw notFound('Problem statement');
  if (actor.role === 'faculty' && problem.createdBy !== actor.id) throw notFound('Problem statement');
  if (problem.status !== 'published') {
    throw new ApiError('conflict', 'Publish the problem statement before assigning it');
  }

  const unique = [...new Set(studentIds)];

  // Each student must be an active student of this department with an active mentor
  // (and, for faculty, mentored by the acting faculty member).
  const mentorRows = await db
    .select({ studentId: facultyStudentAssignments.studentId, facultyId: facultyStudentAssignments.facultyId })
    .from(facultyStudentAssignments)
    .innerJoin(users, eq(users.id, facultyStudentAssignments.studentId))
    .where(
      and(
        inArray(facultyStudentAssignments.studentId, unique),
        eq(facultyStudentAssignments.status, 'active'),
        eq(users.departmentId, actor.departmentId),
        eq(users.role, 'student'),
        eq(users.status, 'active'),
        ...(actor.role === 'faculty' ? [eq(facultyStudentAssignments.facultyId, actor.id)] : []),
      ),
    )
    .all();
  const mentorOf = new Map(mentorRows.map((r) => [r.studentId, r.facultyId]));
  const outOfScope = unique.filter((id) => !mentorOf.has(id));
  if (outOfScope.length) throw notFound('Student');

  const existing = await db
    .select({ studentId: projectAssignments.studentId })
    .from(projectAssignments)
    .where(and(eq(projectAssignments.problemStatementId, problemId), inArray(projectAssignments.studentId, unique)))
    .all();
  const already = new Set(existing.map((e) => e.studentId));

  const created: { studentId: string; projectId: string }[] = [];
  const now = Date.now();
  for (const studentId of unique) {
    if (already.has(studentId)) continue;
    const assignmentId = uuid();
    const projectId = uuid();
    await db.batch([
      db.insert(projectAssignments).values({
        id: assignmentId,
        problemStatementId: problemId,
        studentId,
        assignedBy: actor.id,
        createdAt: now,
      }),
      db.insert(projects).values({
        id: projectId,
        assignmentId,
        studentId,
        facultyId: mentorOf.get(studentId)!,
        problemStatementId: problemId,
        title: problem.title,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(projectMemory).values({ projectId, updatedAt: now }),
      auditInsert(db, c, {
        action: 'problem.assign',
        targetType: 'project',
        targetId: projectId,
        metadata: { problemId, studentId },
      }),
    ]);
    created.push({ studentId, projectId });
  }
  return { created, skipped: [...already] };
}
