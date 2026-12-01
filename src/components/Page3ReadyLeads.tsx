import { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, Lock, MoreVertical, Search } from 'lucide-react';
import {
  getAvailableDndOptionGroups,
  getReadyLeadSummaries,
  type DatasetPreviewTarget,
} from '../lib/clientProcessor';
import type {
  CallDetailsFilterConfig,
  LeadDndMappingMap,
  MsisdnListId,
  ReadyLeadListId,
} from '../types';
import { LeadDatasetPreviewModal } from './LeadDatasetPreviewModal';

interface Page3ReadyLeadsProps {
  dataVersion: number;
  isProcessing: boolean;
  filters: CallDetailsFilterConfig;
  dndMappings: Partial<LeadDndMappingMap>;
  onChangeDndMapping: (leadId: ReadyLeadListId, nextIds: MsisdnListId[]) => void;
}

interface MenuAnchor {
  leadId: ReadyLeadListId;
  top: number;
  left: number;
  openUpward: boolean;
}

export function Page3ReadyLeads({
  dataVersion,
  isProcessing,
  filters,
  dndMappings,
  onChangeDndMapping,
}: Page3ReadyLeadsProps) {
  const [previewTarget, setPreviewTarget] = useState<DatasetPreviewTarget | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<MenuAnchor | null>(null);
  const [dropdownSearch, setDropdownSearch] = useState<string>('');
  const menuRef = useRef<HTMLDivElement | null>(null);

  const optionGroups = useMemo(() => getAvailableDndOptionGroups(), []);

  const leads = useMemo(() => {
    void dataVersion;
    return getReadyLeadSummaries(dndMappings, filters);
  }, [dataVersion, dndMappings, filters]);

  const totalLeadRows = useMemo(
    () => leads.reduce((sum, item) => sum + item.rowCount, 0),
    [leads]
  );

  useEffect(() => {
    if (!menuAnchor) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (menuRef.current?.contains(target)) return;
      if (target.closest(`[data-dnd-trigger="${menuAnchor.leadId}"]`)) return;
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

  const openMenuForLead = (leadId: ReadyLeadListId, buttonEl: HTMLButtonElement) => {
    if (menuAnchor?.leadId === leadId) {
      setMenuAnchor(null);
      return;
    }

    const rect = buttonEl.getBoundingClientRect();
    const menuWidth = 300;
    const menuEstHeight = 360;
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpward = spaceBelow < menuEstHeight && rect.top > spaceBelow;
    const left = Math.max(12, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 12));
    const top = openUpward ? Math.max(12, rect.top - 6) : Math.min(window.innerHeight - 12, rect.bottom + 6);

    setDropdownSearch('');
    setMenuAnchor({ leadId, top, left, openUpward });
  };

  const activeLead = useMemo(
    () => (menuAnchor ? leads.find((l) => l.id === menuAnchor.leadId) ?? null : null),
    [leads, menuAnchor]
  );

  const toggleDndOption = (leadId: ReadyLeadListId, optionId: MsisdnListId) => {
    const current = dndMappings[leadId] ?? [];
    const exists = current.includes(optionId);
    const next = exists ? current.filter((id) => id !== optionId) : [...current, optionId];
    onChangeDndMapping(leadId, next);
  };

  const searchLower = dropdownSearch.trim().toLowerCase();
  const filteredDndOptions = searchLower
    ? optionGroups.dndLists.filter((id) => id.toLowerCase().includes(searchLower))
    : optionGroups.dndLists;
  const filteredReadyOptions = searchLower
    ? optionGroups.readyMsisdnLists.filter((id) => id.toLowerCase().includes(searchLower))
    : optionGroups.readyMsisdnLists;

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-5 py-3">
          <div>
            <h2 className="text-xs font-bold text-slate-900">Ready Lead Lists</h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Map DND or Ready MSISDN lists per lead via the ⋮ menu to exclude matching MSISDNs
            </p>
          </div>
          <div className="flex items-center gap-3 font-mono text-[11px] text-slate-600 tabular-nums">
            <span>{leads.length} lists</span>
            <span className="text-slate-300">·</span>
            <span className="font-semibold text-slate-900">
              {totalLeadRows.toLocaleString()} clean rows
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-white text-[11px] text-slate-500">
                <th className="py-2.5 pl-5 pr-3 font-semibold whitespace-nowrap">List Name</th>
                <th className="py-2.5 px-3 font-semibold">DND</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap w-36">Row Count</th>
                <th className="py-2.5 pl-3 pr-5 font-semibold text-right whitespace-nowrap w-28">
                  Preview
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {leads.map((item) => {
                const locked = isProcessing || item.rowCount === 0;
                const dndDisplay =
                  item.mappedDndIds.length > 0 ? item.mappedDndIds.join(', ') : 'None';

                return (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pl-5 pr-3 align-middle">
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="font-mono text-xs font-semibold text-slate-900">
                          {item.id}
                        </code>
                        <span className="text-[11px] text-slate-500">{item.sourceLabel}</span>
                        {item.ruleNote && (
                          <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                            {item.ruleNote}
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="py-2.5 px-3 align-middle max-w-[380px]">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`font-mono text-[11px] leading-relaxed break-words ${
                            item.mappedDndIds.length > 0 ? 'text-slate-700' : 'text-slate-400'
                          }`}
                        >
                          {dndDisplay}
                        </span>
                        <button
                          type="button"
                          data-dnd-trigger={item.id}
                          onClick={(e) => openMenuForLead(item.id, e.currentTarget)}
                          aria-label={`Select DND lists for ${item.id}`}
                          aria-expanded={menuAnchor?.leadId === item.id}
                          title="Map DND / Ready MSISDN exclusions"
                          className={`shrink-0 rounded border p-1 transition-colors ${
                            menuAnchor?.leadId === item.id
                              ? 'border-blue-600 bg-blue-50 text-blue-700'
                              : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800'
                          }`}
                        >
                          <MoreVertical className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </td>

                    <td className="py-2.5 px-3 align-middle font-mono text-xs font-semibold text-slate-800 tabular-nums whitespace-nowrap">
                      <span>{item.rowCount.toLocaleString()}</span>
                      {item.excludedCount > 0 && (
                        <span
                          className="ml-1.5 text-[10px] font-normal text-slate-400"
                          title={`${item.excludedCount.toLocaleString()} matched DND MSISDNs excluded from ${item.rawRowCount.toLocaleString()} raw rows`}
                        >
                          (-{item.excludedCount.toLocaleString()})
                        </span>
                      )}
                    </td>

                    <td className="py-2.5 pl-3 pr-5 align-middle text-right whitespace-nowrap">
                      <button
                        type="button"
                        disabled={locked}
                        title={
                          isProcessing
                            ? 'Preview locked until processing completes'
                            : item.rowCount === 0
                            ? item.rawRowCount > 0
                              ? 'All rows excluded by mapped DND lists'
                              : 'No rows loaded yet'
                            : `Preview ${item.id}`
                        }
                        onClick={() =>
                          setPreviewTarget({
                            kind: 'lead',
                            id: item.id,
                            title: item.id,
                            subtitle:
                              item.mappedDndIds.length > 0
                                ? `${item.sourceLabel} · DND: ${item.mappedDndIds.join(', ')}`
                                : item.ruleNote
                                ? `${item.sourceLabel} · ${item.ruleNote}`
                                : item.sourceLabel,
                            dndIds: item.mappedDndIds,
                            filters,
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
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Multi-Select DND Mapping Popover (fixed position prevents clipping inside table overflow) */}
      {menuAnchor && activeLead && (
        <div
          ref={menuRef}
          role="dialog"
          aria-label={`DND exclusions for ${activeLead.id}`}
          style={{
            top: menuAnchor.top,
            left: menuAnchor.left,
            transform: menuAnchor.openUpward ? 'translateY(-100%)' : undefined,
          }}
          className="fixed z-50 w-[300px] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg"
        >
          <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-2">
            <div className="min-w-0">
              <div className="font-mono text-[11px] font-bold text-slate-900 truncate">
                {activeLead.id}
              </div>
              <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                {activeLead.mappedDndIds.length} selected
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onChangeDndMapping(activeLead.id, [...optionGroups.dndLists])}
                className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100"
              >
                All DND
              </button>
              <button
                type="button"
                onClick={() => onChangeDndMapping(activeLead.id, [])}
                className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-100"
              >
                Clear
              </button>
            </div>
          </div>

          <div className="border-b border-slate-100 p-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={dropdownSearch}
                onChange={(e) => setDropdownSearch(e.target.value)}
                placeholder="Filter DND or Ready MSISDN lists..."
                aria-label="Filter DND lists"
                className="w-full rounded border border-slate-200 bg-slate-50 py-1 pl-7 pr-2 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div className="max-h-64 overflow-y-auto p-1.5 space-y-2">
            {filteredDndOptions.length > 0 && (
              <div>
                <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  DND Lists
                </div>
                <div className="space-y-0.5">
                  {filteredDndOptions.map((optId) => {
                    const checked = activeLead.mappedDndIds.includes(optId);
                    return (
                      <label
                        key={optId}
                        className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-slate-50"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleDndOption(activeLead.id, optId)}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                        />
                        <span className="font-mono text-[11px] text-slate-800">{optId}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {filteredReadyOptions.length > 0 && (
              <div>
                <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Ready MSISDN Lists
                </div>
                <div className="space-y-0.5">
                  {filteredReadyOptions.map((optId) => {
                    const checked = activeLead.mappedDndIds.includes(optId);
                    return (
                      <label
                        key={optId}
                        className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-slate-50"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleDndOption(activeLead.id, optId)}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                        />
                        <span className="font-mono text-[11px] text-slate-800">{optId}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {filteredDndOptions.length === 0 && filteredReadyOptions.length === 0 && (
              <div className="py-4 text-center text-[11px] text-slate-400">
                No matching lists
              </div>
            )}
          </div>

          <div className="flex justify-end border-t border-slate-200 bg-slate-50 px-3 py-1.5">
            <button
              type="button"
              onClick={() => setMenuAnchor(null)}
              className="rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
            >
              Done
            </button>
          </div>
        </div>
      )}

      <LeadDatasetPreviewModal
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
      />
    </div>
  );
}
