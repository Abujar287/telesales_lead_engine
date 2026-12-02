import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Eye, Lock, MoreVertical, Search } from 'lucide-react';
import {
  canonicalizeDndId,
  DND_SOURCE_DEFINITIONS,
  INITIAL_DEFAULT_DND_MAPPINGS,
  PATH_DEFINITIONS,
} from '../lib/defaultPaths';
import {
  getAvailableDndOptionGroups,
  getExternalAqnClmSummaries,
  getInternalAqnClmSummaries,
  getPlus80ClmSummaries,
  getReadyLeadSummaries,
  getRetentionClmSummaries,
  getZeroServedClmSummaries,
  type DatasetPreviewTarget,
} from '../lib/clientProcessor';
import type {
  CallDetailsFilterConfig,
  CustomDndSource,
  CustomPathDefinition,
  LeadDndMappingMap,
  MsisdnListId,
  ReadyLeadListId,
} from '../types';
import { LeadDatasetPreviewModal } from './LeadDatasetPreviewModal';
import { RetentionClmModal } from './RetentionClmModal';

interface Page3ReadyLeadsProps {
  dataVersion: number;
  isProcessing: boolean;
  isActivePage?: boolean;
  filters: CallDetailsFilterConfig;
  dndMappings: Partial<LeadDndMappingMap>;
  customDndSources?: CustomDndSource[];
  customPaths?: CustomPathDefinition[];
  onChangeDndMapping: (leadId: ReadyLeadListId, nextIds: MsisdnListId[]) => void;
}

interface MenuAnchor {
  leadId: ReadyLeadListId;
  top: number;
  left: number;
  openUpward: boolean;
}

function formatCleanSourceName(sourceLabel: string): string {
  return sourceLabel.replace(/\.(xlsx|xls|xlsb|csv|txt)$/i, '').trim();
}

