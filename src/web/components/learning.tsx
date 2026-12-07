import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, formatRelative } from "../lib/api";
import {
  Drawer,
  EmptyState,
  ErrorNotice,
  Loading,
  Pane,
  StatusDot,
} from "./ui";

/*
 * Staff-only learning intelligence views. Everything shown is read from persisted assessment records through staff
 * endpoints; nothing is computed into a composite score and students are never ranked.
 */

export type Dimension =
  | "conceptual_understanding"
  | "problem_decomposition"
  | "technical_reasoning"
  | "independent_thinking"
  | "debugging_methodology"
  | "knowledge_retention"
  | "adaptability"
  | "reflection";

export const DIMENSION_LABEL: Record<Dimension, string> = {
  conceptual_understanding: "Conceptual understanding",
  problem_decomposition: "Problem decomposition",
  technical_reasoning: "Technical reasoning",
  independent_thinking: "Independent thinking",
  debugging_methodology: "Debugging methodology",
  knowledge_retention: "Knowledge retention",
  adaptability: "Adaptability",
  reflection: "Reflection",
};
export const DIMENSIONS = Object.keys(DIMENSION_LABEL) as Dimension[];
export const LEVEL_NAMES = [
  "Beginning",
  "Developing",
  "Proficient",
  "Advanced",
] as const;
/** Single-hue ramp: ordinal, deliberately without good/bad colour semantics. */
export const LEVEL_COLORS = [
  "#1f4f57",
  "#2f7f8b",
  "#46abb9",
  "#5ed6e8",
] as const;
const NO_EVIDENCE = "#2b3c4e";

export interface GuidanceFlag {
  dimension: Dimension;
  kind: "low_level" | "declining" | "evidence_gap";
  detail: string;
  latestLevel: number | null;
  sufficientRecords: number;
}

interface Point {
  id: string;
  evidenceStatus: "sufficient" | "insufficient";
  rubricLevel: number | null;
  confidence: number;
  createdAt: number;
  model: string | null;
  rubricVersion: string;
  evidenceCount: number;
  synthetic: boolean;
}

interface Rubric {
  version: string;
  levelNames: string[];
  dimensions: {
    key: Dimension;
    label: string;
    question: string;
    levels: string[];
  }[];
}

interface LearningProfile {
  rubrics: Rubric[];
  records: number;
  synthetic: boolean;
  dimensions: {
    key: Dimension;
    points: Point[];
    sufficientRecords: number;
    insufficientRecords: number;
    earliest: { level: number; createdAt: number; confidence: number } | null;
    latest: { level: number; createdAt: number; confidence: number } | null;
    change: number | null;
  }[];
  guidance: GuidanceFlag[];
  jobs: {
    byStatus: Record<string, number>;
    lastFailure: {
      status: string;
      lastError: string | null;
      updatedAt: number;
    } | null;
  };
}

interface AssessmentDetail {
  id: string;
  dimension: Dimension;
  evidenceStatus: "sufficient" | "insufficient";
  rubricLevel: number | null;
  levelName: string | null;
  levelDescriptor: string | null;
  confidence: number;
  rationale: string;
  createdAt: number;
  model: string | null;
  rubricVersion: string;
  synthetic: boolean;
  projectTitle: string;
  trigger: string;
  evidence: {
    messageId: string;
    seq: number;
    content: string;
    createdAt: number;
    conversationTitle: string;
  }[];
}

const levelName = (l: number | null | undefined) =>
  l ? LEVEL_NAMES[l - 1] : "No evidence";
const date = (t: number) =>
  new Date(t).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

export function SyntheticNotice() {
  return (
    <p
      className="rounded border border-ember/40 bg-ember/5 px-3 py-2 text-xs text-ember"
      role="note"
    >
      Includes synthetic demo records from the demo seed. They illustrate the
      views and are not real assessments.
    </p>
  );
}

export function ObservationNotice() {
  return (
    <p className="text-xs text-slate">
      Structured observations from mentoring conversations, made against a
      versioned rubric to support your own judgement. They are not grades, and
      they do not show whether a student implemented their project
      independently. "No evidence" is not low proficiency.
    </p>
  );
}

