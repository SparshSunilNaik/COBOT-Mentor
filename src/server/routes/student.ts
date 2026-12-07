import { and, asc, desc, eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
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
import { uuid } from '../lib/crypto';
import { ApiError, notFound, parseJson, parseJsonArray, parseQuery, studentJson } from '../lib/http';
import { DEFAULT_CONVERSATION_TITLE, loadStudentConversation, runMentorTurn } from '../mentor/engine';
import {
  createConversationSchema,
  decisionCreateSchema,
  decisionUpdateSchema,
  memoryUpdateSchema,
  messagesQuerySchema,
  milestoneCreateSchema,
  milestoneUpdateSchema,
  renameConversationSchema,
  sendMessageSchema,
  stageUpdateSchema,
} from '../../shared/schemas';
import { requireRole } from '../security/middleware';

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
        position: milestones.position,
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
      version: memory?.version ?? 1,
      updatedAt: memory?.updatedAt ?? null,
    },
    decisions: decisionRows,
    milestones: milestoneRows,
    reviewNotice: REVIEW_NOTICE,
  });
});

/* =============================== Phase 2: mentoring =============================== */

const ownProject = (c: Context<AppEnv>, projectId: string) => authorizeProjectView(getDb(c.env.DB), c.get('user')!, projectId);

/** Resolves a decision/milestone row to its project and checks that the project belongs to the student. */
function ownRow(c: Context<AppEnv>, table: 'decisions' | 'milestones', id: string) {
  const row = c.env.DB.handle.prepare(`SELECT t.*, p.student_id AS owner FROM ${table} t JOIN projects p ON p.id = t.project_id WHERE t.id = ?`).get(id) as
    | (Record<string, unknown> & { owner: string; project_id: string })
    | undefined;
  if (!row || row.owner !== c.get('user')!.id) throw notFound(table === 'decisions' ? 'Decision' : 'Milestone');
  return row;
}

/** Whether the mentor can answer right now. Deliberately coarse: no addresses, model names or internals. */
studentRoutes.get('/mentor-status', async (c) => {
  const s = await c.env.AI.status();
  const load = c.env.AI.load;
  const available = s.state === 'ready';
  return studentJson(c, {
    available,
    state: !available ? 'offline' : load.active >= c.env.AI.config.maxConcurrency && load.waiting > 0 ? 'busy' : 'ready',
    checkedAt: s.checkedAt,
  });
});

studentRoutes.get('/projects/:id/conversations', async (c) => {
  const project = await ownProject(c, c.req.param('id'));
  const items = c.env.DB.handle
    .prepare('SELECT id, title, message_count AS messageCount, created_at AS createdAt, updated_at AS updatedAt FROM conversations WHERE project_id = ? AND student_id = ? ORDER BY updated_at DESC LIMIT 100')
    .all(project.id, c.get('user')!.id);
  return studentJson(c, { items });
});

studentRoutes.post('/projects/:id/conversations', async (c) => {
  const project = await ownProject(c, c.req.param('id'));
  const input = await parseJson(c, createConversationSchema);
  const id = uuid();
  const now = Date.now();
  const title = input.title ?? DEFAULT_CONVERSATION_TITLE;
  c.env.DB.handle
    .prepare('INSERT INTO conversations (id, project_id, student_id, title, summary_upto_seq, message_count, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0, ?, ?)')
    .run(id, project.id, c.get('user')!.id, title, now, now);
  return studentJson(c, { conversation: { id, title, messageCount: 0, createdAt: now, updatedAt: now } }, 201);
});

studentRoutes.patch('/conversations/:id', async (c) => {
  const { conv } = loadStudentConversation(c.env.DB, c.get('user')!, c.req.param('id'));
  const input = await parseJson(c, renameConversationSchema);
  c.env.DB.handle.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(input.title, conv.id);
  return studentJson(c, { id: conv.id, title: input.title });
});

