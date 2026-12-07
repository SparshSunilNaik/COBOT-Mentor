import type { Context } from 'hono';
import type { Db } from '../db/client';
import { auditLogs } from '../db/schema';
import type { AppEnv } from '../env';
import { uuid } from '../lib/crypto';

export type AuditAction =
  | 'auth.login'
  | 'auth.login_failed'
  | 'auth.logout'
  | 'user.create'
  | 'faculty_assignment.create'
  | 'faculty_assignment.revoke'
  | 'problem.create'
  | 'problem.update'
  | 'problem.assign'
  | 'student.view'
  | 'conversation.inspect'
  | 'assessment.view'
  | 'assessment.inspect'
  | 'learning.view'
  | 'assessment_job.retry';

interface AuditInput {
  action: AuditAction;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, string | number | boolean | null>;
  actorId?: string | null;
  actorRole?: string | null;
}

/** Build an insert so it can be included in an atomic db.batch() with the action it records. */
export function auditInsert(db: Db, c: Context<AppEnv>, input: AuditInput) {
  const user = c.get('user');
  return db.insert(auditLogs).values({
    id: uuid(),
    actorId: input.actorId !== undefined ? input.actorId : (user?.id ?? null),
    actorRole: input.actorRole !== undefined ? input.actorRole : (user?.role ?? null),
    action: input.action,
    targetType: input.targetType ?? null,
    targetId: input.targetId ?? null,
    metadata: JSON.stringify(input.metadata ?? {}),
    ipHash: c.get('ipHash'),
    createdAt: Date.now(),
  });
}

export async function audit(db: Db, c: Context<AppEnv>, input: AuditInput) {
  await auditInsert(db, c, input);
}
