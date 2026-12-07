import { and, desc, eq, lt, or } from 'drizzle-orm';
import { Hono } from 'hono';
import { authorizeStaffForStudent, staffScope } from '../access/policy';
import {
  departmentAnalytics,
  facultyDrillDown,
  getAssessmentDetail,
  getAssessmentSummary,
  getLearningProfile,
  guidanceForScope,
  listAssessmentJobs,
  requeueAssessmentJob,
} from '../data/assessment';
import {
  assignProblemToStudents,
  createUser,
  decodeCursor,
  encodeCursor,
  listStudents,
  serializeProblem,
  stageDistributionForDepartment,
} from '../data/directory';
import { getDb } from '../db/client';
import { auditLogs, facultyStudentAssignments, problemStatements, projects, users } from '../db/schema';
import { listStudentConversations, readTranscript, staffAccess } from '../data/conversations';
import type { AppEnv } from '../env';
import { uuid } from '../lib/crypto';
import { ApiError, notFound, parseJson, parseQuery } from '../lib/http';
import { auditInsert } from '../security/audit';
import { requireRole } from '../security/middleware';
import {
  assignProblemSchema,
  createFacultySchema,
  createStudentSchema,
  cursorQuerySchema,
  facultyAssignmentSchema,
} from '../../shared/schemas';
import { z } from 'zod';

export const hodRoutes = new Hono<AppEnv>();
hodRoutes.use('*', requireRole('hod'));

hodRoutes.get('/overview', async (c) => {
  const user = c.get('user')!;
  const d1 = c.env.DB;

  const [roleCounts, problemCounts, stages, unassigned, dept] = await Promise.all([
    d1
      .prepare(`SELECT role, COUNT(*) AS n FROM users WHERE department_id = ?1 AND status = 'active' GROUP BY role`)
      .bind(user.departmentId)
      .all<{ role: string; n: number }>(),
    d1
      .prepare(`SELECT status, COUNT(*) AS n FROM problem_statements WHERE department_id = ?1 GROUP BY status`)
      .bind(user.departmentId)
      .all<{ status: string; n: number }>(),
    stageDistributionForDepartment(d1, user.departmentId),
    d1
      .prepare(
        `SELECT COUNT(*) AS n FROM users u WHERE u.department_id = ?1 AND u.role = 'student' AND u.status = 'active'
         AND NOT EXISTS (SELECT 1 FROM faculty_student_assignments a WHERE a.student_id = u.id AND a.status = 'active')`,
      )
      .bind(user.departmentId)
      .first<{ n: number }>(),
    d1.prepare(`SELECT name, code FROM departments WHERE id = ?1`).bind(user.departmentId).first<{ name: string; code: string }>(),
  ]);

  const byRole = Object.fromEntries(roleCounts.results.map((r) => [r.role, r.n]));
  const byStatus = Object.fromEntries(problemCounts.results.map((r) => [r.status, r.n]));
  const activeProjects = Object.values(stages).reduce((a, b) => a + b, 0);

  return c.json({
    department: dept,
    counts: {
      faculty: byRole.faculty ?? 0,
      students: byRole.student ?? 0,
      unassignedStudents: unassigned?.n ?? 0,
      activeProjects,
      publishedProblems: byStatus.published ?? 0,
      draftProblems: byStatus.draft ?? 0,
    },
    stageDistribution: stages,
  });
});

hodRoutes.get('/faculty', async (c) => {
  const user = c.get('user')!;
  const { results } = await c.env.DB.prepare(
    `SELECT f.id, f.name, f.email, f.title, f.status, f.last_login_at AS lastLoginAt,
            (SELECT COUNT(*) FROM faculty_student_assignments a WHERE a.faculty_id = f.id AND a.status = 'active') AS studentCount,
            (SELECT COUNT(*) FROM problem_statements p WHERE p.created_by = f.id AND p.status = 'published') AS publishedProblems,
            (SELECT COUNT(*) FROM projects p JOIN faculty_student_assignments a ON a.student_id = p.student_id AND a.status = 'active'
               WHERE a.faculty_id = f.id) AS projectCount
     FROM users f WHERE f.department_id = ?1 AND f.role = 'faculty'
     ORDER BY f.name LIMIT 100`,
  )
    .bind(user.departmentId)
    .all();
  return c.json({ items: results });
});

