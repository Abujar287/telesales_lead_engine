import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Check, Eye } from 'lucide-react';
import { computeClientMsisdnLists } from '../lib/clientProcessor';
import type {
  CallDetailsFilterConfig,
  CustomDndSource,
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
  customDndSources?: CustomDndSource[];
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
  const days = Math.max(0, Math.floor(Number.isFinite(daysRaw) ? daysRaw : 0));
  return {
    days,
    endDate: rule.endDate,
    startDate: addDaysIso(rule.endDate, -days),
  };
}

function updateRuleByEndDate(rule: DateRangeRule, endDate: string): DateRangeRule {
  if (!endDate) return rule;
  return {
    days: rule.days,
    endDate,
    startDate: addDaysIso(endDate, -rule.days),
  };
}

function updateRuleByStartDate(rule: DateRangeRule, startDate: string): DateRangeRule {
  if (!startDate) return rule;
  return {
    days: diffDaysIso(rule.endDate, startDate),
    startDate,
    endDate: rule.endDate,
  };
}

function rulesEqual(a: DateRangeRule, b: DateRangeRule): boolean {
  return a.days === b.days && a.startDate === b.startDate && a.endDate === b.endDate;
}

interface FilterRowProps {
  fieldKey: string;
  label: string;
  rule: DateRangeRule;
  onChangeRule: (next: DateRangeRule) => void;
}

function FilterRow({ fieldKey, label, rule, onChangeRule }: FilterRowProps) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-[155px_80px_1fr_1fr] items-end gap-2.5 py-2.5">
      <div className="text-xs font-semibold text-slate-900 pb-1.5 font-mono">{label}</div>

      <div>
        <label
          htmlFor={`${fieldKey}_days`}
          className="block text-[10px] font-medium uppercase tracking-wide text-slate-500 mb-1"
        >
          Days
        </label>
        <input
          id={`${fieldKey}_days`}
          name={`${fieldKey}_days`}
          type="number"
          min={0}
          max={3650}
          value={rule.days}
          onChange={(e) => onChangeRule(updateRuleByDays(rule, Number(e.target.value)))}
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

export function Page2DndLists({
  filters,
  onChangeFilters,
  dataVersion,
  isProcessing,
  customDndSources = [],
}: Page2DndListsProps) {
  const [acqDraft, setAcqDraft] = useState(filters.acquisition);
  const [retDraft, setRetDraft] = useState(filters.retention);
  const [modalTarget, setModalTarget] = useState<{
    id: MsisdnListId;
    title: string;
  } | null>(null);

  useEffect(() => {
    setAcqDraft(filters.acquisition);
  }, [filters.acquisition]);

  useEffect(() => {
    setRetDraft(filters.retention);
  }, [filters.retention]);

  const listsData = useMemo(() => {
    void dataVersion;
    return computeClientMsisdnLists(filters, customDndSources);
  }, [filters, dataVersion, customDndSources]);

  const isAcqDirty =
    !rulesEqual(acqDraft.acquisition_dial, filters.acquisition.acquisition_dial) ||
    !rulesEqual(acqDraft.acquisition_ans, filters.acquisition.acquisition_ans);

  const isRetDirty =
    !rulesEqual(retDraft.dial, filters.retention.dial) ||
    !rulesEqual(retDraft.answer, filters.retention.answer);

  const handleSubmitAcq = (e: FormEvent) => {
    e.preventDefault();
    onChangeFilters({
      ...filters,
      acquisition: acqDraft,
    });
  };

  const handleSubmitRet = (e: FormEvent) => {
    e.preventDefault();
    onChangeFilters({
      ...filters,
      retention: retDraft,
    });
  };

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
            {rows.map((item) => (
              <tr key={item.id} className="hover:bg-slate-50/70">
                <td className="py-2 pl-4 pr-3 align-middle">
                  <code className="font-mono text-xs font-semibold text-slate-900">
                    {item.id}
                  </code>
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
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );

  return (
    <div className="space-y-6">
      {/* Top Compact Date Filters: 1. ACQUISITION & 2. RETENTION */}
      <section aria-label="Call Details Date Filters" className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <form
          onSubmit={handleSubmitAcq}
          className="rounded-lg border border-slate-200 bg-white p-4"
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <h2 className="text-xs font-bold tracking-wide text-slate-900">
              1. ACQUISITION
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
          <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-3">
            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
              {isAcqDirty
                ? 'Unsaved day range — click Submit to apply'
                : `Applied: ${filters.acquisition.acquisition_dial.days}d acquisition_dial · ${filters.acquisition.acquisition_ans.days}d acquisition_ans`}
            </span>
            <button
              type="submit"
              aria-label="Submit Acquisition Filter"
              className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                isAcqDirty
                  ? 'border border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {!isAcqDirty && <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />}
              <span>Submit</span>
            </button>
          </div>
        </form>

        <form
          onSubmit={handleSubmitRet}
          className="rounded-lg border border-slate-200 bg-white p-4"
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <h2 className="text-xs font-bold tracking-wide text-slate-900">
              2. RETENTION
            </h2>
            <span className="font-mono text-[11px] text-slate-500">
              Sheet1 = Dial · Sheet2 = Answer
            </span>
          </div>
          <div className="divide-y divide-slate-100">
            <FilterRow
              fieldKey="retention_dial"
              label="Dial (Sheet1)"
              rule={retDraft.dial}
              onChangeRule={(next) =>
                setRetDraft((prev) => ({ ...prev, dial: next }))
              }
            />
            <FilterRow
              fieldKey="retention_ans"
              label="Answer (Sheet2)"
              rule={retDraft.answer}
              onChangeRule={(next) =>
                setRetDraft((prev) => ({ ...prev, answer: next }))
              }
            />
          </div>
          <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-3">
            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
              {isRetDirty
                ? 'Unsaved day range — click Submit to apply'
                : `Applied: ${filters.retention.dial.days}d Dial · ${filters.retention.answer.days}d Answer`}
            </span>
            <button
              type="submit"
              aria-label="Submit Retention Filter"
              className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                isRetDirty
                  ? 'border border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {!isRetDirty && <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />}
              <span>Submit</span>
            </button>
          </div>
        </form>
      </section>

      {/* Clean Side-by-Side Tables: DND Lists & Ready MSISDN Lists (No Combined Pool) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {renderCompactTable('DND Lists', listsData?.dndLists ?? [])}
        {renderCompactTable('Ready MSISDN Lists', listsData?.readyMsisdnLists ?? [])}
      </div>

      <MsisdnViewModal
        listId={modalTarget?.id ?? null}
        title={modalTarget?.title ?? ''}
        onClose={() => setModalTarget(null)}
      />
    </div>
  );
}
