import { memo, useMemo, useRef, useState } from 'react';
import { Calendar, Eye, FileSpreadsheet, Loader2 } from 'lucide-react';
import { LeadDatasetPreviewModal } from './LeadDatasetPreviewModal';
import {
  exportFinalLeadToXlsx,
  formatTargetDateForFilename,
  getFinalLeadSummaries,
  type DatasetPreviewTarget,
} from '../lib/clientProcessor';
import type {
  CallDetailsFilterConfig,
  CustomPathDefinition,
  FinalLeadColumnRule,
  LeadDndMappingMap,
  ListColumnMappingMap,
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
  listColumnMappings?: ListColumnMappingMap;
}

function getDefaultTargetDateIso(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const Page4FinalLead = memo(function Page4FinalLead({
  dataVersion,
  isProcessing,
  filters,
  dndMappings,
  customPaths = [],
  selectedLeadCounts,
  finalLeadColumns,
  listColumnMappings,
}: Page4FinalLeadProps) {
  const [previewTarget, setPreviewTarget] = useState<DatasetPreviewTarget | null>(null);
  const [targetDateIso, setTargetDateIso] = useState<string>(getDefaultTargetDateIso);
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const dateInputRef = useRef<HTMLInputElement | null>(null);
  const formattedTargetDate = useMemo(
    () => formatTargetDateForFilename(targetDateIso),
    [targetDateIso]
  );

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

  return (
    <div>
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-end gap-2 border-b border-slate-200 bg-slate-50/80 px-5 py-3">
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
                listColumnMappings,
              })
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45"
          >
            <Eye className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
            <span>Preview All</span>
          </button>

          <div className="relative inline-flex items-center">
            <button
              type="button"
              onClick={() => {
                const el = dateInputRef.current;
                if (!el) return;
                if (typeof el.showPicker === 'function') {
                  el.showPicker();
                } else {
                  el.focus();
                  el.click();
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Calendar className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
              <span>Target date</span>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-800">
                {formattedTargetDate}
              </span>
            </button>
            <input
              ref={dateInputRef}
              type="date"
              aria-label="Target date"
              value={targetDateIso}
              onChange={(e) => {
                if (e.target.value) {
                  setTargetDateIso(e.target.value);
                }
              }}
              className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
            />
          </div>

          <button
            type="button"
            disabled={isProcessing || isExporting || (totals.afterExclude === 0 && totals.selected === 0)}
            title={`Main Cohort On (${formattedTargetDate}).xlsx`}
            onClick={async () => {
              if (isExporting) return;
              setIsExporting(true);
              setExportError(null);
              try {
                await exportFinalLeadToXlsx(
                  'all',
                  dndMappings,
                  filters,
                  selectedLeadCounts,
                  finalLeadColumns,
                  listColumnMappings,
                  targetDateIso,
                  customPaths
                );
              } catch (err) {
                console.error('Export failed:', err);
                setExportError(err instanceof Error ? err.message : 'Export failed');
              } finally {
                setIsExporting(false);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-45"
          >
            {isExporting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>Exporting...</span>
              </>
            ) : (
              <>
                <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Export</span>
              </>
            )}
          </button>
        </div>

        {exportError && (
          <div className="border-b border-rose-200 bg-rose-50 px-5 py-2 text-xs font-medium text-rose-700">
            {exportError}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-700">
                <th className="border-r border-slate-200 py-2.5 px-4 font-bold whitespace-nowrap">
                  List Name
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
                <th className="py-2.5 px-4 font-bold text-right whitespace-nowrap w-32">
                  Preview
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
                    <td className="px-4 py-2 align-middle text-right whitespace-nowrap">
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
                            listColumnMappings,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                      >
                        <Eye className="h-3 w-3" aria-hidden="true" />
                        <span>Preview</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-200 bg-slate-50/90 text-xs font-bold text-slate-900">
                <td className="border-r border-slate-200 py-2.5 px-4 font-mono">Grand Total</td>
                <td className="border-r border-slate-200 py-2.5 px-4 text-right font-mono tabular-nums">
                  {totals.afterExclude.toLocaleString()}
                </td>
                <td className="border-r border-slate-200 py-2.5 px-4 text-right font-mono tabular-nums">
                  {totals.leadLimit.toLocaleString()}
                </td>
                <td className="border-r border-slate-200 py-2.5 px-4 text-right font-mono text-blue-700 tabular-nums">
                  {totals.selected.toLocaleString()}
                </td>
                <td className="py-2.5 px-4" />
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <LeadDatasetPreviewModal
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
      />
    </div>
  );
});
