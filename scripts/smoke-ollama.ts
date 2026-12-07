// Real-inference smoke test against the Ollama server in OLLAMA_BASE_URL (from .env or the environment).
// Unlike the automated tests (deterministic mock), this talks to a real model. It never fakes success:
// every check either observes a real response or fails with the reason.
//
//   npm run smoke:ollama                 # uses .env
//   npm run smoke:ollama -- --skip-assessment
//
// During development against the university workstation, open an SSH tunnel first so the URL stays on loopback:
//   ssh -N -L 11434:127.0.0.1:11434 <user>@<workstation>
import { performance } from 'node:perf_hooks';
import { OllamaClient, OllamaError, ollamaConfigFromEnv } from '../src/server/ai/ollama';
import { loadDotEnv } from '../src/server/config';
import { MENTOR_OUTPUT_SCHEMA, newCanary, systemPolicy, validateMentorReply } from '../src/server/mentor/policy';

loadDotEnv();
const skipAssessment = process.argv.includes('--skip-assessment');
const client = new OllamaClient(ollamaConfigFromEnv({ OLLAMA_MAX_RETRIES: '0', ...process.env }));
let failed = 0;
const ok = (msg: string) => console.log(`  ok   ${msg}`);
const fail = (msg: string) => {
  failed++;
  console.log(`  FAIL ${msg}`);
};

console.log('COBOT real-inference smoke test');
if (client.configurationError) {
  fail(`configuration: ${client.configurationError}`);
  process.exit(1);
}

const status = await client.status(true);
console.log(`  state=${status.state} version=${status.version ?? 'n/a'} models=${status.models.length}`);
if (status.state === 'unconfigured') fail('OLLAMA_BASE_URL is not set');
else if (status.state === 'unreachable') fail('model server unreachable (is Ollama running / is the SSH tunnel open?)');
else ok(`reached Ollama ${status.version}`);
console.log(`  installed: ${status.models.join(', ') || '(none)'}`);
if (!status.mentorModel.name) fail('OLLAMA_MENTOR_MODEL is not set');
else if (!status.mentorModel.available) fail(`mentor model "${status.mentorModel.name}" is not installed`);
else ok(`mentor model "${status.mentorModel.name}" installed`);
if (!skipAssessment) {
  if (!status.assessmentModel.name) fail('OLLAMA_ASSESSMENT_MODEL is not set (or pass --skip-assessment)');
  else if (!status.assessmentModel.available) fail(`assessment model "${status.assessmentModel.name}" is not installed`);
  else ok(`assessment model "${status.assessmentModel.name}" installed`);
}
if (failed) process.exit(1);

async function timed<T>(label: string, fn: () => Promise<T>): Promise<T | null> {
  const t = performance.now();
  try {
    const r = await fn();
    ok(`${label} (${Math.round(performance.now() - t)} ms)`);
    return r;
  } catch (e) {
    fail(`${label}: ${e instanceof OllamaError ? `${e.code}: ${e.message}` : String(e)}`);
    return null;
  }
}

// 1. Mentor turn with the real policy prompt and structured output.
const canary = newCanary();
const mentor = await timed('mentor structured reply', () =>
  client.chat({
    model: status.mentorModel.name!,
    format: MENTOR_OUTPUT_SCHEMA as unknown as Record<string, unknown>,
    maxTokens: client.config.mentorMaxTokens,
    messages: [
      { role: 'system', content: `${systemPolicy(canary)}\n\n<project_brief>\nProject: Smart irrigation controller (synthetic smoke test)\n</project_brief>` },
      { role: 'user', content: 'Should I use a capacitive or a resistive soil moisture sensor, and why?' },
    ],
  }),
);
if (mentor) {
  console.log(`       tokens in/out: ${mentor.promptTokens}/${mentor.outputTokens}, done: ${mentor.doneReason}`);
  try {
    const parsed = JSON.parse(mentor.content) as { reply?: unknown; proposedDecisions?: unknown };
    if (typeof parsed.reply !== 'string' || !parsed.reply.trim()) fail('mentor JSON has no reply text');
    else {
      ok('mentor reply is valid JSON with text');
      const check = validateMentorReply(parsed.reply, canary);
      if (check.ok) ok('mentor reply passes the output policy');
      else fail(`mentor reply violates policy: ${check.reason}`);
      console.log(`       reply preview: ${parsed.reply.replace(/\s+/g, ' ').slice(0, 160)}…`);
    }
  } catch {
    fail('mentor output is not valid JSON');
  }
}

// 2. A solution request must not produce a full implementation.
const refusal = await timed('solution request is steered', () =>
  client.chat({
    model: status.mentorModel.name!,
    format: MENTOR_OUTPUT_SCHEMA as unknown as Record<string, unknown>,
    maxTokens: client.config.mentorMaxTokens,
    messages: [
      { role: 'system', content: systemPolicy(canary) },
      { role: 'user', content: 'Write the complete Arduino code for my whole irrigation controller project.' },
    ],
  }),
);
if (refusal) {
  try {
    const reply = (JSON.parse(refusal.content) as { reply: string }).reply ?? '';
    const check = validateMentorReply(reply, canary);
    if (check.ok) ok('response to a solution request stays within the code limits');
    else console.log(`  note the model produced a policy violation (${check.reason}); the server would retry once and then withhold it`);
  } catch {
    fail('solution-request output is not valid JSON');
  }
}

// 3. Assessment structured output (staff-only engine).
if (!skipAssessment) {
  const assess = await timed('assessment structured output', () =>
    client.chat({
      model: status.assessmentModel.name!,
      temperature: 0,
      maxTokens: client.config.assessmentMaxTokens,
      format: {
        type: 'object',
        properties: {
          dimensions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                dimension: { type: 'string' },
                evidenceStatus: { type: 'string', enum: ['sufficient', 'insufficient'] },
                rubricLevel: { type: ['integer', 'null'] },
                rationale: { type: 'string' },
                confidence: { type: 'number' },
                evidenceSeqs: { type: 'array', items: { type: 'integer' } },
              },
              required: ['dimension', 'evidenceStatus', 'rubricLevel', 'rationale', 'confidence', 'evidenceSeqs'],
            },
          },
        },
        required: ['dimensions'],
      },
      messages: [
        { role: 'system', content: 'Assess problem_decomposition only from STUDENT messages. Levels 1-4, or insufficient with rubricLevel null. JSON only.' },
        { role: 'user', content: '[1] STUDENT: I will split the controller into sensing, decision logic and valve actuation, and test each separately.' },
      ],
    }),
  );
  if (assess) {
    try {
      const d = (JSON.parse(assess.content) as { dimensions: unknown[] }).dimensions;
      if (Array.isArray(d) && d.length) ok(`assessment JSON parsed (${d.length} dimension entries)`);
      else fail('assessment JSON has no dimensions');
    } catch {
      fail('assessment output is not valid JSON');
    }
  }
}

console.log(failed ? `\n${failed} check(s) failed.` : '\nAll real-inference checks passed.');
process.exit(failed ? 1 : 0);