const FLAG_LABEL: Record<GuidanceFlag["kind"], string> = {
  low_level: "May need guidance",
  declining: "Recent drop",
  evidence_gap: "Not yet observable",
};

export function FlagList({ flags }: { flags: GuidanceFlag[] }) {
  if (!flags.length) return null;
  return (
    <ul className="space-y-2 text-sm">
      {flags.map((f) => (
        <li key={`${f.dimension}-${f.kind}`} className="flex gap-2">
          <StatusDot tone={f.kind === "evidence_gap" ? "slate" : "ember"} />
          <span>
            <span className="text-ion">{DIMENSION_LABEL[f.dimension]}</span>
            <span className="text-slate">
              {" "}
              — {FLAG_LABEL[f.kind]}. {f.detail}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------ Learning curve ------------------------------ */

function LearningCurve({
  points,
  onSelect,
  label,
}: {
  points: Point[];
  onSelect: (id: string) => void;
  label: string;
}) {
  const data = points.map((p) => ({
    id: p.id,
    t: p.createdAt,
    level: p.rubricLevel,
    none: p.rubricLevel === null ? 0.5 : null,
    confidence: p.confidence,
  }));
  const summary = points
    .map((p) => `${date(p.createdAt)}: ${levelName(p.rubricLevel)}`)
    .join("; ");
  const dot =
    (hollow: boolean) =>
    (props: {
      cx?: number;
      cy?: number;
      payload?: { id: string };
      value?: number | null;
      index?: number;
    }) => {
      if (
        props.cx === undefined ||
        props.cy === undefined ||
        props.value === null ||
        props.value === undefined ||
        !props.payload
      )
        return <g key={`empty-${hollow}-${props.index}`} />;
      const id = props.payload.id;
      return (
        <circle
          key={`${id}-${hollow}`}
          cx={props.cx}
          cy={props.cy}
          r={5}
          fill={hollow ? "#0c1219" : "#5ed6e8"}
          stroke={hollow ? "#8796a6" : "#5ed6e8"}
          strokeWidth={1.5}
          style={{ cursor: "pointer" }}
          onClick={() => onSelect(id)}
        />
      );
    };
  return (
    <>
      <div
        className="h-36"
        role="img"
        aria-label={`${label} over time: ${summary || "no records"}`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={data}
            margin={{ top: 8, right: 12, bottom: 0, left: -18 }}
          >
            <CartesianGrid stroke="#1d2a37" vertical={false} />
            <XAxis
              dataKey="t"
              type="number"
              scale="time"
              domain={["dataMin", "dataMax"]}
              hide
            />
            <YAxis
              domain={[0, 4]}
              ticks={[1, 2, 3, 4]}
              tick={{ fill: "#8796A6", fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              width={44}
            />
            <Tooltip
              contentStyle={{
                background: "#0C1219",
                border: "1px solid #2B3C4E",
                borderRadius: 4,
                color: "#E6EDF2",
                fontSize: 12,
              }}
              labelFormatter={(t) => date(Number(t))}
              formatter={(v, name) =>
                name === "none"
                  ? ["No evidence in this batch", ""]
                  : [`${LEVEL_NAMES[Number(v) - 1]} (${String(v)})`, ""]
              }
              separator=""
            />
            <Line
              dataKey="level"
              stroke="#5ed6e8"
              strokeWidth={1.5}
              connectNulls
              isAnimationActive={false}
              dot={dot(false)}
              activeDot={false}
            />
            <Line
              dataKey="none"
              stroke="none"
              isAnimationActive={false}
              dot={dot(true)}
              activeDot={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <ul
        className="mt-1 flex flex-wrap gap-1.5"
        aria-label={`${label} records`}
      >
        {points.map((p) => (
          <li key={p.id}>
            <button
              className="rounded border border-line px-2 py-0.5 text-xs text-slate hover:border-signal/60 hover:text-ion"
              onClick={() => onSelect(p.id)}
              aria-label={`${label}, ${date(p.createdAt)}: ${levelName(p.rubricLevel)}. Open record`}
            >
              {new Date(p.createdAt).toLocaleDateString(undefined, {
                day: "numeric",
                month: "short",
              })}{" "}
              · {p.rubricLevel ? LEVEL_NAMES[p.rubricLevel - 1] : "n/e"}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function AssessmentDetailView({
  scope,
  studentId,
  assessmentId,
}: {
  scope: "hod" | "faculty";
  studentId: string;
  assessmentId: string;
}) {
  const q = useQuery({
    queryKey: [scope, "assessment", assessmentId],
    queryFn: () =>
      api<AssessmentDetail>(
        `/${scope}/students/${studentId}/assessments/${assessmentId}`,
      ),
  });
  if (q.isPending) return <Loading label="Loading assessment" />;
  if (q.isError) return <ErrorNotice error={q.error} />;
  const a = q.data;
  return (
    <div className="space-y-5 text-sm">
      {a.synthetic && <SyntheticNotice />}
      <div>
        <div className="type-readout text-3xl text-ion">
          {a.evidenceStatus === "sufficient"
            ? `${a.levelName} (${a.rubricLevel})`
            : "Insufficient evidence"}
        </div>
        {a.levelDescriptor && (
          <p className="mt-2 text-slate">{a.levelDescriptor}</p>
        )}
      </div>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2">
        <dt className="text-slate">Confidence</dt>
        <dd className="tabular-nums text-ion">
          {Math.round(a.confidence * 100)}%
        </dd>
        <dt className="text-slate">Assessed</dt>
        <dd className="text-ion">{new Date(a.createdAt).toLocaleString()}</dd>
        <dt className="text-slate">Project</dt>
        <dd className="text-ion">{a.projectTitle}</dd>
        <dt className="text-slate">Rubric</dt>
        <dd className="text-ion">{a.rubricVersion}</dd>
        <dt className="text-slate">Model</dt>
        <dd className="text-ion">{a.model ?? "unknown"}</dd>
        <dt className="text-slate">Trigger</dt>
        <dd className="text-ion">
          {a.trigger === "milestone"
            ? "Milestone completed"
            : a.trigger === "manual"
              ? "Manual"
              : "New conversation activity"}
        </dd>
      </dl>
      <div>
        <h3 className="type-title mb-1 text-ion">Rationale</h3>
        <p className="text-ion">{a.rationale}</p>
      </div>
      <div>
        <h3 className="type-title mb-2 text-ion">
          Supporting student messages
        </h3>
        {a.evidence.length === 0 ? (
          <p className="text-slate">
            No messages cited: the assessor found no clear evidence for this
            dimension in this batch.
          </p>
        ) : (
          <ol className="space-y-3">
            {a.evidence.map((e) => (
              <li
                key={e.messageId}
                className="border-l-2 border-signal/50 pl-3"
              >
                <div className="mb-1 text-xs text-slate">
                  {e.conversationTitle} · message {e.seq} ·{" "}
                  {new Date(e.createdAt).toLocaleString()}
                </div>
                <p className="whitespace-pre-wrap text-ion">{e.content}</p>
              </li>
            ))}
          </ol>
        )}
      </div>
      <p className="text-xs text-slate">
        Opening an assessment is recorded in the audit log.
      </p>
    </div>
  );
}

function RubricView({ rubric }: { rubric: Rubric }) {
  return (
    <div className="space-y-5 text-sm">
      <p className="text-slate">
        Version {rubric.version}. Levels describe what the student's own
        messages show.
      </p>
      {rubric.dimensions.map((d) => (
        <section key={d.key}>
          <h3 className="type-title text-ion">{d.label}</h3>
          <p className="mb-2 text-slate">{d.question}</p>
          <ol className="space-y-1">
            {d.levels.map((l, i) => (
              <li key={i}>
                <span className="text-signal">{rubric.levelNames[i]}:</span>{" "}
                <span className="text-ion">{l}</span>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

/** Per-student learning trajectories, one curve per dimension, with drill-down to the cited student messages. */
export function LearningProfilePane({
  scope,
  studentId,
}: {
  scope: "hod" | "faculty";
  studentId: string;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [rubricOpen, setRubricOpen] = useState(false);
  const q = useQuery({
    queryKey: [scope, "learning", studentId],
    queryFn: () =>
      api<LearningProfile>(`/${scope}/students/${studentId}/learning`),
  });
  const p = q.data;
  return (
    <>
      <Pane
        title="Learning trajectory"
        className="lg:col-span-2"
        aside={
          <button
            className="hover:text-arc"
            onClick={() => setRubricOpen(true)}
          >
            Rubric · staff only
          </button>
        }
      >
        {q.isPending ? (
          <Loading label="Loading learning records" />
        ) : q.isError || !p ? (
          <ErrorNotice error={q.error} onRetry={() => q.refetch()} />
        ) : p.records === 0 ? (
          <EmptyState title="Awaiting evidence">
            No assessments have been recorded for this student yet. This is not
            a judgement of performance: the assessment engine reviews batches of
            mentoring conversations once they exist.
            {(p.jobs.byStatus.pending ?? 0) + (p.jobs.byStatus.failed ?? 0) >
              0 && " A review is queued."}
          </EmptyState>
        ) : (
          <div className="space-y-5">
            {p.synthetic && <SyntheticNotice />}
            <ObservationNotice />
            {p.guidance.length > 0 && (
              <div className="rounded border border-line-strong px-4 py-3">
                <h3 className="type-title mb-2 text-sm text-ion">
                  Areas for a human look
                </h3>
                <FlagList flags={p.guidance} />
              </div>
            )}
            {p.jobs.lastFailure && (
              <p className="text-xs text-ember">
                The latest review{" "}
                {p.jobs.lastFailure.status === "dead"
                  ? "failed permanently"
                  : "failed and will retry"}{" "}
                ({formatRelative(p.jobs.lastFailure.updatedAt)}).
              </p>
            )}
            <div className="grid gap-4 md:grid-cols-2">
              {p.dimensions.map((d) => (
                <section
                  key={d.key}
                  className="rounded border border-line px-4 py-3"
                  aria-label={DIMENSION_LABEL[d.key]}
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <h3 className="type-title text-sm text-ion">
                      {DIMENSION_LABEL[d.key]}
                    </h3>
                    <span className="text-xs tabular-nums text-slate">
                      {d.sufficientRecords} with evidence ·{" "}
                      {d.insufficientRecords} without
                    </span>
                  </div>
                  <p className="mt-1 text-sm">
                    {d.latest ? (
                      <>
                        <span className="text-signal">
                          {levelName(d.latest.level)}
                        </span>
                        <span className="text-slate">
                          {" "}
                          now
                          {d.earliest && d.change !== null && (
                            <>
                              {" "}
                              · {levelName(d.earliest.level)} on{" "}
                              {date(d.earliest.createdAt)}
                            </>
                          )}
                        </span>
                      </>
                    ) : (
                      <span className="text-slate">No evidence yet</span>
                    )}
                  </p>
                  {d.points.length > 0 && (
                    <LearningCurve
                      points={d.points}
                      label={DIMENSION_LABEL[d.key]}
                      onSelect={setSelected}
                    />
                  )}
                </section>
              ))}
            </div>
            <p className="text-xs text-slate">
              Select a point or a record to see the rationale, confidence and
              the student messages it cites. Hollow points at the bottom (n/e)
              mean no evidence in that batch.
            </p>
          </div>
        )}
      </Pane>
      <Drawer
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title="Assessment record"
      >
        {selected && (
          <AssessmentDetailView
            scope={scope}
            studentId={studentId}
            assessmentId={selected}
          />
        )}
      </Drawer>
      <Drawer
        open={rubricOpen}
        onClose={() => setRubricOpen(false)}
        title="Learning rubric"
      >
        {p?.rubrics[0] && <RubricView rubric={p.rubrics.at(-1)!} />}
      </Drawer>
    </>
  );
}

/* ------------------------------ Aggregates ------------------------------ */

export interface DimensionAggregate {
  key: Dimension;
  distribution: Record<"1" | "2" | "3" | "4", number>;
  studentsWithEvidence: number;
  insufficientOnly: number;
  notAssessed: number;
  trend: { month: string; median: number | null; students: number }[];
}

/** One bar per dimension: how many students' latest evidence sits at each level, plus those without evidence. */
export function LevelDistribution({ data }: { data: DimensionAggregate[] }) {
  return (
    <div className="space-y-3">
      <ul className="space-y-3">
        {data.map((d) => {
          const total =
            d.studentsWithEvidence + d.insufficientOnly + d.notAssessed;
          const seg = (n: number, color: string, label: string, i: string) =>
            n > 0 ? (
              <div
                key={i}
                title={`${label}: ${n}`}
                style={{
                  width: `${(n / Math.max(total, 1)) * 100}%`,
                  background: color,
                }}
              />
            ) : null;
          return (
            <li key={d.key}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="text-ion">{DIMENSION_LABEL[d.key]}</span>
                <span className="text-xs tabular-nums text-slate">
                  n={d.studentsWithEvidence} with evidence ·{" "}
                  {d.insufficientOnly} no evidence · {d.notAssessed} not
                  assessed
                </span>
              </div>
              <div
                className="mt-1.5 flex h-2.5 overflow-hidden rounded bg-hull-2"
                role="img"
                aria-label={`${DIMENSION_LABEL[d.key]}: ${LEVEL_NAMES.map((l, i) => `${l} ${d.distribution[String(i + 1) as "1"]}`).join(", ")}, no evidence ${d.insufficientOnly}, not assessed ${d.notAssessed}`}
              >
                {LEVEL_NAMES.map((l, i) =>
                  seg(
                    d.distribution[String(i + 1) as "1"],
                    LEVEL_COLORS[i]!,
                    l,
                    l,
                  ),
                )}
                {seg(d.insufficientOnly, NO_EVIDENCE, "No evidence yet", "ne")}
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate">
        {LEVEL_NAMES.map((l, i) => (
          <span key={l} className="flex items-center gap-1.5">
            <span
              className="inline-block h-2 w-3 rounded-sm"
              style={{ background: LEVEL_COLORS[i] }}
            />{" "}
            {l}
          </span>
        ))}
        <span className="flex items-center gap-1.5">
          <span
            className="inline-block h-2 w-3 rounded-sm"
            style={{ background: NO_EVIDENCE }}
          />{" "}
          No evidence yet
        </span>
        <span>Empty: not assessed</span>
      </div>
      <p className="text-xs text-slate">
        Each student counts once per dimension (their latest level with
        evidence), so students with more conversations do not weigh more.
      </p>
    </div>
  );
}

/** Median level per month for one dimension, with the number of students behind each value. */
export function LearningTrend({ data }: { data: DimensionAggregate[] }) {
  const [dim, setDim] = useState<Dimension>("problem_decomposition");
  const d = data.find((x) => x.key === dim);
  const rows = (d?.trend ?? []).map((t) => ({
    ...t,
    label: new Date(`${t.month}-01T00:00:00Z`).toLocaleDateString(undefined, {
      month: "short",
      year: "2-digit",
    }),
  }));
  const any = rows.some((r) => r.students > 0);
  return (
    <div className="space-y-3">
      <label className="flex items-center gap-3 text-sm text-slate">
        Dimension
        <select
          className="field max-w-xs py-1.5 text-sm"
          value={dim}
          onChange={(e) => setDim(e.target.value as Dimension)}
        >
          {DIMENSIONS.map((k) => (
            <option key={k} value={k}>
              {DIMENSION_LABEL[k]}
            </option>
          ))}
        </select>
      </label>
      {!any ? (
        <EmptyState title="No evidence in the last six months">
          Trends appear once assessments with evidence exist for this dimension.
        </EmptyState>
      ) : (
        <div
          className="h-48"
          role="img"
          aria-label={`Median ${DIMENSION_LABEL[dim]} by month: ${rows.map((r) => `${r.label} ${r.median ?? "none"} (n=${r.students})`).join(", ")}`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={rows}
              margin={{ top: 8, right: 16, bottom: 0, left: -18 }}
            >
              <CartesianGrid stroke="#1d2a37" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: "#8796A6", fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                domain={[1, 4]}
                ticks={[1, 2, 3, 4]}
                tick={{ fill: "#8796A6", fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                width={44}
              />
              <Tooltip
                contentStyle={{
                  background: "#0C1219",
                  border: "1px solid #2B3C4E",
                  borderRadius: 4,
                  color: "#E6EDF2",
                  fontSize: 12,
                }}
                formatter={(v, _n, item) => [
                  `median ${String(v)} · n=${(item.payload as { students: number }).students} students`,
                  "",
                ]}
                separator=""
              />
              <Line
                dataKey="median"
                stroke="#5ed6e8"
                strokeWidth={1.5}
                connectNulls={false}
                isAnimationActive={false}
                dot={{ r: 3, fill: "#5ed6e8" }}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
      <p className="text-xs text-slate">
        Median of each student's latest level in the month. Months with few
        students are noisy; check n before comparing.
      </p>
    </div>
  );
}

/* ------------------------------ Assessment queue (HOD) ------------------------------ */

interface JobRow {
  id: string;
  status: string;
  trigger: string;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  updatedAt: number;
  studentName: string;
  projectTitle: string;
}

export function AssessmentQueuePane({
  jobs,
}: {
  jobs:
    | {
        byStatus: Record<string, number>;
        oldestOpenJobAt: number | null;
        lastSucceededAt: number | null;
      }
    | undefined;
}) {
  const qc = useQueryClient();
  const failed = useQuery({
    queryKey: ["hod", "assessment-jobs", "problems"],
    queryFn: async () => {
      const [f, d] = await Promise.all([
        api<{ items: JobRow[] }>("/hod/assessment-jobs?status=failed"),
        api<{ items: JobRow[] }>("/hod/assessment-jobs?status=dead"),
      ]);
      return [...d.items, ...f.items];
    },
  });
  const retry = useMutation({
    mutationFn: (id: string) =>
      api(`/hod/assessment-jobs/${id}/retry`, { method: "POST" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["hod", "assessment-jobs"] });
      void qc.invalidateQueries({ queryKey: ["hod", "analytics"] });
    },
  });
  const s = jobs?.byStatus ?? {};
  return (
    <Pane title="Assessment processing" aside="Background, staff only">
      {!jobs ? (
        <Loading />
      ) : (
        <div className="space-y-4 text-sm">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2">
            <dt className="text-slate">Waiting / running</dt>
            <dd className="tabular-nums text-ion">
              {s.pending ?? 0} / {s.running ?? 0}
            </dd>
            <dt className="text-slate">Retrying / failed permanently</dt>
            <dd
              className={`tabular-nums ${(s.dead ?? 0) > 0 ? "text-ember" : "text-ion"}`}
            >
              {s.failed ?? 0} / {s.dead ?? 0}
            </dd>
            <dt className="text-slate">Completed</dt>
            <dd className="tabular-nums text-ion">{s.succeeded ?? 0}</dd>
            <dt className="text-slate">Last completed</dt>
            <dd className="text-ion">{formatRelative(jobs.lastSucceededAt)}</dd>
            <dt className="text-slate">Oldest open job</dt>
            <dd className="text-ion">
              {jobs.oldestOpenJobAt
                ? formatRelative(jobs.oldestOpenJobAt)
                : "none"}
            </dd>
          </dl>
          {failed.isError && (
            <ErrorNotice
              error={failed.error}
              onRetry={() => failed.refetch()}
            />
          )}
          {failed.data && failed.data.length > 0 && (
            <ul className="divide-y divide-line/60">
              {failed.data.map((j) => (
                <li
                  key={j.id}
                  className="flex items-start justify-between gap-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="text-ion">
                      {j.studentName} · {j.projectTitle}
                    </div>
                    <div className="text-xs text-slate">
                      {j.status === "dead"
                        ? "Failed permanently"
                        : "Will retry"}{" "}
                      · attempt {j.attempts}/{j.maxAttempts} ·{" "}
                      {formatRelative(j.updatedAt)}
                      {j.lastError && <> · {j.lastError}</>}
                    </div>
                  </div>
                  <button
                    className="btn btn-quiet shrink-0 px-3 py-1 text-xs"
                    disabled={retry.isPending}
                    onClick={() => retry.mutate(j.id)}
                  >
                    Retry now
                  </button>
                </li>
              ))}
            </ul>
          )}
          {retry.isError && <ErrorNotice error={retry.error} />}
        </div>
      )}
    </Pane>
  );
}
