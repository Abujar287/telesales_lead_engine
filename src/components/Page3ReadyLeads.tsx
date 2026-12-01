import { useMemo, useState } from 'react';
import { Eye, Lock } from 'lucide-react';
import { getReadyLeadSummaries, type DatasetPreviewTarget } from '../lib/clientProcessor';
import { LeadDatasetPreviewModal } from './LeadDatasetPreviewModal';

interface Page3ReadyLeadsProps {
  dataVersion: number;
  isProcessing: boolean;
}

export function Page3ReadyLeads({ dataVersion, isProcessing }: Page3ReadyLeadsProps) {
  const [previewTarget, setPreviewTarget] = useState<DatasetPreviewTarget | null>(null);

  const leads = useMemo(() => {
    void dataVersion;
    return getReadyLeadSummaries();
  }, [dataVersion]);

  const totalLeadRows = useMemo(
    () => leads.reduce((sum, item) => sum + item.rowCount, 0),
    [leads]
  );

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-5 py-3">
          <div>
            <h2 className="text-xs font-bold text-slate-900">Ready Lead Lists</h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Processed lead outputs including Main Cohort split and plus_45 CLM mapping
            </p>
          </div>
          <div className="flex items-center gap-3 font-mono text-[11px] text-slate-600 tabular-nums">
            <span>{leads.length} lists</span>
            <span className="text-slate-300">·</span>
            <span className="font-semibold text-slate-900">
              {totalLeadRows.toLocaleString()} total rows
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-white text-[11px] text-slate-500">
                <th className="py-2.5 pl-5 pr-3 font-semibold">List Name</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap w-36">Row Count</th>
                <th className="py-2.5 pl-3 pr-5 font-semibold text-right whitespace-nowrap w-28">
                  Preview
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {leads.map((item) => {
                const locked = isProcessing || item.rowCount === 0;
                return (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pl-5 pr-3 align-middle">
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="font-mono text-xs font-semibold text-slate-900">
                          {item.id}
                        </code>
                        <span className="text-[11px] text-slate-500">{item.sourceLabel}</span>
                        {item.ruleNote && (
                          <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                            {item.ruleNote}
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="py-2.5 px-3 align-middle font-mono text-xs font-semibold text-slate-800 tabular-nums whitespace-nowrap">
                      {item.rowCount.toLocaleString()}
                    </td>

                    <td className="py-2.5 pl-3 pr-5 align-middle text-right whitespace-nowrap">
                      <button
                        type="button"
                        disabled={locked}
                        title={
                          isProcessing
                            ? 'Preview locked until processing completes'
                            : item.rowCount === 0
                            ? 'No rows loaded yet'
                            : `Preview ${item.id}`
                        }
                        onClick={() =>
                          setPreviewTarget({
                            kind: 'lead',
                            id: item.id,
                            title: item.id,
                            subtitle: item.ruleNote
                              ? `${item.sourceLabel} · ${item.ruleNote}`
                              : item.sourceLabel,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-40"
                      >
                        {isProcessing ? (
                          <Lock className="h-3 w-3 text-slate-400" aria-hidden="true" />
                        ) : (
                          <Eye className="h-3 w-3 text-slate-500" aria-hidden="true" />
                        )}
                        <span>Preview</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <LeadDatasetPreviewModal
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
      />
    </div>
  );
}
