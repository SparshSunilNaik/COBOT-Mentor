import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

/**
 * COBOT Mentor schema. Source of truth for migrations (npm run db:generate).
 * Conventions: text UUID primary keys, integer epoch-millisecond timestamps, JSON arrays stored as text.
 */

const id = () => text('id').primaryKey();
const createdAt = () => integer('created_at').notNull();
const updatedAt = () => integer('updated_at').notNull();

export const departments = sqliteTable(
  'departments',
  {
    id: id(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('departments_code_uq').on(t.code)],
);

export const users = sqliteTable(
  'users',
  {
    id: id(),
    departmentId: text('department_id')
      .notNull()
      .references(() => departments.id),
    email: text('email').notNull(),
    name: text('name').notNull(),
    role: text('role', { enum: ['hod', 'faculty', 'student'] }).notNull(),
    passwordHash: text('password_hash').notNull(),
    status: text('status', { enum: ['active', 'disabled'] }).notNull().default('active'),
    // Students only: roll number / cohort, purely descriptive.
    rollNumber: text('roll_number'),
    cohort: text('cohort'),
    title: text('title'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    lastLoginAt: integer('last_login_at'),
  },
  (t) => [
    uniqueIndex('users_email_uq').on(t.email),
    index('users_department_role_idx').on(t.departmentId, t.role),
    check('users_role_ck', sql`${t.role} in ('hod','faculty','student')`),
    check('users_status_ck', sql`${t.status} in ('active','disabled')`),
  ],
);

export const facultyStudentAssignments = sqliteTable(
  'faculty_student_assignments',
  {
    id: id(),
    departmentId: text('department_id')
      .notNull()
      .references(() => departments.id),
    facultyId: text('faculty_id')
      .notNull()
      .references(() => users.id),
    studentId: text('student_id')
      .notNull()
      .references(() => users.id),
    status: text('status', { enum: ['active', 'revoked'] }).notNull().default('active'),
    assignedBy: text('assigned_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    revokedAt: integer('revoked_at'),
  },
  (t) => [
    uniqueIndex('fsa_faculty_student_uq').on(t.facultyId, t.studentId),
    index('fsa_student_status_idx').on(t.studentId, t.status),
    index('fsa_faculty_status_idx').on(t.facultyId, t.status),
    check('fsa_status_ck', sql`${t.status} in ('active','revoked')`),
  ],
);

export const sessions = sqliteTable(
  'sessions',
  {
    /** SHA-256 (hex) of the opaque cookie token. The raw token is never stored. */
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    csrfToken: text('csrf_token').notNull(),
    createdAt: createdAt(),
    lastSeenAt: integer('last_seen_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    absoluteExpiresAt: integer('absolute_expires_at').notNull(),
    revokedAt: integer('revoked_at'),
    ipHash: text('ip_hash'),
    userAgent: text('user_agent'),
  },
  (t) => [index('sessions_user_idx').on(t.userId), index('sessions_expires_idx').on(t.expiresAt)],
);

export const problemStatements = sqliteTable(
  'problem_statements',
  {
    id: id(),
    departmentId: text('department_id')
      .notNull()
      .references(() => departments.id),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    title: text('title').notNull(),
    summary: text('summary').notNull(),
    description: text('description').notNull(),
    domain: text('domain').notNull(),
    difficulty: text('difficulty', { enum: ['foundational', 'intermediate', 'advanced'] }).notNull(),
    /** JSON string[] */
    expectedOutcomes: text('expected_outcomes').notNull().default('[]'),
    /** JSON string[] */
    constraints: text('constraints').notNull().default('[]'),
    status: text('status', { enum: ['draft', 'published', 'archived'] }).notNull().default('draft'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('ps_department_status_idx').on(t.departmentId, t.status),
    index('ps_created_by_idx').on(t.createdBy),
    check('ps_difficulty_ck', sql`${t.difficulty} in ('foundational','intermediate','advanced')`),
    check('ps_status_ck', sql`${t.status} in ('draft','published','archived')`),
  ],
);

export const projectAssignments = sqliteTable(
  'project_assignments',
  {
    id: id(),
    problemStatementId: text('problem_statement_id')
      .notNull()
      .references(() => problemStatements.id),
    studentId: text('student_id')
      .notNull()
      .references(() => users.id),
    assignedBy: text('assigned_by')
      .notNull()
      .references(() => users.id),
    status: text('status', { enum: ['active', 'withdrawn'] }).notNull().default('active'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('pa_problem_student_uq').on(t.problemStatementId, t.studentId),
    index('pa_student_idx').on(t.studentId),
    check('pa_status_ck', sql`${t.status} in ('active','withdrawn')`),
  ],
);

export const PROJECT_STAGES = [
  'exploration',
  'scope',
  'planning',
  'implementation',
  'testing',
  'reflection',
] as const;

export const projects = sqliteTable(
  'projects',
  {
    id: id(),
    assignmentId: text('assignment_id')
      .notNull()
      .references(() => projectAssignments.id),
    studentId: text('student_id')
      .notNull()
      .references(() => users.id),
    facultyId: text('faculty_id')
      .notNull()
      .references(() => users.id),
    problemStatementId: text('problem_statement_id')
      .notNull()
      .references(() => problemStatements.id),
    title: text('title').notNull(),
    stage: text('stage', { enum: PROJECT_STAGES }).notNull().default('exploration'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('projects_assignment_uq').on(t.assignmentId),
    index('projects_student_idx').on(t.studentId),
    index('projects_faculty_idx').on(t.facultyId),
    check(
      'projects_stage_ck',
      sql`${t.stage} in ('exploration','scope','planning','implementation','testing','reflection')`,
    ),
  ],
);

export const conversations = sqliteTable(
  'conversations',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    studentId: text('student_id')
      .notNull()
      .references(() => users.id),
    title: text('title').notNull(),
    /** Rolling summary of older turns, used to bound inference context. */
    summary: text('summary'),
    summaryUptoSeq: integer('summary_upto_seq').notNull().default(0),
    messageCount: integer('message_count').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('conversations_project_updated_idx').on(t.projectId, t.updatedAt)],
);

export const messages = sqliteTable(
  'messages',
  {
    id: id(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    seq: integer('seq').notNull(),
    sender: text('sender', { enum: ['student', 'mentor', 'system'] }).notNull(),
    content: text('content').notNull(),
    /** Mentor request classification label (e.g. concept, architecture, solution_request). */
    classification: text('classification'),
    substantive: integer('substantive', { mode: 'boolean' }).notNull().default(false),
    provider: text('provider'),
    model: text('model'),
    tokensIn: integer('tokens_in'),
    tokensOut: integer('tokens_out'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('messages_conversation_seq_uq').on(t.conversationId, t.seq),
    index('messages_project_created_idx').on(t.projectId, t.createdAt),
    check('messages_sender_ck', sql`${t.sender} in ('student','mentor','system')`),
  ],
);

/** Student-visible structured memory. Never holds assessment data. */
export const projectMemory = sqliteTable('project_memory', {
  projectId: text('project_id')
    .primaryKey()
    .references(() => projects.id),
  scope: text('scope').notNull().default(''),
  objectives: text('objectives').notNull().default('[]'),
  constraints: text('constraints').notNull().default('[]'),
  openQuestions: text('open_questions').notNull().default('[]'),
  version: integer('version').notNull().default(1),
  updatedAt: updatedAt(),
});

export const decisions = sqliteTable(
  'decisions',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    title: text('title').notNull(),
    detail: text('detail').notNull().default(''),
    status: text('status', { enum: ['proposed', 'confirmed', 'revised', 'rejected'] })
      .notNull()
      .default('proposed'),
    proposedBy: text('proposed_by', { enum: ['mentor', 'student'] }).notNull(),
    sourceMessageId: text('source_message_id').references(() => messages.id),
    decidedAt: integer('decided_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('decisions_project_status_idx').on(t.projectId, t.status),
    check('decisions_status_ck', sql`${t.status} in ('proposed','confirmed','revised','rejected')`),
  ],
);

export const milestones = sqliteTable(
  'milestones',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    stage: text('stage', { enum: PROJECT_STAGES }).notNull(),
    status: text('status', { enum: ['planned', 'in_progress', 'done'] }).notNull().default('planned'),
    position: integer('position').notNull().default(0),
    dueAt: integer('due_at'),
    completedAt: integer('completed_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('milestones_project_position_idx').on(t.projectId, t.position),
    check('milestones_status_ck', sql`${t.status} in ('planned','in_progress','done')`),
  ],
);

/* ------------------------------------------------------------------ */
/* Staff-only assessment telemetry. Never joined into student queries. */
/* ------------------------------------------------------------------ */

export const assessmentJobs = sqliteTable(
  'assessment_jobs',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    studentId: text('student_id')
      .notNull()
      .references(() => users.id),
    trigger: text('trigger', { enum: ['message_batch', 'milestone', 'manual'] }).notNull(),
    fromSeq: integer('from_seq').notNull(),
    toSeq: integer('to_seq').notNull(),
    conversationId: text('conversation_id').references(() => conversations.id),
    status: text('status', { enum: ['pending', 'running', 'succeeded', 'failed', 'dead'] })
      .notNull()
      .default('pending'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(4),
    lockedUntil: integer('locked_until'),
    nextAttemptAt: integer('next_attempt_at').notNull(),
    lastError: text('last_error'),
    idempotencyKey: text('idempotency_key').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('assessment_jobs_idem_uq').on(t.idempotencyKey),
    index('assessment_jobs_status_next_idx').on(t.status, t.nextAttemptAt),
    index('assessment_jobs_project_idx').on(t.projectId),
    check(
      'assessment_jobs_status_ck',
      sql`${t.status} in ('pending','running','succeeded','failed','dead')`,
    ),
  ],
);

export const LEARNING_DIMENSIONS = [
  'conceptual_understanding',
  'problem_decomposition',
  'technical_reasoning',
  'independent_thinking',
  'debugging_methodology',
  'knowledge_retention',
  'adaptability',
  'reflection',
] as const;

export const learningAssessments = sqliteTable(
  'learning_assessments',
  {
    id: id(),
    jobId: text('job_id')
      .notNull()
      .references(() => assessmentJobs.id),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    studentId: text('student_id')
      .notNull()
      .references(() => users.id),
    dimension: text('dimension', { enum: LEARNING_DIMENSIONS }).notNull(),
    evidenceStatus: text('evidence_status', { enum: ['sufficient', 'insufficient'] }).notNull(),
    /** Rubric level 1–4; null whenever evidence is insufficient. */
    rubricLevel: integer('rubric_level'),
    rationale: text('rationale').notNull(),
    confidence: real('confidence').notNull(),
    assessmentVersion: text('assessment_version').notNull(),
    provider: text('provider'),
    model: text('model'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('learning_assessments_job_dimension_uq').on(t.jobId, t.dimension),
    index('learning_assessments_student_dim_idx').on(t.studentId, t.dimension, t.createdAt),
    index('learning_assessments_project_idx').on(t.projectId),
    check(
      'learning_assessments_level_ck',
      sql`(${t.evidenceStatus} = 'insufficient' and ${t.rubricLevel} is null) or (${t.evidenceStatus} = 'sufficient' and ${t.rubricLevel} between 1 and 4)`,
    ),
    check('learning_assessments_confidence_ck', sql`${t.confidence} >= 0 and ${t.confidence} <= 1`),
  ],
);

export const assessmentEvidence = sqliteTable(
  'assessment_evidence',
  {
    id: id(),
    assessmentId: text('assessment_id')
      .notNull()
      .references(() => learningAssessments.id),
    messageId: text('message_id')
      .notNull()
      .references(() => messages.id),
    excerpt: text('excerpt').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('assessment_evidence_assessment_idx').on(t.assessmentId)],
);

/* ------------------------------ Operations ------------------------------ */

export const aiUsage = sqliteTable(
  'ai_usage',
  {
    id: id(),
    day: text('day').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    purpose: text('purpose', { enum: ['mentor', 'assessment', 'summary'] }).notNull(),
    userId: text('user_id').references(() => users.id),
    tokensIn: integer('tokens_in').notNull().default(0),
    tokensOut: integer('tokens_out').notNull().default(0),
    status: text('status', { enum: ['ok', 'error', 'rate_limited', 'timeout', 'rejected'] }).notNull(),
    latencyMs: integer('latency_ms').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    index('ai_usage_day_provider_idx').on(t.day, t.provider),
    index('ai_usage_user_day_idx').on(t.userId, t.day),
  ],
);

export const aiUsageDaily = sqliteTable(
  'ai_usage_daily',
  {
    day: text('day').notNull(),
    provider: text('provider').notNull(),
    purpose: text('purpose').notNull(),
    requests: integer('requests').notNull().default(0),
    tokens: integer('tokens').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.provider, t.purpose] })],
);

export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: id(),
    actorId: text('actor_id').references(() => users.id),
    actorRole: text('actor_role'),
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    /** JSON object; never contains secrets or message bodies. */
    metadata: text('metadata').notNull().default('{}'),
    ipHash: text('ip_hash'),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_logs_created_idx').on(t.createdAt),
    index('audit_logs_actor_created_idx').on(t.actorId, t.createdAt),
    index('audit_logs_target_idx').on(t.targetType, t.targetId),
  ],
);

export const rateLimits = sqliteTable(
  'rate_limits',
  {
    key: text('key').notNull(),
    windowStart: integer('window_start').notNull(),
    count: integer('count').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] }), index('rate_limits_window_idx').on(t.windowStart)],
);