hodRoutes.post('/faculty', async (c) => {
  const input = await parseJson(c, createFacultySchema);
  const created = await createUser(getDb(c.env.DB), c, c.get('user')!, { role: 'faculty', ...input });
  return c.json(created, 201);
});

hodRoutes.get('/students', async (c) => {
  const user = c.get('user')!;
  const q = parseQuery(c, cursorQuerySchema);
  const cursor = decodeCursor(q.cursor, 2);
  const page = await listStudents(c.env.DB, {
    departmentId: user.departmentId,
    limit: q.limit,
    ...(cursor ? { afterName: cursor[0]!, afterId: cursor[1]! } : {}),
  });
  return c.json(page);
});

hodRoutes.post('/students', async (c) => {
  const input = await parseJson(c, createStudentSchema);
  const created = await createUser(getDb(c.env.DB), c, c.get('user')!, { role: 'student', ...input });
  return c.json(created, 201);
});

hodRoutes.get('/students/:id', async (c) => {
  const db = getDb(c.env.DB);
  const viewer = c.get('user')!;
  const access = await authorizeStaffForStudent(db, viewer, c.req.param('id'));
  const [student, mentor, projectRows, assessment] = await Promise.all([
    db
      .select({ id: users.id, name: users.name, email: users.email, rollNumber: users.rollNumber, cohort: users.cohort })
      .from(users)
      .where(eq(users.id, access.studentId))
      .get(),
    db
      .select({ id: users.id, name: users.name })
      .from(facultyStudentAssignments)
      .innerJoin(users, eq(users.id, facultyStudentAssignments.facultyId))
      .where(and(eq(facultyStudentAssignments.studentId, access.studentId), eq(facultyStudentAssignments.status, 'active')))
      .get(),
    db
      .select({ id: projects.id, title: projects.title, stage: projects.stage, updatedAt: projects.updatedAt })
      .from(projects)
      .where(eq(projects.studentId, access.studentId))
      .orderBy(desc(projects.updatedAt))
      .all(),
    getAssessmentSummary(db, access),
  ]);
  await auditInsert(db, c, { action: 'student.view', targetType: 'user', targetId: access.studentId });
  return c.json({ student, mentor: mentor ?? null, projects: projectRows, learning: assessment });
});

/** Assign (or reassign) a student's mentor. A student has exactly one active mentor at a time. */
hodRoutes.post('/assignments', async (c) => {
  const db = getDb(c.env.DB);
  const hod = c.get('user')!;
  const input = await parseJson(c, facultyAssignmentSchema);

  const people = await db
    .select({ id: users.id, role: users.role, departmentId: users.departmentId, status: users.status })
    .from(users)
    .where(or(eq(users.id, input.facultyId), eq(users.id, input.studentId)))
    .all();
  const faculty = people.find((p) => p.id === input.facultyId && p.role === 'faculty');
  const student = people.find((p) => p.id === input.studentId && p.role === 'student');
  if (!faculty || faculty.departmentId !== hod.departmentId || faculty.status !== 'active') throw notFound('Faculty');
  if (!student || student.departmentId !== hod.departmentId) throw notFound('Student');

  const now = Date.now();
  const existing = await db
    .select()
    .from(facultyStudentAssignments)
    .where(and(eq(facultyStudentAssignments.facultyId, input.facultyId), eq(facultyStudentAssignments.studentId, input.studentId)))
    .get();
  if (existing?.status === 'active') return c.json({ id: existing.id, status: 'active', unchanged: true });

  const assignmentId = existing?.id ?? uuid();
  await db.batch([
    // Revoke any other active mentor for this student.
    db
      .update(facultyStudentAssignments)
      .set({ status: 'revoked', revokedAt: now })
      .where(and(eq(facultyStudentAssignments.studentId, input.studentId), eq(facultyStudentAssignments.status, 'active'))),
    existing
      ? db
          .update(facultyStudentAssignments)
          .set({ status: 'active', revokedAt: null, assignedBy: hod.id, createdAt: now })
          .where(eq(facultyStudentAssignments.id, existing.id))
      : db.insert(facultyStudentAssignments).values({
          id: assignmentId,
          departmentId: hod.departmentId,
          facultyId: input.facultyId,
          studentId: input.studentId,
          assignedBy: hod.id,
          createdAt: now,
        }),
    auditInsert(db, c, {
      action: 'faculty_assignment.create',
      targetType: 'user',
      targetId: input.studentId,
      metadata: { facultyId: input.facultyId },
    }),
  ]);
  return c.json({ id: assignmentId, status: 'active' }, 201);
});

