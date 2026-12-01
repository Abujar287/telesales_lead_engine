import { useEffect, useMemo, useState } from 'react';
import { Check, Plus, RotateCcw, Save, Trash2, X } from 'lucide-react';
import {
  ALL_BUILT_IN_DND_IDS,
  DEFAULT_DND_MAPPINGS,
  DEFAULT_PATHS,
  DND_SOURCE_DEFINITIONS,
  PATH_DEFINITIONS,
  READY_LEAD_DEFINITIONS,
  SEGMENTS,
} from '../lib/defaultPaths';
import type {
  CustomDndSource,
  LeadDndMappingMap,
  MsisdnListId,
  PathKey,
  PathMap,
  ReadyLeadListId,
} from '../types';

interface PathConfigDrawerProps {
  isOpen: boolean;
  initialSection?: 'paths' | 'dnd';
  paths: PathMap;
  dndMappings: Partial<LeadDndMappingMap>;
  customDndSources: CustomDndSource[];
  isSaving: boolean;
  onClose: () => void;
  onSavePaths: (nextPaths: PathMap) => Promise<void>;
  onResetDefaults: () => Promise<void>;
  onChangeDndMapping: (leadId: ReadyLeadListId, nextIds: MsisdnListId[]) => void;
  onResetAllDndMappings: () => void;
  onAddCustomDndSource: (source: CustomDndSource) => void;
  onRemoveCustomDndSource: (id: string) => void;
}

interface ResolvedDndOption {
  id: MsisdnListId;
  displayKey: string;
  label: string;
  sourceHint: string;
  typeBadges: string[];
  category: 'system' | 'acquisition' | 'call_details' | 'custom';
}

function getFileNameFromPath(rawPath: string, fallback: string): string {
  const trimmed = (rawPath || '').trim();
  if (!trimmed) return fallback;
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.length > 42 ? `${trimmed.slice(0, 39)}...` : trimmed;
  }
  const normalized = trimmed.replace(/\\/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  return parts[parts.length - 1] || fallback;
}

function stripExtension(fileName: string): string {
  return fileName.replace(/\.(xlsx|xls|csv)$/i, '').trim();
}

function inferTypeBadges(
  rawPath: string,
  fallbackType: 'XLSX' | 'CSV' | 'GOOGLE SHEET - AUTO' | 'URL'
): string[] {
  const trimmed = (rawPath || '').trim().toLowerCase();
  if (fallbackType === 'GOOGLE SHEET - AUTO') {
    return ['URL', 'AUTO'];
  }
  if (/^https?:\/\//.test(trimmed)) {
    return ['URL'];
  }
  if (trimmed.endsWith('.csv') || trimmed.endsWith('.txt')) {
    return ['CSV'];
  }
  if (trimmed.endsWith('.xlsx') || trimmed.endsWith('.xls')) {
    return ['XLSX'];
  }
  return [fallbackType === 'URL' ? 'URL' : fallbackType];
}

