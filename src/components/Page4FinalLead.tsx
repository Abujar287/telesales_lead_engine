import { memo, useMemo, useState } from 'react';
import { Columns3, Download, Eye, FileSpreadsheet, Layers } from 'lucide-react';
import { LeadDatasetPreviewModal } from './LeadDatasetPreviewModal';
import {
  buildFinalLeadCombinedRows,
  exportFinalLeadToXlsx,
  getClmMappingSummaries,
  getDatasetExportBlob,
  getFinalLeadSummaries,
  type DatasetPreviewTarget,
} from '../lib/clientProcessor';
import type {
  CallDetailsFilterConfig,
  CustomPathDefinition,
  FinalLeadColumnRule,
  LeadDndMappingMap,
  ReadyLeadListId,
  SelectedLeadCountMap,
} from '../types';

interface Page4FinalLeadProps {
  dataVersion: number;
  isProcessing: boolean;
  filters: CallDetailsFilterConfig;
  dndMappings: Partial<LeadDndMappingMap>;
  customPaths?: CustomPathDefinition[];
  selectedLeadCounts: SelectedLeadCountMap;
  finalLeadColumns: FinalLeadColumnRule[];
  onOpenColumnManagement?: () => void;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const Page4FinalLead = memo(function Page4FinalLead({
  dataVersion,
  isProcessing,
  filters,
  dndMappings,
  customPaths = [],
  selectedLeadCounts,
  finalLeadColumns,
  onOpenColumnManagement,
}: Page4FinalLeadProps) {
  const [previewTarget, setPreviewTarget] = useState<DatasetPreviewTarget | null>(null);

  const clmSummaries = useMemo(() => {
    void dataVersion;
    return getClmMappingSummaries(dndMappings, filters, customPaths);
  }, [dataVersion, dndMappings, filters, customPaths]);

  const summaries = useMemo(() => {
    void dataVersion;
    return getFinalLeadSummaries(
      dndMappings,
      filters,
      selectedLeadCounts,
      finalLeadColumns,
      customPaths
    );
  }, [
    dataVersion,
    dndMappings,
    filters,
    selectedLeadCounts,
    finalLeadColumns,
    customPaths,
  ]);

  const totals = useMemo(() => {
    let afterExclude = 0;
    let leadLimit = 0;
    let selected = 0;
    let activeListCount = 0;
    for (const s of summaries) {
      afterExclude += s.totalAfterExclude;
      leadLimit += s.totalLeadLimit;
      selected += s.totalSelected;
      if (s.totalSelected > 0) activeListCount++;
    }
    return { afterExclude, leadLimit, selected, activeListCount };
  }, [summaries]);

  const enabledCustomColCount = useMemo(
    () => finalLeadColumns.filter((c) => c.enabled && c.outputName.trim()).length,
    [finalLeadColumns]
  );

  const combinedPreviews = useMemo(() => {
    void dataVersion;
    const map = new Map<
      ReadyLeadListId,
      ReturnType<typeof buildFinalLeadCombinedRows>
    >();
    for (const s of summaries) {
      if (s.totalSelected > 0) {
        map.set(
          s.listName,
          buildFinalLeadCombinedRows(
            s.listName,
            dndMappings,
            filters,
            selectedLeadCounts,
            finalLeadColumns,
            10,
            clmSummaries
          )
        );
      }
    }
    return map;
  }, [dataVersion, summaries, dndMappings, filters, selectedLeadCounts, finalLeadColumns, clmSummaries]);

  const handleDownloadCsv = (listName: ReadyLeadListId | 'all') => {
    const blob = getDatasetExportBlob({
      kind: 'final_lead',
      listName,
      title: `final_lead_${listName}`,
      subtitle: '',
      dndMappings,
      filters,
      selectedLeadCounts,
      columnRules: finalLeadColumns,
    });
    if (!blob) return;
    triggerBlobDownload(
      blob,
      listName === 'all' ? 'final_lead_all_combined.csv' : `final_lead_${listName}.csv`
    );
  };

  return (
    <div className="space-y-5">
      {/* Top Summary Section (After lead_limit) */}
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-5 py-3.5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-slate-900">
                Final Lead Summary (After <span className="font-mono">lead_limit</span>)
              </h2>
              <span className="rounded bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-bold text-blue-700 tabular-nums">
                {totals.selected.toLocaleString()} combined leads
              </span>
              <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-600 tabular-nums">
                {totals.activeListCount} / {summaries.length} active lists
              </span>
              <span className="rounded bg-indigo-50 px-2 py-0.5 font-mono text-[11px] font-medium text-indigo-700">
                {enabledCustomColCount > 0 ? `${enabledCustomColCount} managed columns` : 'Auto all columns'}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Combined per <code className="font-mono font-semibold text-slate-700">List Name</code> using your configured{' '}
              <code className="font-mono font-semibold text-slate-700">lead_limit</code> caps and{' '}
              <code className="font-mono font-semibold text-slate-700">limited_lead_column_management</code> output schema.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenColumnManagement && (
              <button
                type="button"
                onClick={onOpenColumnManagement}
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-1.5 font-mono text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100"
              >
                <Columns3 className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
                <span>limited_lead_column_management</span>
              </button>
            )}

            <button
              type="button"
              disabled={isProcessing || totals.selected === 0}
              onClick={() =>
                setPreviewTarget({
                  kind: 'final_lead',
                  listName: 'all',
                  title: 'Final Lead — All Combined',
                  subtitle: `${totals.selected.toLocaleString()} rows across ${totals.activeListCount} lists`,
                  dndMappings,
                  filters,
                  selectedLeadCounts,
                  columnRules: finalLeadColumns,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45"
            >
              <Eye className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
              <span>Preview All</span>
            </button>

            <button
              type="button"
              disabled={isProcessing || totals.selected === 0}
              onClick={() => handleDownloadCsv('all')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45"
            >
              <Download className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
              <span>CSV All</span>
            </button>

            <button
              type="button"
              disabled={isProcessing || totals.selected === 0}
              onClick={() =>
                exportFinalLeadToXlsx(
                  'all',
                  dndMappings,
                  filters,
                  selectedLeadCounts,
                  finalLeadColumns
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-45"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export XLSX All</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-700">
                <th className="border-r border-slate-200 py-2.5 px-4 font-bold whitespace-nowrap">
                  List Name
                </th>
                <th className="border-r border-slate-200 py-2.5 px-4 font-bold whitespace-nowrap">
                  Included sub_lead_mapping Breakdown
                </th>
                <th className="border-r border-slate-200 py-2.5 px-4 font-bold text-right whitespace-nowrap w-32">
                  after_exclude
                </th>
                <th className="border-r border-slate-200 py-2.5 px-4 font-bold text-right whitespace-nowrap w-28">
                  lead_limit
                </th>
                <th className="border-r border-slate-200 py-2.5 px-4 font-bold text-right whitespace-nowrap w-36">
                  Combined Count
                </th>
                <th className="border-r border-slate-200 py-2.5 px-4 font-bold text-right whitespace-nowrap w-28">
                  Columns
                </th>
                <th className="py-2.5 px-4 font-bold text-right whitespace-nowrap w-52">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {summaries.map((s) => {
                const activeSegs = s.segments.filter((seg) => seg.selectedCount > 0);
                return (
                  <tr
                    key={s.listName}
                    className="border-b border-slate-100 hover:bg-slate-50/70"
                  >
                    <td className="border-r border-slate-200 px-4 py-2.5 align-middle whitespace-nowrap">
                      <code className="font-mono text-xs font-semibold text-slate-900">
                        {s.listName}
                      </code>
                    </td>
                    <td className="border-r border-slate-200 px-4 py-2 align-middle">
                      {activeSegs.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {activeSegs.map((seg) => (
                            <span
                              key={seg.clmId}
                              className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50/70 px-2 py-0.5 font-mono text-[10px] text-blue-800"
                            >
                              <span>{seg.clmId}:</span>
                              <strong className="tabular-nums">
                                {seg.selectedCount.toLocaleString()}
                              </strong>
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400">
                          {s.isLoaded
                            ? 'No lead_limit set (0 selected)'
                            : 'Dataset not imported yet'}
                        </span>
                      )}
                    </td>
                    <td className="border-r border-slate-200 px-4 py-2.5 align-middle text-right font-mono text-xs font-medium text-slate-700 tabular-nums whitespace-nowrap">
                      {s.totalAfterExclude.toLocaleString()}
                    </td>
                    <td className="border-r border-slate-200 px-4 py-2.5 align-middle text-right font-mono text-xs font-medium text-slate-700 tabular-nums whitespace-nowrap">
                      {s.totalLeadLimit.toLocaleString()}
                    </td>
                    <td className="border-r border-slate-200 px-4 py-2.5 align-middle text-right font-mono text-xs font-bold tabular-nums whitespace-nowrap">
                      <span
                        className={s.totalSelected > 0 ? 'text-emerald-700' : 'text-slate-400'}
                      >
                        {s.totalSelected.toLocaleString()}
                      </span>
                    </td>
                    <td className="border-r border-slate-200 px-4 py-2.5 align-middle text-right font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                      {s.outputColumns.length}
                    </td>
                    <td className="px-4 py-2 align-middle text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isProcessing || s.totalSelected === 0}
                          onClick={() =>
                            setPreviewTarget({
                              kind: 'final_lead',
                              listName: s.listName,
                              title: s.listName,
                              subtitle: `Combined ${s.totalSelected.toLocaleString()} leads from ${activeSegs.length} segment(s)`,
                              dndMappings,
                              filters,
                              selectedLeadCounts,
                              columnRules: finalLeadColumns,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          <Eye className="h-3 w-3" aria-hidden="true" />
                          <span>Preview</span>
                        </button>
                        <button
                          type="button"
                          disabled={isProcessing || s.totalSelected === 0}
                          onClick={() => handleDownloadCsv(s.listName)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50 disabled:opacity-40"
                        >
                          <Download className="h-3 w-3" aria-hidden="true" />
                          <span>CSV</span>
                        </button>
                        <button
                          type="button"
                          disabled={isProcessing || s.totalSelected === 0}
                          onClick={() =>
                            exportFinalLeadToXlsx(
                              s.listName,
                              dndMappings,
                              filters,
                              selectedLeadCounts,
                              finalLeadColumns
                            )
                          }
                          className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50/60 px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-40"
                        >
                          <FileSpreadsheet className="h-3 w-3" aria-hidden="true" />
                          <span>XLSX</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-200 bg-slate-50/90 text-xs font-bold text-slate-900">
                <td className="border-r border-slate-200 py-2.5 px-4 font-mono">Grand Total</td>
                <td className="border-r border-slate-200 py-2.5 px-4 text-[11px] font-medium text-slate-600">
                  {totals.activeListCount} combined lead list(s) active
                </td>
                <td className="border-r border-slate-200 py-2.5 px-4 text-right font-mono tabular-nums">
                  {totals.afterExclude.toLocaleString()}
                </td>
                <td className="border-r border-slate-200 py-2.5 px-4 text-right font-mono tabular-nums">
                  {totals.leadLimit.toLocaleString()}
                </td>
                <td className="border-r border-slate-200 py-2.5 px-4 text-right font-mono text-blue-700 tabular-nums">
                  {totals.selected.toLocaleString()}
                </td>
                <td className="border-r border-slate-200 py-2.5 px-4" />
                <td className="py-2.5 px-4" />
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {/* Per-List Name Combined Data Sections */}
      <div className="space-y-4">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-blue-600" aria-hidden="true" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
              Combined Leads Grouped by List Name
            </h3>
          </div>
          <span className="text-[11px] text-slate-500">
            Showing top 10 combined rows per active list inline (use Preview / CSV / XLSX for full output)
          </span>
        </div>

        {summaries.filter((s) => s.totalSelected > 0).length === 0 ? (
          <section className="rounded-lg border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
            <p className="text-xs font-medium text-slate-600">
              No combined leads ready yet. Import datasets and set{' '}
              <code className="font-mono font-semibold text-slate-800">lead_limit</code> values in the{' '}
              <strong className="text-slate-800">lead_limit</strong> tab to generate per-list combined outputs here.
            </p>
          </section>
        ) : (
          summaries
            .filter((s) => s.totalSelected > 0)
            .map((s) => {
              const previewData = combinedPreviews.get(s.listName);
              const cols = previewData?.columns ?? [];
              const rows = previewData?.rowTuples ?? [];
              const activeSegs = s.segments.filter((seg) => seg.selectedCount > 0);

              return (
                <section
                  key={`combined_${s.listName}`}
                  className="overflow-hidden rounded-lg border border-slate-200 bg-white"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="font-mono text-sm font-bold text-slate-900">
                        {s.listName}
                      </code>
                      <span className="rounded bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-700 tabular-nums">
                        {s.totalSelected.toLocaleString()} rows
                      </span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600 tabular-nums">
                        {cols.length} columns
                      </span>
                      {activeSegs.map((seg) => (
                        <span
                          key={seg.clmId}
                          className="rounded border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10px] text-slate-700"
                        >
                          {seg.clmId}: <strong>{seg.selectedCount.toLocaleString()}</strong>
                        </span>
                      ))}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isProcessing}
                        onClick={() =>
                          setPreviewTarget({
                            kind: 'final_lead',
                            listName: s.listName,
                            title: s.listName,
                            subtitle: `Combined ${s.totalSelected.toLocaleString()} leads`,
                            dndMappings,
                            filters,
                            selectedLeadCounts,
                            columnRules: finalLeadColumns,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Eye className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
                        <span>Full Preview</span>
                      </button>

                      <button
                        type="button"
                        disabled={isProcessing}
                        onClick={() => handleDownloadCsv(s.listName)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>CSV</span>
                      </button>

                      <button
                        type="button"
                        disabled={isProcessing}
                        onClick={() =>
                          exportFinalLeadToXlsx(
                            s.listName,
                            dndMappings,
                            filters,
                            selectedLeadCounts,
                            finalLeadColumns
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>XLSX</span>
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-700">
                          <th className="border-r border-slate-200 py-2 px-3 font-mono font-semibold text-slate-500 w-10 text-center">
                            #
                          </th>
                          {cols.map((col, cIdx) => (
                            <th
                              key={`${col}_${cIdx}`}
                              className="border-r border-slate-200 py-2 px-3 font-mono font-semibold whitespace-nowrap last:border-r-0"
                            >
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.length === 0 ? (
                          <tr>
                            <td
                              colSpan={Math.max(2, cols.length + 1)}
                              className="px-4 py-6 text-center text-xs text-slate-400"
                            >
                              No rows available for the current column rules.
                            </td>
                          </tr>
                        ) : (
                          rows.map((tuple, rIdx) => (
                            <tr
                              key={rIdx}
                              className="border-b border-slate-100 hover:bg-slate-50/70 last:border-b-0"
                            >
                              <td className="border-r border-slate-200 px-3 py-1.5 text-center font-mono text-[11px] text-slate-400 tabular-nums">
                                {rIdx + 1}
                              </td>
                              {cols.map((_, cIdx) => (
                                <td
                                  key={cIdx}
                                  className="border-r border-slate-200 px-3 py-1.5 font-mono text-[11px] text-slate-800 whitespace-nowrap last:border-r-0"
                                >
                                  {tuple[cIdx] ?? ''}
                                </td>
                              ))}
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              );
            })
        )}
      </div>

      <LeadDatasetPreviewModal
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
      />
    </div>
  );
});
