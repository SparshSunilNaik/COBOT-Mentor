import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { facultyStudentAssignments, projects, users } from '../db/schema';
import type { SessionUser } from '../env';
import { notFound } from '../lib/http';

/**
 * Resource ownership rules. Every failure is reported as "not found" so callers cannot probe for resources outside
 * their scope.
 *
 *   HOD      → any user/project in their department
 *   Faculty  → students with an ACTIVE faculty_student_assignments row, and those students' projects
 *   Student  → only their own projects
 */

declare const staffAccessBrand: unique symbol;

/**
 * Capability proving that a staff member is authorised to see a student's internal learning telemetry.
 * Only this module can mint it; the assessment repository requires it. Student routes have no way to obtain one.
 */
export type StaffStudentAccess = {
  readonly [staffAccessBrand]: true;
  readonly viewerId: string;
  readonly viewerRole: 'hod' | 'faculty';
  readonly studentId: string;
  readonly departmentId: string;
};

export async function facultyHasStudent(db: Db, facultyId: string, studentId: string): Promise<boolean> {
  const row = await db
    .select({ id: facultyStudentAssignments.id })
    .from(facultyStudentAssignments)
    .where(
      and(
        eq(facultyStudentAssignments.facultyId, facultyId),
        eq(facultyStudentAssignments.studentId, studentId),
        eq(facultyStudentAssignments.status, 'active'),
      ),
    )
    .get();
  return Boolean(row);
}

/** Resolve a student the viewer may see, or throw not_found. */
export async function authorizeStudentView(db: Db, viewer: SessionUser, studentId: string) {
  const student = await db
    .select({
      id: users.id,
      departmentId: users.departmentId,
      name: users.name,
      email: users.email,
      rollNumber: users.rollNumber,
      cohort: users.cohort,
      status: users.status,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(and(eq(users.id, studentId), eq(users.role, 'student')))
    .get();

  if (!student || student.departmentId !== viewer.departmentId) throw notFound('Student');

  if (viewer.role === 'faculty') {
    if (!(await facultyHasStudent(db, viewer.id, studentId))) throw notFound('Student');
  } else if (viewer.role === 'student') {
    if (viewer.id !== studentId) throw notFound('Student');
  }
  return student;
}

export async function authorizeStaffForStudent(
  db: Db,
  viewer: SessionUser,
  studentId: string,
): Promise<StaffStudentAccess> {
  if (viewer.role !== 'hod' && viewer.role !== 'faculty') throw notFound('Student');
  const student = await authorizeStudentView(db, viewer, studentId);
  return {
    viewerId: viewer.id,
    viewerRole: viewer.role,
    studentId: student.id,
    departmentId: student.departmentId,
  } as StaffStudentAccess;
}

declare const staffScopeBrand: unique symbol;

/**
 * Capability for aggregate staff views: the HOD sees the whole department, faculty only their actively assigned students.
 * Only this module mints it; aggregate telemetry queries in data/assessment.ts require it.
 */
export type StaffScope = {
  readonly [staffScopeBrand]: true;
  readonly viewerId: string;
  readonly viewerRole: 'hod' | 'faculty';
  readonly departmentId: string;
  /** null for the HOD (department-wide); the faculty member's own id otherwise. */
  readonly facultyId: string | null;
};

export function staffScope(viewer: SessionUser): StaffScope {
  if (viewer.role !== 'hod' && viewer.role !== 'faculty') throw notFound('Resource');
  return {
    viewerId: viewer.id,
    viewerRole: viewer.role,
    departmentId: viewer.departmentId,
    facultyId: viewer.role === 'faculty' ? viewer.id : null,
  } as StaffScope;
}

/** Resolve a project the viewer may see, or throw not_found. */
export async function authorizeProjectView(db: Db, viewer: SessionUser, projectId: string) {
  const project = await db.select().from(projects).where(eq(projects.id, projectId)).get();
  if (!project) throw notFound('Project');
  if (viewer.role === 'student') {
    if (project.studentId !== viewer.id) throw notFound('Project');
    return project;
  }
  await authorizeStudentView(db, viewer, project.studentId);
  return project;
}
