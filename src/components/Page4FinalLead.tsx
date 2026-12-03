import { memo, useMemo, useRef, useState } from 'react';
import { Calendar, Check, Eye, FileSpreadsheet, Loader2 } from 'lucide-react';
import { LeadDatasetPreviewModal } from './LeadDatasetPreviewModal';
import {
  exportFinalLeadToXlsx,
  formatTargetDateForFilename,
  getFinalLeadFridaySummary,
  getFinalLeadMainCohortSummary,
  getFinalLeadSummaries,
  type DatasetPreviewTarget,
} from '../lib/clientProcessor';
import type {
  CallDetailsFilterConfig,
  CustomPathDefinition,
  FinalLeadColumnRule,
  LeadDndMappingMap,
  ListColumnMappingMap,
  ReadyLeadListId,
  SelectedLeadCountMap,
} from '../types';

interface Page4FinalLeadProps {
  dataVersion: number;
  isProcessing: boolean;
  isActivePage?: boolean;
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
  isActivePage = true,
  filters,
  dndMappings,
  customPaths = [],
  selectedLeadCounts,
  finalLeadColumns,
  listColumnMappings,
}: Page4FinalLeadProps) {
  const [previewTarget, setPreviewTarget] = useState<DatasetPreviewTarget | null>(null);
  const [targetDateIso, setTargetDateIso] = useState<string>(getDefaultTargetDateIso);
  const [isFridayMode, setIsFridayMode] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const excludedLists = useMemo<ReadyLeadListId[] | undefined>(
    () => (isFridayMode ? ['retention_lead'] : undefined),
    [isFridayMode]
  );

  const formattedTargetDate = useMemo(
    () => formatTargetDateForFilename(targetDateIso),
    [targetDateIso]
  );

  const summariesCacheRef = useRef<{
    deps: unknown[];
    value: ReturnType<typeof getFinalLeadSummaries>;
  } | null>(null);

  const summaries = useMemo(() => {
    const deps = [
      dataVersion,
      dndMappings,
      filters,
      selectedLeadCounts,
      finalLeadColumns,
      customPaths,
      excludedLists,
    ];
    const cached = summariesCacheRef.current;
    if (cached && cached.deps.every((d, i) => Object.is(d, deps[i]))) {
      return cached.value;
    }
    if (!isActivePage && cached) {
      return cached.value;
    }
    const nextVal = getFinalLeadSummaries(
      dndMappings,
      filters,
      selectedLeadCounts,
      finalLeadColumns,
      customPaths,
      excludedLists
    );
    summariesCacheRef.current = { deps, value: nextVal };
    return nextVal;
  }, [
    dataVersion,
    dndMappings,
    filters,
    selectedLeadCounts,
    finalLeadColumns,
    customPaths,
    excludedLists,
    isActivePage,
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

  const mainSummaryCacheRef = useRef<{
    deps: unknown[];
    value: ReturnType<typeof getFinalLeadMainCohortSummary> | null;
  } | null>(null);

  const summaryPreview = useMemo(() => {
    if (isFridayMode) return null;
    const deps = [
      dataVersion,
      dndMappings,
      filters,
      selectedLeadCounts,
      finalLeadColumns,
      listColumnMappings,
      customPaths,
      excludedLists,
    ];
    const cached = mainSummaryCacheRef.current;
    if (cached && cached.deps.every((d, i) => Object.is(d, deps[i]))) {
      return cached.value;
    }
    if (!isActivePage && cached) {
      return cached.value;
    }
    const nextVal = getFinalLeadMainCohortSummary(
      dndMappings,
      filters,
      selectedLeadCounts,
      finalLeadColumns,
      listColumnMappings,
      customPaths,
      excludedLists
    );
    mainSummaryCacheRef.current = { deps, value: nextVal };
    return nextVal;
  }, [
    dataVersion,
    isFridayMode,
    dndMappings,
    filters,
    selectedLeadCounts,
    finalLeadColumns,
    listColumnMappings,
    customPaths,
    excludedLists,
    isActivePage,
  ]);

  const fridaySummaryCacheRef = useRef<{
    deps: unknown[];
    value: ReturnType<typeof getFinalLeadFridaySummary> | null;
  } | null>(null);

  const fridaySummaryPreview = useMemo(() => {
    if (!isFridayMode) return null;
    const deps = [
      dataVersion,
      dndMappings,
      filters,
      selectedLeadCounts,
      finalLeadColumns,
      listColumnMappings,
      customPaths,
      excludedLists,
    ];
    const cached = fridaySummaryCacheRef.current;
    if (cached && cached.deps.every((d, i) => Object.is(d, deps[i]))) {
      return cached.value;
    }
    if (!isActivePage && cached) {
      return cached.value;
    }
    const nextVal = getFinalLeadFridaySummary(
      dndMappings,
      filters,
      selectedLeadCounts,
      finalLeadColumns,
      listColumnMappings,
      customPaths,
      excludedLists
    );
    fridaySummaryCacheRef.current = { deps, value: nextVal };
    return nextVal;
  }, [
    dataVersion,
    isFridayMode,
    dndMappings,
    filters,
    selectedLeadCounts,
    finalLeadColumns,
    listColumnMappings,
    customPaths,
    excludedLists,
    isActivePage,
  ]);

  return (
    <div className="space-y-5">
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-end gap-2 border-b border-slate-200 bg-slate-50/80 px-5 py-3">
          <button
            type="button"
            aria-pressed={isFridayMode}
            onClick={() => setIsFridayMode((prev) => !prev)}
            title="Friday mode excludes retention_lead from Final Lead & export"
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
              isFridayMode
                ? 'border-blue-600 bg-blue-600 text-white shadow-xs hover:bg-blue-700'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {isFridayMode && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
            <span>Friday</span>
          </button>

          <button
            type="button"
            disabled={isProcessing || totals.selected === 0}
            onClick={() =>
              setPreviewTarget({
                kind: 'final_lead',
                listName: 'all',
                title: isFridayMode ? 'Final Lead — Friday (Without retention_lead)' : 'Final Lead — All Combined',
                subtitle: `${totals.selected.toLocaleString()} rows across ${totals.activeListCount} lists`,
                dndMappings,
                filters,
                selectedLeadCounts,
                columnRules: finalLeadColumns,
                listColumnMappings,
                excludedLists,
              })
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45"
          >
            <Eye className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
            <span>Preview All</span>
          </button>

          <div className="group relative inline-flex items-center">
            <div
              aria-hidden="true"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 group-hover:bg-slate-50"
            >
              <Calendar className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
              <span>Target date</span>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-800">
                {formattedTargetDate}
              </span>
            </div>
            <input
              type="date"
              aria-label="Target date"
              value={targetDateIso}
              onChange={(e) => {
                if (e.target.value) {
                  setTargetDateIso(e.target.value);
                }
              }}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0 [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:inset-0 [&::-webkit-calendar-picker-indicator]:h-full [&::-webkit-calendar-picker-indicator]:w-full [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-0"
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
                  customPaths,
                  excludedLists
                );
              } catch (err) {
                console.error('Export failed:', err);
                setExportError(err instanceof Error ? err.message : 'Export failed');
              } finally {
                setIsExporting(false);
              }
            }}
            className={`inline-flex items-center justify-center gap-1.5 min-w-[106px] rounded-lg px-3 py-1.5 text-xs font-semibold text-white transition-colors ${
              isExporting
                ? 'bg-emerald-700 ring-2 ring-emerald-300 cursor-wait'
                : 'bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45'
            }`}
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
                            excludedLists,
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

      {/* Main Cohort Summary Preview (matches Export Summary tab) */}
      {isFridayMode && fridaySummaryPreview ? (
        <section className="overflow-hidden rounded-lg border border-slate-200 bg-white p-5">
          <div className="overflow-x-auto">
            <table className="w-auto min-w-[480px] border-collapse text-xs text-slate-900">
              <thead>
                <tr>
                  <th
                    colSpan={3}
                    className="border border-slate-900 bg-white px-3 py-1.5 text-center text-sm font-bold text-[#26105B]"
                  >
                    Report Date: {formattedTargetDate}
                  </th>
                </tr>
                <tr className="bg-[#DCE6F1] text-slate-950 font-bold">
                  <th className="border border-slate-900 px-3 py-1.5 text-left whitespace-nowrap">
                    CLM_Mapping
                  </th>
                  <th className="border border-slate-900 px-3 py-1.5 text-center whitespace-nowrap w-28">
                    Lead Count
                  </th>
                  <th className="border border-slate-900 px-3 py-1.5 text-center whitespace-nowrap w-24">
                    Ratio
                  </th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {fridaySummaryPreview.rows.map((r) => (
                  <tr key={r.clmMapping} className="hover:bg-slate-50/70">
                    <td className="border border-slate-900 px-3 py-1.5 text-left font-mono">
                      {r.clmMapping}
                    </td>
                    <td className="border border-slate-900 px-3 py-1.5 text-center">
                      {r.leadCount}
                    </td>
                    <td className="border border-slate-900 px-3 py-1.5 text-center">
                      {(r.ratio * 100).toFixed(2)}%
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="tabular-nums">
                <tr className="bg-[#DCE6F1] font-bold text-slate-950">
                  <td className="border border-slate-900 px-3 py-1.5 text-left">Grand Total</td>
                  <td className="border border-slate-900 px-3 py-1.5 text-center">
                    {fridaySummaryPreview.grandTotal}
                  </td>
                  <td className="border border-slate-900 px-3 py-1.5 text-center"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      ) : summaryPreview ? (
        <section className="overflow-hidden rounded-lg border border-slate-200 bg-white p-5 space-y-5">
          <div className="text-center text-sm font-bold text-[#26105B]">
            Report Date: {formattedTargetDate}
          </div>

          {/* Table 1: Last_Served_Year Summary */}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs text-slate-900">
              <thead>
                <tr className="bg-[#26105B] text-white font-semibold">
                  <th className="border border-slate-900 px-3 py-1.5 text-left whitespace-nowrap">
                    Last_Served_Year
                  </th>
                  <th className="border border-slate-900 px-3 py-1.5 text-left whitespace-nowrap">
                    Cohort
                  </th>
                  <th className="border border-slate-900 px-3 py-1.5 text-left whitespace-nowrap">
                    Ratio
                  </th>
                  <th className="border border-slate-900 px-3 py-1.5 text-left whitespace-nowrap">
                    Subtotal
                  </th>
                  <th className="border border-slate-900 px-3 py-1.5 text-left whitespace-nowrap">
                    Female
                  </th>
                  <th className="border border-slate-900 px-3 py-1.5 text-left whitespace-nowrap">
                    Second_Main_SBU
                  </th>
                  <th className="border border-slate-900 px-3 py-1.5 text-left whitespace-nowrap">
                    Third_Main_SBU
                  </th>
                  <th className="border border-slate-900 px-3 py-1.5 text-left whitespace-nowrap">
                    Fourth_Main_SBU
                  </th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {summaryPreview.group1Years.map((m, idx) => (
                  <tr key={m.year} className="hover:bg-slate-50/70">
                    <td className="border border-slate-900 px-3 py-1.5 text-center">{m.year}</td>
                    <td className="border border-slate-900 px-3 py-1.5 text-center">
                      {m.cohort.toLocaleString()}
                    </td>
                    <td className="border border-slate-900 px-3 py-1.5 text-center">
                      {Math.round(m.ratio * 100)}%
                    </td>
                    {idx === 0 && (
                      <td
                        rowSpan={summaryPreview.group1Years.length}
                        className="border border-slate-900 px-3 py-1.5 text-center font-bold align-middle whitespace-pre-line"
                      >
                        {`${summaryPreview.group1Sum.toLocaleString()}\n(${summaryPreview.group1Ratio}%)`}
                      </td>
                    )}
                    <td className="border border-slate-900 px-3 py-1.5 text-center">
                      {m.female.toLocaleString()}
                    </td>
                    <td className="border border-slate-900 px-3 py-1.5 text-center">
                      {m.secondSbu.toLocaleString()}
                    </td>
                    <td className="border border-slate-900 px-3 py-1.5 text-center">
                      {m.thirdSbu.toLocaleString()}
                    </td>
                    <td className="border border-slate-900 px-3 py-1.5 text-center">
                      {m.fourthSbu.toLocaleString()}
                    </td>
                  </tr>
                ))}
                {summaryPreview.group2Years.map((m, idx) => (
                  <tr key={m.year} className="hover:bg-slate-50/70">
                    <td className="border border-slate-900 px-3 py-1.5 text-center">{m.year}</td>
                    <td className="border border-slate-900 px-3 py-1.5 text-center">
                      {m.cohort.toLocaleString()}
                    </td>
                    <td className="border border-slate-900 px-3 py-1.5 text-center">
                      {Math.round(m.ratio * 100)}%
                    </td>
                    {idx === 0 && (
                      <td
                        rowSpan={summaryPreview.group2Years.length}
                        className="border border-slate-900 px-3 py-1.5 text-center font-bold align-middle whitespace-pre-line"
                      >
                        {`${summaryPreview.group2Sum.toLocaleString()}\n(${summaryPreview.group2Ratio}%)`}
                      </td>
                    )}
                    <td className="border border-slate-900 px-3 py-1.5 text-center">
                      {m.female.toLocaleString()}
                    </td>
                    <td className="border border-slate-900 px-3 py-1.5 text-center">
                      {m.secondSbu.toLocaleString()}
                    </td>
                    <td className="border border-slate-900 px-3 py-1.5 text-center">
                      {m.thirdSbu.toLocaleString()}
                    </td>
                    <td className="border border-slate-900 px-3 py-1.5 text-center">
                      {m.fourthSbu.toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="tabular-nums">
                <tr className="bg-[#D9E1F2] font-bold text-slate-950">
                  <td className="border border-slate-900 px-3 py-1.5 text-center">Total</td>
                  <td className="border border-slate-900 px-3 py-1.5 text-center">
                    {summaryPreview.grandTotal.toLocaleString()}
                  </td>
                  <td className="border border-slate-900 px-3 py-1.5 text-center">
                    {summaryPreview.grandTotal > 0 ? '100%' : '0%'}
                  </td>
                  <td className="border border-slate-900 px-3 py-1.5 text-center"></td>
                  <td className="border border-slate-900 px-3 py-1.5 text-center">
                    {summaryPreview.totalFemale.toLocaleString()}
                  </td>
                  <td className="border border-slate-900 px-3 py-1.5 text-center">
                    {summaryPreview.totalSecondSbu.toLocaleString()}
                  </td>
                  <td className="border border-slate-900 px-3 py-1.5 text-center">
                    {summaryPreview.totalThirdSbu.toLocaleString()}
                  </td>
                  <td className="border border-slate-900 px-3 py-1.5 text-center">
                    {summaryPreview.totalFourthSbu.toLocaleString()}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Table 2: CLM_Mapping Summary */}
          <div className="overflow-x-auto">
            <table className="w-auto min-w-[640px] border-collapse text-xs text-slate-900">
              <thead>
                <tr className="bg-[#C4D79B] text-slate-950 font-bold">
                  <th className="border border-slate-900 px-3 py-1.5 text-left whitespace-nowrap">
                    CLM_Mapping
                  </th>
                  <th className="border border-slate-900 px-3 py-1.5 text-left whitespace-nowrap w-28">
                    2017 - 2021
                  </th>
                  <th className="border border-slate-900 px-3 py-1.5 text-left whitespace-nowrap w-28">
                    2022 - 2026
                  </th>
                  <th className="border border-slate-900 px-3 py-1.5 text-left whitespace-nowrap w-28">
                    Subtotal
                  </th>
                  <th className="border border-slate-900 px-3 py-1.5 text-left whitespace-nowrap w-28">
                    Total
                  </th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {summaryPreview.clmGroup1Rows.map((r, idx) => (
                  <tr key={r.clmMapping} className="hover:bg-slate-50/70">
                    <td className="border border-slate-900 px-3 py-1.5 text-left font-mono">
                      {r.clmMapping}
                    </td>
                    <td className="border border-slate-900 px-3 py-1.5 text-center">
                      {r.count17_21.toLocaleString()}
                    </td>
                    <td className="border border-slate-900 px-3 py-1.5 text-center">
                      {r.count22_26.toLocaleString()}
                    </td>
                    {idx === 0 && (
                      <td
                        rowSpan={summaryPreview.clmGroup1Rows.length}
                        className="border border-slate-900 px-3 py-1.5 text-center font-bold align-middle whitespace-pre-line"
                      >
                        {`${summaryPreview.clmGroup1Sum.toLocaleString()}\n(${summaryPreview.clmGroup1Ratio}%)`}
                      </td>
                    )}
                    <td className="border border-slate-900 px-3 py-1.5 text-center">
                      {r.total.toLocaleString()}
                    </td>
                  </tr>
                ))}
                {summaryPreview.clmGroup2Rows.map((r, idx) => (
                  <tr key={r.clmMapping} className="hover:bg-slate-50/70">
                    <td className="border border-slate-900 px-3 py-1.5 text-left font-mono">
                      {r.clmMapping}
                    </td>
                    <td className="border border-slate-900 px-3 py-1.5 text-center">
                      {r.count17_21.toLocaleString()}
                    </td>
                    <td className="border border-slate-900 px-3 py-1.5 text-center">
                      {r.count22_26.toLocaleString()}
                    </td>
                    {idx === 0 && (
                      <td
                        rowSpan={summaryPreview.clmGroup2Rows.length}
                        className="border border-slate-900 px-3 py-1.5 text-center font-bold align-middle whitespace-pre-line"
                      >
                        {`${summaryPreview.clmGroup2Sum.toLocaleString()}\n(${summaryPreview.clmGroup2Ratio}%)`}
                      </td>
                    )}
                    <td className="border border-slate-900 px-3 py-1.5 text-center">
                      {r.total.toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="tabular-nums">
                <tr className="bg-[#D9E1F2] font-bold text-slate-950">
                  <td className="border border-slate-900 px-3 py-1.5 text-center">Total</td>
                  <td className="border border-slate-900 px-3 py-1.5 text-center">
                    {summaryPreview.clmTotal17_21.toLocaleString()}
                  </td>
                  <td className="border border-slate-900 px-3 py-1.5 text-center">
                    {summaryPreview.clmTotal22_26.toLocaleString()}
                  </td>
                  <td className="border border-slate-900 px-3 py-1.5 text-center"></td>
                  <td className="border border-slate-900 px-3 py-1.5 text-center">
                    {summaryPreview.clmGrandTotal.toLocaleString()}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      ) : null}

      <LeadDatasetPreviewModal
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
      />
    </div>
  );
});
