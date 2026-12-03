import { memo, useMemo, useRef, useState } from 'react';
import { Download, Loader2, ShieldAlert } from 'lucide-react';
import { computeDndPriority } from '../lib/clientProcessor';
import { exportDndPriorityDataToCsv } from '../lib/dndPriority';
import type { CallDetailsFilterConfig, CustomPathDefinition } from '../types';

interface PageDndPriorityProps {
  filters: CallDetailsFilterConfig;
  customPaths?: CustomPathDefinition[];
  dataVersion: number;
  isActivePage?: boolean;
}

export const PageDndPriority = memo(function PageDndPriority({
  filters,
  customPaths = [],
  dataVersion,
  isActivePage = true,
}: PageDndPriorityProps) {
  const [currentPage, setCurrentPage] = useState(1);
  const [isExporting, setIsExporting] = useState(false);
  const pageSize = 50;

  const priorityCacheRef = useRef<{
    deps: [CallDetailsFilterConfig, CustomPathDefinition[], number];
    value: ReturnType<typeof computeDndPriority>;
  } | null>(null);

  const priorityData = useMemo(() => {
    const cached = priorityCacheRef.current;
    if (
      cached &&
      Object.is(cached.deps[0], filters) &&
      Object.is(cached.deps[1], customPaths) &&
      Object.is(cached.deps[2], dataVersion)
    ) {
      return cached.value;
    }
    if (!isActivePage && cached) {
      return cached.value;
    }
    const nextVal = computeDndPriority(filters, customPaths);
    priorityCacheRef.current = {
      deps: [filters, customPaths, dataVersion],
      value: nextVal,
    };
    return nextVal;
  }, [filters, customPaths, dataVersion, isActivePage]);

  const maxColumnRows = useMemo(
    () =>
      Math.max(
        priorityData.systemDnd.allUnique.length,
        priorityData.acquisitionDnd.allUnique.length,
        priorityData.retentionDnd.allUnique.length,
        priorityData.acquisitionExtraDnd.allUnique.length,
        priorityData.masterRows.length
      ),
    [priorityData]
  );

  const totalPages = Math.max(1, Math.ceil(maxColumnRows / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);

  const paginatedColumnIndices = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    const end = Math.min(maxColumnRows, start + pageSize);
    const out: number[] = [];
    for (let i = start; i < end; i++) out.push(i);
    return out;
  }, [maxColumnRows, safePage, pageSize]);

  const handleExportCsv = async () => {
    if (isExporting || priorityData.masterRows.length === 0) return;
    setIsExporting(true);
    try {
      await new Promise<void>((resolve) => {
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => setTimeout(resolve, 25));
        } else {
          setTimeout(resolve, 25);
        }
      });
      exportDndPriorityDataToCsv(priorityData);
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div>
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-blue-600" aria-hidden="true" />
            DND Priority &amp; Waterfall Deduplication
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Strict waterfall deduplication across system_dnd (1–4), acquisition_dnd, retention_dnd, and acquisition_extra_dnd
          </p>
        </div>

        <button
          type="button"
          disabled={isExporting || priorityData.masterRows.length === 0}
          onClick={() => void handleExportCsv()}
          className={`inline-flex items-center justify-center gap-1.5 min-w-[116px] rounded-lg border px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors ${
            isExporting
              ? 'border-emerald-700 bg-emerald-700 ring-2 ring-emerald-300 cursor-wait'
              : 'border-emerald-300 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50'
          }`}
        >
          {isExporting ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>Exporting...</span>
            </>
          ) : (
            <>
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export CSV</span>
            </>
          )}
        </button>
      </div>

      {/* Category Breakdown Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <span className="font-mono text-xs font-bold text-slate-900">system_dnd</span>
            <span className="rounded bg-blue-50 px-2 py-0.5 font-mono text-xs font-bold text-blue-700 tabular-nums">
              {priorityData.systemDnd.allUnique.length.toLocaleString()}
            </span>
          </div>
          <div className="space-y-1.5 text-xs text-slate-600 font-mono">
            <div className="flex justify-between">
              <span>P1 · kam</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.systemDnd.priority1Kam.length.toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between">
              <span>P2 · metabase_dnd</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.systemDnd.priority2Metabase.length.toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between">
              <span>P3 · manual_gsheet</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.systemDnd.priority3ManualGsheet.length.toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between">
              <span>P3 · manual_xlsx</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.systemDnd.priority3ManualXlsx.length.toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between">
              <span>P4 · recent_ordered</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.systemDnd.priority4RecentOrdered.length.toLocaleString()}
              </span>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <span className="font-mono text-xs font-bold text-slate-900">
              {`acquisition_dnd [${priorityData.dayLabels.acquisitionDialDays}D & ${priorityData.dayLabels.acquisitionAnsDays}D]`}
            </span>
            <span className="rounded bg-indigo-50 px-2 py-0.5 font-mono text-xs font-bold text-indigo-700 tabular-nums">
              {priorityData.acquisitionDnd.allUnique.length.toLocaleString()}
            </span>
          </div>
          <div className="space-y-1.5 text-xs text-slate-600 font-mono">
            <div className="flex justify-between">
              <span>acquisition_ans ({priorityData.dayLabels.acquisitionAnsDays}d)</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.acquisitionDnd.acquisitionAns.length.toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between">
              <span>acquisition_dial ({priorityData.dayLabels.acquisitionDialDays}d)</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.acquisitionDnd.acquisitionDial.length.toLocaleString()}
              </span>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <span className="font-mono text-xs font-bold text-slate-900">
              {`retention_dnd [${priorityData.dayLabels.retentionDialDays}D & ${priorityData.dayLabels.retentionAnsDays}D]`}
            </span>
            <span className="rounded bg-purple-50 px-2 py-0.5 font-mono text-xs font-bold text-purple-700 tabular-nums">
              {priorityData.retentionDnd.allUnique.length.toLocaleString()}
            </span>
          </div>
          <div className="space-y-1.5 text-xs text-slate-600 font-mono">
            <div className="flex justify-between">
              <span>retention_ans ({priorityData.dayLabels.retentionAnsDays}d)</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.retentionDnd.retentionAns.length.toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between">
              <span>retention_dial ({priorityData.dayLabels.retentionDialDays}d)</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.retentionDnd.retentionDial.length.toLocaleString()}
              </span>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <span className="font-mono text-xs font-bold text-slate-900">acquisition_extra_dnd</span>
            <span className="rounded bg-amber-50 px-2 py-0.5 font-mono text-xs font-bold text-amber-700 tabular-nums">
              {priorityData.acquisitionExtraDnd.allUnique.length.toLocaleString()}
            </span>
          </div>
          <div className="space-y-1.5 text-xs text-slate-600 font-mono">
            <div className="flex justify-between">
              <span>ordered_customer</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.acquisitionExtraDnd.orderedCustomer.length.toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between">
              <span>extra_dnd_list_lead</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.acquisitionExtraDnd.extraDndListLead.length.toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between">
              <span>out_of_area</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.acquisitionExtraDnd.outOfArea.length.toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between">
              <span>never_ans_list</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.acquisitionExtraDnd.neverAnsList.length.toLocaleString()}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Column Layout Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-slate-950">
              DND Priority Sheet Layout
            </span>
            <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono text-xs font-semibold text-slate-700 tabular-nums">
              {maxColumnRows.toLocaleString()} rows
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-[#26105B] text-white font-semibold font-mono">
                <th className="py-2 px-3 border-r border-white/15">system_dnd</th>
                <th className="py-2 px-3 border-r border-white/15">
                  {`acquisition_dnd [${priorityData.dayLabels.acquisitionDialDays}D & ${priorityData.dayLabels.acquisitionAnsDays}D]`}
                </th>
                <th className="py-2 px-3 border-r border-white/15">
                  {`retention_dnd [${priorityData.dayLabels.retentionDialDays}D & ${priorityData.dayLabels.retentionAnsDays}D]`}
                </th>
                <th className="py-2 px-3 border-r border-white/15">acquisition_extra_dnd</th>
                <th className="py-2 px-3 border-r border-white/15 bg-slate-100 text-slate-400 w-4"></th>
                <th className="py-2 px-3 border-r border-white/15">MSISDN</th>
                <th className="py-2 px-3">dnd_status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono">
              {paginatedColumnIndices.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400 font-sans text-xs">
                    No DND data loaded yet. Load files in Import Data and click Process.
                  </td>
                </tr>
              ) : (
                paginatedColumnIndices.map((rowIdx) => {
                  const m = priorityData.masterRows[rowIdx];
                  return (
                    <tr key={rowIdx} className="hover:bg-slate-50/70">
                      <td className="py-1.5 px-3 border-r border-slate-100 text-slate-800">
                        {priorityData.systemDnd.allUnique[rowIdx] ?? ''}
                      </td>
                      <td className="py-1.5 px-3 border-r border-slate-100 text-slate-800">
                        {priorityData.acquisitionDnd.allUnique[rowIdx] ?? ''}
                      </td>
                      <td className="py-1.5 px-3 border-r border-slate-100 text-slate-800">
                        {priorityData.retentionDnd.allUnique[rowIdx] ?? ''}
                      </td>
                      <td className="py-1.5 px-3 border-r border-slate-100 text-slate-800">
                        {priorityData.acquisitionExtraDnd.allUnique[rowIdx] ?? ''}
                      </td>
                      <td className="py-1.5 px-3 border-r border-slate-100 bg-slate-50"></td>
                      <td className="py-1.5 px-3 border-r border-slate-100 font-semibold text-slate-900">
                        {m ? m.msisdn : ''}
                      </td>
                      <td className="py-1.5 px-3 text-blue-800">
                        {m ? m.dndStatus : ''}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50/70 px-5 py-3">
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              Page {safePage} of {totalPages}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="rounded border border-slate-200 bg-white px-3 py-1 font-mono text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="rounded border border-slate-200 bg-white px-3 py-1 font-mono text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
