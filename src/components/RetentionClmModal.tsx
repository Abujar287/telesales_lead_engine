import { useEffect } from 'react';
import { Eye, Lock, X } from 'lucide-react';
import type { ReadyLeadListId, RetentionClmSummary } from '../types';

interface RetentionClmModalProps {
  isOpen: boolean;
  leadId?: ReadyLeadListId;
  isProcessing: boolean;
  suspendEscape?: boolean;
  totalAfterExclude: number;
  items: RetentionClmSummary[];
  onClose: () => void;
  onPreviewClm: (item: RetentionClmSummary) => void;
}

function formatCleanSourceName(sourceLabel: string): string {
  return sourceLabel.replace(/\.(xlsx|xls|xlsb|csv|txt)$/i, '').trim();
}

export function RetentionClmModal({
  isOpen,
  leadId = 'retention_lead',
  isProcessing,
  suspendEscape = false,
  totalAfterExclude,
  items,
  onClose,
  onPreviewClm,
}: RetentionClmModalProps) {
  useEffect(() => {
    if (!isOpen || suspendEscape) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, suspendEscape, onClose]);

  if (!isOpen) return null;

  const clmTotal = items.reduce((sum, item) => sum + item.rowCount, 0);
  const outsideYearCount =
    leadId === 'retention_lead' || leadId === 'zero_served_lead'
      ? Math.max(0, totalAfterExclude - clmTotal)
      : 0;
  const sourceName = items[0] ? formatCleanSourceName(items[0].sourceLabel) : 'Dataset';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="retention-clm-modal-title"
    >
      <div
        className="fixed inset-0 bg-slate-900/35"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative z-10 flex max-h-[88vh] w-full max-w-6xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="retention-clm-modal-title"
                className="font-mono text-sm font-bold text-slate-900"
              >
                {leadId}
              </h2>
              <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700">
                {items.length} lead_mapping
              </span>
            </div>
            <p className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
              {sourceName} · After Exclude: {totalAfterExclude.toLocaleString()} · Mapped CLM:{' '}
              {clmTotal.toLocaleString()}
              {outsideYearCount > 0
                ? ` · Outside 2017–2027: ${outsideYearCount.toLocaleString()}`
                : ''}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close CLM Breakdown"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-[11px] text-slate-600">
              <tr>
                <th className="py-2.5 pl-5 pr-3 font-semibold whitespace-nowrap">
                  main_lead_mapping
                </th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">sub_lead_mapping</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">File Source</th>
                <th className="py-2.5 px-3 font-semibold">Rule</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap w-28">Lead Count</th>
                <th className="py-2.5 pl-3 pr-5 font-semibold text-right whitespace-nowrap w-28">
                  Preview
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((item) => {
                const locked = isProcessing || item.rowCount === 0;
                const cleanSource = formatCleanSourceName(item.sourceLabel);

                return (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pl-5 pr-3 align-middle whitespace-nowrap">
                      <code className="font-mono text-xs font-semibold text-slate-800">
                        {item.mainLeadMapping}
                      </code>
                    </td>
                    <td className="py-2.5 px-3 align-middle whitespace-nowrap">
                      <code className="font-mono text-xs font-semibold text-blue-700">
                        {item.id}
                      </code>
                    </td>
                    <td className="py-2.5 px-3 align-middle whitespace-nowrap text-xs text-slate-600">
                      {cleanSource}
                    </td>
                    <td className="py-2.5 px-3 align-middle text-[11px] text-slate-500">
                      {item.ruleNote}
                    </td>
                    <td className="py-2.5 px-3 align-middle font-mono text-xs font-bold text-slate-900 tabular-nums whitespace-nowrap">
                      {item.rowCount.toLocaleString()}
                    </td>
                    <td className="py-2.5 pl-3 pr-5 align-middle text-right whitespace-nowrap">
                      <button
                        type="button"
                        disabled={locked}
                        onClick={() => onPreviewClm(item)}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-40"
                      >
                        {isProcessing ? (
                          <Lock className="h-3 w-3 text-slate-400" aria-hidden="true" />
                        ) : (
                          <Eye className="h-3 w-3 text-slate-500" aria-hidden="true" />
                        )}
                        <span>Preview</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