hodRoutes.delete('/assignments/:id', async (c) => {
  const db = getDb(c.env.DB);
  const hod = c.get('user')!;
  const row = await db.select().from(facultyStudentAssignments).where(eq(facultyStudentAssignments.id, c.req.param('id'))).get();
  if (!row || row.departmentId !== hod.departmentId) throw notFound('Assignment');
  if (row.status !== 'active') throw new ApiError('conflict', 'Assignment is already revoked');
  await db.batch([
    db
      .update(facultyStudentAssignments)
      .set({ status: 'revoked', revokedAt: Date.now() })
      .where(eq(facultyStudentAssignments.id, row.id)),
    auditInsert(db, c, { action: 'faculty_assignment.revoke', targetType: 'user', targetId: row.studentId }),
  ]);
  return c.json({ ok: true });
});

hodRoutes.get('/problems', async (c) => {
  const user = c.get('user')!;
  const db = getDb(c.env.DB);
  const rows = await db
    .select({ p: problemStatements, authorName: users.name })
    .from(problemStatements)
    .innerJoin(users, eq(users.id, problemStatements.createdBy))
    .where(eq(problemStatements.departmentId, user.departmentId))
    .orderBy(desc(problemStatements.updatedAt))
    .limit(100)
    .all();
  return c.json({ items: rows.map((r) => ({ ...serializeProblem(r.p), authorName: r.authorName })) });
});

hodRoutes.post('/problems/:id/assign', async (c) => {
  const input = await parseJson(c, assignProblemSchema);
  const result = await assignProblemToStudents(getDb(c.env.DB), c, c.get('user')!, c.req.param('id'), input.studentIds);
  return c.json(result, 201);
});

