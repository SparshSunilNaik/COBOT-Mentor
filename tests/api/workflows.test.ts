import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, loggedIn, problemInput, seedWorld, type Harness } from './harness';

let h: Harness;
let w: Awaited<ReturnType<typeof seedWorld>>;

beforeAll(async () => {
  h = await createHarness();
  w = await seedWorld(h.db);
});
afterAll(() => h.dispose());

describe('HOD account and assignment workflows', () => {
  it('creates faculty and student accounts that can sign in', async () => {
    const hod = await loggedIn(h, w.hod.email);
    const faculty = await hod.post('/hod/faculty', { name: 'Dr. New Faculty', email: 'new.fac@test.local', password: 'a-long-password-123' });
    expect(faculty.status).toBe(201);
    const student = await hod.post('/hod/students', { name: 'New Student', email: 'New.Student@Test.local', rollNumber: 'R-NEW', password: 'a-long-password-123' });
    expect(student.status).toBe(201);
    expect(student.body.email).toBe('new.student@test.local');
    expect((await loggedIn(h, 'new.student@test.local').catch(() => null))).toBeNull(); // different password than fixtures
    const dup = await hod.post('/hod/students', { name: 'Dup', email: 'new.student@test.local', rollNumber: 'R-DUP', password: 'a-long-password-123' });
    expect(dup.status).toBe(409);
  });

  it('enforces the password policy', async () => {
    const hod = await loggedIn(h, w.hod.email);
    const res = await hod.post('/hod/students', { name: 'Weak', email: 'weak@test.local', rollNumber: 'R-W', password: 'short' });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('password');
  });

  it('reports department counts from persisted records', async () => {
    const hod = await loggedIn(h, w.hod.email);
    const res = await hod.get('/hod/overview');
    expect(res.body.counts.faculty).toBe(3);
    expect(res.body.counts.unassignedStudents).toBeGreaterThanOrEqual(1);
    expect(res.body.department.code).toBe('A');
  });

  it('assigns and revokes a mentor', async () => {
    const hod = await loggedIn(h, w.hod.email);
    const created = await hod.post('/hod/assignments', { facultyId: w.f1.id, studentId: w.sFree.id });
    expect(created.status).toBe(201);
    const again = await hod.post('/hod/assignments', { facultyId: w.f1.id, studentId: w.sFree.id });
    expect(again.body.unchanged).toBe(true);
    expect((await hod.request('DELETE', `/hod/assignments/${created.body.id}`)).status).toBe(200);
    const f1 = await loggedIn(h, w.f1.email);
    expect((await f1.get(`/faculty/students/${w.sFree.id}`)).status).toBe(404);
  });
});

describe('problem statement workflow', () => {
  it('validates input', async () => {
    const f1 = await loggedIn(h, w.f1.email);
    const res = await f1.post('/faculty/problems', problemInput({ title: 'x', difficulty: 'impossible' }));
    expect(res.status).toBe(400);
    const paths = res.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['title', 'difficulty']));
  });

  it('requires publishing before assignment, then creates project and memory atomically', async () => {
    const f1 = await loggedIn(h, w.f1.email);
    const draft = await f1.post('/faculty/problems', problemInput({ status: 'draft' }));
    expect(draft.body.status).toBe('draft');
    expect((await f1.post(`/faculty/problems/${draft.body.id}/assign`, { studentIds: [w.s1.id] })).status).toBe(409);

    expect((await f1.patch(`/faculty/problems/${draft.body.id}`, { status: 'published' })).body.status).toBe('published');
    const assigned = await f1.post(`/faculty/problems/${draft.body.id}/assign`, { studentIds: [w.s1.id, w.s2.id] });
    expect(assigned.status).toBe(201);
    expect(assigned.body.created).toHaveLength(2);

    const projectId = assigned.body.created[0].projectId;
    const memory = await h.db.prepare('SELECT * FROM project_memory WHERE project_id = ?1').bind(projectId).first();
    expect(memory).toBeTruthy();
    const project = await h.db.prepare('SELECT stage, faculty_id FROM projects WHERE id = ?1').bind(projectId).first<{ stage: string; faculty_id: string }>();
    expect(project).toEqual({ stage: 'exploration', faculty_id: w.f1.id });

    // Idempotent: assigning again skips existing students.
    const repeat = await f1.post(`/faculty/problems/${draft.body.id}/assign`, { studentIds: [w.s1.id] });
    expect(repeat.body.created).toHaveLength(0);
    expect(repeat.body.skipped).toEqual([w.s1.id]);
  });

  it('shows the assigned brief in the student workspace', async () => {
    const s1 = await loggedIn(h, w.s1.email);
    const ws = await s1.get('/student/workspace');
    expect(ws.body.projects.length).toBeGreaterThan(0);
    expect(ws.body.reviewNotice).toMatch(/review/);
    const detail = await s1.get(`/student/projects/${ws.body.projects[0].id}`);
    expect(detail.body.problem.title).toBe('Smart irrigation controller');
    expect(detail.body.memory).toEqual(expect.objectContaining({ scope: '', objectives: [] }));
  });

  it('lists the faculty member’s problems with assignment counts', async () => {
    const f1 = await loggedIn(h, w.f1.email);
    const list = await f1.get('/faculty/problems');
    expect(list.body.items[0].assignedCount).toBeGreaterThanOrEqual(1);
  });
});
