import { Bar, BarChart, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { PROJECT_STAGE_ORDER, STAGE_LABEL, type ProjectStage } from '../../shared/roles';
import { EmptyState } from './ui';

/** Projects per lifecycle stage. Values come straight from persisted project rows. */
export function StageDistribution({ data }: { data: Record<ProjectStage, number> }) {
  const rows = PROJECT_STAGE_ORDER.map((s) => ({ stage: STAGE_LABEL[s], count: data[s] ?? 0 }));
  const total = rows.reduce((a, r) => a + r.count, 0);
  if (total === 0) {
    return (
      <EmptyState title="No active projects yet">
        Projects appear here once a published problem statement is assigned to a student.
      </EmptyState>
    );
  }
  const max = Math.max(...rows.map((r) => r.count));
  return (
    <div className="h-64" role="img" aria-label={`Projects by stage: ${rows.map((r) => `${r.stage} ${r.count}`).join(', ')}`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 36, bottom: 4, left: 8 }} barCategoryGap={8}>
          <XAxis type="number" hide domain={[0, Math.max(max, 1)]} allowDecimals={false} />
          <YAxis
            type="category"
            dataKey="stage"
            width={150}
            tickLine={false}
            axisLine={false}
            tick={{ fill: '#8796A6', fontSize: 13, fontFamily: 'Saira Variable' }}
          />
          <Tooltip
            cursor={{ fill: 'rgba(242,181,68,0.06)' }}
            contentStyle={{ background: '#0C1219', border: '1px solid #2B3C4E', borderRadius: 4, color: '#E6EDF2' }}
            formatter={(v) => [`${String(v)} project${v === 1 ? '' : 's'}`, '']}
            separator=""
          />
          <Bar dataKey="count" radius={[0, 3, 3, 0]} isAnimationActive={false}>
            {rows.map((r) => (
              <Cell key={r.stage} fill={r.count === max ? '#F2B544' : '#9C7428'} />
            ))}
            <LabelList dataKey="count" position="right" fill="#E6EDF2" fontSize={13} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
