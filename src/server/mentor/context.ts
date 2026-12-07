import type { ChatMessage } from '../ai/ollama';
import type { SqlDatabase } from '../db/sqlite';
import { parseJsonArray } from '../lib/http';
import { STAGE_LABEL, type ProjectStage } from '../../shared/roles';
import { SOLUTION_STEERING, systemPolicy, type RequestClass } from './policy';

/**
 * Builds the bounded prompt for one mentor turn from student-visible project data only:
 * problem brief, stage, project memory, decisions, milestones, the rolling summary and the most recent turns.
 * No assessment data exists in any of these sources.
 */

export interface ConversationRow {
  id: string;
  project_id: string;
  student_id: string;
  title: string;
  summary: string | null;
  summary_upto_seq: number;
  message_count: number;
}

export interface ProjectRow {
  id: string;
  title: string;
  stage: ProjectStage;
  problem_statement_id: string;
}

/** Rough token estimate for budgeting (conservative for English and code). */
export const CHARS_PER_TOKEN = 3;
const MAX_MESSAGE_CHARS = 4000;
const MAX_RECENT_TURNS = 16;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
const list = (items: string[]) => (items.length ? items.map((i) => `- ${i}`).join('\n') : '- (none recorded)');

export function projectBrief(db: SqlDatabase, project: ProjectRow): string {
  const h = db.handle;
  const problem = h
    .prepare('SELECT title, summary, description, domain, difficulty, expected_outcomes, constraints FROM problem_statements WHERE id = ?')
    .get(project.problem_statement_id) as
    | { title: string; summary: string; description: string; domain: string; difficulty: string; expected_outcomes: string; constraints: string }
    | undefined;
  const memory = h.prepare('SELECT scope, objectives, constraints, open_questions FROM project_memory WHERE project_id = ?').get(project.id) as
    | { scope: string; objectives: string; constraints: string; open_questions: string }
    | undefined;
  const decisions = h
    .prepare("SELECT title, status FROM decisions WHERE project_id = ? AND status IN ('confirmed','proposed') ORDER BY updated_at DESC LIMIT 12")
    .all(project.id) as { title: string; status: string }[];
  const milestones = h
    .prepare('SELECT title, status, stage FROM milestones WHERE project_id = ? ORDER BY position LIMIT 12')
    .all(project.id) as { title: string; status: string; stage: string }[];

  return [
    '<project_brief>',
    `Project: ${project.title}`,
    `Current stage: ${STAGE_LABEL[project.stage] ?? project.stage}`,
    problem
      ? [
          `Problem: ${problem.title} (${problem.domain}, ${problem.difficulty})`,
          `Summary: ${clip(problem.summary, 400)}`,
          `Description: ${clip(problem.description, 1500)}`,
          `Expected outcomes:\n${list(parseJsonArray(problem.expected_outcomes))}`,
          `Problem constraints:\n${list(parseJsonArray(problem.constraints))}`,
        ].join('\n')
      : '',
    '</project_brief>',
    '<project_memory>',
    `Scope: ${clip(memory?.scope || '(not defined yet)', 1200)}`,
    `Objectives:\n${list(parseJsonArray(memory?.objectives).map((x) => clip(x, 240)))}`,
    `Constraints:\n${list(parseJsonArray(memory?.constraints).map((x) => clip(x, 240)))}`,
    `Open questions:\n${list(parseJsonArray(memory?.open_questions).map((x) => clip(x, 240)))}`,
    `Decisions:\n${list(decisions.map((d) => `${clip(d.title, 160)} [${d.status === 'confirmed' ? 'confirmed by student' : 'proposed, not yet confirmed'}]`))}`,
    `Milestones:\n${list(milestones.map((m) => `${clip(m.title, 160)} [${m.status.replace('_', ' ')}]`))}`,
    '</project_memory>',
  ]
    .filter(Boolean)
    .join('\n');
}

export interface BuiltPrompt {
  messages: ChatMessage[];
  /** Estimated prompt tokens. */
  estimatedTokens: number;
  includedTurns: number;
}

export function buildMentorPrompt(
  db: SqlDatabase,
  conv: ConversationRow,
  project: ProjectRow,
  studentMessage: string,
  kind: RequestClass,
  canary: string,
  budgetTokens: number,
): BuiltPrompt {
  const system = [systemPolicy(canary), '', projectBrief(db, project)];
  if (conv.summary) system.push('<conversation_summary>', clip(conv.summary, 2400), '</conversation_summary>');
  const systemText = system.join('\n');
  const steering = kind === 'solution_request' ? SOLUTION_STEERING : null;

  const budgetChars = budgetTokens * CHARS_PER_TOKEN;
  let used = systemText.length + (steering?.length ?? 0) + Math.min(studentMessage.length, MAX_MESSAGE_CHARS);

  const recent = db.handle
    .prepare(
      "SELECT sender, content FROM messages WHERE conversation_id = ? AND seq > ? AND sender IN ('student','mentor') ORDER BY seq DESC LIMIT ?",
    )
    .all(conv.id, conv.summary_upto_seq, MAX_RECENT_TURNS) as { sender: 'student' | 'mentor'; content: string }[];

  const turns: ChatMessage[] = [];
  for (const m of recent) {
    const content = clip(m.content, MAX_MESSAGE_CHARS);
    if (used + content.length > budgetChars) break;
    used += content.length;
    turns.unshift({ role: m.sender === 'student' ? 'user' : 'assistant', content });
  }
  // A transcript must start with a student turn.
  while (turns[0]?.role === 'assistant') turns.shift();

  const messages: ChatMessage[] = [{ role: 'system', content: systemText }, ...turns];
  if (steering) messages.push({ role: 'system', content: steering });
  messages.push({ role: 'user', content: clip(studentMessage, MAX_MESSAGE_CHARS) });
  return { messages, estimatedTokens: Math.ceil(used / CHARS_PER_TOKEN), includedTurns: turns.length };
}
