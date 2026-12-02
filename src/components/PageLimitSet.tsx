import { memo, useMemo, useState } from 'react';
import {
  Check,
  Eye,
  Lock,
  Maximize2,
  RotateCcw,
  Search,
  Sparkles,
} from 'lucide-react';
import {
  getClmMappingSummaries,
  type DatasetPreviewTarget,
} from '../lib/clientProcessor';
import type {
  CallDetailsFilterConfig,
  ClmMappingId,
  CustomPathDefinition,
  LeadDndMappingMap,
  SelectedLeadCountMap,
} from '../types';
import { LeadDatasetPreviewModal } from './LeadDatasetPreviewModal';

interface PageLimitSetProps {
  dataVersion: number;
  isProcessing: boolean;
  filters: CallDetailsFilterConfig;
  dndMappings: Partial<LeadDndMappingMap>;
  customPaths?: CustomPathDefinition[];
  selectedLeadCounts: SelectedLeadCountMap;
  onChangeSelectedLeadCount: (clmId: ClmMappingId, count: number) => void;
  onBulkChangeSelectedLeadCounts: (nextCounts: SelectedLeadCountMap) => void;
}

export const PageLimitSet = memo(function PageLimitSet({
  dataVersion,
  isProcessing,
  filters,
  dndMappings,
  customPaths = [],
  selectedLeadCounts,
  onChangeSelectedLeadCount,
  onBulkChangeSelectedLeadCounts,
}: PageLimitSetProps) {
  const [previewTarget, setPreviewTarget] = useState<DatasetPreviewTarget | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [recentlySavedId, setRecentlySavedId] = useState<string | null>(null);

  // Compute all CLM mapping summaries (after_exclude rowCount per sub_lead_mapping)
  const clmRows = useMemo(() => {
    void dataVersion;
    return getClmMappingSummaries(dndMappings, filters, customPaths);
  }, [dataVersion, dndMappings, filters, customPaths]);

  // Filter if user enters search text
  const filteredClmRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return clmRows;
    return clmRows.filter(
      (r) =>
        r.id.toLowerCase().includes(q) ||
        r.listName.toLowerCase().includes(q) ||
        r.mainLeadMapping.toLowerCase().includes(q)
    );
  }, [clmRows, searchQuery]);

  // Compute grouped hierarchy:
  // 1. List Name level (listSpan, listLimitTotal, listGrandTotal)
  // 2. main_lead_mapping level (mainSpan, mainLimitSubTotal, mainSelectedSubTotal)
  // 3. Row level (item, limit, selectedLead)
  const groupedRows = useMemo(() => {
    return filteredClmRows.map((item, idx) => {
      const prev = idx > 0 ? filteredClmRows[idx - 1] : null;
      const next = idx < filteredClmRows.length - 1 ? filteredClmRows[idx + 1] : null;

      const limit = selectedLeadCounts[item.id] ?? 0;
      const selectedLead = item.isLoaded ? Math.min(limit, item.rowCount) : 0;

      // Group 1: listName grouping (spans listSpan rows)
      const isListStart = !prev || prev.listName !== item.listName;
      const isListEnd = !next || next.listName !== item.listName;
      let listSpan = 0;
      let listAfterExcludeTotal = 0;
      let listLimitTotal = 0;
      let listGrandTotal = 0;

      if (isListStart) {
        let j = idx;
        while (j < filteredClmRows.length && filteredClmRows[j].listName === item.listName) {
          const rowItem = filteredClmRows[j];
          const rowLimit = selectedLeadCounts[rowItem.id] ?? 0;
          listSpan++;
          listAfterExcludeTotal += rowItem.rowCount;
          listLimitTotal += rowLimit;
          listGrandTotal += rowItem.isLoaded ? Math.min(rowLimit, rowItem.rowCount) : 0;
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
          j < filteredClmRows.length &&
          filteredClmRows[j].listName === item.listName &&
          filteredClmRows[j].mainLeadMapping === item.mainLeadMapping
        ) {
          const rowItem = filteredClmRows[j];
          const rowLimit = selectedLeadCounts[rowItem.id] ?? 0;
          mainSpan++;
          mainLimitSubTotal += rowLimit;
          mainSelectedSubTotal += rowItem.isLoaded ? Math.min(rowLimit, rowItem.rowCount) : 0;
          j++;
        }
        mainGroupEndsAtListEnd =
          j >= filteredClmRows.length || filteredClmRows[j].listName !== item.listName;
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
  }, [filteredClmRows, selectedLeadCounts]);

  // Overall totals
  const overallTotals = useMemo(() => {
    let afterExclude = 0;
    let limitTotal = 0;
    let grandTotal = 0;

    for (const r of clmRows) {
      const lim = selectedLeadCounts[r.id] ?? 0;
      afterExclude += r.rowCount;
      limitTotal += lim;
      grandTotal += r.isLoaded ? Math.min(lim, r.rowCount) : 0;
    }

    return {
      totalSegments: clmRows.length,
      afterExclude,
      limitTotal,
      grandTotal,
    };
  }, [clmRows, selectedLeadCounts]);

  const handleInputChange = (clmId: ClmMappingId, rawValue: string) => {
    const cleaned = rawValue.replace(/[^0-9]/g, '');
    const num = cleaned === '' ? 0 : parseInt(cleaned, 10);
    onChangeSelectedLeadCount(clmId, num);
    setRecentlySavedId(clmId);
    setTimeout(() => {
      setRecentlySavedId((prev) => (prev === clmId ? null : prev));
    }, 1200);
  };

  const handleSetAllToMax = () => {
    const next: SelectedLeadCountMap = { ...selectedLeadCounts };
    for (const row of clmRows) {
      if (row.rowCount > 0) {
        next[row.id] = row.rowCount;
      }
    }
    onBulkChangeSelectedLeadCounts(next);
  };

  const handleClearAllLimits = () => {
    onBulkChangeSelectedLeadCounts({});
  };

  const handleSetListToMax = (listName: string) => {
    const next: SelectedLeadCountMap = { ...selectedLeadCounts };
    for (const row of clmRows) {
      if (row.listName === listName && row.rowCount > 0) {
        next[row.id] = row.rowCount;
      }
    }
    onBulkChangeSelectedLeadCounts(next);
  };

  return (
    <div className="space-y-4">
      {/* Top Controls Header */}
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-3">
          <div>
            <h2 className="text-xs font-bold text-slate-900 tracking-tight">limit_set</h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Configure lead limits per sub_lead_mapping. Sub-totals and grand totals update dynamically and persist to server &amp; GitHub.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isProcessing}
              onClick={handleSetAllToMax}
              title="Set each segment's limit equal to its after_exclude count"
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:opacity-40"
            >
              <Sparkles className="h-3 w-3 text-amber-500" aria-hidden="true" />
              <span>Set All to Max</span>
            </button>

            <button
              type="button"
              disabled={isProcessing}
              onClick={handleClearAllLimits}
              title="Reset all limits to 0"
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 hover:text-rose-700 disabled:opacity-40"
            >
              <RotateCcw className="h-3 w-3 text-slate-400" aria-hidden="true" />
              <span>Clear All</span>
            </button>

            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3 w-3 text-slate-400" />
              <input
                type="text"
                placeholder="Search mappings..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-44 rounded-md border border-slate-200 bg-white pl-7 pr-2.5 py-1 text-xs text-slate-800 placeholder-slate-400 focus:border-blue-500 focus:outline-hidden"
              />
            </div>
          </div>
        </div>

        {/* Metric summary bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 bg-white px-5 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-4 text-slate-600 font-mono text-[11px] tabular-nums">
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

          <div className="text-[11px] text-slate-500">
            Auto-saves to <code className="font-mono text-slate-700">config.json</code> &amp; GitHub
          </div>
        </div>

        {/* Main Table: Exact 9 Columns from Mockup */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-300 bg-slate-50/70 text-[11px] text-slate-700">
                <th className="border-r border-slate-200 py-2.5 pl-5 pr-3 font-semibold whitespace-nowrap">
                  List Name
                </th>
                <th className="border-r border-slate-200 py-2.5 px-3 font-semibold whitespace-nowrap">
                  sub_lead_mapping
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
                          <div className="flex flex-col gap-1">
                            <code className="font-mono text-xs font-semibold text-slate-900">
                              {item.listName}
                            </code>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isProcessing}
                                onClick={() => handleSetListToMax(item.listName)}
                                title={`Set all ${item.listName} limits to after_exclude`}
                                className="text-[10px] text-blue-600 hover:text-blue-800 underline"
                              >
                                Max All
                              </button>
                            </div>
                          </div>
                        </td>
                      )}

                      {/* 2. sub_lead_mapping */}
                      <td
                        className="border-r border-slate-200 py-2 px-3 align-middle whitespace-nowrap"
                        title={item.ruleNote}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <code className="font-mono text-xs font-semibold text-blue-700">
                            {item.id}
                          </code>
                          <div className="flex items-center gap-1 shrink-0">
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
                        </div>
                      </td>

                      {/* 3. after_exclude */}
                      <td className="border-r border-slate-200 py-2 px-3 align-middle text-center font-mono text-xs font-medium text-slate-900 tabular-nums whitespace-nowrap">
                        {item.rowCount.toLocaleString()}
                      </td>

                      {/* 4. lead_limit (interactive input) */}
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
                          {item.rowCount > 0 && limit !== item.rowCount && (
                            <button
                              type="button"
                              onClick={() => onChangeSelectedLeadCount(item.id, item.rowCount)}
                              title={`Set to max (${item.rowCount.toLocaleString()})`}
                              className="absolute -right-5 p-0.5 text-slate-400 hover:text-blue-600"
                            >
                              <Maximize2 className="h-3 w-3" />
                            </button>
                          )}
                          {isRecentlySaved && (
                            <Check className="absolute -left-5 h-3.5 w-3.5 text-emerald-600" />
                          )}
                        </div>
                      </td>

                      {/* 5. sub_total_limit (rowSpan = mainSpan) */}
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

                      {/* 6. lead_limit_total (rowSpan = listSpan) */}
                      {isListStart && (
                        <td
                          rowSpan={listSpan}
                          className="border-r border-b border-slate-300 bg-blue-50/30 py-2.5 px-3 align-middle text-center font-mono text-xs font-bold text-blue-700 tabular-nums whitespace-nowrap"
                        >
                          {listLimitTotal.toLocaleString()}
                        </td>
                      )}

                      {/* 7. selected_lead */}
                      <td className="border-r border-slate-200 py-2 px-3 align-middle text-center font-mono text-xs font-medium text-slate-900 tabular-nums whitespace-nowrap">
                        {selectedLead.toLocaleString()}
                      </td>

                      {/* 8. sub_total_selected (rowSpan = mainSpan) */}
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

                      {/* 9. Grand Total (rowSpan = listSpan) */}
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
                <td className="border-r border-slate-200 py-3 px-3 text-slate-500 font-normal">
                  {overallTotals.totalSegments} segments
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
