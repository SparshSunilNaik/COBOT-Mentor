export const ROLES = ['hod', 'faculty', 'student'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  hod: 'Head of department',
  faculty: 'Faculty mentor',
  student: 'Student',
};

export const PROJECT_STAGE_ORDER = [
  'exploration',
  'scope',
  'planning',
  'implementation',
  'testing',
  'reflection',
] as const;
export type ProjectStage = (typeof PROJECT_STAGE_ORDER)[number];

export const STAGE_LABEL: Record<ProjectStage, string> = {
  exploration: 'Problem exploration',
  scope: 'Scope definition',
  planning: 'Technical planning',
  implementation: 'Implementation',
  testing: 'Testing and validation',
  reflection: 'Reflection',
};

/**
 * Field names that belong to internal learning telemetry. Student-facing responses are checked against this list
 * at runtime (defence in depth) and in automated leak tests.
 */
export const TELEMETRY_FIELD_NAMES = [
  'rubricLevel',
  'rubric_level',
  'evidenceStatus',
  'evidence_status',
  'assessment',
  'assessments',
  'learningAssessments',
  'assessmentEvidence',
  'assessmentVersion',
  'evaluatorNotes',
  'learningCurve',
  'confidence',
  'dimension',
] as const;
