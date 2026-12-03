import { memo, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Check, Eye, Plus, X } from 'lucide-react';
import { computeClientMsisdnLists } from '../lib/clientProcessor';
import type {
  CallDetailsFilterConfig,
  CustomPathDefinition,
  DateRangeRule,
  MsisdnListId,
  MsisdnListSummary,
} from '../types';
import { MsisdnViewModal } from './MsisdnViewModal';

interface Page2DndListsProps {
  filters: CallDetailsFilterConfig;
  onChangeFilters: (next: CallDetailsFilterConfig) => void;
  dataVersion: number;
  isProcessing: boolean;
  isActivePage?: boolean;
  customPaths?: CustomPathDefinition[];
}

interface AppliedFilterPreset {
  id: string;
  label: string;
  filters: CallDetailsFilterConfig;
}

function getTodayIsoLocal(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const utc = Date.UTC(parts[0], parts[1] - 1, parts[2]) + deltaDays * 86400000;
  const d = new Date(utc);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function diffDaysIso(endIso: string, startIso: string): number {
  const ep = endIso.split('-').map(Number);
  const sp = startIso.split('-').map(Number);
  if (ep.length !== 3 || sp.length !== 3) return 0;
  const endMs = Date.UTC(ep[0], ep[1] - 1, ep[2]);
  const startMs = Date.UTC(sp[0], sp[1] - 1, sp[2]);
  return Math.max(0, Math.round((endMs - startMs) / 86400000));
}

function updateRuleByDays(rule: DateRangeRule, daysRaw: number): DateRangeRule {
  const days = Math.max(0, Math.min(3650, Math.floor(Number.isFinite(daysRaw) ? daysRaw : 0)));
  const effectiveEnd = rule.isCustomEndDate ? rule.endDate : getTodayIsoLocal();
  return {
    days,
    endDate: effectiveEnd,
    startDate: addDaysIso(effectiveEnd, -days),
    isCustomEndDate: Boolean(rule.isCustomEndDate),
  };
}

function updateRuleByEndDate(rule: DateRangeRule, endDate: string): DateRangeRule {
  if (!endDate) return rule;
  return {
    days: rule.days,
    endDate,
    startDate: addDaysIso(endDate, -rule.days),
    isCustomEndDate: endDate !== getTodayIsoLocal(),
  };
}

function updateRuleByStartDate(rule: DateRangeRule, startDate: string): DateRangeRule {
  if (!startDate) return rule;
  return {
    days: diffDaysIso(rule.endDate, startDate),
    startDate,
    endDate: rule.endDate,
    isCustomEndDate: Boolean(rule.isCustomEndDate),
  };
}

function rulesEqual(a: DateRangeRule, b: DateRangeRule): boolean {
  return (
    a.days === b.days &&
    a.startDate === b.startDate &&
    a.endDate === b.endDate &&
    Boolean(a.isCustomEndDate) === Boolean(b.isCustomEndDate)
  );
}

function cloneFilters(f: CallDetailsFilterConfig): CallDetailsFilterConfig {
  return {
    acquisition: {
      acquisition_dial: { ...f.acquisition.acquisition_dial },
      acquisition_ans: { ...f.acquisition.acquisition_ans },
    },
    retention: {
      retention_dial: { ...f.retention.retention_dial },
      retention_ans: { ...f.retention.retention_ans },
    },
  };
}

function buildFilterSignature(f: CallDetailsFilterConfig): string {
  return [
    f.acquisition.acquisition_dial.days,
    f.acquisition.acquisition_dial.startDate,
    f.acquisition.acquisition_dial.endDate,
    f.acquisition.acquisition_ans.days,
    f.acquisition.acquisition_ans.startDate,
    f.acquisition.acquisition_ans.endDate,
    f.retention.retention_dial.days,
    f.retention.retention_dial.startDate,
    f.retention.retention_dial.endDate,
    f.retention.retention_ans.days,
    f.retention.retention_ans.startDate,
    f.retention.retention_ans.endDate,
  ].join('|');
}

function buildFilterLabel(f: CallDetailsFilterConfig): string {
  return `Acq ${f.acquisition.acquisition_dial.days}d/${f.acquisition.acquisition_ans.days}d · Ret ${f.retention.retention_dial.days}d/${f.retention.retention_ans.days}d`;
}

interface FilterRowProps {
  fieldKey: string;
  label: string;
  subLabel?: string;
  rule: DateRangeRule;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  onChangeRule: (next: DateRangeRule) => void;
}

function FilterRow({ fieldKey, label, subLabel, rule, inputRef, onChangeRule }: FilterRowProps) {
  const [daysInput, setDaysInput] = useState<string>(String(rule.days));

  useEffect(() => {
    setDaysInput((prev) => {
      if (prev === '' && rule.days === 0) return prev;
      return String(rule.days);
    });
  }, [rule.days]);

  return (
    <div className="grid grid-cols-1 sm:grid-cols-[155px_80px_1fr_1fr] items-end gap-2.5 py-2.5">
      <div className="pb-1.5">
        <div className="text-xs font-semibold text-slate-900 font-mono leading-tight">
          {label}
        </div>
        {subLabel && (
          <div className="text-[10px] font-medium text-slate-500 font-mono leading-tight mt-0.5">
            {subLabel}
          </div>
        )}
      </div>

      <div>
        <label
          htmlFor={`${fieldKey}_days`}
          className="block text-[10px] font-medium uppercase tracking-wide text-slate-500 mb-1"
        >
          Days
        </label>
        <input
          ref={inputRef}
          id={`${fieldKey}_days`}
          name={`${fieldKey}_days`}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={4}
          value={daysInput}
          onChange={(e) => {
            const digitsOnly = e.target.value.replace(/\D/g, '');
            if (digitsOnly === '') {
              setDaysInput('');
              onChangeRule(updateRuleByDays(rule, 0));
              return;
            }
            const numeric = Math.min(3650, parseInt(digitsOnly, 10));
            setDaysInput(String(numeric));
            onChangeRule(updateRuleByDays(rule, numeric));
          }}
          onBlur={() => {
            if (daysInput === '') {
              setDaysInput('0');
              onChangeRule(updateRuleByDays(rule, 0));
            }
          }}
          aria-label={`${fieldKey} Days`}
          className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
        />
      </div>

      <div>
        <label
          htmlFor={`${fieldKey}_start`}
          className="block text-[10px] font-medium uppercase tracking-wide text-slate-500 mb-1"
        >
          Start Date
        </label>
        <input
          id={`${fieldKey}_start`}
          name={`${fieldKey}_start`}
          type="date"
          value={rule.startDate}
          max={rule.endDate}
          onChange={(e) => onChangeRule(updateRuleByStartDate(rule, e.target.value))}
          aria-label={`${fieldKey} Start Date`}
          className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-xs text-slate-800 tabular-nums focus:border-blue-600 focus:outline-none"
        />
      </div>

      <div>
        <label
          htmlFor={`${fieldKey}_end`}
          className="block text-[10px] font-medium uppercase tracking-wide text-slate-500 mb-1"
        >
          End Date
        </label>
        <input
          id={`${fieldKey}_end`}
          name={`${fieldKey}_end`}
          type="date"
          value={rule.endDate}
          onChange={(e) => onChangeRule(updateRuleByEndDate(rule, e.target.value))}
          aria-label={`${fieldKey} End Date`}
          className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-xs text-slate-800 tabular-nums focus:border-blue-600 focus:outline-none"
        />
      </div>
    </div>
  );
}

const CALL_LIST_IDS = new Set<string>([
  'acquisition_dial',
  'acquisition_ans',
  'retention_dial',
  'retention_ans',
]);

export const Page2DndLists = memo(function Page2DndLists({
  filters,
  onChangeFilters,
  dataVersion,
  isProcessing,
  isActivePage = true,
  customPaths = [],
}: Page2DndListsProps) {
  const [acqDraft, setAcqDraft] = useState(filters.acquisition);
  const [retDraft, setRetDraft] = useState(filters.retention);
  const [appliedPresets, setAppliedPresets] = useState<AppliedFilterPreset[]>([]);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [hasAppliedOnce, setHasAppliedOnce] = useState(false);
  const [modalTarget, setModalTarget] = useState<{
    id: MsisdnListId;
    title: string;
  } | null>(null);
  const firstDaysInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setAcqDraft(filters.acquisition);
  }, [filters.acquisition]);

  useEffect(() => {
    setRetDraft(filters.retention);
  }, [filters.retention]);

  const listsCacheRef = useRef<{
    deps: [CallDetailsFilterConfig, number, CustomPathDefinition[]];
    value: ReturnType<typeof computeClientMsisdnLists>;
  } | null>(null);

  const listsData = useMemo(() => {
    const cached = listsCacheRef.current;
    if (
      cached &&
      Object.is(cached.deps[0], filters) &&
      Object.is(cached.deps[1], dataVersion) &&
      Object.is(cached.deps[2], customPaths)
    ) {
      return cached.value;
    }
    if (!isActivePage && cached) {
      return cached.value;
    }
    const nextVal = computeClientMsisdnLists(filters, customPaths);
    listsCacheRef.current = {
      deps: [filters, dataVersion, customPaths],
      value: nextVal,
    };
    return nextVal;
  }, [filters, dataVersion, customPaths, isActivePage]);

  const isAcqDirty =
    !rulesEqual(acqDraft.acquisition_dial, filters.acquisition.acquisition_dial) ||
    !rulesEqual(acqDraft.acquisition_ans, filters.acquisition.acquisition_ans);

  const isRetDirty =
    !rulesEqual(retDraft.retention_dial, filters.retention.retention_dial) ||
    !rulesEqual(retDraft.retention_ans, filters.retention.retention_ans);

  const isAnyDirty = isAcqDirty || isRetDirty;

  const handleApplyAllFilters = (e: FormEvent) => {
    e.preventDefault();
    const nextFilters = cloneFilters({
      acquisition: acqDraft,
      retention: retDraft,
    });
    onChangeFilters(nextFilters);
    const sig = buildFilterSignature(nextFilters);
    setHasAppliedOnce(true);
    setAppliedPresets((prev) => {
      if (prev.some((p) => p.id === sig)) return prev;
      return [
        ...prev,
        {
          id: sig,
          label: buildFilterLabel(nextFilters),
          filters: nextFilters,
        },
      ];
    });
    setActivePresetId(sig);
  };

  const handleSelectPreset = (preset: AppliedFilterPreset) => {
    const cloned = cloneFilters(preset.filters);
    setAcqDraft(cloned.acquisition);
    setRetDraft(cloned.retention);
    setActivePresetId(preset.id);
    onChangeFilters(cloned);
  };

  const handleRemovePreset = (id: string) => {
    setAppliedPresets((prev) => prev.filter((p) => p.id !== id));
    if (activePresetId === id) {
      setActivePresetId(null);
    }
  };

  const handleStartNewFilter = () => {
    setActivePresetId(null);
    firstDaysInputRef.current?.focus();
    firstDaysInputRef.current?.select();
  };

  const callSummaryItems = useMemo(() => {
    const dndMap = new Map((listsData?.dndLists ?? []).map((item) => [item.id, item]));
    return [
      {
        id: 'acquisition_dial' as MsisdnListId,
        title: 'Acquisition Dialed',
        label: 'acquisition_dial',
        sheet: 'Sheet 1',
        category: 'Acquisition',
        theme: 'blue',
        rule: filters.acquisition.acquisition_dial,
        count: dndMap.get('acquisition_dial')?.rowCount ?? 0,
      },
      {
        id: 'acquisition_ans' as MsisdnListId,
        title: 'Acquisition Answered',
        label: 'acquisition_ans',
        sheet: 'Sheet 2',
        category: 'Acquisition',
        theme: 'indigo',
        rule: filters.acquisition.acquisition_ans,
        count: dndMap.get('acquisition_ans')?.rowCount ?? 0,
      },
      {
        id: 'retention_dial' as MsisdnListId,
        title: 'retention_dial',
        label: 'retention_dial',
        sheet: 'Sheet 1',
        category: 'Retention',
        theme: 'purple',
        rule: filters.retention.retention_dial,
        count: dndMap.get('retention_dial')?.rowCount ?? 0,
      },
      {
        id: 'retention_ans' as MsisdnListId,
        title: 'retention_ans',
        label: 'retention_ans',
        sheet: 'Sheet 2',
        category: 'Retention',
        theme: 'emerald',
        rule: filters.retention.retention_ans,
        count: dndMap.get('retention_ans')?.rowCount ?? 0,
      },
    ];
  }, [listsData, filters]);

  const totalDndRows = useMemo(
    () => (listsData?.dndLists ?? []).reduce((sum, item) => sum + item.rowCount, 0),
    [listsData]
  );

  const totalLeadMsisdnRows = useMemo(
    () => (listsData?.readyMsisdnLists ?? []).reduce((sum, item) => sum + item.rowCount, 0),
    [listsData]
  );

  const renderCompactTable = (title: string, rows: MsisdnListSummary[]) => (
    <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/70 px-4 py-3">
        <h2 className="text-xs font-bold text-slate-900">{title}</h2>
        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
          {rows.length} lists
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-white text-[11px] text-slate-500">
              <th className="py-2 pl-4 pr-3 font-semibold">List Name</th>
              <th className="py-2 px-3 font-semibold whitespace-nowrap w-28">Row Count</th>
              <th className="py-2 pl-3 pr-4 font-semibold text-right whitespace-nowrap w-24">
                Preview
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((item) => {
              const isCallItem = CALL_LIST_IDS.has(item.id);
              const daysMatch = isCallItem ? /\((\d+d)\)/.exec(item.sourceLabel) : null;
              return (
                <tr key={item.id} className="hover:bg-slate-50/70">
                  <td className="py-2 pl-4 pr-3 align-middle">
                    <div className="flex items-center gap-2">
                      <code className="font-mono text-xs font-semibold text-slate-900">
                        {item.id}
                      </code>
                      {daysMatch && (
                        <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0 font-mono text-[10px] font-semibold text-blue-700 tabular-nums">
                          {daysMatch[1]}
                        </span>
                      )}
                    </div>
                  </td>

                  <td className="py-2 px-3 align-middle font-mono text-xs font-semibold text-slate-800 tabular-nums whitespace-nowrap">
                    {item.rowCount.toLocaleString()}
                  </td>

                  <td className="py-2 pl-3 pr-4 align-middle text-right whitespace-nowrap">
                    <button
                      type="button"
                      disabled={isProcessing || item.rowCount === 0}
                      onClick={() =>
                        setModalTarget({ id: item.id, title: item.sourceLabel })
                      }
                      className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-40"
                    >
                      <Eye className="h-3 w-3 text-slate-500" aria-hidden="true" />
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
  );

  return (
    <div className="space-y-5">
      {/* Top Compact Date Filters: ACQUISITION & RETENTION with single unified Apply button */}
      <form
        onSubmit={handleApplyAllFilters}
        aria-label="Call Details Date Filters"
        className="space-y-3"
      >
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <h2 className="text-xs font-bold tracking-wide text-slate-900">
                ACQUISITION
              </h2>
              <span className="font-mono text-[11px] text-slate-500">
                Sheet1 = acquisition_dial · Sheet2 = acquisition_ans
              </span>
            </div>
            <div className="divide-y divide-slate-100">
              <FilterRow
                fieldKey="acquisition_dial"
                label="acquisition_dial"
                rule={acqDraft.acquisition_dial}
                inputRef={firstDaysInputRef}
                onChangeRule={(next) =>
                  setAcqDraft((prev) => ({ ...prev, acquisition_dial: next }))
                }
              />
              <FilterRow
                fieldKey="acquisition_ans"
                label="acquisition_ans"
                rule={acqDraft.acquisition_ans}
                onChangeRule={(next) =>
                  setAcqDraft((prev) => ({ ...prev, acquisition_ans: next }))
                }
              />
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <h2 className="text-xs font-bold tracking-wide text-slate-900">
                RETENTION
              </h2>
              <span className="font-mono text-[11px] text-slate-500">
                Sheet1 = retention_dial · Sheet2 = retention_ans
              </span>
            </div>
            <div className="divide-y divide-slate-100">
              <FilterRow
                fieldKey="retention_dial"
                label="retention_dial"
                rule={retDraft.retention_dial}
                onChangeRule={(next) =>
                  setRetDraft((prev) => ({ ...prev, retention_dial: next }))
                }
              />
              <FilterRow
                fieldKey="retention_ans"
                label="retention_ans"
                rule={retDraft.retention_ans}
                onChangeRule={(next) =>
                  setRetDraft((prev) => ({ ...prev, retention_ans: next }))
                }
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
              {isAnyDirty
                ? 'Date range modified — click Apply Date Filters & Calculate to update counts'
                : `Applied: ${buildFilterLabel(filters)}`}
            </span>

            {hasAppliedOnce && (
              <button
                type="button"
                onClick={handleStartNewFilter}
                className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700 transition-colors hover:bg-blue-100"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                <span>New Filter</span>
              </button>
            )}
          </div>

          <button
            type="submit"
            disabled={isProcessing}
            aria-label="Apply Date Filters & Calculate"
            className={`inline-flex items-center gap-1.5 rounded-md px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-50 ${
              isAnyDirty
                ? 'border border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
                : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {!isAnyDirty && <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />}
            <span>Apply Date Filters &amp; Calculate</span>
          </button>
        </div>

        {/* Applied Filter Preset Buttons */}
        {appliedPresets.length > 0 && (
          <div
            aria-label="Applied Filters"
            className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5"
          >
            <span className="text-[11px] font-semibold text-slate-600 mr-1">
              Active Filters:
            </span>
            {appliedPresets.map((preset) => {
              const isSelected = activePresetId === preset.id && !isAnyDirty;
              return (
                <div
                  key={preset.id}
                  className={`inline-flex items-center rounded-md border text-[11px] font-mono transition-colors ${
                    isSelected
                      ? 'border-blue-600 bg-blue-600 text-white font-semibold'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-blue-300 hover:bg-blue-50/50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectPreset(preset)}
                    className="px-2.5 py-1 tabular-nums"
                  >
                    {preset.label}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemovePreset(preset.id)}
                    aria-label={`Remove filter ${preset.label}`}
                    className={`pr-2 pl-0.5 py-1 opacity-75 hover:opacity-100 ${
                      isSelected ? 'text-white' : 'text-slate-500'
                    }`}
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </form>

      {/* Live Call Details & MSISDN Summary */}
      <section
        aria-label="DND & Call Details Summary"
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <span className="flex h-2.5 w-2.5 rounded-full bg-blue-600 ring-4 ring-blue-50" />
              Filter Summary &amp; Call Exclusions
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Live exclusion counts calculated from Call Details history &amp; DND datasets
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-2 rounded-lg border border-amber-200/80 bg-amber-50/80 px-3.5 py-1.5 shadow-2xs">
              <span className="h-2 w-2 rounded-full bg-amber-500" />
              <span className="text-xs font-medium text-slate-700">Total DND Exclusions:</span>
              <span className="font-mono text-sm font-extrabold text-amber-950 tabular-nums">
                {totalDndRows.toLocaleString()}
              </span>
            </div>

            <div className="flex items-center gap-2 rounded-lg border border-emerald-200/80 bg-emerald-50/80 px-3.5 py-1.5 shadow-2xs">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              <span className="text-xs font-medium text-slate-700">Total Source Leads:</span>
              <span className="font-mono text-sm font-extrabold text-emerald-950 tabular-nums">
                {totalLeadMsisdnRows.toLocaleString()}
              </span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {callSummaryItems.map((item) => (
            <div
              key={item.id}
              className="group relative flex flex-col justify-between rounded-xl border border-slate-200/90 bg-gradient-to-b from-white to-slate-50/60 p-4 transition-all duration-150 hover:border-slate-300 hover:shadow-xs"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-col min-w-0">
                    <span className="text-xs font-bold text-slate-900 truncate">
                      {item.title}
                    </span>
                    <span className="font-mono text-[10px] text-slate-400">
                      {item.label} · {item.sheet}
                    </span>
                  </div>
                  <span className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-bold text-blue-700 tabular-nums shadow-2xs shrink-0">
                    {item.rule.days} Days
                  </span>
                </div>

                <div className="mt-3.5 flex items-baseline justify-between">
                  <div>
                    <div className="font-mono text-2xl font-black text-slate-900 tracking-tight tabular-nums">
                      {item.count.toLocaleString()}
                    </div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mt-0.5">
                      Excluded Numbers
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isProcessing || item.count === 0}
                    onClick={() =>
                      setModalTarget({ id: item.id, title: item.title })
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 shadow-2xs hover:bg-slate-50 hover:text-slate-900 disabled:opacity-30 transition-colors"
                  >
                    <Eye className="h-3 w-3 text-slate-400" aria-hidden="true" />
                    <span>View</span>
                  </button>
                </div>
              </div>

              <div className="mt-3.5 pt-2.5 border-t border-slate-100 flex items-center justify-between font-mono text-[10px] text-slate-500 tabular-nums">
                <span className="text-slate-400">Filter Range:</span>
                <span className="font-medium text-slate-700 bg-white px-1.5 py-0.5 rounded border border-slate-200/80 shadow-2xs">
                  {item.rule.startDate} → {item.rule.endDate}
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Clean Side-by-Side Tables: DND Lists & Lead MSISDN List */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {renderCompactTable('DND Lists', listsData?.dndLists ?? [])}
        {renderCompactTable('Lead MSISDN List', listsData?.readyMsisdnLists ?? [])}
      </div>

      <MsisdnViewModal
        listId={modalTarget?.id ?? null}
        title={modalTarget?.title ?? ''}
        onClose={() => setModalTarget(null)}
      />
    </div>
  );
});
