import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Eye, Lock, MoreVertical } from 'lucide-react';
import {
  getClmMappingSummaries,
  RETENTION_ZERO_SERVED_LEAD_LIMIT_COLUMNS,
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

interface PageSelectedLeadProps {
  dataVersion: number;
  isProcessing: boolean;
  isActivePage?: boolean;
  filters: CallDetailsFilterConfig;
  dndMappings: Partial<LeadDndMappingMap>;
  customPaths?: CustomPathDefinition[];
  selectedLeadCounts: SelectedLeadCountMap;
  onChangeSelectedLeadCount: (clmId: ClmMappingId, count: number) => void;
  onBulkChangeSelectedLeadCounts: (nextCounts: SelectedLeadCountMap) => void;
}

interface RowMenuAnchor {
  clmId: ClmMappingId;
  afterExclude: number;
  isLoaded: boolean;
  top: number;
  left: number;
  openUpward: boolean;
}

export const PageSelectedLead = memo(function PageSelectedLead({
  dataVersion,
  isProcessing,
  isActivePage = true,
  filters,
  dndMappings,
  customPaths = [],
  selectedLeadCounts,
  onChangeSelectedLeadCount,
  onBulkChangeSelectedLeadCounts,
}: PageSelectedLeadProps) {
  const [previewTarget, setPreviewTarget] = useState<DatasetPreviewTarget | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<RowMenuAnchor | null>(null);
  const [menuInputValue, setMenuInputValue] = useState<string>('');
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isActivePage && menuAnchor) {
      setMenuAnchor(null);
    }
  }, [isActivePage, menuAnchor]);

  const clmRows = useMemo(() => {
    void dataVersion;
    return getClmMappingSummaries(dndMappings, filters, customPaths);
  }, [dataVersion, dndMappings, filters, customPaths]);

  const getEffectiveSelected = (clmId: ClmMappingId, rowCount: number, isLoaded: boolean): number => {
    const raw = selectedLeadCounts[clmId];
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return 0;
    const clean = Math.floor(raw);
    return isLoaded ? Math.min(clean, rowCount) : 0;
  };

  const groupedRows = useMemo(() => {
    return clmRows.map((item, idx) => {
      const prev = idx > 0 ? clmRows[idx - 1] : null;
      const next = idx < clmRows.length - 1 ? clmRows[idx + 1] : null;

      const isListStart = !prev || prev.listName !== item.listName;
      const isListEnd = !next || next.listName !== item.listName;
      let listSpan = 0;
      let listLimitTotal = 0;
      let listGrandTotal = 0;
      if (isListStart) {
        let j = idx;
        while (j < clmRows.length && clmRows[j].listName === item.listName) {
          listSpan++;
          listLimitTotal += Math.max(0, Math.floor(selectedLeadCounts[clmRows[j].id] ?? 0));
          listGrandTotal += getEffectiveSelected(
            clmRows[j].id,
            clmRows[j].rowCount,
            clmRows[j].isLoaded
          );
          j++;
        }
      }

      const effectiveSelected = getEffectiveSelected(item.id, item.rowCount, item.isLoaded);
      const rawConfigured = Math.max(0, Math.floor(selectedLeadCounts[item.id] ?? 0));

      return {
        item,
        isListStart,
        isListEnd,
        listSpan,
        listLimitTotal,
        listGrandTotal,
        effectiveSelected,
        rawConfigured,
      };
    });
  }, [clmRows, selectedLeadCounts]);

  const totalAfterExclude = useMemo(
    () => clmRows.reduce((sum, row) => sum + row.rowCount, 0),
    [clmRows]
  );

  const totalLeadLimit = useMemo(
    () =>
      clmRows.reduce(
        (sum, row) => sum + Math.max(0, Math.floor(selectedLeadCounts[row.id] ?? 0)),
        0
      ),
    [clmRows, selectedLeadCounts]
  );

  const totalSelected = useMemo(
    () =>
      clmRows.reduce(
        (sum, row) => sum + getEffectiveSelected(row.id, row.rowCount, row.isLoaded),
        0
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clmRows, selectedLeadCounts]
  );

  useEffect(() => {
    if (!menuAnchor) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (menuRef.current?.contains(target)) return;
      if (target.closest(`[data-selected-trigger="${menuAnchor.clmId}"]`)) return;
      setMenuAnchor(null);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuAnchor(null);
      }
    };

    const handleScrollOrResize = () => {
      setMenuAnchor(null);
    };

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [menuAnchor]);

  const openRowMenu = (
    clmId: ClmMappingId,
    afterExclude: number,
    isLoaded: boolean,
    buttonEl: HTMLButtonElement
  ) => {
    if (menuAnchor?.clmId === clmId) {
      setMenuAnchor(null);
      return;
    }

    const rect = buttonEl.getBoundingClientRect();
    const menuWidth = 264;
    const menuEstHeight = 220;
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpward = spaceBelow < menuEstHeight && rect.top > spaceBelow;
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - menuWidth - 12));
    const top = openUpward
      ? Math.max(12, rect.top - 6)
      : Math.min(window.innerHeight - 12, rect.bottom + 6);

    const currentVal = selectedLeadCounts[clmId] ?? 0;
    setMenuInputValue(currentVal > 0 ? String(currentVal) : '');
    setMenuAnchor({ clmId, afterExclude, isLoaded, top, left, openUpward });
  };

  const applyRowCount = (clmId: ClmMappingId, rawValue: number) => {
    const clean = Number.isFinite(rawValue) ? Math.max(0, Math.floor(rawValue)) : 0;
    onChangeSelectedLeadCount(clmId, clean);
  };

  const handleSelectAllRows = () => {
    const next: SelectedLeadCountMap = {};
    for (const row of clmRows) {
      if (row.rowCount > 0) {
        next[row.id] = row.rowCount;
      }
    }
    onBulkChangeSelectedLeadCounts(next);
  };

  const handleClearAllRows = () => {
    onBulkChangeSelectedLeadCounts({});
  };

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-5 py-3">
          <div>
            <h2 className="text-xs font-bold text-slate-900">lead_limit</h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Set the lead_limit per sub_lead_mapping via the ⋮ menu or inline input — selected_lead takes up to your limit (min of lead_limit and after_exclude)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-600 tabular-nums">
              <span>{clmRows.length} segments</span>
              <span className="text-slate-300">·</span>
              <span>
                after_exclude:{' '}
                <strong className="font-semibold text-slate-900">
                  {totalAfterExclude.toLocaleString()}
                </strong>
              </span>
              <span className="text-slate-300">·</span>
              <span>
                lead_limit:{' '}
                <strong className="font-semibold text-blue-700">
                  {totalLeadLimit.toLocaleString()}
                </strong>
              </span>
              <span className="text-slate-300">·</span>
              <span>
                selected_lead:{' '}
                <strong className="font-bold text-emerald-700">
                  {totalSelected.toLocaleString()}
                </strong>
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={isProcessing || totalAfterExclude === 0}
                onClick={handleSelectAllRows}
                className="rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                Select All
              </button>
              <button
                type="button"
                disabled={isProcessing || (totalSelected === 0 && totalLeadLimit === 0)}
                onClick={handleClearAllRows}
                className="rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40"
              >
                Clear
              </button>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-300 bg-slate-50/60 text-[11px] text-slate-600">
                <th className="border-r border-slate-200 py-2.5 pl-5 pr-3 font-semibold whitespace-nowrap">
                  List Name
                </th>
                <th className="border-r border-slate-200 py-2.5 px-3 font-semibold whitespace-nowrap">
                  sub_lead_mapping
                </th>
                <th className="border-r border-slate-200 py-2.5 px-3 font-semibold text-right whitespace-nowrap w-36">
                  after_exclude
                </th>
                <th className="border-r border-slate-200 py-2.5 px-3 font-semibold whitespace-nowrap w-44">
                  lead_limit
                </th>
                <th className="border-r border-slate-200 py-2.5 px-3 font-semibold text-right whitespace-nowrap w-36">
                  lead_limit_total
                </th>
                <th className="border-r border-slate-200 py-2.5 px-3 font-semibold text-right whitespace-nowrap w-36">
                  selected_lead
                </th>
                <th className="border-r border-slate-200 py-2.5 px-3 font-semibold text-right whitespace-nowrap w-32">
                  Grand Total
                </th>
                <th className="py-2.5 pl-3 pr-5 font-semibold text-center whitespace-nowrap w-32">
                  preview
                </th>
              </tr>
            </thead>
            <tbody>
              {groupedRows.map(
                ({
                  item,
                  isListStart,
                  isListEnd,
                  listSpan,
                  listLimitTotal,
                  listGrandTotal,
                  effectiveSelected,
                  rawConfigured,
                }) => {
                  const locked = isProcessing || !item.isLoaded || effectiveSelected === 0;
                  const rowBorderClass = isListEnd
                    ? 'border-b border-slate-300'
                    : 'border-b border-slate-100';

                  return (
                    <tr key={item.id} className={`${rowBorderClass} hover:bg-slate-50/70`}>
                      {/* 1. List Name (grouped) */}
                      {isListStart && (
                        <td
                          rowSpan={listSpan}
                          className="border-r border-b border-slate-300 bg-slate-50/30 py-2.5 pl-5 pr-3 align-middle whitespace-nowrap"
                        >
                          <code className="font-mono text-xs font-semibold text-slate-900">
                            {item.listName}
                          </code>
                        </td>
                      )}

                      {/* 2. sub_lead_mapping + 3-dot limit setter */}
                      <td
                        className="border-r border-slate-100 py-2 px-3 align-middle whitespace-nowrap"
                        title={item.ruleNote}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <code className="font-mono text-xs font-semibold text-blue-700">
                            {item.id}
                          </code>
                          <button
                            type="button"
                            data-selected-trigger={item.id}
                            onClick={(e) =>
                              openRowMenu(item.id, item.rowCount, item.isLoaded, e.currentTarget)
                            }
                            aria-label={`Set lead_limit for ${item.id}`}
                            title={`Set lead_limit for ${item.id}`}
                            className={`inline-flex items-center justify-center rounded p-1 transition-colors ${
                              menuAnchor?.clmId === item.id
                                ? 'bg-blue-50 text-blue-700'
                                : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
                            }`}
                          >
                            <MoreVertical className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </td>

                      {/* 3. after_exclude */}
                      <td className="border-r border-slate-100 py-2 px-3 align-middle text-right font-mono text-xs font-bold text-slate-900 tabular-nums whitespace-nowrap">
                        {item.rowCount.toLocaleString()}
                      </td>

                      {/* 4. lead_limit input (saved exactly as configured, never clamped to after_exclude) */}
                      <td className="border-r border-slate-100 py-1.5 px-3 align-middle whitespace-nowrap">
                        <input
                          type="number"
                          min={0}
                          step={1}
                          value={rawConfigured === 0 ? '' : rawConfigured}
                          placeholder="0"
                          aria-label={`Lead limit for ${item.id}`}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val === '') {
                              onChangeSelectedLeadCount(item.id, 0);
                              return;
                            }
                            const parsed = Number(val);
                            if (!Number.isFinite(parsed)) return;
                            applyRowCount(item.id, parsed);
                          }}
                          className="w-28 rounded border border-slate-200 bg-white px-2.5 py-1 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
                        />
                      </td>

                      {/* 5. lead_limit_total (grouped by List Name) */}
                      {isListStart && (
                        <td
                          rowSpan={listSpan}
                          className="border-r border-b border-slate-300 bg-blue-50/35 py-2 px-3 align-middle text-right font-mono text-xs font-bold tabular-nums whitespace-nowrap"
                        >
                          <span
                            className={
                              listLimitTotal > 0 ? 'text-blue-700' : 'text-slate-400'
                            }
                          >
                            {listLimitTotal.toLocaleString()}
                          </span>
                        </td>
                      )}

                      {/* 6. selected_lead (effective min(lead_limit, after_exclude)) */}
                      <td className="border-r border-slate-100 py-2 px-3 align-middle text-right font-mono text-xs font-bold tabular-nums whitespace-nowrap">
                        <span
                          className={
                            effectiveSelected > 0 ? 'text-emerald-700' : 'text-slate-400'
                          }
                        >
                          {effectiveSelected.toLocaleString()}
                        </span>
                      </td>

                      {/* 6. Grand Total (grouped by List Name after limit) */}
                      {isListStart && (
                        <td
                          rowSpan={listSpan}
                          className="border-r border-b border-slate-300 bg-emerald-50/35 py-2 px-3 align-middle text-right font-mono text-xs font-bold text-emerald-800 tabular-nums whitespace-nowrap"
                        >
                          {listGrandTotal.toLocaleString()}
                        </td>
                      )}

                      {/* 7. Preview */}
                      <td className="py-2 pl-3 pr-5 align-middle text-center whitespace-nowrap">
                        <button
                          type="button"
                          disabled={locked}
                          title={
                            isProcessing
                              ? 'Preview locked until processing completes'
                              : !item.isLoaded
                              ? 'Load and process data first'
                              : effectiveSelected === 0
                              ? 'Enter lead_limit > 0 to preview'
                              : `Preview ${effectiveSelected.toLocaleString()} rows of ${item.id} (limit ${rawConfigured.toLocaleString()})`
                          }
                          onClick={() =>
                            setPreviewTarget({
                              kind: 'clm_mapping',
                              clmId: item.id,
                              listName: item.listName,
                              title: `${item.id} (${effectiveSelected.toLocaleString()} selected)`,
                              subtitle: `${item.listName} · after_exclude ${item.rowCount.toLocaleString()} · lead_limit ${rawConfigured.toLocaleString()} · selected ${effectiveSelected.toLocaleString()}`,
                              dndIds: dndMappings[item.listName] ?? [],
                              filters,
                              limit: effectiveSelected,
                              visibleColumns:
                                item.listName === 'retention_lead' ||
                                item.listName === 'zero_served_lead'
                                  ? RETENTION_ZERO_SERVED_LEAD_LIMIT_COLUMNS
                                  : undefined,
                            })
                          }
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
                }
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3-dot Row Count Setter Popover */}
      {menuAnchor && (
        <div
          ref={menuRef}
          role="dialog"
          aria-label={`Set row count for ${menuAnchor.clmId}`}
          style={{
            position: 'fixed',
            top: menuAnchor.top,
            left: menuAnchor.left,
            transform: menuAnchor.openUpward ? 'translateY(-100%)' : undefined,
            zIndex: 70,
          }}
          className="w-64 rounded-lg border border-slate-200 bg-white p-3 shadow-lg"
        >
          <div className="mb-2 border-b border-slate-100 pb-2">
            <div className="font-mono text-[11px] font-bold text-slate-900 truncate">
              {menuAnchor.clmId}
            </div>
            <div className="mt-0.5 font-mono text-[10px] text-slate-500 tabular-nums">
              after_exclude: {menuAnchor.afterExclude.toLocaleString()} rows
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = menuInputValue.trim() === '' ? 0 : Number(menuInputValue);
              applyRowCount(menuAnchor.clmId, parsed);
              setMenuAnchor(null);
            }}
            className="space-y-2.5"
          >
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={0}
                step={1}
                autoFocus
                value={menuInputValue}
                onChange={(e) => setMenuInputValue(e.target.value)}
                placeholder="lead_limit (e.g. 50)"
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
              <button
                type="submit"
                className="shrink-0 rounded bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
              >
                Set
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {[
                {
                  label: 'All',
                  val: menuAnchor.afterExclude,
                  disabled: !menuAnchor.isLoaded || menuAnchor.afterExclude === 0,
                },
                {
                  label: '50%',
                  val: Math.floor(menuAnchor.afterExclude * 0.5),
                  disabled: !menuAnchor.isLoaded || menuAnchor.afterExclude === 0,
                },
                {
                  label: 'Clear (0)',
                  val: 0,
                  disabled: false,
                },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  disabled={preset.disabled}
                  onClick={() => {
                    applyRowCount(menuAnchor.clmId, preset.val);
                    setMenuAnchor(null);
                  }}
                  className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </form>
        </div>
      )}

      <LeadDatasetPreviewModal
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
      />
    </div>
  );
});
