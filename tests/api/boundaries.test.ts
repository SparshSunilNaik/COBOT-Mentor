import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, loggedIn, problemInput, seedWorld, type Client, type Harness } from './harness';

let h: Harness;
let w: Awaited<ReturnType<typeof seedWorld>>;
let f1: Client;
let f2: Client;
let hod: Client;
let problemF1: string;
let projectS1: string;
let projectS3: string;

beforeAll(async () => {
  h = await createHarness();
  w = await seedWorld(h.db);
  f1 = await loggedIn(h, w.f1.email);
  f2 = await loggedIn(h, w.f2.email);
  hod = await loggedIn(h, w.hod.email);
  problemF1 = (await f1.post('/faculty/problems', problemInput())).body.id;
  const problemF2 = (await f2.post('/faculty/problems', problemInput({ title: 'Library seat occupancy sensing' }))).body.id;
  projectS1 = (await f1.post(`/faculty/problems/${problemF1}/assign`, { studentIds: [w.s1.id] })).body.created[0].projectId;
  projectS3 = (await f2.post(`/faculty/problems/${problemF2}/assign`, { studentIds: [w.s3.id] })).body.created[0].projectId;
});
afterAll(() => h.dispose());

describe('faculty–student boundaries', () => {
  it('lists only the faculty member’s own active students', async () => {
    const res = await f1.get('/faculty/students');
    const ids = res.body.items.map((s: { id: string }) => s.id).sort();
    expect(ids).toEqual([w.s1.id, w.s2.id].sort());
  });

  it('hides another faculty member’s student (404, not 403)', async () => {
    expect((await f1.get(`/faculty/students/${w.s3.id}`)).status).toBe(404);
    expect((await f1.get(`/faculty/students/${w.sB.id}`)).status).toBe(404);
    expect((await f1.get(`/faculty/students/${w.s1.id}`)).status).toBe(200);
  });

  it('prevents assigning a problem to another faculty member’s student', async () => {
    const res = await f1.post(`/faculty/problems/${problemF1}/assign`, { studentIds: [w.s3.id] });
    expect(res.status).toBe(404);
    const count = await h.db.prepare('SELECT COUNT(*) AS n FROM projects WHERE student_id = ?1').bind(w.s3.id).first<{ n: number }>();
    expect(count!.n).toBe(1);
  });

  it('rejects the whole batch when any student is out of scope', async () => {
    const res = await f1.post(`/faculty/problems/${problemF1}/assign`, { studentIds: [w.s2.id, w.s3.id] });
    expect(res.status).toBe(404);
    const count = await h.db.prepare('SELECT COUNT(*) AS n FROM projects WHERE student_id = ?1').bind(w.s2.id).first<{ n: number }>();
    expect(count!.n).toBe(0);
  });

  it('prevents editing or assigning another faculty member’s problem statement', async () => {
    expect((await f2.patch(`/faculty/problems/${problemF1}`, { title: 'Hijacked problem statement' })).status).toBe(404);
    expect((await f2.post(`/faculty/problems/${problemF1}/assign`, { studentIds: [w.s3.id] })).status).toBe(404);
  });

  it('loses access when the HOD reassigns the student', async () => {
    expect((await hod.post('/hod/assignments', { facultyId: w.f2.id, studentId: w.s2.id })).status).toBe(201);
    expect((await f1.get(`/faculty/students/${w.s2.id}`)).status).toBe(404);
    expect((await f2.get(`/faculty/students/${w.s2.id}`)).status).toBe(200);
    const active = await h.db
      .prepare("SELECT COUNT(*) AS n FROM faculty_student_assignments WHERE student_id = ?1 AND status = 'active'")
      .bind(w.s2.id)
      .first<{ n: number }>();
    expect(active!.n).toBe(1);
  });
});

describe('student boundaries', () => {
  it('lets a student open only their own project', async () => {
    const s1 = await loggedIn(h, w.s1.email);
    expect((await s1.get(`/student/projects/${projectS1}`)).status).toBe(200);
    expect((await s1.get(`/student/projects/${projectS3}`)).status).toBe(404);
  });

  it('does not show other students’ projects in the workspace', async () => {
    const s1 = await loggedIn(h, w.s1.email);
    const ws = await s1.get('/student/workspace');
    expect(ws.body.projects.map((p: { id: string }) => p.id)).toEqual([projectS1]);
  });
});

describe('department boundaries', () => {
  it('confines the HOD to their own department', async () => {
    expect((await hod.get(`/hod/students/${w.sB.id}`)).status).toBe(404);
    expect((await hod.get(`/hod/students/${w.s1.id}`)).status).toBe(200);
    const list = await hod.get('/hod/students');
    expect(list.body.items.map((s: { id: string }) => s.id)).not.toContain(w.sB.id);
  });

  it('prevents a HOD from assigning across departments', async () => {
    const hodB = await loggedIn(h, w.hodB.email);
    expect((await hodB.post('/hod/assignments', { facultyId: w.f1.id, studentId: w.sB.id })).status).toBe(404);
  });

  it('audits staff views of student profiles', async () => {
    const row = await h.db
      .prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'student.view' AND target_id = ?1")
      .bind(w.s1.id)
      .first<{ n: number }>();
    expect(row!.n).toBeGreaterThan(0);
  });
});
