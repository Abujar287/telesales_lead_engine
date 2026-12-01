import { SEGMENTS } from '../lib/defaultPaths';
import type { DashboardSummary, TabId } from '../types';

interface SegmentTabsProps {
  activeTab: TabId;
  summary: DashboardSummary | null;
  hideOverview?: boolean;
  onChangeTab: (tab: TabId) => void;
}

export function SegmentTabs({
  activeTab,
  summary,
  hideOverview = false,
  onChangeTab,
}: SegmentTabsProps) {
  const getCountForTab = (tab: TabId): string | null => {
    if (!summary) return null;
    switch (tab) {
      case 'overview':
        return `${summary.readableFilesCount}/${summary.totalFilesCount}`;
      case 'retention_raw':
        return summary.retentionRawCount.toLocaleString();
      case 'acquisition_raw':
        return summary.acquisitionRawTotal.toLocaleString();
      case 'system_excludes':
        return summary.systemExcludeRawTotal.toLocaleString();
      case 'previous_month':
        return summary.previousMonthTotalCount.toLocaleString();
      case 'acquisition_excludes':
        return summary.acquisitionExcludeTotal.toLocaleString();
    }
  };

  const tabs: Array<{ id: TabId; label: string }> = [
    ...(hideOverview ? [] : [{ id: 'overview' as TabId, label: 'Overview' }]),
    ...SEGMENTS.map((seg) => ({ id: seg.id as TabId, label: seg.tabLabel })),
  ];

  return (
    <div className="border-b border-slate-200 bg-white rounded-t-lg px-2">
      <nav
        className="flex items-center gap-1 overflow-x-auto"
        role="tablist"
        aria-label="Pipeline Segments"
      >
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          const count = getCountForTab(tab.id);
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onChangeTab(tab.id)}
              className={`relative flex items-center gap-2 px-3.5 py-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-600 ${
                isActive
                  ? 'text-blue-700'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>{tab.label}</span>
              {count !== null && (
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    isActive ? 'text-blue-600' : 'text-slate-400'
                  }`}
                >
                  {count}
                </span>
              )}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-2 bottom-0 h-0.5 bg-blue-600 rounded-t"
                />
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
