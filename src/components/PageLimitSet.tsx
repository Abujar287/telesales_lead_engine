import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Eye, Lock } from 'lucide-react';
import {
  computeEffectiveSelectedLeadMap,
  getClmMappingSummaries,
  type DatasetPreviewTarget,
} from '../lib/clientProcessor';
import type {
  CallDetailsFilterConfig,
  ClmMappingId,
  CustomPathDefinition,
  LeadDndMappingMap,
  ListColumnMappingMap,
  SelectedLeadCountMap,
} from '../types';
import { LeadDatasetPreviewModal } from './LeadDatasetPreviewModal';

interface PageLimitSetProps {
  dataVersion: number;
  isProcessing: boolean;
  isActivePage?: boolean;
  filters: CallDetailsFilterConfig;
  dndMappings: Partial<LeadDndMappingMap>;
  customPaths?: CustomPathDefinition[];
  selectedLeadCounts: SelectedLeadCountMap;
  listColumnMappings?: ListColumnMappingMap;
  onChangeSelectedLeadCount: (clmId: ClmMappingId, count: number) => void;
  onBulkChangeSelectedLeadCounts?: (nextCounts: SelectedLeadCountMap) => void;
}

export const PageLimitSet = memo(function PageLimitSet({
  dataVersion,
  isProcessing,
  isActivePage = true,
  filters,
  dndMappings,
  customPaths = [],
  selectedLeadCounts,
  listColumnMappings,
  onChangeSelectedLeadCount,
}: PageLimitSetProps) {
  const [previewTarget, setPreviewTarget] = useState<DatasetPreviewTarget | null>(null);
  const [recentlySavedId, setRecentlySavedId] = useState<string | null>(null);
  const savedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
      }
    };
  }, []);

  const clmCacheRef = useRef<{
    deps: [number, Partial<LeadDndMappingMap>, CallDetailsFilterConfig, CustomPathDefinition[]];
    value: ReturnType<typeof getClmMappingSummaries>;
  } | null>(null);

  // Compute all CLM mapping summaries (after_exclude rowCount per sub_lead_mapping)
  const clmRows = useMemo(() => {
    const cached = clmCacheRef.current;
    if (
      cached &&
      Object.is(cached.deps[0], dataVersion) &&
      Object.is(cached.deps[1], dndMappings) &&
      Object.is(cached.deps[2], filters) &&
      Object.is(cached.deps[3], customPaths)
    ) {
      return cached.value;
    }
    if (!isActivePage && cached) {
      return cached.value;
    }
    const nextVal = getClmMappingSummaries(dndMappings, filters, customPaths);
    clmCacheRef.current = {
      deps: [dataVersion, dndMappings, filters, customPaths],
      value: nextVal,
    };
    return nextVal;
  }, [dataVersion, dndMappings, filters, customPaths, isActivePage]);

  const effectiveSelectedMap = useMemo(
    () => computeEffectiveSelectedLeadMap(clmRows, selectedLeadCounts),
    [clmRows, selectedLeadCounts]
  );

  // Compute grouped hierarchy:
  // 1. List Name level (listSpan, listLimitTotal, listGrandTotal)
  // 2. main_lead_mapping level (mainSpan, mainLimitSubTotal, mainSelectedSubTotal)
  // 3. Row level (item, limit, selectedLead)
  const groupedRows = useMemo(() => {
    return clmRows.map((item, idx) => {
      const prev = idx > 0 ? clmRows[idx - 1] : null;
      const next = idx < clmRows.length - 1 ? clmRows[idx + 1] : null;

      const limit = selectedLeadCounts[item.id] ?? 0;
      const selectedLead = effectiveSelectedMap.get(item.id) ?? 0;

      // Group 1: listName grouping (spans listSpan rows)
      const isListStart = !prev || prev.listName !== item.listName;
      const isListEnd = !next || next.listName !== item.listName;
      let listSpan = 0;
      let listAfterExcludeTotal = 0;
      let listLimitTotal = 0;
      let listGrandTotal = 0;

      if (isListStart) {
        let j = idx;
        while (j < clmRows.length && clmRows[j].listName === item.listName) {
          const rowItem = clmRows[j];
          const rowLimit = selectedLeadCounts[rowItem.id] ?? 0;
          listSpan++;
          listAfterExcludeTotal += rowItem.rowCount;
          listLimitTotal += rowLimit;
          listGrandTotal += effectiveSelectedMap.get(rowItem.id) ?? 0;
          j++;
        }
      }

      // Group 2: main_lead_mapping grouping (spans mainSpan rows)
      const isMainStart =
        !prev ||
        prev.listName !== item.listName ||
        prev.mainLeadMapping !== item.mainLeadMapping;
      const isMainEnd =
        !next ||
        next.listName !== item.listName ||
        next.mainLeadMapping !== item.mainLeadMapping;
      let mainSpan = 0;
      let mainLimitSubTotal = 0;
      let mainSelectedSubTotal = 0;
      let mainGroupEndsAtListEnd = false;

      if (isMainStart) {
        let j = idx;
        while (
          j < clmRows.length &&
          clmRows[j].listName === item.listName &&
          clmRows[j].mainLeadMapping === item.mainLeadMapping
        ) {
          const rowItem = clmRows[j];
          const rowLimit = selectedLeadCounts[rowItem.id] ?? 0;
          mainSpan++;
          mainLimitSubTotal += rowLimit;
          mainSelectedSubTotal += effectiveSelectedMap.get(rowItem.id) ?? 0;
          j++;
        }
        mainGroupEndsAtListEnd =
          j >= clmRows.length || clmRows[j].listName !== item.listName;
      }

      return {
        item,
        limit,
        selectedLead,
        isListStart,
        isListEnd,
        listSpan,
        listAfterExcludeTotal,
        listLimitTotal,
        listGrandTotal,
        isMainStart,
        isMainEnd,
        mainSpan,
        mainLimitSubTotal,
        mainSelectedSubTotal,
        mainGroupEndsAtListEnd,
      };
    });
  }, [clmRows, selectedLeadCounts, effectiveSelectedMap]);

  // Overall totals
  const overallTotals = useMemo(() => {
    let afterExclude = 0;
    let limitTotal = 0;
    let grandTotal = 0;

    for (const r of clmRows) {
      const lim = selectedLeadCounts[r.id] ?? 0;
      afterExclude += r.rowCount;
      limitTotal += lim;
      grandTotal += effectiveSelectedMap.get(r.id) ?? 0;
    }

    return {
      totalSegments: clmRows.length,
      afterExclude,
      limitTotal,
      grandTotal,
    };
  }, [clmRows, selectedLeadCounts, effectiveSelectedMap]);

  const handleInputChange = (clmId: ClmMappingId, rawValue: string) => {
    const cleaned = rawValue.replace(/[^0-9]/g, '');
    const num = cleaned === '' ? 0 : parseInt(cleaned, 10);
    onChangeSelectedLeadCount(clmId, num);
    setRecentlySavedId(clmId);
    if (savedTimerRef.current !== null) {
      window.clearTimeout(savedTimerRef.current);
    }
    savedTimerRef.current = window.setTimeout(() => {
      savedTimerRef.current = null;
      setRecentlySavedId((prev) => (prev === clmId ? null : prev));
    }, 1200);
  };

  return (
    <div className="space-y-4">
      {/* Top Controls Header */}
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        {/* Metric summary bar */}
        <div className="flex flex-wrap items-center gap-4 border-b border-slate-200 bg-white px-5 py-2.5 text-xs text-slate-600 font-mono text-[11px] tabular-nums">
          <span>
            Segments:{' '}
            <strong className="font-semibold text-slate-900">
              {overallTotals.totalSegments}
            </strong>
          </span>
          <span className="text-slate-300">·</span>
          <span>
            Total Available (after_exclude):{' '}
            <strong className="font-semibold text-slate-900">
              {overallTotals.afterExclude.toLocaleString()}
            </strong>
          </span>
          <span className="text-slate-300">·</span>
          <span>
            Total Configured Limit:{' '}
            <strong className="font-semibold text-blue-700">
              {overallTotals.limitTotal.toLocaleString()}
            </strong>
          </span>
          <span className="text-slate-300">·</span>
          <span>
            Total Selected Leads:{' '}
            <strong className="font-semibold text-emerald-700">
              {overallTotals.grandTotal.toLocaleString()}
            </strong>
          </span>
        </div>

        {/* Main Table: Exact 11 Columns requested */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-300 bg-slate-50/70 text-[11px] text-slate-700">
                <th className="border-r border-slate-200 py-2.5 pl-5 pr-3 font-semibold whitespace-nowrap">
                  List Name
                </th>
                <th className="border-r border-slate-200 py-2.5 px-3 font-semibold whitespace-nowrap">
                  main_lead_mapping
                </th>
                <th className="border-r border-slate-200 py-2.5 px-3 font-semibold whitespace-nowrap">
                  sub_lead_mapping
                </th>
                <th className="border-r border-slate-200 py-2.5 px-3 font-semibold whitespace-nowrap">
                  File Source
                </th>
                <th className="border-r border-slate-200 py-2.5 px-3 font-semibold text-center whitespace-nowrap w-28">
                  after_exclude
                </th>
                <th className="border-r border-slate-200 py-2.5 px-3 font-semibold text-center whitespace-nowrap w-36">
                  lead_limit
                </th>
                <th className="border-r border-slate-200 py-2.5 px-3 font-semibold text-center whitespace-nowrap w-32">
                  sub_total_limit
                </th>
                <th className="border-r border-slate-200 py-2.5 px-3 font-semibold text-center whitespace-nowrap w-36">
                  lead_limit_total
                </th>
                <th className="border-r border-slate-200 py-2.5 px-3 font-semibold text-center whitespace-nowrap w-32">
                  selected_lead
                </th>
                <th className="border-r border-slate-200 py-2.5 px-3 font-semibold text-center whitespace-nowrap w-36">
                  sub_total_selected
                </th>
                <th className="py-2.5 pl-3 pr-5 font-semibold text-center whitespace-nowrap w-36">
                  Grand Total
                </th>
              </tr>
            </thead>
            <tbody>
              {groupedRows.map(
                ({
                  item,
                  limit,
                  selectedLead,
                  isListStart,
                  isListEnd,
                  listSpan,
                  listLimitTotal,
                  listGrandTotal,
                  isMainStart,
                  mainSpan,
                  mainLimitSubTotal,
                  mainSelectedSubTotal,
                  mainGroupEndsAtListEnd,
                }) => {
                  const rowBorderClass = isListEnd
                    ? 'border-b border-slate-300'
                    : 'border-b border-slate-100';
                  const isRecentlySaved = recentlySavedId === item.id;
                  const locked = isProcessing || item.rowCount === 0;

                  return (
                    <tr key={item.id} className={`${rowBorderClass} hover:bg-slate-50/60`}>
                      {/* 1. List Name (rowSpan = listSpan) */}
                      {isListStart && (
                        <td
                          rowSpan={listSpan}
                          className="border-r border-b border-slate-300 bg-slate-50/30 py-2.5 pl-5 pr-3 align-middle whitespace-nowrap"
                        >
                          <code className="font-mono text-xs font-semibold text-slate-900">
                            {item.listName}
                          </code>
                          {item.listName === 'retention_lead' && (
                            <div className="mt-1 font-mono text-[10px] text-slate-500">
                              Max 5,000 · 22_to_27 ≤ 3,550
                            </div>
                          )}
                        </td>
                      )}

                      {/* 2. main_lead_mapping (rowSpan = mainSpan) */}
                      {isMainStart && (
                        <td
                          rowSpan={mainSpan}
                          className={`border-r border-b ${
                            mainGroupEndsAtListEnd
                              ? 'border-b-slate-300 border-r-slate-200'
                              : 'border-slate-200'
                          } bg-slate-50/20 py-2.5 px-3 align-middle whitespace-nowrap`}
                        >
                          <code className="font-mono text-xs font-semibold text-slate-800">
                            {item.mainLeadMapping}
                          </code>
                        </td>
                      )}

                      {/* 3. sub_lead_mapping */}
                      <td
                        className="border-r border-slate-200 py-2 px-3 align-middle whitespace-nowrap"
                        title={item.ruleNote}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <code className="font-mono text-xs font-semibold text-blue-700">
                            {item.id}
                          </code>
                          <button
                            type="button"
                            disabled={locked}
                            title={
                              isProcessing
                                ? 'Preview locked during processing'
                                : item.rowCount === 0
                                ? 'No rows loaded'
                                : `Preview ${item.id}`
                            }
                            onClick={() =>
                              setPreviewTarget({
                                kind: 'clm_mapping',
                                clmId: item.id,
                                listName: item.listName,
                                title: item.id,
                                subtitle: `${item.listName} · ${item.mainLeadMapping} · ${item.sourceLabel}`,
                                dndIds: dndMappings[item.listName] ?? [],
                                filters,
                                columnMapping: listColumnMappings?.[item.listName],
                                applyStandardColumns: true,
                              })
                            }
                            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"
                          >
                            {isProcessing ? (
                              <Lock className="h-3 w-3" />
                            ) : (
                              <Eye className="h-3 w-3" />
                            )}
                          </button>
                        </div>
                      </td>

                      {/* 4. File Source */}
                      <td
                        className="border-r border-slate-200 py-2 px-3 align-middle whitespace-nowrap text-slate-600 font-mono text-[11px]"
                        title={item.sourceLabel}
                      >
                        {item.sourceLabel}
                      </td>

                      {/* 5. after_exclude */}
                      <td className="border-r border-slate-200 py-2 px-3 align-middle text-center font-mono text-xs font-medium text-slate-900 tabular-nums whitespace-nowrap">
                        {item.rowCount.toLocaleString()}
                      </td>

                      {/* 6. lead_limit (interactive input) */}
                      <td className="border-r border-slate-200 py-1.5 px-3 align-middle text-center whitespace-nowrap">
                        <div className="relative inline-flex items-center justify-center">
                          <input
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            value={limit === 0 ? '0' : String(limit)}
                            onChange={(e) => handleInputChange(item.id, e.target.value)}
                            onFocus={(e) => {
                              if (e.target.value === '0') {
                                e.target.select();
                              }
                            }}
                            className={`w-28 rounded border px-2 py-1 text-center font-mono text-xs font-semibold transition-all focus:outline-hidden ${
                              isRecentlySaved
                                ? 'border-emerald-500 bg-emerald-50/30 text-emerald-900 ring-1 ring-emerald-500'
                                : limit > 0
                                ? 'border-blue-400 bg-blue-50/20 text-blue-900 focus:border-blue-600 focus:ring-1 focus:ring-blue-600'
                                : 'border-slate-300 bg-white text-slate-700 focus:border-blue-500 focus:ring-1 focus:ring-blue-500'
                            }`}
                            placeholder="0"
                          />
                          {isRecentlySaved && (
                            <Check className="absolute -left-5 h-3.5 w-3.5 text-emerald-600" />
                          )}
                        </div>
                      </td>

                      {/* 7. sub_total_limit (rowSpan = mainSpan) */}
                      {isMainStart && (
                        <td
                          rowSpan={mainSpan}
                          className={`border-r border-b ${
                            mainGroupEndsAtListEnd
                              ? 'border-b-slate-300 border-r-slate-200'
                              : 'border-slate-200'
                          } bg-slate-50/40 py-2.5 px-3 align-middle text-center font-mono text-xs font-bold text-slate-900 tabular-nums whitespace-nowrap`}
                        >
                          {mainLimitSubTotal.toLocaleString()}
                        </td>
                      )}

                      {/* 8. lead_limit_total (rowSpan = listSpan) */}
                      {isListStart && (
                        <td
                          rowSpan={listSpan}
                          className="border-r border-b border-slate-300 bg-blue-50/30 py-2.5 px-3 align-middle text-center font-mono text-xs font-bold text-blue-700 tabular-nums whitespace-nowrap"
                        >
                          {listLimitTotal.toLocaleString()}
                        </td>
                      )}

                      {/* 9. selected_lead */}
                      <td className="border-r border-slate-200 py-2 px-3 align-middle text-center font-mono text-xs font-medium text-slate-900 tabular-nums whitespace-nowrap">
                        {selectedLead.toLocaleString()}
                      </td>

                      {/* 10. sub_total_selected (rowSpan = mainSpan) */}
                      {isMainStart && (
                        <td
                          rowSpan={mainSpan}
                          className={`border-r border-b ${
                            mainGroupEndsAtListEnd
                              ? 'border-b-slate-300 border-r-slate-200'
                              : 'border-slate-200'
                          } bg-slate-50/40 py-2.5 px-3 align-middle text-center font-mono text-xs font-bold text-slate-900 tabular-nums whitespace-nowrap`}
                        >
                          {mainSelectedSubTotal.toLocaleString()}
                        </td>
                      )}

                      {/* 11. Grand Total (rowSpan = listSpan) */}
                      {isListStart && (
                        <td
                          rowSpan={listSpan}
                          className="border-b border-slate-300 bg-emerald-50/30 py-2.5 pl-3 pr-5 align-middle text-center font-mono text-xs font-bold text-emerald-800 tabular-nums whitespace-nowrap"
                        >
                          {listGrandTotal.toLocaleString()}
                        </td>
                      )}
                    </tr>
                  );
                }
              )}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-300 bg-slate-100/80 font-mono text-xs font-bold text-slate-900">
                <td className="border-r border-slate-200 py-3 pl-5 pr-3 text-left">
                  Grand Total (All Lists)
                </td>
                <td className="border-r border-slate-200 py-3 px-3 text-slate-400 font-normal">
                  —
                </td>
                <td className="border-r border-slate-200 py-3 px-3 text-slate-500 font-normal">
                  {overallTotals.totalSegments} segments
                </td>
                <td className="border-r border-slate-200 py-3 px-3 text-slate-400 font-normal">
                  —
                </td>
                <td className="border-r border-slate-200 py-3 px-3 text-center tabular-nums">
                  {overallTotals.afterExclude.toLocaleString()}
                </td>
                <td className="border-r border-slate-200 py-3 px-3 text-center text-blue-700 tabular-nums">
                  {overallTotals.limitTotal.toLocaleString()}
                </td>
                <td className="border-r border-slate-200 py-3 px-3 text-center text-blue-700 tabular-nums">
                  {overallTotals.limitTotal.toLocaleString()}
                </td>
                <td className="border-r border-slate-200 py-3 px-3 text-center text-blue-800 tabular-nums bg-blue-50/50">
                  {overallTotals.limitTotal.toLocaleString()}
                </td>
                <td className="border-r border-slate-200 py-3 px-3 text-center text-emerald-700 tabular-nums">
                  {overallTotals.grandTotal.toLocaleString()}
                </td>
                <td className="border-r border-slate-200 py-3 px-3 text-center text-emerald-700 tabular-nums">
                  {overallTotals.grandTotal.toLocaleString()}
                </td>
                <td className="py-3 pl-3 pr-5 text-center text-emerald-800 tabular-nums bg-emerald-50/50">
                  {overallTotals.grandTotal.toLocaleString()}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {/* Dataset Preview Modal */}
      <LeadDatasetPreviewModal
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
      />
    </div>
  );
});
