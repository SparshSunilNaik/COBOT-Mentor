import { LEARNING_DIMENSIONS } from '../db/schema';

/**
 * Versioned learning rubric (STAFF-ONLY). Change the descriptors only together with a new RUBRIC_VERSION, so that every
 * persisted assessment can be read against the exact rubric it was made with. Old versions stay listed for that reason.
 *
 * The rubric describes what a student's OWN messages show. It never rewards the sophistication of the mentor's replies,
 * and it is not a grade: it is a structured, evidence-cited observation for a human mentor to review.
 */

export type LearningDimension = (typeof LEARNING_DIMENSIONS)[number];

export interface RubricDimension {
  label: string;
  question: string;
  /** Descriptors for levels 1–4. */
  levels: [string, string, string, string];
}

export interface Rubric {
  version: string;
  levelNames: [string, string, string, string];
  dimensions: Record<LearningDimension, RubricDimension>;
}

export const RUBRIC_2026_1: Rubric = {
  version: 'cobot-rubric-2026.1',
  levelNames: ['Beginning', 'Developing', 'Proficient', 'Advanced'],
  dimensions: {
    conceptual_understanding: {
      label: 'Conceptual understanding',
      question: 'Does the student explain the relevant concepts correctly, in their own words?',
      levels: [
        'Uses terms without explaining them, or explanations contain fundamental errors.',
        'Explains concepts partly correctly; gaps or misconceptions remain that they do not notice.',
        'Explains the concepts that matter for the project correctly and applies them to their own design.',
        'Explains concepts precisely, connects them to each other and to edge cases, and corrects their own misconceptions.',
      ],
    },
    problem_decomposition: {
      label: 'Problem decomposition',
      question: 'Does the student break the problem into sensible, ordered parts?',
      levels: [
        'Treats the project as one undivided task, or lists parts that do not cover the problem.',
        'Names major parts but with overlaps, gaps or no ordering or interfaces between them.',
        'Breaks the problem into coherent parts with clear responsibilities and a workable order.',
        'Decomposes with explicit interfaces, dependencies and risks, and re-plans the breakdown when needed.',
      ],
    },
    technical_reasoning: {
      label: 'Technical reasoning',
      question: 'Does the student justify technical choices with trade-offs and evidence?',
      levels: [
        'States choices without reasons, or with reasons unrelated to the requirements.',
        'Gives some reasons, mostly one-sided; trade-offs are named but not weighed.',
        'Compares alternatives against the project constraints and chooses with stated trade-offs.',
        'Weighs trade-offs quantitatively or with evidence, anticipates consequences and states when they would choose differently.',
      ],
    },
    independent_thinking: {
      label: 'Independent thinking',
      question: 'Does the student propose their own ideas before asking for answers?',
      levels: [
        'Asks for answers or complete solutions without offering any idea of their own.',
        'Offers occasional ideas but mostly waits for direction.',
        'Usually proposes an idea or attempt first and asks for feedback on it.',
        'Drives the discussion with their own hypotheses and plans, using the mentor to challenge them.',
      ],
    },
    debugging_methodology: {
      label: 'Debugging methodology',
      question: 'Does the student form and test hypotheses about faults?',
      levels: [
        'Reports that something fails without observations, or changes things at random.',
        'Describes symptoms and some observations, but does not form a testable hypothesis.',
        'Forms hypotheses, isolates the fault with targeted checks and reports what each check showed.',
        'Debugs systematically (minimal reproduction, controlled changes), explains the root cause and prevents recurrence.',
      ],
    },
    knowledge_retention: {
      label: 'Knowledge retention',
      question: 'Does the student correctly reuse what was discussed or decided earlier?',
      levels: [
        'Repeats earlier questions or contradicts earlier conclusions without noticing.',
        'Recalls earlier points when prompted, with some inaccuracies.',
        'Reuses earlier explanations and decisions correctly without being prompted.',
        'Builds on earlier learning to new situations and points out where earlier conclusions need revisiting.',
      ],
    },
    adaptability: {
      label: 'Adaptability',
      question: 'Does the student revise plans when new information or constraints appear?',
      levels: [
        'Keeps the original plan despite clear contrary information.',
        'Acknowledges new information but adapts only superficially or only when told to.',
        'Revises plans sensibly in response to new constraints or feedback and explains the change.',
        'Anticipates change, keeps options open deliberately and adapts with minimal disruption.',
      ],
    },
    reflection: {
      label: 'Reflection',
      question: 'Does the student evaluate their own work, decisions and learning?',
      levels: [
        'No evaluation of their own work beyond whether it "works".',
        'Comments on what went well or badly without reasons.',
        'Explains why decisions worked or not and what they would do differently.',
        'Reflects critically on their process and learning, and turns it into concrete changes.',
      ],
    },
  },
};

export const CURRENT_RUBRIC = RUBRIC_2026_1;
export const RUBRIC_VERSION = CURRENT_RUBRIC.version;
/** Every rubric version that persisted records may reference (staff UI shows the matching descriptors). */
export const RUBRICS: Record<string, Rubric> = { [RUBRIC_2026_1.version]: RUBRIC_2026_1 };

/** The rubric section of the assessor's system prompt. */
export function rubricPrompt(r: Rubric = CURRENT_RUBRIC): string {
  const lines = [`Rubric ${r.version}. Levels: ${r.levelNames.map((n, i) => `${i + 1} ${n}`).join(', ')}.`];
  for (const d of LEARNING_DIMENSIONS) {
    const x = r.dimensions[d];
    lines.push(`\n${d} — ${x.question}`);
    x.levels.forEach((l, i) => lines.push(`  ${i + 1}: ${l}`));
  }
  return lines.join('\n');
}