/** Messages, newest page first (use `before` = the smallest seq you have to page backwards). */
studentRoutes.get('/conversations/:id/messages', async (c) => {
  const { conv } = loadStudentConversation(c.env.DB, c.get('user')!, c.req.param('id'));
  const q = parseQuery(c, messagesQuerySchema);
  const rows = c.env.DB.handle
    .prepare(
      `SELECT id, seq, sender, content, created_at AS createdAt FROM messages
       WHERE conversation_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?`,
    )
    .all(conv.id, q.before ?? Number.MAX_SAFE_INTEGER, q.limit + 1) as { seq: number }[];
  const hasMore = rows.length > q.limit;
  const items = rows.slice(0, q.limit).reverse();
  return studentJson(c, {
    conversation: { id: conv.id, title: conv.title, projectId: conv.project_id, messageCount: conv.message_count },
    items,
    hasMore,
    reviewNotice: REVIEW_NOTICE,
  });
});

studentRoutes.post('/conversations/:id/messages', async (c) => {
  const input = await parseJson(c, sendMessageSchema);
  const result = await runMentorTurn(c.env, c.get('user')!, c.req.param('id'), input.content, c.req.raw.signal);
  return studentJson(c, { messages: result.messages, proposedDecisions: result.proposedDecisions, outcome: result.outcome }, 201);
});

studentRoutes.post('/projects/:id/decisions', async (c) => {
  const project = await ownProject(c, c.req.param('id'));
  const input = await parseJson(c, decisionCreateSchema);
  const id = uuid();
  const now = Date.now();
  c.env.DB.handle
    .prepare(
      "INSERT INTO decisions (id, project_id, title, detail, status, proposed_by, decided_at, created_at, updated_at) VALUES (?, ?, ?, ?, 'confirmed', 'student', ?, ?, ?)",
    )
    .run(id, project.id, input.title, input.detail, now, now, now);
  return studentJson(c, { decision: { id, title: input.title, detail: input.detail, status: 'confirmed', proposedBy: 'student', updatedAt: now } }, 201);
});

/** Confirm, reject or revise a decision. Rejected decisions are final; a revision records the new wording. */
studentRoutes.patch('/decisions/:id', async (c) => {
  const row = ownRow(c, 'decisions', c.req.param('id'));
  const input = await parseJson(c, decisionUpdateSchema);
  if (row.status === 'rejected') throw new ApiError('conflict', 'This decision was rejected; record a new one instead');
  if (input.status === 'confirmed' && row.status === 'confirmed') throw new ApiError('conflict', 'This decision is already confirmed');
  const now = Date.now();
  const title = input.title ?? (row.title as string);
  const detail = input.detail ?? (row.detail as string);
  c.env.DB.handle.prepare('UPDATE decisions SET status = ?, title = ?, detail = ?, decided_at = ?, updated_at = ? WHERE id = ?').run(input.status, title, detail, now, now, row.id as string);
  return studentJson(c, { decision: { id: row.id, title, detail, status: input.status, proposedBy: row.proposed_by, updatedAt: now } });
});

