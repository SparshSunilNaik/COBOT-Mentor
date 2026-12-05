import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { STAGE_LABEL } from '../../shared/roles';
import type { StudentRow } from '../lib/types';
import { StatusDot } from './ui';

export function StudentTable({
  rows,
  basePath,
  showMentor = false,
  renderAction,
}: {
  rows: StudentRow[];
  basePath: string;
  showMentor?: boolean;
  renderAction?: (row: StudentRow) => ReactNode;
}) {
  return (
    <div className="-mx-2 overflow-x-auto">
      <table className="w-full min-w-[640px] border-separate border-spacing-0 text-sm">
        <thead>
          <tr className="text-left text-slate">
            <th scope="col" className="border-b border-line px-2 py-2 font-normal">Student</th>
            {showMentor && <th scope="col" className="border-b border-line px-2 py-2 font-normal">Mentor</th>}
            <th scope="col" className="border-b border-line px-2 py-2 font-normal">Project</th>
            <th scope="col" className="border-b border-line px-2 py-2 font-normal">Stage</th>
            {renderAction && <th scope="col" className="border-b border-line px-2 py-2 font-normal"><span className="sr-only">Actions</span></th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="group">
              <td className="border-b border-line/60 px-2 py-3 align-top">
                <Link to={`${basePath}/${r.id}`} className="text-ion group-hover:text-arc">
                  {r.name}
                </Link>
                <div className="text-xs text-slate tabular-nums">{r.rollNumber ?? r.email}</div>
              </td>
              {showMentor && (
                <td className="border-b border-line/60 px-2 py-3 align-top">
                  {r.facultyName ? (
                    <span className="text-ion">{r.facultyName}</span>
                  ) : (
                    <span className="inline-flex items-center gap-2 text-ember">
                      <StatusDot tone="ember" /> No mentor yet
                    </span>
                  )}
                </td>
              )}
              <td className="max-w-[28ch] border-b border-line/60 px-2 py-3 align-top text-ion">
                {r.latestProject ?? <span className="text-slate">Not assigned</span>}
              </td>
              <td className="border-b border-line/60 px-2 py-3 align-top">
                {r.latestStage ? (
                  <span className="inline-flex items-center gap-2">
                    <StatusDot tone="signal" />
                    {STAGE_LABEL[r.latestStage]}
                  </span>
                ) : (
                  <span className="text-slate">—</span>
                )}
              </td>
              {renderAction && <td className="border-b border-line/60 px-2 py-3 text-right align-top">{renderAction(r)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
