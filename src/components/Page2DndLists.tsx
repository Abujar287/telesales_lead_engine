import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Eye, RefreshCw, Shuffle } from 'lucide-react';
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
  shuffleLeadLists: boolean;
  onToggleShuffle: () => void;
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
  sheetHint: string;
  rule: DateRangeRule;
  onChangeRule: (next: DateRangeRule) => void;
}

function FilterRow({ label, sheetHint, rule, onChangeRule }: FilterRowProps) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-[minmax(140px,1.2fr)_88px_1fr_1fr] items-end gap-2.5 py-2.5">
      <div className="space-y-0.5">
        <div className="text-xs font-semibold text-slate-900">{label}</div>
        <div className="font-mono text-[10px] text-slate-500">{sheetHint}</div>
      </div>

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
  shuffleLeadLists,
  onToggleShuffle,
  dataVersion,
}: Page2DndListsProps) {
  const [listsData, setListsData] = useState<MsisdnListsResponse | null>(null);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [copiedId, setCopiedId] = useState<MsisdnListId | null>(null);
  const [modalTarget, setModalTarget] = useState<{
    id: MsisdnListId;
    title: string;
    shuffled: boolean;
  } | null>(null);
  const [reshuffleNonce, setReshuffleNonce] = useState<number>(0);

  const fetchLists = useCallback(async (cfg: CallDetailsFilterConfig) => {
    setIsSyncing(true);
    try {
      const res = await fetch('/api/msisdn-lists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filters: cfg }),
      });
      if (res.ok) {
        const json: MsisdnListsResponse = await res.json();
        setListsData(json);
      }
    } finally {
      setIsSyncing(false);
    }
  }, []);

  useEffect(() => {
    fetchLists(filters);
  }, [filters, dataVersion, fetchLists]);

  const handleCopyList = async (listId: MsisdnListId, useShuffle: boolean) => {
    try {
      const reshuffleParam = useShuffle && reshuffleNonce > 0 ? '&reshuffle=false' : '';
      const res = await fetch(
        `/api/msisdn-list/export?listId=${encodeURIComponent(listId)}&shuffled=${String(useShuffle)}&format=txt${reshuffleParam}`
      );
      if (!res.ok) return;
      const text = await res.text();
      await navigator.clipboard.writeText(text);
      setCopiedId(listId);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === listId ? null : prev));
      }, 1500);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleReshuffleNow = async () => {
    if (!shuffleLeadLists) {
      onToggleShuffle();
    }
    setReshuffleNonce((n) => n + 1);
    await fetch(
      `/api/msisdn-list/export?listId=combined_lead_pool&shuffled=true&reshuffle=true&format=json`
    ).catch(() => {});
  };

  const renderListRow = (item: MsisdnListSummary, useShuffle: boolean) => {
    const isCallFilter = item.sourceBadge === 'Call Filter';
    const isCopied = copiedId === item.id;

    return (
      <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
        <td className="py-2.5 pl-5 pr-3 align-middle">
          <div className="flex flex-wrap items-center gap-2">
            <code className="font-mono text-xs font-semibold text-slate-900">
              {item.id}
            </code>
            {!item.isLoaded && (
              <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                Not loaded
              </span>
            )}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {item.sourceLabel}
            {item.ruleDetail ? ` · ${item.ruleDetail}` : ''}
          </div>
        </td>

        <td className="py-2.5 px-3 align-middle whitespace-nowrap">
          <span
            className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-medium ${
              isCallFilter
                ? 'border-amber-200 bg-amber-50 text-amber-800'
                : item.sourceBadge === 'Exclude File'
                ? 'border-slate-200 bg-slate-100 text-slate-700'
                : item.sourceBadge === 'Combined Pool'
                ? 'border-blue-200 bg-blue-50 text-blue-700'
                : 'border-emerald-200 bg-emerald-50 text-emerald-700'
            }`}
          >
            {item.sourceBadge}
          </span>
        </td>

        <td className="py-2.5 px-3 align-middle font-mono text-xs font-bold text-slate-900 tabular-nums whitespace-nowrap">
          {item.uniqueCount.toLocaleString()}
          <span className="ml-1.5 text-[10px] font-normal text-slate-400">
            (raw {item.rawRowCount.toLocaleString()})
          </span>
        </td>

        <td className="py-2.5 pl-3 pr-5 align-middle text-right whitespace-nowrap">
          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              disabled={item.uniqueCount === 0}
              onClick={() => handleCopyList(item.id, useShuffle)}
              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              {isCopied ? (
                <>
                  <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                  <span className="text-emerald-700">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3 text-slate-500" aria-hidden="true" />
                  <span>Copy</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={item.uniqueCount === 0}
              onClick={() =>
                setModalTarget({
                  id: item.id,
                  title: item.sourceLabel,
                  shuffled: useShuffle,
                })
              }
              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-40"
            >
              <Eye className="h-3 w-3 text-slate-500" aria-hidden="true" />
              <span>View / Copy MSISDNs</span>
            </button>
          </div>
        </td>
      </tr>
    );
  };

  const dndTotalUniqueSum = (listsData?.dndLists ?? []).reduce(
    (sum, item) => sum + item.uniqueCount,
    0
  );

  return (
    <div className="space-y-6">
      {/* 1. Top Section: Call Details Dynamic Date Filter (2 Side-by-Side Cards) */}
      <section aria-label="Call Details Dynamic Date Filter" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-bold uppercase tracking-wide text-slate-700">
              Call Details Dynamic Date Filter (Call_Details_For_TS_Cohort.xlsx)
            </h2>
            <p className="text-[11px] text-slate-500">
              {listsData?.callDetailsStats.loaded
                ? `Loaded ${listsData.callDetailsStats.totalRows.toLocaleString()} call rows · Phone col: ${
                    listsData.callDetailsStats.detectedPhoneColumn || 'auto'
                  } · Date col: ${listsData.callDetailsStats.detectedDateColumn || 'none (all rows included)'}`
                : 'Load Call_Details_For_TS_Cohort.xlsx on Page 1 to populate dynamic Call Filter counts.'}
            </p>
          </div>
          {isSyncing && (
            <span className="font-mono text-[11px] text-blue-700">Updating lists...</span>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Left Card: 1. ACQUISITION */}
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <h3 className="text-xs font-bold tracking-wide text-slate-900">
                1. ACQUISITION
              </h3>
              <span className="font-mono text-[11px] text-slate-500">
                Sheet1 = Dial · Sheet2 = Answer
              </span>
            </div>

            <div className="divide-y divide-slate-100">
              <FilterRow
                label="Dial (Sheet1)"
                sheetHint="acquisition_dial_dnd"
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
                sheetHint="acquisition_ans_dnd"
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

          {/* Right Card: 2. RETENTION */}
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <h3 className="text-xs font-bold tracking-wide text-slate-900">
                2. RETENTION
              </h3>
              <span className="font-mono text-[11px] text-slate-500">
                Sheet1 = Dial · Sheet2 = Answer
              </span>
            </div>

            <div className="divide-y divide-slate-100">
              <FilterRow
                label="Dial (Sheet1)"
                sheetHint="retention_dial_dnd"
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
                sheetHint="retention_ans_dnd"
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
        </div>
      </section>

      {/* 2. Middle Section: Group A — DND MSISDN Lists (11 Lists) */}
      <section
        aria-label="DND MSISDN Lists"
        className="overflow-hidden rounded-lg border border-slate-200 bg-white"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-5 py-3">
          <div>
            <h2 className="text-xs font-bold text-slate-900">
              DND MSISDN Lists — 11 Lists
            </h2>
            <p className="text-[11px] text-slate-500">
              7 Exclude Files + 4 Call Details Dynamic Filter lists · Clean 11-digit deduplicated MSISDNs
            </p>
          </div>
          <span className="font-mono text-xs font-semibold text-slate-700 tabular-nums">
            Sum across 11 lists: {dndTotalUniqueSum.toLocaleString()}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-white text-[11px] text-slate-500">
                <th className="py-2 pl-5 pr-3 font-semibold">DND List Name & Source</th>
                <th className="py-2 px-3 font-semibold whitespace-nowrap w-32">Source Type</th>
                <th className="py-2 px-3 font-semibold whitespace-nowrap w-44">Unique MSISDNs</th>
                <th className="py-2 pl-3 pr-5 font-semibold text-right whitespace-nowrap w-56">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(listsData?.dndLists ?? []).map((item) => renderListRow(item, false))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. Bottom Section: Group B — Ready Lead Source MSISDN Lists (7 Lists) */}
      <section
        aria-label="Ready Lead MSISDN Lists"
        className="overflow-hidden rounded-lg border border-slate-200 bg-white"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-3">
          <div>
            <h2 className="text-xs font-bold text-slate-900">
              Ready Lead MSISDN Lists — 7 Lists
            </h2>
            <p className="text-[11px] text-slate-500">
              Normalized, deduplicated 11-digit MSISDN pools from all raw lead sources
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onToggleShuffle}
              aria-pressed={shuffleLeadLists}
              className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                shuffleLeadLists
                  ? 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Shuffle / Randomize: {shuffleLeadLists ? 'ON' : 'OFF'}</span>
            </button>

            {shuffleLeadLists && (
              <button
                type="button"
                onClick={handleReshuffleNow}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                <span>Re-shuffle</span>
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-white text-[11px] text-slate-500">
                <th className="py-2 pl-5 pr-3 font-semibold">Lead List Name & Source</th>
                <th className="py-2 px-3 font-semibold whitespace-nowrap w-32">Pool Type</th>
                <th className="py-2 px-3 font-semibold whitespace-nowrap w-44">Unique MSISDNs</th>
                <th className="py-2 pl-3 pr-5 font-semibold text-right whitespace-nowrap w-56">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(listsData?.leadLists ?? []).map((item) =>
                renderListRow(item, shuffleLeadLists)
              )}
              {listsData?.combinedLeadPool && (
                <tr className="bg-blue-50/35 font-medium">
                  <td className="py-2.5 pl-5 pr-3 align-middle">
                    <code className="font-mono text-xs font-bold text-blue-900">
                      {listsData.combinedLeadPool.id}
                    </code>
                    <div className="mt-0.5 text-[11px] text-blue-700">
                      {listsData.combinedLeadPool.sourceLabel}
                      {shuffleLeadLists ? ' · Randomized order' : ''}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 align-middle whitespace-nowrap">
                    <span className="inline-flex items-center rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700">
                      Combined Pool
                    </span>
                  </td>
                  <td className="py-2.5 px-3 align-middle font-mono text-xs font-bold text-blue-950 tabular-nums whitespace-nowrap">
                    {listsData.combinedLeadPool.uniqueCount.toLocaleString()}
                    <span className="ml-1.5 text-[10px] font-normal text-blue-700">
                      (raw {listsData.combinedLeadPool.rawRowCount.toLocaleString()})
                    </span>
                  </td>
                  <td className="py-2.5 pl-3 pr-5 align-middle text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={listsData.combinedLeadPool.uniqueCount === 0}
                        onClick={() =>
                          handleCopyList(listsData.combinedLeadPool.id, shuffleLeadLists)
                        }
                        className="inline-flex items-center gap-1 rounded border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-medium text-blue-800 hover:bg-blue-50 disabled:opacity-40"
                      >
                        {copiedId === listsData.combinedLeadPool.id ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                            <span className="text-emerald-700">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" aria-hidden="true" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={listsData.combinedLeadPool.uniqueCount === 0}
                        onClick={() =>
                          setModalTarget({
                            id: listsData.combinedLeadPool.id,
                            title: listsData.combinedLeadPool.sourceLabel,
                            shuffled: shuffleLeadLists,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-medium text-blue-800 hover:bg-blue-50 disabled:opacity-40"
                      >
                        <Eye className="h-3 w-3" aria-hidden="true" />
                        <span>View / Copy MSISDNs</span>
                      </button>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <MsisdnViewModal
        listId={modalTarget?.id ?? null}
        title={modalTarget?.title ?? ''}
        shuffled={modalTarget?.shuffled ?? false}
        onClose={() => setModalTarget(null)}
      />
    </div>
  );
}
