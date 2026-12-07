import { randomUUID } from 'node:crypto';
import { hashPassword } from '../security/password';
import type { SqlDatabase } from './sqlite';

/**
 * Synthetic, development-only demo data. All people, projects and records are fictional.
 * Refuses to run when APP_ENV is production, so demo accounts can never reach a real deployment.
 */

export interface SeedOptions {
  appEnv: string | undefined;
  /** Seed even if users already exist (used after a reset of a local or e2e database). */
  force?: boolean;
  /** Local-only demo password; defaults to DEMO_PASSWORD or the documented local value. */
  password?: string;
}

type Row = Record<string, string | number | null | undefined>;

export async function seedDemo(db: SqlDatabase, opts: SeedOptions): Promise<{ seeded: boolean; users: number }> {
  if (opts.appEnv === 'production') throw new Error('Refusing to seed demo accounts into a production database.');
  const existing = Number((db.handle.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n);
  if (existing > 0 && !opts.force) return { seeded: false, users: existing };
  const password = opts.password ?? process.env.DEMO_PASSWORD ?? 'Cobot-Demo-2026';

  const sql: [string, Row][] = [];
  const insert = (table: string, row: Row): [string, Row] => [table, row];
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const dept = randomUUID();
  sql.push(insert('departments', { id: dept, code: 'CSE-DEMO', name: 'Computer Science and Engineering (demo)', created_at: now - 120 * day }));

  const people: Record<string, string> = {};
  async function person(key: string, role: 'hod' | 'faculty' | 'student', name: string, extra: { roll?: string; cohort?: string; title?: string } = {}) {
    const id = randomUUID();
    people[key] = id;
    sql.push(
      insert('users', {
        id,
        department_id: dept,
        email: `${key}@demo.cobot.local`,
        name,
        role,
        password_hash: await hashPassword(password),
        status: 'active',
        roll_number: extra.roll ?? null,
        cohort: extra.cohort ?? null,
        title: extra.title ?? null,
        created_at: now - 100 * day,
        updated_at: now - 100 * day,
      }),
    );
  }

  await person('hod', 'hod', 'Dr. Anaya Rao', { title: 'Head of Department' });
  await person('mehta', 'faculty', 'Prof. Vikram Mehta', { title: 'Associate Professor' });
  await person('iyer', 'faculty', 'Dr. Leela Iyer', { title: 'Assistant Professor' });
  const students = [
    ['aarav', 'Aarav Kulkarni', 'CSE21-014'],
    ['diya', 'Diya Patil', 'CSE21-031'],
    ['rohan', 'Rohan Shetty', 'CSE21-047'],
    ['meera', 'Meera Joshi', 'CSE21-052'],
    ['kabir', 'Kabir Hegde', 'CSE21-063'],
    ['isha', 'Isha Desai', 'CSE21-078'],
  ];
  for (const [key, name, roll] of students as [string, string, string][]) await person(key, 'student', name, { roll, cohort: '2025-26 final year' });

  const mentor: Record<string, string> = { aarav: 'mehta', diya: 'mehta', rohan: 'mehta', meera: 'iyer', kabir: 'iyer' }; // isha intentionally unassigned
  for (const [s, f] of Object.entries(mentor)) {
    sql.push(
      insert('faculty_student_assignments', {
        id: randomUUID(),
        department_id: dept,
        faculty_id: people[f!],
        student_id: people[s],
        status: 'active',
        assigned_by: people.hod,
        created_at: now - 90 * day,
      }),
    );
  }

  const problems: Record<string, { id: string; title: string }> = {};
  function problem(
      key: string,
      author: string,
      status: 'draft' | 'published',
      data: { title: string; summary: string; description: string; domain: string; difficulty: string; outcomes: string[]; constraints: string[] },
    ) {
    const id = randomUUID();
    problems[key] = { id, title: data.title };
    sql.push(
      insert('problem_statements', {
        id,
        department_id: dept,
        created_by: people[author],
        title: data.title,
        summary: data.summary,
        description: data.description,
        domain: data.domain,
        difficulty: data.difficulty,
        expected_outcomes: JSON.stringify(data.outcomes),
        constraints: JSON.stringify(data.constraints),
        status,
        created_at: now - 80 * day,
        updated_at: now - 80 * day,
      }),
    );
  }

  problem('energy', 'mehta', 'published', {
    title: 'Campus energy monitoring with low-cost edge sensors',
    summary: 'Design a system that measures electricity use across lecture halls and surfaces waste patterns to facilities staff.',
    description:
      'Lecture halls are often lit and cooled when empty. Build a monitoring system using inexpensive current sensors and microcontrollers that reports consumption per room, detects likely waste (for example, high load outside timetable slots), and presents actionable summaries. You must justify sensor choice, sampling strategy, data transport and storage, and evaluate accuracy against a reference meter.',
    domain: 'Internet of Things',
    difficulty: 'intermediate',
    outcomes: ['Working sensor prototype for at least two rooms', 'Waste-detection logic with documented thresholds', 'Accuracy evaluation report'],
    constraints: ['Hardware budget under 4,000 INR per room', 'No changes to building wiring', 'Data must stay on campus network'],
  });
  problem('scheduler', 'mehta', 'draft', {
    title: 'Peer-review scheduler for laboratory sessions',
    summary: 'Help instructors pair students for code reviews in labs while balancing skill levels and avoiding repeat pairings.',
    description:
      'Instructors spend time manually pairing students for peer review. Design a scheduler that proposes fair pairings over a semester, respects attendance, avoids repeated pairs and balances experience, with an explanation of each pairing.',
    domain: 'Algorithms',
    difficulty: 'foundational',
    outcomes: ['Pairing algorithm with fairness criteria', 'Instructor-facing explanation of pairings'],
    constraints: ['Must handle 60 students per lab', 'Explainable decisions'],
  });
  problem('reader', 'iyer', 'published', {
    title: 'Assistive reading companion for low-vision learners',
    summary: 'Build a tool that makes printed and digital course material easier to read for learners with low vision.',
    description:
      'Learners with low vision struggle with dense printed handouts and poorly formatted PDFs. Design an assistive companion that captures text, reflows it for magnification, and supports adjustable contrast and reading pace. Evaluate usability with representative users and document accessibility trade-offs.',
    domain: 'Human-computer interaction',
    difficulty: 'advanced',
    outcomes: ['Text capture and reflow pipeline', 'Accessible reading interface', 'Usability study with at least five participants'],
    constraints: ['Must work offline on a mid-range Android phone', 'Follow WCAG 2.2 AA'],
  });

  function project(
      studentKey: string,
      problemKey: string,
      stage: string,
      memory?: { scope: string; objectives: string[]; constraints: string[]; openQuestions: string[] },
    ) {
    const assignmentId = randomUUID();
    const projectId = randomUUID();
    sql.push(
      insert('project_assignments', {
        id: assignmentId,
        problem_statement_id: problems[problemKey]!.id,
        student_id: people[studentKey],
        assigned_by: people[mentor[studentKey]!],
        status: 'active',
        created_at: now - 60 * day,
      }),
    );
    sql.push(
      insert('projects', {
        id: projectId,
        assignment_id: assignmentId,
        student_id: people[studentKey],
        faculty_id: people[mentor[studentKey]!],
        problem_statement_id: problems[problemKey]!.id,
        title: problems[problemKey]!.title,
        stage,
        created_at: now - 60 * day,
        updated_at: now - 2 * day,
      }),
    );
    sql.push(
      insert('project_memory', {
        project_id: projectId,
        scope: memory?.scope ?? '',
        objectives: JSON.stringify(memory?.objectives ?? []),
        constraints: JSON.stringify(memory?.constraints ?? []),
        open_questions: JSON.stringify(memory?.openQuestions ?? []),
        version: 1,
        updated_at: now - 2 * day,
      }),
    );
    return projectId;
  }

  const aaravProject = project('aarav', 'energy', 'scope', {
    scope:
      'Monitor two lecture halls in the main block using split-core current sensors on each distribution board, report per-room load every minute, and flag consumption outside timetabled slots.',
    objectives: ['Agree on the sensor and microcontroller pairing', 'Define what counts as "waste" in measurable terms'],
    constraints: ['Under 4,000 INR per room', 'No changes to building wiring'],
    openQuestions: ['How will timetable data be obtained and kept current?', 'What accuracy is acceptable compared with the reference meter?'],
  });
  project('diya', 'energy', 'exploration');
  project('meera', 'reader', 'planning', {
    scope: 'Android app that captures printed pages with the camera, runs on-device OCR, and reflows text into an adjustable reading view.',
    objectives: ['Compare on-device OCR options for accuracy and speed'],
    constraints: ['Offline only', 'WCAG 2.2 AA'],
    openQuestions: ['Which participants can join the usability study?'],
  });

  sql.push(
    insert('decisions', {
      id: randomUUID(),
      project_id: aaravProject,
      title: 'Use split-core CT sensors instead of inline meters',
      detail: 'Avoids modifying building wiring, which is a hard constraint.',
      status: 'confirmed',
      proposed_by: 'student',
      decided_at: now - 5 * day,
      created_at: now - 6 * day,
      updated_at: now - 5 * day,
    }),
    insert('decisions', {
      id: randomUUID(),
      project_id: aaravProject,
      title: 'Send readings over MQTT to a campus-hosted broker',
      detail: 'Proposed during discussion; awaiting a comparison with plain HTTPS batching.',
      status: 'proposed',
      proposed_by: 'mentor',
      created_at: now - 2 * day,
      updated_at: now - 2 * day,
    }),
  );
  const ms: [string, string, string][] = [
    ['Problem understood and stakeholders identified', 'exploration', 'done'],
    ['Scope and success criteria agreed', 'scope', 'in_progress'],
    ['Architecture and data flow documented', 'planning', 'planned'],
    ['Prototype in two rooms', 'implementation', 'planned'],
  ];
  ms.forEach(([title, stage, status], i) =>
    sql.push(
      insert('milestones', {
        id: randomUUID(),
        project_id: aaravProject,
        title,
        description: '',
        stage,
        status,
        position: i,
        due_at: now + (i - 1) * 14 * day,
        completed_at: status === 'done' ? now - 20 * day : null,
        created_at: now - 50 * day,
        updated_at: now - 2 * day,
      }),
    ),
  );

  db.handle.exec('BEGIN IMMEDIATE');
  try {
    for (const [table, row] of sql) {
      const cols = Object.keys(row);
      db.handle.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...Object.values(row).map((v) => v ?? null));
    }
    db.handle.exec('COMMIT');
  } catch (e) {
    db.handle.exec('ROLLBACK');
    throw e;
  }
  return { seeded: true, users: Object.keys(people).length };
}
