import type { ProjectStage } from '../../shared/roles';

export type StageCounts = Record<ProjectStage, number>;

export interface StudentRow {
  id: string;
  name: string;
  email: string;
  rollNumber: string | null;
  cohort: string | null;
  status: string;
  facultyId: string | null;
  facultyName: string | null;
  projectCount: number;
  latestStage: ProjectStage | null;
  latestProject: string | null;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface FacultyRow {
  id: string;
  name: string;
  email: string;
  title: string | null;
  status: string;
  lastLoginAt: number | null;
  studentCount: number;
  publishedProblems: number;
  projectCount: number;
}

export interface Problem {
  id: string;
  title: string;
  summary: string;
  description: string;
  domain: string;
  difficulty: 'foundational' | 'intermediate' | 'advanced';
  expectedOutcomes: string[];
  constraints: string[];
  status: 'draft' | 'published' | 'archived';
  createdAt: number;
  updatedAt: number;
  authorName?: string;
  assignedCount?: number;
}

export interface StaffStudentDetail {
  student: { id: string; name: string; email: string; rollNumber: string | null; cohort: string | null };
  mentor?: { id: string; name: string } | null;
  projects: { id: string; title: string; stage: ProjectStage; updatedAt: number }[];
  learning: { records: number; state: 'awaiting_evidence' | 'has_records'; lastAssessedAt: number | null };
}