hodRoutes.get('/audit', async (c) => {
  const user = c.get('user')!;
  const q = parseQuery(c, cursorQuerySchema.extend({ limit: z.coerce.number().int().min(1).max(50).default(30) }));
  const cursor = decodeCursor(q.cursor, 2);
  const db = getDb(c.env.DB);
  const rows = await db
    .select({
      id: auditLogs.id,
      action: auditLogs.action,
      actorName: users.name,
      actorRole: auditLogs.actorRole,
      targetType: auditLogs.targetType,
      targetId: auditLogs.targetId,
      createdAt: auditLogs.createdAt,
    })
    .from(auditLogs)
    .innerJoin(users, eq(users.id, auditLogs.actorId))
    .where(
      and(
        eq(users.departmentId, user.departmentId),
        cursor
          ? or(
              lt(auditLogs.createdAt, Number(cursor[0])),
              and(eq(auditLogs.createdAt, Number(cursor[0])), lt(auditLogs.id, cursor[1]!)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
    .limit(q.limit + 1)
    .all();
  const items = rows.slice(0, q.limit);
  const last = items.at(-1);
  return c.json({
    items,
    nextCursor: rows.length > q.limit && last ? encodeCursor([String(last.createdAt), last.id]) : null,
  });
});

/* ------------------------- Phase 2: mentoring transcripts ------------------------- */

hodRoutes.get('/students/:id/conversations', async (c) => {
  const access = await staffAccess(c);
  return c.json({ items: listStudentConversations(c, access) });
});

hodRoutes.get('/students/:id/conversations/:cid', async (c) => {
  const access = await staffAccess(c);
  return c.json(await readTranscript(c, access, c.req.param('cid')));
});

/** Mentor model server status for the HOD: state, versions and model names; never the server address. */
hodRoutes.get('/ai-status', async (c) => {
  const s = await c.env.AI.status(c.req.query('refresh') === '1');
  const day = new Date().toISOString().slice(0, 10);
  const usage = c.env.DB.handle.prepare('SELECT purpose, requests, tokens FROM ai_usage_daily WHERE day = ? AND provider = ? ORDER BY purpose').all(day, 'ollama');
  const failures = c.env.DB.handle
    .prepare("SELECT status, COUNT(*) AS n FROM ai_usage WHERE day = ? AND status != 'ok' GROUP BY status")
    .all(day);
  const jobs = c.env.DB.handle.prepare('SELECT status, COUNT(*) AS n FROM assessment_jobs GROUP BY status').all();
  return c.json({
    state: s.state,
    version: s.version,
    mentorModel: s.mentorModel,
    assessmentModel: s.assessmentModel,
    installedModels: s.models,
    checkedAt: s.checkedAt,
    configurationError: c.env.AI.configurationError ? 'OLLAMA_BASE_URL was rejected by the server configuration check' : null,
    load: c.env.AI.load,
    limits: { numCtx: c.env.AI.config.numCtx, mentorMaxTokens: c.env.AI.config.mentorMaxTokens, maxConcurrency: c.env.AI.config.maxConcurrency },
    today: { usage, failures },
    assessmentQueue: jobs,
  });
});

/* ------------------------- Phase 3: learning intelligence ------------------------- */

hodRoutes.get('/analytics', (c) => c.json(departmentAnalytics(c.env.DB, staffScope(c.get('user')!))));

hodRoutes.get('/guidance', (c) => c.json(guidanceForScope(c.env.DB, staffScope(c.get('user')!))));

hodRoutes.get('/faculty/:id', (c) => c.json(facultyDrillDown(c.env.DB, staffScope(c.get('user')!), c.req.param('id'))));

hodRoutes.get('/students/:id/learning', async (c) => {
  const access = await staffAccess(c);
  await auditInsert(getDb(c.env.DB), c, { action: 'learning.view', targetType: 'user', targetId: access.studentId });
  return c.json(getLearningProfile(c.env.DB, access));
});

hodRoutes.get('/students/:id/assessments/:aid', async (c) => {
  const access = await staffAccess(c);
  const detail = getAssessmentDetail(c.env.DB, access, c.req.param('aid'));
  await auditInsert(getDb(c.env.DB), c, { action: 'assessment.inspect', targetType: 'learning_assessment', targetId: detail.id, metadata: { studentId: access.studentId } });
  return c.json(detail);
});

const jobStatusQuery = z.object({ status: z.enum(['pending', 'running', 'succeeded', 'failed', 'dead']).optional() });

hodRoutes.get('/assessment-jobs', (c) => {
  const q = parseQuery(c, jobStatusQuery);
  return c.json({ items: listAssessmentJobs(c.env.DB, staffScope(c.get('user')!), q.status) });
});

hodRoutes.post('/assessment-jobs/:id/retry', async (c) => {
  const id = c.req.param('id');
  if (!requeueAssessmentJob(c.env.DB, staffScope(c.get('user')!), id)) throw notFound('Failed assessment job');
  await auditInsert(getDb(c.env.DB), c, { action: 'assessment_job.retry', targetType: 'assessment_job', targetId: id });
  return c.json({ ok: true });
});