export const Page3ReadyLeads = memo(function Page3ReadyLeads({
  dataVersion,
  isProcessing,
  isActivePage = true,
  filters,
  dndMappings,
  customDndSources = [],
  customPaths = [],
  onChangeDndMapping,
}: Page3ReadyLeadsProps) {
  const [previewTarget, setPreviewTarget] = useState<DatasetPreviewTarget | null>(null);
  const [activeClmModalLeadId, setActiveClmModalLeadId] = useState<ReadyLeadListId | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<MenuAnchor | null>(null);
  const [dropdownSearch, setDropdownSearch] = useState<string>('');
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isActivePage && menuAnchor) {
      setMenuAnchor(null);
    }
    if (!isActivePage && activeClmModalLeadId) {
      setActiveClmModalLeadId(null);
    }
  }, [isActivePage, menuAnchor, activeClmModalLeadId]);

  const optionGroups = useMemo(
    () => getAvailableDndOptionGroups(customDndSources, customPaths),
    [customDndSources, customPaths]
  );

  const leads = useMemo(() => {
    void dataVersion;
    return getReadyLeadSummaries(dndMappings, filters, customDndSources, customPaths);
  }, [dataVersion, dndMappings, filters, customDndSources, customPaths]);

  const retentionClmItems = useMemo(() => {
    void dataVersion;
    return getRetentionClmSummaries(dndMappings, filters, customDndSources, customPaths);
  }, [dataVersion, dndMappings, filters, customDndSources, customPaths]);

  const zeroServedClmItems = useMemo(() => {
    void dataVersion;
    return getZeroServedClmSummaries(dndMappings, filters, customDndSources, customPaths);
  }, [dataVersion, dndMappings, filters, customDndSources, customPaths]);

  const internalAqnClmItems = useMemo(() => {
    void dataVersion;
    return getInternalAqnClmSummaries(dndMappings, filters, customDndSources, customPaths);
  }, [dataVersion, dndMappings, filters, customDndSources, customPaths]);

  const externalAqnClmItems = useMemo(() => {
    void dataVersion;
    return getExternalAqnClmSummaries(dndMappings, filters, customDndSources, customPaths);
  }, [dataVersion, dndMappings, filters, customDndSources, customPaths]);

  const plus80ClmItems = useMemo(() => {
    void dataVersion;
    return getPlus80ClmSummaries(dndMappings, filters, customDndSources, customPaths);
  }, [dataVersion, dndMappings, filters, customDndSources, customPaths]);

  const retentionLeadSummary = useMemo(
    () => leads.find((l) => l.id === 'retention_lead') ?? null,
    [leads]
  );

  const zeroServedLeadSummary = useMemo(
    () => leads.find((l) => l.id === 'zero_served_lead') ?? null,
    [leads]
  );

  const totalRawRows = useMemo(
    () => leads.reduce((sum, item) => sum + item.rawRowCount, 0),
    [leads]
  );

  const totalExcludedRows = useMemo(
    () => leads.reduce((sum, item) => sum + item.excludedCount, 0),
    [leads]
  );

  const totalAfterExcludeRows = useMemo(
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
    const menuWidth = 340;
    const menuEstHeight = 400;
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpward = spaceBelow < menuEstHeight && rect.top > spaceBelow;
    const left = Math.max(12, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 12));
    const top = openUpward
      ? Math.max(12, rect.top - 6)
      : Math.min(window.innerHeight - 12, rect.bottom + 6);

    setDropdownSearch('');
    setMenuAnchor({ leadId, top, left, openUpward });
  };

  const activeLead = useMemo(
    () => (menuAnchor ? leads.find((l) => l.id === menuAnchor.leadId) ?? null : null),
    [leads, menuAnchor]
  );

  const toggleDndOption = (leadId: ReadyLeadListId, optionId: MsisdnListId) => {
    const current = dndMappings[leadId] ?? [];
    const canonicalOption = canonicalizeDndId(optionId);
    const exists = current.some(
      (id) => canonicalizeDndId(id).toLowerCase() === canonicalOption.toLowerCase()
    );
    const next = exists
      ? current.filter(
          (id) => canonicalizeDndId(id).toLowerCase() !== canonicalOption.toLowerCase()
        )
      : [...current, canonicalOption];
    onChangeDndMapping(leadId, next);
  };

  const dndMetaMap = useMemo(() => {
    const map = new Map<
      string,
      { displayKey: string; label: string; badge: string; category: string }
    >();
    const pathBadgeMap = new Map<string, string>();
    for (const p of PATH_DEFINITIONS) {
      pathBadgeMap.set(p.key, p.fileType === 'GOOGLE SHEET - AUTO' ? 'AUTO' : p.fileType);
    }
    for (const d of DND_SOURCE_DEFINITIONS) {
      const entry = {
        displayKey: d.displayKey,
        label: d.label,
        badge: pathBadgeMap.get(d.pathKey) ?? 'XLSX',
        category: d.category,
      };
      map.set(d.id.toLowerCase(), entry);
      map.set(d.displayKey.toLowerCase(), entry);
    }
    for (const cp of customPaths) {
      map.set(cp.key.toLowerCase(), {
        displayKey: cp.key,
        label: cp.label || cp.key,
        badge: cp.fileType === 'GOOGLE SHEET - AUTO' ? 'AUTO' : cp.fileType,
        category: 'custom',
      });
    }
    for (const c of customDndSources) {
      map.set(c.id.toLowerCase(), {
        displayKey: c.id,
        label: c.label || c.id,
        badge: c.fileType,
        category: 'custom',
      });
    }
    return map;
  }, [customPaths, customDndSources]);

  const getDndDisplayMeta = useCallback(
    (id: MsisdnListId) => {
      const canonical = canonicalizeDndId(id);
      const hit = dndMetaMap.get(canonical.toLowerCase());
      if (hit) return hit;
      return {
        displayKey: canonical,
        label: canonical,
        badge: 'LIST',
        category: 'ready',
      };
    },
    [dndMetaMap]
  );

  const searchLower = dropdownSearch.trim().toLowerCase();

  const matchesSearch = (id: MsisdnListId) => {
    if (!searchLower) return true;
    const meta = getDndDisplayMeta(id);
    return (
      id.toLowerCase().includes(searchLower) ||
      meta.displayKey.toLowerCase().includes(searchLower) ||
      meta.label.toLowerCase().includes(searchLower)
    );
  };

  const systemDndOptions = [
    ...DND_SOURCE_DEFINITIONS.filter((d) => d.category === 'system').map((d) => d.id),
    ...customPaths.filter((cp) => cp.segment === 'system_excludes').map((cp) => cp.key),
  ].filter(matchesSearch);
  const callDetailsOptions = DND_SOURCE_DEFINITIONS.filter((d) => d.category === 'call_details')
    .map((d) => d.id)
    .filter(matchesSearch);
  const acqExcludeOptions = [
    ...DND_SOURCE_DEFINITIONS.filter((d) => d.category === 'acquisition').map((d) => d.id),
    ...customPaths.filter((cp) => cp.segment === 'acquisition_excludes').map((cp) => cp.key),
  ].filter(matchesSearch);
  const customOptions = customDndSources.map((s) => s.id).filter(matchesSearch);
  const filteredReadyOptions = optionGroups.readyMsisdnLists.filter(matchesSearch);

  const renderPopoverGroup = (
    title: string,
    ids: MsisdnListId[],
    leadId: ReadyLeadListId,
    selectedIds: MsisdnListId[]
  ) => {
    if (ids.length === 0) return null;
    return (
      <div>
        <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
          {title}
        </div>
        <div className="space-y-0.5">
          {ids.map((optId) => {
            const canonicalOpt = canonicalizeDndId(optId).toLowerCase();
            const checked = selectedIds.some(
              (id) => canonicalizeDndId(id).toLowerCase() === canonicalOpt
            );
            const meta = getDndDisplayMeta(optId);
            return (
              <label
                key={optId}
                className={`flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1.5 transition-colors ${
                  checked ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleDndOption(leadId, optId)}
                    className="h-3.5 w-3.5 shrink-0 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <div className="min-w-0">
                    <div className="font-mono text-[11px] font-semibold text-slate-800 truncate">
                      {meta.displayKey}
                    </div>
                    {meta.label !== meta.displayKey && (
                      <div className="text-[10px] text-slate-500 truncate">{meta.label}</div>
                    )}
                  </div>
                </div>
                <span className="shrink-0 rounded border border-slate-200 bg-white px-1.5 py-0 font-mono text-[9px] font-semibold text-slate-500">
                  {meta.badge}
                </span>
              </label>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-5 py-3">
          <div>
            <h2 className="text-xs font-bold text-slate-900">After Exclude</h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Map DND or Lead MSISDN lists per lead via the ⋮ menu to exclude matching MSISDNs
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-600 tabular-nums">
            <span>{leads.length} lists</span>
            <span className="text-slate-300">·</span>
            <span>
              Raw:{' '}
              <strong className="font-semibold text-slate-900">
                {totalRawRows.toLocaleString()}
              </strong>
            </span>
            <span className="text-slate-300">·</span>
            <span>
              Exclude:{' '}
              <strong className="font-semibold text-rose-600">
                {totalExcludedRows > 0 ? `-${totalExcludedRows.toLocaleString()}` : '0'}
              </strong>
            </span>
            <span className="text-slate-300">·</span>
            <span>
              After Exclude:{' '}
              <strong className="font-bold text-emerald-700">
                {totalAfterExcludeRows.toLocaleString()}
              </strong>
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-white text-[11px] text-slate-500">
                <th className="py-2.5 pl-5 pr-3 font-semibold whitespace-nowrap">List Name</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">File Source</th>
                <th className="py-2.5 px-3 font-semibold">DND</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap w-28">Raw</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap w-28">Exclude</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap w-32">After Exclude</th>
                <th className="py-2.5 pl-3 pr-5 font-semibold text-right whitespace-nowrap w-28">
                  Preview
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {leads.map((item) => {
                const locked = isProcessing || item.rowCount === 0;
                const cleanSource = formatCleanSourceName(item.sourceLabel);

                return (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    {/* 1. List Name (retention_lead, zero_served_lead, external_aqn_lead, plus_80_sec_lead open CLM breakdown popup) */}
                    <td className="py-2.5 pl-5 pr-3 align-middle whitespace-nowrap">
                      {item.id === 'retention_lead' ? (
                        <button
                          type="button"
                          onClick={() => setActiveClmModalLeadId('retention_lead')}
                          title="View 12 lead_mapping segments"
                          className="inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 -ml-1.5 font-mono text-xs font-semibold text-blue-700 hover:bg-blue-50 hover:text-blue-800 transition-colors"
                        >
                          <span>{item.id}</span>
                          <span className="rounded border border-blue-200 bg-blue-50 px-1 py-0 text-[10px] font-semibold text-blue-700">
                            12 CLM
                          </span>
                        </button>
                      ) : item.id === 'zero_served_lead' ? (
                        <button
                          type="button"
                          onClick={() => setActiveClmModalLeadId('zero_served_lead')}
                          title="View 2 lead_mapping segments"
                          className="inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 -ml-1.5 font-mono text-xs font-semibold text-blue-700 hover:bg-blue-50 hover:text-blue-800 transition-colors"
                        >
                          <span>{item.id}</span>
                          <span className="rounded border border-blue-200 bg-blue-50 px-1 py-0 text-[10px] font-semibold text-blue-700">
                            2 CLM
                          </span>
                        </button>
                      ) : item.id === 'internal_aqn_lead' ? (
                        <button
                          type="button"
                          onClick={() => setActiveClmModalLeadId('internal_aqn_lead')}
                          title="View 2 Reg_Year lead_mapping segments"
                          className="inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 -ml-1.5 font-mono text-xs font-semibold text-blue-700 hover:bg-blue-50 hover:text-blue-800 transition-colors"
                        >
                          <span>{item.id}</span>
                          <span className="rounded border border-blue-200 bg-blue-50 px-1 py-0 text-[10px] font-semibold text-blue-700">
                            2 CLM
                          </span>
                        </button>
                      ) : item.id === 'external_aqn_lead' ? (
                        <button
                          type="button"
                          onClick={() => setActiveClmModalLeadId('external_aqn_lead')}
                          title="View 7 City lead_mapping segments"
                          className="inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 -ml-1.5 font-mono text-xs font-semibold text-blue-700 hover:bg-blue-50 hover:text-blue-800 transition-colors"
                        >
                          <span>{item.id}</span>
                          <span className="rounded border border-blue-200 bg-blue-50 px-1 py-0 text-[10px] font-semibold text-blue-700">
                            7 CLM
                          </span>
                        </button>
                      ) : item.id === 'plus_80_sec_lead' ? (
                        <button
                          type="button"
                          onClick={() => setActiveClmModalLeadId('plus_80_sec_lead')}
                          title="View 3 Customer_Status_Details lead_mapping segments"
                          className="inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 -ml-1.5 font-mono text-xs font-semibold text-blue-700 hover:bg-blue-50 hover:text-blue-800 transition-colors"
                        >
                          <span>{item.id}</span>
                          <span className="rounded border border-blue-200 bg-blue-50 px-1 py-0 text-[10px] font-semibold text-blue-700">
                            3 CLM
                          </span>
                        </button>
                      ) : (
                        <code className="font-mono text-xs font-semibold text-slate-900">
                          {item.id}
                        </code>
                      )}
                    </td>

                    {/* 2. File Source */}
                    <td
                      className="py-2.5 px-3 align-middle whitespace-nowrap text-xs text-slate-600"
                      title={item.ruleNote ? `${item.sourceLabel} · ${item.ruleNote}` : item.sourceLabel}
                    >
                      {cleanSource}
                    </td>

                    {/* 3. DND */}
                    <td className="py-2.5 px-3 align-middle">
                      <div className="flex items-center justify-between gap-2">
                        {item.mappedDndIds.length === 0 ? (
                          <span className="font-mono text-[11px] text-slate-400">None</span>
                        ) : (
                          <div
                            className="flex flex-wrap items-center gap-1"
                            title={item.mappedDndIds.map((id) => getDndDisplayMeta(id).displayKey).join(', ')}
                          >
                            {item.mappedDndIds.slice(0, 6).map((id) => (
                              <span
                                key={id}
                                className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-700"
                              >
                                {getDndDisplayMeta(id).displayKey}
                              </span>
                            ))}
                            {item.mappedDndIds.length > 6 && (
                              <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-blue-700 tabular-nums">
                                +{item.mappedDndIds.length - 6} more
                              </span>
                            )}
                          </div>
                        )}

                        <button
                          type="button"
                          data-dnd-trigger={item.id}
                          onClick={(e) => openMenuForLead(item.id, e.currentTarget)}
                          aria-label={`Select DND lists for ${item.id}`}
                          aria-expanded={menuAnchor?.leadId === item.id}
                          title="Map DND / Lead MSISDN exclusions"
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

                    {/* 4. Raw */}
                    <td className="py-2.5 px-3 align-middle font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {item.rawRowCount.toLocaleString()}
                    </td>

                    {/* 5. Exclude */}
                    <td className="py-2.5 px-3 align-middle font-mono text-xs text-rose-600 tabular-nums whitespace-nowrap">
                      {item.excludedCount > 0 ? `-${item.excludedCount.toLocaleString()}` : '0'}
                    </td>

                    {/* 6. After Exclude */}
                    <td className="py-2.5 px-3 align-middle font-mono text-xs font-bold text-slate-900 tabular-nums whitespace-nowrap">
                      {item.rowCount.toLocaleString()}
                    </td>

                    {/* 7. Preview */}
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
                                ? `${cleanSource} · DND: ${item.mappedDndIds.join(', ')}`
                                : item.ruleNote
                                ? `${cleanSource} · ${item.ruleNote}`
                                : cleanSource,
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

      {/* Organized Multi-Select DND Mapping Popover */}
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
          className="fixed z-50 w-[340px] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl"
        >
          <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="font-mono text-xs font-bold text-slate-900 truncate">
                {activeLead.id}
              </div>
              <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                {activeLead.mappedDndIds.length} DND selected
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => onChangeDndMapping(activeLead.id, [...optionGroups.dndLists])}
                className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100"
              >
                All DND
              </button>
              <button
                type="button"
                onClick={() =>
                  onChangeDndMapping(
                    activeLead.id,
                    [...INITIAL_DEFAULT_DND_MAPPINGS[activeLead.id]]
                  )
                }
                className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100"
              >
                Default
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
                className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={dropdownSearch}
                onChange={(e) => setDropdownSearch(e.target.value)}
                placeholder="Search DND or Lead MSISDN..."
                aria-label="Filter DND lists"
                className="w-full rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-7 pr-2.5 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto p-2 space-y-2.5">
            {renderPopoverGroup(
              'System Excludes',
              systemDndOptions,
              activeLead.id,
              activeLead.mappedDndIds
            )}
            {renderPopoverGroup(
              'Call Details (Dial / Answer)',
              callDetailsOptions,
              activeLead.id,
              activeLead.mappedDndIds
            )}
            {renderPopoverGroup(
              'Acquisition Excludes',
              acqExcludeOptions,
              activeLead.id,
              activeLead.mappedDndIds
            )}
            {renderPopoverGroup(
              'Custom DND',
              customOptions,
              activeLead.id,
              activeLead.mappedDndIds
            )}
            {renderPopoverGroup(
              'Lead MSISDN List',
              filteredReadyOptions,
              activeLead.id,
              activeLead.mappedDndIds
            )}

            {systemDndOptions.length === 0 &&
              callDetailsOptions.length === 0 &&
              acqExcludeOptions.length === 0 &&
              customOptions.length === 0 &&
              filteredReadyOptions.length === 0 && (
                <div className="py-6 text-center text-[11px] text-slate-400">
                  No matching lists
                </div>
              )}
          </div>

          <div className="flex justify-end border-t border-slate-200 bg-slate-50 px-3 py-2">
            <button
              type="button"
              onClick={() => setMenuAnchor(null)}
              className="rounded-md border border-slate-200 bg-white px-3 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
            >
              Done
            </button>
          </div>
        </div>
      )}

      <RetentionClmModal
        isOpen={activeClmModalLeadId !== null}
        leadId={activeClmModalLeadId ?? 'retention_lead'}
        isProcessing={isProcessing}
        suspendEscape={Boolean(previewTarget)}
        totalAfterExclude={
          leads.find((l) => l.id === activeClmModalLeadId)?.rowCount ?? 0
        }
        items={
          activeClmModalLeadId === 'zero_served_lead'
            ? zeroServedClmItems
            : activeClmModalLeadId === 'internal_aqn_lead'
            ? internalAqnClmItems
            : activeClmModalLeadId === 'external_aqn_lead'
            ? externalAqnClmItems
            : activeClmModalLeadId === 'plus_80_sec_lead'
            ? plus80ClmItems
            : retentionClmItems
        }
        onClose={() => setActiveClmModalLeadId(null)}
        onPreviewClm={(clmItem) => {
          const cleanSource = formatCleanSourceName(clmItem.sourceLabel);
          setPreviewTarget({
            kind: 'clm_mapping',
            clmId: clmItem.id,
            listName: clmItem.listName,
            title: clmItem.id,
            subtitle: `${clmItem.listName} · ${cleanSource} · ${clmItem.ruleNote}`,
            dndIds: dndMappings[clmItem.listName] ?? [],
            filters,
          });
        }}
      />

      <LeadDatasetPreviewModal
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
      />
    </div>
  );
});
