import { MoreVertical } from 'lucide-react';

interface HeaderBarProps {
  matchedLocalCount: number;
  totalLocalCount: number;
  onOpenSettings: () => void;
}

export function HeaderBar({
  matchedLocalCount,
  totalLocalCount,
  onOpenSettings,
}: HeaderBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-8 px-6 py-3.5">
        <div className="flex items-center gap-3 min-w-0">
          <h1 className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            Telesales Lead Engine
          </h1>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          <div className="hidden sm:flex items-center gap-2 text-xs text-slate-600 tabular-nums whitespace-nowrap shrink-0">
            <span className="font-mono font-semibold text-slate-900">
              {matchedLocalCount} out of {totalLocalCount} local
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span className="font-medium text-blue-700">1 Auto (Google Sheet)</span>
          </div>

          <button
            type="button"
            onClick={onOpenSettings}
            title="Configure File Paths"
            aria-label="Configure File Paths"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 shrink-0"
          >
            <MoreVertical className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}
