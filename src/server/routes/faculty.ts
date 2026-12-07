import { and, desc, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { authorizeStaffForStudent, staffScope } from '../access/policy';
import { getAssessmentDetail, getAssessmentSummary, getLearningProfile, guidanceForScope } from '../data/assessment';
import {
  assignProblemToStudents,
  decodeCursor,
  listStudents,
  serializeProblem,
  stageDistributionForFaculty,
} from '../data/directory';
import { getDb } from '../db/client';
import { problemStatements, projects, users } from '../db/schema';
import { listStudentConversations, readTranscript, staffAccess } from '../data/conversations';
import type { AppEnv } from '../env';
import { uuid } from '../lib/crypto';
import { notFound, parseJson, parseQuery } from '../lib/http';
import { auditInsert } from '../security/audit';
import { requireRole } from '../security/middleware';
import {
  assignProblemSchema,
  cursorQuerySchema,
  problemStatementSchema,
  problemStatementUpdateSchema,
} from '../../shared/schemas';

export const facultyRoutes = new Hono<AppEnv>();
facultyRoutes.use('*', requireRole('faculty'));

facultyRoutes.get('/overview', async (c) => {
  const me = c.get('user')!;
  const d1 = c.env.DB;
  const [students, problems, stages] = await Promise.all([
    d1
      .prepare(`SELECT COUNT(*) AS n FROM faculty_student_assignments WHERE faculty_id = ?1 AND status = 'active'`)
      .bind(me.id)
      .first<{ n: number }>(),
    d1
      .prepare(`SELECT status, COUNT(*) AS n FROM problem_statements WHERE created_by = ?1 GROUP BY status`)
      .bind(me.id)
      .all<{ status: string; n: number }>(),
    stageDistributionForFaculty(d1, me.id),
  ]);
  const byStatus = Object.fromEntries(problems.results.map((r) => [r.status, r.n]));
  const activeProjects = Object.values(stages).reduce((a, b) => a + b, 0);
  return c.json({
    counts: {
      students: students?.n ?? 0,
      activeProjects,
      publishedProblems: byStatus.published ?? 0,
      draftProblems: byStatus.draft ?? 0,
    },
    stageDistribution: stages,
  });
});

facultyRoutes.get('/students', async (c) => {
  const me = c.get('user')!;
  const q = parseQuery(c, cursorQuerySchema);
  const cursor = decodeCursor(q.cursor, 2);
  const page = await listStudents(c.env.DB, {
    departmentId: me.departmentId,
    facultyId: me.id,
    limit: q.limit,
    ...(cursor ? { afterName: cursor[0]!, afterId: cursor[1]! } : {}),
  });
  return c.json(page);
});

facultyRoutes.get('/students/:id', async (c) => {
  const db = getDb(c.env.DB);
  const access = await authorizeStaffForStudent(db, c.get('user')!, c.req.param('id'));
  const [student, projectRows, learning] = await Promise.all([
    db
      .select({ id: users.id, name: users.name, email: users.email, rollNumber: users.rollNumber, cohort: users.cohort })
      .from(users)
      .where(eq(users.id, access.studentId))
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
  return c.json({ student, projects: projectRows, learning });
});

facultyRoutes.get('/problems', async (c) => {
  const me = c.get('user')!;
  const db = getDb(c.env.DB);
  const rows = await db
    .select({
      p: problemStatements,
      assignedCount: sql<number>`(SELECT COUNT(*) FROM project_assignments pa WHERE pa.problem_statement_id = "problem_statements"."id")`,
    })
    .from(problemStatements)
    .where(eq(problemStatements.createdBy, me.id))
    .orderBy(desc(problemStatements.updatedAt))
    .limit(100)
    .all();
  return c.json({ items: rows.map((r) => ({ ...serializeProblem(r.p), assignedCount: r.assignedCount })) });
});

facultyRoutes.post('/problems', async (c) => {
  const me = c.get('user')!;
  const db = getDb(c.env.DB);
  const input = await parseJson(c, problemStatementSchema);
  const now = Date.now();
  const id = uuid();
  await db.batch([
    db.insert(problemStatements).values({
      id,
      departmentId: me.departmentId,
      createdBy: me.id,
      title: input.title,
      summary: input.summary,
      description: input.description,
      domain: input.domain,
      difficulty: input.difficulty,
      expectedOutcomes: JSON.stringify(input.expectedOutcomes),
      constraints: JSON.stringify(input.constraints),
      status: input.status,
      createdAt: now,
      updatedAt: now,
    }),
    auditInsert(db, c, { action: 'problem.create', targetType: 'problem_statement', targetId: id }),
  ]);
  const created = await db.select().from(problemStatements).where(eq(problemStatements.id, id)).get();
  return c.json(serializeProblem(created!), 201);
});

facultyRoutes.patch('/problems/:id', async (c) => {
  const me = c.get('user')!;
  const db = getDb(c.env.DB);
  const id = c.req.param('id');
  const input = await parseJson(c, problemStatementUpdateSchema);
  const existing = await db
    .select({ id: problemStatements.id })
    .from(problemStatements)
    .where(and(eq(problemStatements.id, id), eq(problemStatements.createdBy, me.id)))
    .get();
  if (!existing) throw notFound('Problem statement');

  const { expectedOutcomes, constraints, ...rest } = input;
  await db.batch([
    db
      .update(problemStatements)
      .set({
        ...rest,
        ...(expectedOutcomes ? { expectedOutcomes: JSON.stringify(expectedOutcomes) } : {}),
        ...(constraints ? { constraints: JSON.stringify(constraints) } : {}),
        updatedAt: Date.now(),
      })
      .where(eq(problemStatements.id, id)),
    auditInsert(db, c, {
      action: 'problem.update',
      targetType: 'problem_statement',
      targetId: id,
      metadata: { status: input.status ?? null },
    }),
  ]);
  const updated = await db.select().from(problemStatements).where(eq(problemStatements.id, id)).get();
  return c.json(serializeProblem(updated!));
});

facultyRoutes.post('/problems/:id/assign', async (c) => {
  const input = await parseJson(c, assignProblemSchema);
  const result = await assignProblemToStudents(getDb(c.env.DB), c, c.get('user')!, c.req.param('id'), input.studentIds);
  return c.json(result, 201);
});

/* ------------------------- Phase 2: mentoring transcripts ------------------------- */

facultyRoutes.get('/students/:id/conversations', async (c) => {
  const access = await staffAccess(c);
  return c.json({ items: listStudentConversations(c, access) });
});

facultyRoutes.get('/students/:id/conversations/:cid', async (c) => {
  const access = await staffAccess(c);
  return c.json(await readTranscript(c, access, c.req.param('cid')));
});

/* ------------------------- Phase 3: learning intelligence ------------------------- */

/** Students who may need human guidance, separated from students for whom there is simply no evidence yet. */
facultyRoutes.get('/guidance', (c) => c.json(guidanceForScope(c.env.DB, staffScope(c.get('user')!))));

facultyRoutes.get('/students/:id/learning', async (c) => {
  const access = await staffAccess(c);
  await auditInsert(getDb(c.env.DB), c, { action: 'learning.view', targetType: 'user', targetId: access.studentId });
  return c.json(getLearningProfile(c.env.DB, access));
});

facultyRoutes.get('/students/:id/assessments/:aid', async (c) => {
  const access = await staffAccess(c);
  const detail = getAssessmentDetail(c.env.DB, access, c.req.param('aid'));
  await auditInsert(getDb(c.env.DB), c, { action: 'assessment.inspect', targetType: 'learning_assessment', targetId: detail.id, metadata: { studentId: access.studentId } });
  return c.json(detail);
});
