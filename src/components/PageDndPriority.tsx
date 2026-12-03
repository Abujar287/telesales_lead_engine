import { memo, useMemo, useState } from 'react';
import { Download, Loader2, Search, ShieldAlert, Table2 } from 'lucide-react';
import { computeDndPriority, exportDndPriorityToXlsx } from '../lib/dndPriority';
import type { CallDetailsFilterConfig, CustomPathDefinition } from '../types';

interface PageDndPriorityProps {
  filters: CallDetailsFilterConfig;
  customPaths?: CustomPathDefinition[];
  dataVersion: number;
}

type ViewMode = 'master' | 'columns';

export const PageDndPriority = memo(function PageDndPriority({
  filters,
  customPaths = [],
  dataVersion,
}: PageDndPriorityProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [viewMode, setViewMode] = useState<ViewMode>('master');
  const [isExporting, setIsExporting] = useState(false);
  const pageSize = 50;

  const priorityData = useMemo(() => {
    void dataVersion;
    return computeDndPriority(filters, customPaths);
  }, [filters, customPaths, dataVersion]);

  const filteredMasterRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return priorityData.masterRows;
    return priorityData.masterRows.filter(
      (r) => r.msisdn.toLowerCase().includes(q) || r.dndStatus.toLowerCase().includes(q)
    );
  }, [priorityData.masterRows, searchQuery]);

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

  const activeTotalCount = viewMode === 'master' ? filteredMasterRows.length : maxColumnRows;
  const totalPages = Math.max(1, Math.ceil(activeTotalCount / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);

  const paginatedMasterRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredMasterRows.slice(start, start + pageSize);
  }, [filteredMasterRows, safePage, pageSize]);

  const paginatedColumnIndices = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    const end = Math.min(maxColumnRows, start + pageSize);
    const out: number[] = [];
    for (let i = start; i < end; i++) out.push(i);
    return out;
  }, [maxColumnRows, safePage, pageSize]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div>
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-blue-600" aria-hidden="true" />
            DND Priority &amp; Waterfall Deduplication
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Strict waterfall deduplication across System DND (1–4), Acquisition, Retention, and Extra DND lists
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            <button
              type="button"
              onClick={() => {
                setViewMode('master');
                setCurrentPage(1);
              }}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                viewMode === 'master'
                  ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Combined Master (F:G)
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode('columns');
                setCurrentPage(1);
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                viewMode === 'columns'
                  ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Column Layout (A–G)</span>
            </button>
          </div>

          <button
            type="button"
            disabled={isExporting || priorityData.masterRows.length === 0}
            onClick={async () => {
              if (isExporting) return;
              setIsExporting(true);
              try {
                await exportDndPriorityToXlsx(filters, customPaths);
              } finally {
                setIsExporting(false);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-50 transition-colors"
          >
            {isExporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{isExporting ? 'Exporting...' : 'Export DND Priority (.xlsx)'}</span>
          </button>
        </div>
      </div>

      {/* Column Breakdown Cards (A, B, C, D) */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <span className="font-mono text-xs font-bold text-slate-900">Col A: system_dnd</span>
            <span className="rounded bg-blue-50 px-2 py-0.5 font-mono text-xs font-bold text-blue-700 tabular-nums">
              {priorityData.systemDnd.allUnique.length.toLocaleString()}
            </span>
          </div>
          <div className="space-y-1.5 text-xs text-slate-600 font-mono">
            <div className="flex justify-between">
              <span>P1 · kam:</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.systemDnd.priority1Kam.length.toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between">
              <span>P2 · metabase_dnd:</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.systemDnd.priority2Metabase.length.toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between">
              <span>P3 · manual_gsheet:</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.systemDnd.priority3ManualGsheet.length.toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between">
              <span>P3 · manual_xlsx:</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.systemDnd.priority3ManualXlsx.length.toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between">
              <span>P4 · recent_ordered:</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.systemDnd.priority4RecentOrdered.length.toLocaleString()}
              </span>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <span className="font-mono text-xs font-bold text-slate-900">Col B: acquisition_dnd</span>
            <span className="rounded bg-indigo-50 px-2 py-0.5 font-mono text-xs font-bold text-indigo-700 tabular-nums">
              {priorityData.acquisitionDnd.allUnique.length.toLocaleString()}
            </span>
          </div>
          <div className="space-y-1.5 text-xs text-slate-600 font-mono">
            <div className="flex justify-between">
              <span>acquisition_ans ({priorityData.dayLabels.acquisitionAnsDays}d):</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.acquisitionDnd.acquisitionAns.length.toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between">
              <span>acquisition_dial ({priorityData.dayLabels.acquisitionDialDays}d):</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.acquisitionDnd.acquisitionDial.length.toLocaleString()}
              </span>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <span className="font-mono text-xs font-bold text-slate-900">Col C: retention_dnd</span>
            <span className="rounded bg-purple-50 px-2 py-0.5 font-mono text-xs font-bold text-purple-700 tabular-nums">
              {priorityData.retentionDnd.allUnique.length.toLocaleString()}
            </span>
          </div>
          <div className="space-y-1.5 text-xs text-slate-600 font-mono">
            <div className="flex justify-between">
              <span>retention_ans ({priorityData.dayLabels.retentionAnsDays}d):</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.retentionDnd.retentionAns.length.toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between">
              <span>retention_dial ({priorityData.dayLabels.retentionDialDays}d):</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.retentionDnd.retentionDial.length.toLocaleString()}
              </span>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <span className="font-mono text-xs font-bold text-slate-900">Col D: acquisition_extra_dnd</span>
            <span className="rounded bg-amber-50 px-2 py-0.5 font-mono text-xs font-bold text-amber-700 tabular-nums">
              {priorityData.acquisitionExtraDnd.allUnique.length.toLocaleString()}
            </span>
          </div>
          <div className="space-y-1.5 text-xs text-slate-600 font-mono">
            <div className="flex justify-between">
              <span>ordered_customer:</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.acquisitionExtraDnd.orderedCustomer.length.toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between">
              <span>extra_dnd_list_lead:</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.acquisitionExtraDnd.extraDndListLead.length.toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between">
              <span>out_of_area:</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.acquisitionExtraDnd.outOfArea.length.toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between">
              <span>never_ans_list:</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {priorityData.acquisitionExtraDnd.neverAnsList.length.toLocaleString()}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Data Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-slate-950">
              {viewMode === 'master'
                ? 'Combined Master Table (Columns F:G)'
                : 'DND Priority Sheet Layout (Columns A–G)'}
            </span>
            <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono text-xs font-semibold text-slate-700 tabular-nums">
              {activeTotalCount.toLocaleString()} rows
            </span>
          </div>

          {viewMode === 'master' && (
            <div className="relative w-full sm:w-72">
              <Search
                className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Search MSISDN or status..."
                aria-label="Search MSISDN or status"
                className="w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 py-1.5 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          {viewMode === 'master' ? (
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-100/70 text-slate-700 font-semibold font-mono">
                  <th className="py-2.5 px-4 w-16">#</th>
                  <th className="py-2.5 px-4">MSISDN (Column F)</th>
                  <th className="py-2.5 px-4">dnd_status (Column G)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {paginatedMasterRows.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="py-8 text-center text-slate-400 font-sans text-xs">
                      {priorityData.masterRows.length === 0
                        ? 'No DND data loaded yet. Load files in Import Data and click Process.'
                        : 'No records found matching your search.'}
                    </td>
                  </tr>
                ) : (
                  paginatedMasterRows.map((row, idx) => {
                    const absoluteIdx = (safePage - 1) * pageSize + idx + 1;
                    return (
                      <tr key={`${row.msisdn}_${row.dndStatus}_${idx}`} className="hover:bg-slate-50/70">
                        <td className="py-2 px-4 text-slate-400 text-[11px] tabular-nums">
                          {absoluteIdx}
                        </td>
                        <td className="py-2 px-4 font-bold text-slate-900">{row.msisdn}</td>
                        <td className="py-2 px-4">
                          <span className="rounded bg-blue-50 border border-blue-200 px-2 py-0.5 text-[11px] font-semibold text-blue-800">
                            {row.dndStatus}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-[#26105B] text-white font-semibold font-mono">
                  <th className="py-2 px-3 border-r border-white/15">system_dnd (A)</th>
                  <th className="py-2 px-3 border-r border-white/15">acquisition_dnd (B)</th>
                  <th className="py-2 px-3 border-r border-white/15">retention_dnd (C)</th>
                  <th className="py-2 px-3 border-r border-white/15">acquisition_extra_dnd (D)</th>
                  <th className="py-2 px-3 border-r border-white/15 bg-slate-100 text-slate-400 w-4"></th>
                  <th className="py-2 px-3 border-r border-white/15">MSISDN (F)</th>
                  <th className="py-2 px-3">dnd_status (G)</th>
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
          )}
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
