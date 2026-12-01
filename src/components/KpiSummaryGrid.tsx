import type { DashboardSummary, SegmentId } from '../types';

interface KpiSummaryGridProps {
  summary: DashboardSummary | null;
  isLoading: boolean;
  onSelectSegment: (segment: SegmentId) => void;
}

export function KpiSummaryGrid({
  summary,
  isLoading,
  onSelectSegment,
}: KpiSummaryGridProps) {
  const formatNum = (val: number | undefined) => {
    if (isLoading && !summary) return '—';
    if (!summary || val === undefined) return '—';
    return val.toLocaleString();
  };

  return (
    <section aria-label="Pipeline Summary Metrics">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {/* 1. Retention Raw Count */}
        <button
          type="button"
          onClick={() => onSelectSegment('retention_raw')}
          className="group rounded-lg border border-slate-200 bg-white p-4 text-left transition-colors hover:border-slate-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600 whitespace-nowrap truncate">
              Retention Raw Count
            </span>
            <span className="font-mono text-[11px] text-slate-400">main_cohort</span>
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {formatNum(summary?.retentionRawCount)}
          </div>
          <p className="mt-1 text-xs text-slate-500 truncate">
            Segment 1 · Cohort raw rows
          </p>
        </button>

        {/* 2. Acquisition Raw Total */}
        <button
          type="button"
          onClick={() => onSelectSegment('acquisition_raw')}
          className="group rounded-lg border border-slate-200 bg-white p-4 text-left transition-colors hover:border-slate-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600 whitespace-nowrap truncate">
              Acquisition Raw Total
            </span>
            <span className="font-mono text-[11px] text-slate-400">6 sources</span>
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {formatNum(summary?.acquisitionRawTotal)}
          </div>
          <p className="mt-1 text-xs text-slate-500 truncate">
            Segment 2 · Combined intake
          </p>
        </button>

        {/* 3. System Exclude Count */}
        <button
          type="button"
          onClick={() => onSelectSegment('system_excludes')}
          className="group rounded-lg border border-slate-200 bg-white p-4 text-left transition-colors hover:border-slate-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600 whitespace-nowrap truncate">
              System Exclude Count
            </span>
            <span className="font-mono text-[11px] text-slate-400">unique</span>
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {formatNum(summary?.systemExcludeUniqueCount)}
          </div>
          <p className="mt-1 text-xs text-slate-500 tabular-nums truncate">
            {summary
              ? `${summary.systemExcludeRawTotal.toLocaleString()} raw rows · 6 sources`
              : 'Segment 3 · Unique numbers'}
          </p>
        </button>

        {/* 4. Previous Month Calls (Dialed vs Answered) */}
        <button
          type="button"
          onClick={() => onSelectSegment('previous_month')}
          className="group rounded-lg border border-slate-200 bg-white p-4 text-left transition-colors hover:border-slate-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600 whitespace-nowrap truncate">
              Previous Month Calls
            </span>
            <span className="font-mono text-[11px] text-slate-400">2 sheets</span>
          </div>
          <div className="mt-2 flex items-baseline gap-3 tabular-nums">
            <div className="min-w-0">
              <span className="font-mono text-xl font-semibold text-slate-900">
                {formatNum(summary?.previousMonthDialedCount)}
              </span>
              <span className="ml-1 text-[11px] font-medium text-amber-700">
                Dialed
              </span>
            </div>
            <span className="text-slate-300" aria-hidden="true">
              /
            </span>
            <div className="min-w-0">
              <span className="font-mono text-xl font-semibold text-slate-900">
                {formatNum(summary?.previousMonthAnsweredCount)}
              </span>
              <span className="ml-1 text-[11px] font-medium text-emerald-700">
                Answered
              </span>
            </div>
          </div>
          <p className="mt-1 text-xs text-slate-500 truncate">
            Sheet1 (Dialed) vs. Sheet2 (Answered)
          </p>
        </button>

        {/* 5. Acquisition Specific Exclude Count */}
        <button
          type="button"
          onClick={() => onSelectSegment('acquisition_excludes')}
          className="group rounded-lg border border-slate-200 bg-white p-4 text-left transition-colors hover:border-slate-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600 whitespace-nowrap truncate">
              Acq. Specific Excludes
            </span>
            <span className="font-mono text-[11px] text-slate-400">2 sources</span>
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {formatNum(summary?.acquisitionExcludeTotal)}
          </div>
          <p className="mt-1 text-xs text-slate-500 truncate">
            ordered_customer + out_of_area
          </p>
        </button>
      </div>
    </section>
  );
}