function slugifyCustomId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function PathConfigDrawer({
  isOpen,
  initialSection = 'paths',
  paths,
  dndMappings,
  customDndSources,
  isSaving,
  onClose,
  onSavePaths,
  onResetDefaults,
  onChangeDndMapping,
  onResetAllDndMappings,
  onAddCustomDndSource,
  onRemoveCustomDndSource,
}: PathConfigDrawerProps) {
  const [draftPaths, setDraftPaths] = useState<PathMap>(paths);
  const [activeTab, setActiveTab] = useState<'paths' | 'dnd'>(initialSection);
  const [selectedLeadId, setSelectedLeadId] = useState<ReadyLeadListId>('retention_lead');
  const [showAddCustom, setShowAddCustom] = useState(false);
  const [customIdInput, setCustomIdInput] = useState('');
  const [customLabelInput, setCustomLabelInput] = useState('');
  const [customPathInput, setCustomPathInput] = useState('');
  const [customFormError, setCustomFormError] = useState<string | null>(null);
  const [justSavedNote, setJustSavedNote] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setDraftPaths(paths);
      setActiveTab(initialSection);
      setJustSavedNote(null);
      setCustomFormError(null);
    }
  }, [isOpen, paths, initialSection]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const dndOptions = useMemo<ResolvedDndOption[]>(() => {
    const builtIn: ResolvedDndOption[] = DND_SOURCE_DEFINITIONS.map((def) => {
      const pathDef = PATH_DEFINITIONS.find((p) => p.key === def.pathKey);
      const livePath = draftPaths[def.pathKey] ?? pathDef?.defaultPath ?? '';
      const fallbackType = pathDef?.fileType ?? 'XLSX';
      const sourceHint =
        def.id === 'manual_exclude_gsheet'
          ? /^https?:\/\//i.test(livePath)
            ? 'Google Sheet CSV'
            : getFileNameFromPath(livePath, def.defaultSourceHint)
          : getFileNameFromPath(livePath, def.defaultSourceHint);

      return {
        id: def.id,
        displayKey: def.displayKey,
        label: def.label,
        sourceHint,
        typeBadges: inferTypeBadges(livePath, fallbackType),
        category: def.category,
      };
    });

    const custom: ResolvedDndOption[] = customDndSources.map((src) => ({
      id: src.id,
      displayKey: src.id,
      label: src.label || src.id,
      sourceHint: getFileNameFromPath(src.path, src.path),
      typeBadges: inferTypeBadges(src.path, src.fileType),
      category: 'custom',
    }));

    return [...builtIn, ...custom];
  }, [draftPaths, customDndSources]);

  const allAvailableDndIds = useMemo<MsisdnListId[]>(
    () => [...ALL_BUILT_IN_DND_IDS, ...customDndSources.map((s) => s.id)],
    [customDndSources]
  );

  const totalMappedRules = useMemo(
    () =>
      READY_LEAD_DEFINITIONS.reduce(
        (sum, lead) => sum + (dndMappings[lead.id]?.length ?? 0),
        0
      ),
    [dndMappings]
  );

  const activeLeadDef = useMemo(
    () =>
      READY_LEAD_DEFINITIONS.find((d) => d.id === selectedLeadId) ?? READY_LEAD_DEFINITIONS[0],
    [selectedLeadId]
  );

  const activeLeadMappedIds = dndMappings[activeLeadDef.id] ?? [];

  if (!isOpen) return null;

  const flashSaved = (msg = 'Saved') => {
    setJustSavedNote(msg);
    window.setTimeout(() => {
      setJustSavedNote((prev) => (prev === msg ? null : prev));
    }, 2200);
  };

  const handleToggleDnd = (leadId: ReadyLeadListId, dndId: MsisdnListId) => {
    const current = dndMappings[leadId] ?? [];
    const exists = current.includes(dndId);
    const next = exists ? current.filter((id) => id !== dndId) : [...current, dndId];
    onChangeDndMapping(leadId, next);
    flashSaved('Saved to localStorage & config.json');
  };

  const handleSelectAllForLead = (leadId: ReadyLeadListId) => {
    onChangeDndMapping(leadId, [...allAvailableDndIds]);
    flashSaved('All DND selected');
  };

  const handleClearForLead = (leadId: ReadyLeadListId) => {
    onChangeDndMapping(leadId, []);
    flashSaved('Cleared');
  };

  const handleResetDefaultForLead = (leadId: ReadyLeadListId) => {
    onChangeDndMapping(leadId, [...DEFAULT_DND_MAPPINGS[leadId]]);
    flashSaved('Reset to default');
  };

  const handleClearAllLeads = () => {
    for (const def of READY_LEAD_DEFINITIONS) {
      onChangeDndMapping(def.id, []);
    }
    flashSaved('Cleared all lead mappings');
  };

  const handleAddCustomSubmit = () => {
    const cleanId = slugifyCustomId(customIdInput || customLabelInput);
    const cleanPath = customPathInput.trim();
    if (!cleanId) {
      setCustomFormError('Enter a valid DND identifier (e.g. vip_opt_out).');
      return;
    }
    if (!cleanPath) {
      setCustomFormError('Enter a file path/name or Google Sheet CSV URL.');
      return;
    }
    if (allAvailableDndIds.includes(cleanId)) {
      setCustomFormError(`DND source "${cleanId}" already exists.`);
      return;
    }

    const inferredType: CustomDndSource['fileType'] = /^https?:\/\//i.test(cleanPath)
      ? 'URL'
      : cleanPath.toLowerCase().endsWith('.csv')
      ? 'CSV'
      : 'XLSX';

    onAddCustomDndSource({
      id: cleanId,
      label: customLabelInput.trim() || cleanId,
      path: cleanPath,
      fileType: inferredType,
    });
    setCustomIdInput('');
    setCustomLabelInput('');
    setCustomPathInput('');
    setCustomFormError(null);
    setShowAddCustom(false);
    flashSaved('Custom DND added');
  };

  const getLeadSourceHint = (sourceKey: PathKey, fallbackHint: string): string => {
    const livePath = draftPaths[sourceKey] ?? '';
    return getFileNameFromPath(livePath, fallbackHint);
  };

  const getDndDisplayKey = (id: MsisdnListId): string => {
    const opt = dndOptions.find((o) => o.id === id);
    return opt?.displayKey ?? id;
  };

  const renderCategoryGroup = (
    title: string,
    category: ResolvedDndOption['category']
  ) => {
    const items = dndOptions.filter((o) => o.category === category);
    if (items.length === 0) return null;

    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            {title}
          </h4>
          <span className="font-mono text-[10px] text-slate-400 tabular-nums">
            {items.filter((i) => activeLeadMappedIds.includes(i.id)).length}/{items.length}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {items.map((opt) => {
            const checked = activeLeadMappedIds.includes(opt.id);
            return (
              <div
                key={opt.id}
                className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 transition-colors ${
                  checked
                    ? 'border-blue-300 bg-blue-50/40'
                    : 'border-slate-200 bg-white hover:bg-slate-50/80'
                }`}
              >
                <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => handleToggleDnd(activeLeadDef.id, opt.id)}
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <code className="font-mono text-[11px] font-semibold text-slate-900 truncate">
                        {opt.displayKey}
                      </code>
                      {opt.typeBadges.map((badge) => (
                        <span
                          key={badge}
                          className={`rounded border px-1 py-0 font-mono text-[9px] font-semibold leading-4 ${
                            badge === 'AUTO'
                              ? 'border-blue-200 bg-blue-50 text-blue-700'
                              : badge === 'URL'
                              ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                              : badge === 'CSV'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-slate-200 bg-slate-100 text-slate-600'
                          }`}
                        >
                          {badge}
                        </span>
                      ))}
                    </div>
                    <div className="mt-0.5 truncate text-[10px] text-slate-500" title={opt.sourceHint}>
                      {opt.label} · {opt.sourceHint}
                    </div>
                  </div>
                </label>

                {opt.category === 'custom' && (
                  <button
                    type="button"
                    onClick={() => {
                      onRemoveCustomDndSource(opt.id);
                      flashSaved('Custom DND removed');
                    }}
                    title={`Remove ${opt.displayKey}`}
                    aria-label={`Remove ${opt.displayKey}`}
                    className="shrink-0 rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="path-drawer-title"
    >
      <div
        className="fixed inset-0 bg-slate-900/30"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative z-10 flex h-full w-full max-w-3xl flex-col border-l border-slate-200 bg-white shadow-xl">
        {/* Clean Header + Organized 2-Tab Bar */}
        <div className="border-b border-slate-200 px-6 pt-4 pb-3 space-y-3">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 id="path-drawer-title" className="text-base font-bold text-slate-900">
                Path Settings & DND Mapping
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Configure source file paths and per-lead DND exclusions. Saved to localStorage and config.json.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Path Settings"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Settings Sections"
              className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'paths'}
                onClick={() => setActiveTab('paths')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeTab === 'paths'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>Source Paths</span>
                <span className="rounded bg-slate-100 px-1.5 py-0 font-mono text-[10px] text-slate-600 tabular-nums">
                  {PATH_DEFINITIONS.length}
                </span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'dnd'}
                onClick={() => setActiveTab('dnd')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeTab === 'dnd'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>DND Mapping</span>
                <span
                  className={`rounded px-1.5 py-0 font-mono text-[10px] tabular-nums ${
                    totalMappedRules > 0
                      ? 'bg-blue-50 text-blue-700'
                      : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {totalMappedRules}
                </span>
              </button>
            </div>

            {justSavedNote && (
              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700">
                <Check className="h-3 w-3" aria-hidden="true" />
                <span>{justSavedNote}</span>
              </span>
            )}
          </div>
        </div>

        {/* Body Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 bg-slate-50/40">
          {activeTab === 'paths' ? (
            <div className="space-y-4">
              {SEGMENTS.map((segment) => {
                const fields = PATH_DEFINITIONS.filter((d) => d.segment === segment.id);
                return (
                  <section
                    key={segment.id}
                    className="overflow-hidden rounded-lg border border-slate-200 bg-white"
                  >
                    <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/70 px-4 py-2.5">
                      <h3 className="text-xs font-bold text-slate-900">{segment.title}</h3>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {fields.length} {fields.length === 1 ? 'path' : 'paths'}
                      </span>
                    </div>

                    <div className="divide-y divide-slate-100 px-4">
                      {fields.map((field) => {
                        const badge =
                          field.fileType === 'GOOGLE SHEET - AUTO' ? 'AUTO URL' : field.fileType;
                        return (
                          <div key={field.key} className="py-3 space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                              <div className="flex flex-wrap items-center gap-2">
                                <code className="font-mono font-semibold text-slate-900">
                                  {field.key}
                                </code>
                                <span className="text-slate-500">{field.label}</span>
                                {field.ruleNote && (
                                  <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] text-amber-800">
                                    {field.ruleNote}
                                  </span>
                                )}
                              </div>
                              <span
                                className={`rounded border px-1.5 py-0 font-mono text-[10px] font-semibold ${
                                  field.fileType === 'GOOGLE SHEET - AUTO'
                                    ? 'border-blue-200 bg-blue-50 text-blue-700'
                                    : field.fileType === 'CSV'
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                    : 'border-slate-200 bg-slate-50 text-slate-600'
                                }`}
                              >
                                {badge}
                              </span>
                            </div>

                            <input
                              type="text"
                              value={draftPaths[field.key] ?? ''}
                              onChange={(e) =>
                                setDraftPaths((prev) => ({
                                  ...prev,
                                  [field.key]: e.target.value,
                                }))
                              }
                              aria-label={`${field.key} path`}
                              className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </div>
          ) : (
            <div className="space-y-4">
              {/* Top DND Mapping Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-600">
                  Select a lead list below to configure its DND exclusions.
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowAddCustom((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3 w-3 text-blue-600" aria-hidden="true" />
                    <span>Add Custom DND</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onResetAllDndMappings();
                      flashSaved('All reset to default');
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <RotateCcw className="h-3 w-3 text-slate-500" aria-hidden="true" />
                    <span>Reset All Default</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleClearAllLeads}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Clear All
                  </button>
                </div>
              </div>

              {/* Collapsible Add Custom DND Form */}
              {showAddCustom && (
                <div className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900">
                      Add Custom DND List / Google Sheet URL
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddCustom(false);
                        setCustomFormError(null);
                      }}
                      className="text-[11px] text-slate-500 hover:text-slate-800"
                    >
                      Close
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[10px] font-medium text-slate-500 mb-1">
                        List Identifier
                      </label>
                      <input
                        type="text"
                        value={customIdInput}
                        onChange={(e) => setCustomIdInput(e.target.value)}
                        placeholder="e.g. vip_opt_out_dnd"
                        className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-medium text-slate-500 mb-1">
                        Display Label
                      </label>
                      <input
                        type="text"
                        value={customLabelInput}
                        onChange={(e) => setCustomLabelInput(e.target.value)}
                        placeholder="e.g. VIP Opt-Out List"
                        className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] font-medium text-slate-500 mb-1">
                      File Path (.xlsx / .csv) or Google Sheet CSV URL
                    </label>
                    <input
                      type="text"
                      value={customPathInput}
                      onChange={(e) => setCustomPathInput(e.target.value)}
                      placeholder="H:/My Drive/Python/Telesales_Lead/custom_dnd.xlsx or https://docs.google.com/..."
                      className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                    />
                  </div>

                  {customFormError && (
                    <p className="text-[11px] font-medium text-red-600">{customFormError}</p>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleAddCustomSubmit}
                      className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-700"
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" />
                      <span>Add & Sync</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Clean 8-Lead Overview Selector Table (retention_lead first) */}
              <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] text-slate-500">
                      <th className="py-2 pl-4 pr-3 font-semibold">List Name</th>
                      <th className="py-2 px-3 font-semibold">File Source</th>
                      <th className="py-2 pl-3 pr-4 font-semibold text-right">DND Mapped</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {READY_LEAD_DEFINITIONS.map((leadDef) => {
                      const mapped = dndMappings[leadDef.id] ?? [];
                      const isSelected = leadDef.id === activeLeadDef.id;
                      const cleanSource = stripExtension(
                        getLeadSourceHint(leadDef.sourceKey, leadDef.defaultSourceHint)
                      );

                      return (
                        <tr
                          key={leadDef.id}
                          onClick={() => setSelectedLeadId(leadDef.id)}
                          className={`cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-blue-50/70'
                              : 'hover:bg-slate-50/80'
                          }`}
                        >
                          <td className="py-2 pl-4 pr-3 align-middle whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <span
                                className={`h-2 w-2 rounded-full ${
                                  isSelected ? 'bg-blue-600' : 'bg-transparent'
                                }`}
                                aria-hidden="true"
                              />
                              <code className="font-mono text-xs font-semibold text-slate-900">
                                {leadDef.id}
                              </code>
                              {leadDef.isPrimary && (
                                <span className="rounded border border-blue-200 bg-white px-1.5 py-0 font-mono text-[9px] font-semibold text-blue-700">
                                  PRIMARY
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="py-2 px-3 align-middle text-xs text-slate-600 whitespace-nowrap">
                            {cleanSource}
                          </td>

                          <td className="py-2 pl-3 pr-4 align-middle text-right">
                            {mapped.length === 0 ? (
                              <span className="font-mono text-[11px] text-slate-400">None</span>
                            ) : (
                              <div className="inline-flex items-center gap-1.5">
                                <span className="hidden sm:inline font-mono text-[10px] text-slate-500 truncate max-w-[180px]">
                                  {mapped.slice(0, 2).map(getDndDisplayKey).join(', ')}
                                  {mapped.length > 2 ? ` +${mapped.length - 2}` : ''}
                                </span>
                                <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-blue-700 tabular-nums">
                                  {mapped.length} DND
                                </span>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </section>

              {/* Focused Active Lead DND Mapper Card */}
              <section className="overflow-hidden rounded-lg border border-blue-200 bg-white">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-blue-100 bg-blue-50/40 px-4 py-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="font-mono text-xs font-bold text-slate-900">
                        {activeLeadDef.id}
                      </code>
                      <span
                        className={`rounded border px-1.5 py-0 font-mono text-[10px] font-semibold ${
                          activeLeadDef.fileType === 'CSV'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-slate-200 bg-white text-slate-600'
                        }`}
                      >
                        {activeLeadDef.fileType}
                      </span>
                      <span className="rounded border border-blue-200 bg-white px-1.5 py-0 font-mono text-[10px] font-semibold text-blue-700 tabular-nums">
                        {activeLeadMappedIds.length} active
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 truncate">
                      {getLeadSourceHint(activeLeadDef.sourceKey, activeLeadDef.defaultSourceHint)}
                      {activeLeadDef.dynamicSourceHint
                        ? ` / ${activeLeadDef.dynamicSourceHint}`
                        : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleSelectAllForLead(activeLeadDef.id)}
                      className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                    >
                      Select All DND
                    </button>
                    <button
                      type="button"
                      onClick={() => handleResetDefaultForLead(activeLeadDef.id)}
                      className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                    >
                      Reset to Default
                    </button>
                    <button
                      type="button"
                      onClick={() => handleClearForLead(activeLeadDef.id)}
                      className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="p-4 space-y-4">
                  {renderCategoryGroup('System DND Lists', 'system')}
                  {renderCategoryGroup('Call Details (Dial / Answer)', 'call_details')}
                  {renderCategoryGroup('Acquisition Excludes', 'acquisition')}
                  {renderCategoryGroup('Custom DND Sources', 'custom')}
                </div>
              </section>
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-6 py-3.5">
          <button
            type="button"
            onClick={async () => {
              setDraftPaths({ ...DEFAULT_PATHS });
              await onResetDefaults();
            }}
            disabled={isSaving}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset Default Paths</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => onSavePaths(draftPaths)}
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isSaving ? 'Saving...' : 'Save Paths'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
