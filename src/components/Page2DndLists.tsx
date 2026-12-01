import { useCallback, useEffect, useState } from 'react';
import { Eye } from 'lucide-react';
import type {
  CallDetailsFilterConfig,
  DateRangeRule,
  MsisdnListId,
  MsisdnListSummary,
  MsisdnListsResponse,
} from '../types';
import { MsisdnViewModal } from './MsisdnViewModal';

interface Page2DndListsProps {
  filters: CallDetailsFilterConfig;
  onChangeFilters: (next: CallDetailsFilterConfig) => void;
  dataVersion: number;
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

interface FilterRowProps {
  label: string;
  rule: DateRangeRule;
  onChangeRule: (next: DateRangeRule) => void;
}

function FilterRow({ label, rule, onChangeRule }: FilterRowProps) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-[110px_84px_1fr_1fr] items-end gap-2.5 py-2.5">
      <div className="text-xs font-semibold text-slate-900 pb-1.5">{label}</div>

      <div>
        <label className="block text-[10px] font-medium uppercase tracking-wide text-slate-500 mb-1">
          Days
        </label>
        <input
          type="number"
          min={0}
          max={3650}
          value={rule.days}
          onChange={(e) => onChangeRule(updateRuleByDays(rule, Number(e.target.value)))}
          aria-label={`${label} Days`}
          className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
        />
      </div>

      <div>
        <label className="block text-[10px] font-medium uppercase tracking-wide text-slate-500 mb-1">
          Start Date
        </label>
        <input
          type="date"
          value={rule.startDate}
          max={rule.endDate}
          onChange={(e) => onChangeRule(updateRuleByStartDate(rule, e.target.value))}
          aria-label={`${label} Start Date`}
          className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-xs text-slate-800 tabular-nums focus:border-blue-600 focus:outline-none"
        />
      </div>

      <div>
        <label className="block text-[10px] font-medium uppercase tracking-wide text-slate-500 mb-1">
          End Date
        </label>
        <input
          type="date"
          value={rule.endDate}
          onChange={(e) => onChangeRule(updateRuleByEndDate(rule, e.target.value))}
          aria-label={`${label} End Date`}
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
}: Page2DndListsProps) {
  const [listsData, setListsData] = useState<MsisdnListsResponse | null>(null);
  const [modalTarget, setModalTarget] = useState<{
    id: MsisdnListId;
    title: string;
  } | null>(null);

  const fetchLists = useCallback(async (cfg: CallDetailsFilterConfig) => {
    const res = await fetch('/api/msisdn-lists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filters: cfg }),
    });
    if (res.ok) {
      const json: MsisdnListsResponse = await res.json();
      setListsData(json);
    }
  }, []);

  useEffect(() => {
    fetchLists(filters);
  }, [filters, dataVersion, fetchLists]);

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
                    disabled={item.rowCount === 0}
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
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <h2 className="text-xs font-bold tracking-wide text-slate-900">
              1. ACQUISITION
            </h2>
            <span className="font-mono text-[11px] text-slate-500">
              Sheet1 = Dial · Sheet2 = Answer
            </span>
          </div>
          <div className="divide-y divide-slate-100">
            <FilterRow
              label="Dial (Sheet1)"
              rule={filters.acquisition.dial}
              onChangeRule={(next) =>
                onChangeFilters({
                  ...filters,
                  acquisition: { ...filters.acquisition, dial: next },
                })
              }
            />
            <FilterRow
              label="Answer (Sheet2)"
              rule={filters.acquisition.answer}
              onChangeRule={(next) =>
                onChangeFilters({
                  ...filters,
                  acquisition: { ...filters.acquisition, answer: next },
                })
              }
            />
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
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
              label="Dial (Sheet1)"
              rule={filters.retention.dial}
              onChangeRule={(next) =>
                onChangeFilters({
                  ...filters,
                  retention: { ...filters.retention, dial: next },
                })
              }
            />
            <FilterRow
              label="Answer (Sheet2)"
              rule={filters.retention.answer}
              onChangeRule={(next) =>
                onChangeFilters({
                  ...filters,
                  retention: { ...filters.retention, answer: next },
                })
              }
            />
          </div>
        </div>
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
