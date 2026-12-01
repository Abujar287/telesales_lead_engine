import { useMemo, useState } from 'react';
import { Download, Eye, Lock } from 'lucide-react';
import {
  getDatasetExportCsv,
  getReadyLeadSummaries,
  type DatasetPreviewTarget,
} from '../lib/clientProcessor';
import type {
  CallDetailsFilterConfig,
  CustomDndSource,
  CustomPathDefinition,
  LeadDndMappingMap,
} from '../types';
import { LeadDatasetPreviewModal } from './LeadDatasetPreviewModal';

interface Page4FinalLeadProps {
  dataVersion: number;
  isProcessing: boolean;
  filters: CallDetailsFilterConfig;
  dndMappings: Partial<LeadDndMappingMap>;
  customDndSources?: CustomDndSource[];
  customPaths?: CustomPathDefinition[];
}

function formatCleanSourceName(sourceLabel: string): string {
  return sourceLabel.replace(/\.(xlsx|xls|csv)$/i, '').trim();
}

function downloadCsvFile(filename: string, csvText: string): void {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function Page4FinalLead({
  dataVersion,
  isProcessing,
  filters,
  dndMappings,
  customDndSources = [],
  customPaths = [],
}: Page4FinalLeadProps) {
  const [previewTarget, setPreviewTarget] = useState<DatasetPreviewTarget | null>(null);

  const leads = useMemo(() => {
    void dataVersion;
    return getReadyLeadSummaries(dndMappings, filters, customDndSources, customPaths);
  }, [dataVersion, dndMappings, filters, customDndSources, customPaths]);

  const totalRawRows = useMemo(
    () => leads.reduce((sum, item) => sum + item.rawRowCount, 0),
    [leads]
  );

  const totalExcludedRows = useMemo(
    () => leads.reduce((sum, item) => sum + item.excludedCount, 0),
    [leads]
  );

  const totalFinalRows = useMemo(
    () => leads.reduce((sum, item) => sum + item.rowCount, 0),
    [leads]
  );

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-3">
          <div>
            <h2 className="text-xs font-bold text-slate-900">Final Lead</h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Final campaign-ready lead counts after all active DND &amp; Call Details exclusions
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-600 tabular-nums">
            <span>Raw: {totalRawRows.toLocaleString()}</span>
            <span className="text-slate-300">·</span>
            <span>Excluded: -{totalExcludedRows.toLocaleString()}</span>
            <span className="text-slate-300">·</span>
            <span className="font-bold text-emerald-700">
              Final: {totalFinalRows.toLocaleString()}
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-white text-[11px] text-slate-500">
                <th className="py-2.5 pl-5 pr-3 font-semibold whitespace-nowrap">Lead List</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">File Source</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Raw</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Excluded</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Final Count</th>
                <th className="py-2.5 pl-3 pr-5 font-semibold text-right whitespace-nowrap w-48">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {leads.map((item) => {
                const locked = isProcessing || item.rowCount === 0;
                const cleanSource = formatCleanSourceName(item.sourceLabel);

                return (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pl-5 pr-3 align-middle whitespace-nowrap">
                      <code className="font-mono text-xs font-semibold text-slate-900">
                        {item.id}
                      </code>
                    </td>

                    <td className="py-2.5 px-3 align-middle whitespace-nowrap text-xs text-slate-600">
                      {cleanSource}
                    </td>

                    <td className="py-2.5 px-3 align-middle font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {item.rawRowCount.toLocaleString()}
                    </td>

                    <td className="py-2.5 px-3 align-middle font-mono text-xs text-rose-600 tabular-nums whitespace-nowrap">
                      {item.excludedCount > 0 ? `-${item.excludedCount.toLocaleString()}` : '0'}
                    </td>

                    <td className="py-2.5 px-3 align-middle font-mono text-xs font-bold text-slate-900 tabular-nums whitespace-nowrap">
                      {item.rowCount.toLocaleString()}
                    </td>

                    <td className="py-2.5 pl-3 pr-5 align-middle text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={locked}
                          onClick={() =>
                            setPreviewTarget({
                              kind: 'lead',
                              id: item.id,
                              title: item.id,
                              subtitle: cleanSource,
                              dndIds: item.mappedDndIds,
                              filters,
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

                        <button
                          type="button"
                          disabled={locked}
                          onClick={() => {
                            const csv = getDatasetExportCsv({
                              kind: 'lead',
                              id: item.id,
                              title: item.id,
                              subtitle: cleanSource,
                              dndIds: item.mappedDndIds,
                              filters,
                            });
                            if (csv) {
                              downloadCsvFile(`${item.id}_final.csv`, csv);
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-40"
                        >
                          <Download className="h-3 w-3" aria-hidden="true" />
                          <span>CSV</span>
                        </button>
                      </div>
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
