import { z } from 'zod';

const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email({ message: 'Enter a valid email address' }));

/** Password policy: length over composition (NIST SP 800-63B). */
export const newPasswordSchema = z
  .string()
  .min(12, 'Use at least 12 characters')
  .max(128, 'Use at most 128 characters');

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password').max(128),
});

export const createFacultySchema = z.object({
  name: trimmed(2, 120),
  email: emailSchema,
  title: trimmed(2, 80).optional(),
  password: newPasswordSchema,
});

export const createStudentSchema = z.object({
  name: trimmed(2, 120),
  email: emailSchema,
  rollNumber: trimmed(2, 40),
  cohort: trimmed(2, 60).optional(),
  password: newPasswordSchema,
});

export const facultyAssignmentSchema = z.object({
  facultyId: z.uuid(),
  studentId: z.uuid(),
});

const listItems = z.array(trimmed(2, 240)).max(12);

export const problemStatementSchema = z.object({
  title: trimmed(6, 140),
  summary: trimmed(20, 400),
  description: trimmed(40, 6000),
  domain: trimmed(2, 60),
  difficulty: z.enum(['foundational', 'intermediate', 'advanced']),
  expectedOutcomes: listItems.default([]),
  constraints: listItems.default([]),
  status: z.enum(['draft', 'published']).default('draft'),
});

export const problemStatementUpdateSchema = problemStatementSchema
  .partial()
  .extend({ status: z.enum(['draft', 'published', 'archived']).optional() })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export const assignProblemSchema = z.object({
  studentIds: z.array(z.uuid()).min(1).max(30),
});

export const cursorQuerySchema = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type ProblemStatementInput = z.infer<typeof problemStatementSchema>;

/* ----------------------------- Phase 2: mentoring ----------------------------- */

export const MESSAGE_MAX_CHARS = 4000;

export const createConversationSchema = z.object({
  title: trimmed(1, 80).optional(),
});

export const renameConversationSchema = z.object({
  title: trimmed(1, 80),
});

export const sendMessageSchema = z.object({
  content: z.string().trim().min(1, 'Write a message').max(MESSAGE_MAX_CHARS, `Keep messages under ${MESSAGE_MAX_CHARS} characters`),
});

export const messagesQuerySchema = z.object({
  before: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const decisionCreateSchema = z.object({
  title: trimmed(4, 140),
  detail: z.string().trim().max(600).default(''),
});

export const decisionUpdateSchema = z
  .object({
    status: z.enum(['confirmed', 'rejected', 'revised']),
    title: trimmed(4, 140).optional(),
    detail: z.string().trim().max(600).optional(),
  })
  .refine((v) => v.status !== 'revised' || v.title !== undefined || v.detail !== undefined, 'A revision needs a new title or detail');

const memoryList = z.array(trimmed(2, 240)).max(15);
export const memoryUpdateSchema = z
  .object({
    version: z.number().int().min(1),
    scope: z.string().trim().max(2000).optional(),
    objectives: memoryList.optional(),
    constraints: memoryList.optional(),
    openQuestions: memoryList.optional(),
  })
  .refine((v) => Object.keys(v).length > 1, 'Nothing to update');

export const stageUpdateSchema = z.object({
  stage: z.enum(['exploration', 'scope', 'planning', 'implementation', 'testing', 'reflection']),
});

export const milestoneCreateSchema = z.object({
  title: trimmed(3, 140),
  description: z.string().trim().max(600).default(''),
  stage: z.enum(['exploration', 'scope', 'planning', 'implementation', 'testing', 'reflection']),
  dueAt: z.number().int().positive().nullable().optional(),
});

export const milestoneUpdateSchema = z
  .object({
    title: trimmed(3, 140).optional(),
    description: z.string().trim().max(600).optional(),
    stage: z.enum(['exploration', 'scope', 'planning', 'implementation', 'testing', 'reflection']).optional(),
    status: z.enum(['planned', 'in_progress', 'done']).optional(),
    dueAt: z.number().int().positive().nullable().optional(),
    position: z.number().int().min(0).max(1000).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
