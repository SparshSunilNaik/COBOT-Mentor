import { asc, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { authorizeProjectView } from '../access/policy';
import { getDb } from '../db/client';
import {
  decisions,
  facultyStudentAssignments,
  milestones,
  problemStatements,
  projectMemory,
  projects,
  users,
} from '../db/schema';
import type { AppEnv } from '../env';
import { parseJsonArray, studentJson } from '../lib/http';
import { requireRole } from '../security/middleware';
import { and } from 'drizzle-orm';

/**
 * Student API. Uses only student-safe tables and never touches the staff-only telemetry repository or tables;
 * every response goes through studentJson(), which rejects telemetry fields at runtime.
 */
export const studentRoutes = new Hono<AppEnv>();
studentRoutes.use('*', requireRole('student'));

export const REVIEW_NOTICE =
  'Your conversations with COBOT are part of your academic mentorship record. Your faculty mentor and head of department can review them to support your learning.';

studentRoutes.get('/workspace', async (c) => {
  const me = c.get('user')!;
  const db = getDb(c.env.DB);

  const [mentor, projectRows] = await Promise.all([
    db
      .select({ name: users.name, title: users.title })
      .from(facultyStudentAssignments)
      .innerJoin(users, eq(users.id, facultyStudentAssignments.facultyId))
      .where(and(eq(facultyStudentAssignments.studentId, me.id), eq(facultyStudentAssignments.status, 'active')))
      .get(),
    db
      .select({
        id: projects.id,
        title: projects.title,
        stage: projects.stage,
        updatedAt: projects.updatedAt,
        problemId: problemStatements.id,
        problemSummary: problemStatements.summary,
        domain: problemStatements.domain,
        difficulty: problemStatements.difficulty,
      })
      .from(projects)
      .innerJoin(problemStatements, eq(problemStatements.id, projects.problemStatementId))
      .where(eq(projects.studentId, me.id))
      .orderBy(desc(projects.updatedAt))
      .limit(20)
      .all(),
  ]);

  return studentJson(c, {
    student: { name: me.name },
    mentor: mentor ?? null,
    reviewNotice: REVIEW_NOTICE,
    projects: projectRows,
  });
});

studentRoutes.get('/projects/:id', async (c) => {
  const me = c.get('user')!;
  const db = getDb(c.env.DB);
  const project = await authorizeProjectView(db, me, c.req.param('id'));

  const [problem, memory, decisionRows, milestoneRows] = await Promise.all([
    db.select().from(problemStatements).where(eq(problemStatements.id, project.problemStatementId)).get(),
    db.select().from(projectMemory).where(eq(projectMemory.projectId, project.id)).get(),
    db
      .select({
        id: decisions.id,
        title: decisions.title,
        detail: decisions.detail,
        status: decisions.status,
        proposedBy: decisions.proposedBy,
        updatedAt: decisions.updatedAt,
      })
      .from(decisions)
      .where(eq(decisions.projectId, project.id))
      .orderBy(desc(decisions.updatedAt))
      .limit(50)
      .all(),
    db
      .select({
        id: milestones.id,
        title: milestones.title,
        description: milestones.description,
        stage: milestones.stage,
        status: milestones.status,
        dueAt: milestones.dueAt,
      })
      .from(milestones)
      .where(eq(milestones.projectId, project.id))
      .orderBy(asc(milestones.position))
      .limit(50)
      .all(),
  ]);

  return studentJson(c, {
    project: { id: project.id, title: project.title, stage: project.stage, updatedAt: project.updatedAt },
    problem: problem
      ? {
          title: problem.title,
          summary: problem.summary,
          description: problem.description,
          domain: problem.domain,
          difficulty: problem.difficulty,
          expectedOutcomes: parseJsonArray(problem.expectedOutcomes),
          constraints: parseJsonArray(problem.constraints),
        }
      : null,
    memory: {
      scope: memory?.scope ?? '',
      objectives: parseJsonArray(memory?.objectives),
      constraints: parseJsonArray(memory?.constraints),
      openQuestions: parseJsonArray(memory?.openQuestions),
      updatedAt: memory?.updatedAt ?? null,
    },
    decisions: decisionRows,
    milestones: milestoneRows,
    reviewNotice: REVIEW_NOTICE,
  });
});
