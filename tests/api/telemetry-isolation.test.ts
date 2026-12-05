import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertNoTelemetry } from '../../src/server/lib/http';
import { TELEMETRY_FIELD_NAMES } from '../../src/shared/roles';
import { createHarness, loggedIn, problemInput, seedWorld, type Harness } from './harness';

let h: Harness;
let w: Awaited<ReturnType<typeof seedWorld>>;
let projectId: string;
const SECRET_RATIONALE = 'EVALUATOR-ONLY rationale: decomposition remains shallow';

beforeAll(async () => {
  h = await createHarness();
  w = await seedWorld(h.db);
  const f1 = await loggedIn(h, w.f1.email);
  const problem = (await f1.post('/faculty/problems', problemInput())).body.id;
  projectId = (await f1.post(`/faculty/problems/${problem}/assign`, { studentIds: [w.s1.id] })).body.created[0].projectId;

  // Persist synthetic internal telemetry for s1, exactly as the assessment engine will.
  const now = Date.now();
  const jobId = crypto.randomUUID();
  await h.db
    .prepare(
      `INSERT INTO assessment_jobs (id, project_id, student_id, trigger, from_seq, to_seq, status, attempts, max_attempts, next_attempt_at, idempotency_key, created_at, updated_at)
       VALUES (?1, ?2, ?3, 'manual', 1, 5, 'succeeded', 1, 4, ?4, ?5, ?4, ?4)`,
    )
    .bind(jobId, projectId, w.s1.id, now, `test-${jobId}`)
    .run();
  await h.db
    .prepare(
      `INSERT INTO learning_assessments (id, job_id, project_id, student_id, dimension, evidence_status, rubric_level, rationale, confidence, assessment_version, created_at)
       VALUES (?1, ?2, ?3, ?4, 'problem_decomposition', 'sufficient', 2, ?5, 0.7, 'v1-test', ?6)`,
    )
    .bind(crypto.randomUUID(), jobId, projectId, w.s1.id, SECRET_RATIONALE, now)
    .run();
});
afterAll(() => h.dispose());

function containsTelemetry(value: unknown): boolean {
  const text = JSON.stringify(value);
  return TELEMETRY_FIELD_NAMES.some((f) => text.includes(`"${f}"`)) || text.includes(SECRET_RATIONALE) || text.includes('v1-test');
}

describe('student telemetry isolation', () => {
  it('never returns assessment data from any student endpoint', async () => {
    const s1 = await loggedIn(h, w.s1.email);
    for (const p of ['/student/workspace', `/student/projects/${projectId}`, '/auth/session']) {
      const res = await s1.get(p);
      expect(res.status).toBe(200);
      expect(containsTelemetry(res.body)).toBe(false);
    }
  });

  it('denies students every staff endpoint that exposes learning data', async () => {
    const s1 = await loggedIn(h, w.s1.email);
    for (const p of [`/faculty/students/${w.s1.id}`, `/hod/students/${w.s1.id}`]) {
      const res = await s1.get(p);
      expect(res.status).toBe(403);
      expect(containsTelemetry(res.body)).toBe(false);
    }
  });

  it('shows learning records to the authorised mentor and HOD only', async () => {
    const f1 = await loggedIn(h, w.f1.email);
    const f2 = await loggedIn(h, w.f2.email);
    const hod = await loggedIn(h, w.hod.email);
    expect((await f1.get(`/faculty/students/${w.s1.id}`)).body.learning.records).toBe(1);
    expect((await hod.get(`/hod/students/${w.s1.id}`)).body.learning.records).toBe(1);
    expect((await f2.get(`/faculty/students/${w.s1.id}`)).status).toBe(404);
  });

  it('student route modules never import the assessment repository', () => {
    const studentSource = readFileSync('src/server/routes/student.ts', 'utf8');
    expect(studentSource).not.toMatch(/data\/assessment|assessment_|learningAssessments|assessmentEvidence|assessmentJobs/);
    // Only staff route modules may import the repository.
    const importers = readdirSync('src/server/routes').filter((f) =>
      readFileSync(path.join('src/server/routes', f), 'utf8').includes('data/assessment'),
    );
    expect(importers.sort()).toEqual(['faculty.ts', 'hod.ts']);
  });

  it('the runtime guard rejects telemetry fields in student payloads', () => {
    expect(() => assertNoTelemetry({ projects: [{ rubricLevel: 3 }] })).toThrow(/rubricLevel/);
    expect(() => assertNoTelemetry({ nested: { assessments: [] } })).toThrow();
    expect(() => assertNoTelemetry({ project: { title: 'ok', stage: 'scope' } })).not.toThrow();
  });

  it('the database refuses scores without sufficient evidence', async () => {
    const jobId = (await h.db.prepare('SELECT id FROM assessment_jobs LIMIT 1').first<{ id: string }>())!.id;
    await expect(
      h.db
        .prepare(
          `INSERT INTO learning_assessments (id, job_id, project_id, student_id, dimension, evidence_status, rubric_level, rationale, confidence, assessment_version, created_at)
           VALUES (?1, ?2, ?3, ?4, 'reflection', 'insufficient', 3, 'x', 0.2, 'v1', ?5)`,
        )
        .bind(crypto.randomUUID(), jobId, projectId, w.s1.id, Date.now())
        .run(),
    ).rejects.toThrow(/CHECK/);
  });
});