/** Project memory with optimistic concurrency: send the version you edited; a stale version returns 409. */
studentRoutes.patch('/projects/:id/memory', async (c) => {
  const project = await ownProject(c, c.req.param('id'));
  const input = await parseJson(c, memoryUpdateSchema);
  const h = c.env.DB.handle;
  const now = Date.now();
  const current = h.prepare('SELECT version FROM project_memory WHERE project_id = ?').get(project.id) as { version: number } | undefined;
  if (!current) {
    h.prepare("INSERT INTO project_memory (project_id, scope, objectives, constraints, open_questions, version, updated_at) VALUES (?, '', '[]', '[]', '[]', 1, ?)").run(project.id, now);
  }
  const sets: string[] = [];
  const values: (string | number)[] = [];
  if (input.scope !== undefined) (sets.push('scope = ?'), values.push(input.scope));
  if (input.objectives) (sets.push('objectives = ?'), values.push(JSON.stringify(input.objectives)));
  if (input.constraints) (sets.push('constraints = ?'), values.push(JSON.stringify(input.constraints)));
  if (input.openQuestions) (sets.push('open_questions = ?'), values.push(JSON.stringify(input.openQuestions)));
  const res = h
    .prepare(`UPDATE project_memory SET ${sets.join(', ')}, version = version + 1, updated_at = ? WHERE project_id = ? AND version = ?`)
    .run(...values, now, project.id, input.version);
  if (Number(res.changes) === 0) throw new ApiError('conflict', 'Project memory changed since you opened it. Reload and apply your edit again.');
  const m = h.prepare('SELECT scope, objectives, constraints, open_questions, version, updated_at FROM project_memory WHERE project_id = ?').get(project.id) as {
    scope: string;
    objectives: string;
    constraints: string;
    open_questions: string;
    version: number;
    updated_at: number;
  };
  return studentJson(c, {
    memory: {
      scope: m.scope,
      objectives: parseJsonArray(m.objectives),
      constraints: parseJsonArray(m.constraints),
      openQuestions: parseJsonArray(m.open_questions),
      version: m.version,
      updatedAt: m.updated_at,
    },
  });
});

studentRoutes.patch('/projects/:id/stage', async (c) => {
  const project = await ownProject(c, c.req.param('id'));
  const input = await parseJson(c, stageUpdateSchema);
  const now = Date.now();
  c.env.DB.handle.prepare('UPDATE projects SET stage = ?, updated_at = ? WHERE id = ?').run(input.stage, now, project.id);
  return studentJson(c, { project: { id: project.id, stage: input.stage, updatedAt: now } });
});

studentRoutes.post('/projects/:id/milestones', async (c) => {
  const project = await ownProject(c, c.req.param('id'));
  const input = await parseJson(c, milestoneCreateSchema);
  const h = c.env.DB.handle;
  const count = (h.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(position), -1) AS last FROM milestones WHERE project_id = ?').get(project.id) as { n: number; last: number });
  if (count.n >= 50) throw new ApiError('conflict', 'A project can have at most 50 milestones');
  const id = uuid();
  const now = Date.now();
  h.prepare(
    "INSERT INTO milestones (id, project_id, title, description, stage, status, position, due_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'planned', ?, ?, ?, ?)",
  ).run(id, project.id, input.title, input.description, input.stage, count.last + 1, input.dueAt ?? null, now, now);
  return studentJson(
    c,
    { milestone: { id, title: input.title, description: input.description, stage: input.stage, status: 'planned', dueAt: input.dueAt ?? null } },
    201,
  );
});

studentRoutes.patch('/milestones/:id', async (c) => {
  const row = ownRow(c, 'milestones', c.req.param('id'));
  const input = await parseJson(c, milestoneUpdateSchema);
  const now = Date.now();
  const next = {
    title: input.title ?? (row.title as string),
    description: input.description ?? (row.description as string),
    stage: input.stage ?? (row.stage as string),
    status: input.status ?? (row.status as string),
    dueAt: input.dueAt !== undefined ? input.dueAt : (row.due_at as number | null),
    position: input.position ?? (row.position as number),
  };
  const completedAt = next.status === 'done' ? ((row.completed_at as number | null) ?? now) : null;
  c.env.DB.handle
    .prepare('UPDATE milestones SET title = ?, description = ?, stage = ?, status = ?, due_at = ?, position = ?, completed_at = ?, updated_at = ? WHERE id = ?')
    .run(next.title, next.description, next.stage, next.status, next.dueAt, next.position, completedAt, now, row.id as string);
  return studentJson(c, { milestone: { id: row.id, ...next } });
});

studentRoutes.delete('/milestones/:id', async (c) => {
  const row = ownRow(c, 'milestones', c.req.param('id'));
  c.env.DB.handle.prepare('DELETE FROM milestones WHERE id = ?').run(row.id as string);
  return studentJson(c, { deleted: true });
});
