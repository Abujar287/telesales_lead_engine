import { memo, useMemo, useRef, useState } from 'react';
import { FileSpreadsheet, Loader2, Table2 } from 'lucide-react';
import {
  computeOrderedCustomerBaseSummary,
  exportOrderedCustomerBaseSummaryToXlsx,
} from '../lib/clientProcessor';
import type { OrderedCustomerSummaryData, OrderedCustomerSummaryRow } from '../types';

interface PageOrderedCustomerSummaryProps {
  dataVersion: number;
  isProcessing: boolean;
  isActivePage?: boolean;
}

export const PageOrderedCustomerSummary = memo(function PageOrderedCustomerSummary({
  dataVersion,
  isProcessing,
  isActivePage = true,
}: PageOrderedCustomerSummaryProps) {
  const [perDayInput, setPerDayInput] = useState<string>('50');
  const [isExporting, setIsExporting] = useState(false);

  const cacheRef = useRef<{
    dataVersion: number;
    value: OrderedCustomerSummaryData;
  } | null>(null);

  const summary = useMemo(() => {
    const cached = cacheRef.current;
    if (cached && cached.dataVersion === dataVersion) {
      return cached.value;
    }
    if (!isActivePage && cached) {
      return cached.value;
    }
    const nextVal = computeOrderedCustomerBaseSummary();
    cacheRef.current = { dataVersion, value: nextVal };
    return nextVal;
  }, [dataVersion, isActivePage]);

  const parsedDays = Number(perDayInput);
  const safeDays =
    Number.isFinite(parsedDays) && parsedDays >= 1
      ? Math.min(366, Math.floor(parsedDays))
      : 50;

  const perDayTotals = useMemo(() => {
    let p17 = 0;
    let p22 = 0;
    for (const r of summary.greaterThanZeroRows) {
      p17 += Math.round(r.count17_21 / safeDays);
      p22 += Math.round(r.count22_27 / safeDays);
    }
    return {
      perDay17: p17,
      perDay22: p22,
      perDayTotal: p17 + p22,
    };
  }, [summary.greaterThanZeroRows, safeDays]);

  const handleExport = async () => {
    if (isExporting || !summary.isLoaded) return;
    setIsExporting(true);
    try {
      await new Promise<void>((resolve) => {
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => setTimeout(resolve, 20));
        } else {
          setTimeout(resolve, 20);
        }
      });
      await exportOrderedCustomerBaseSummaryToXlsx(summary, safeDays);
    } finally {
      setIsExporting(false);
    }
  };

  const renderRowCells = (
    row: OrderedCustomerSummaryRow,
    opts?: {
      showMergedSubTotal?: boolean;
      rowSpan?: number;
      subTotalLabel?: string;
      subTotalValue?: string;
    }
  ) => {
    const perDay17 = row.isZeroServed ? 0 : Math.round(row.count17_21 / safeDays);
    const perDay22 = row.isZeroServed ? 0 : Math.round(row.count22_27 / safeDays);
    const perDayTotal = perDay17 + perDay22;

    return (
      <>
        <td className="border border-slate-900 px-3 py-1.5 text-left font-medium whitespace-nowrap bg-white sticky left-0 z-10">
          {row.customerStatusDetails}
        </td>
        <td className="border border-slate-900 px-3 py-1.5 text-center font-mono">
          {row.leadCount.toLocaleString()}
        </td>
        <td className="border border-slate-900 px-3 py-1.5 text-center font-mono text-slate-700">
          {row.kam.toLocaleString()}
        </td>
        <td className="border border-slate-900 px-3 py-1.5 text-center font-mono text-slate-700">
          {row.metabaseDnd.toLocaleString()}
        </td>
        <td className="border border-slate-900 px-3 py-1.5 text-center font-mono text-slate-700">
          {row.manualExclude.toLocaleString()}
        </td>
        <td className="border border-slate-900 px-3 py-1.5 text-center font-mono text-slate-700">
          {row.neverAns.toLocaleString()}
        </td>
        <td className="border border-slate-900 px-3 py-1.5 text-center font-mono font-semibold text-rose-700">
          {row.totalDnd.toLocaleString()}
        </td>
        <td className="border border-slate-900 px-3 py-1.5 text-center font-mono font-semibold text-emerald-700">
          {row.nonDnd.toLocaleString()}
        </td>
        <td className="border border-slate-900 px-3 py-1.5 text-center font-mono">
          {(row.ratio * 100).toFixed(2)}%
        </td>
        {opts?.showMergedSubTotal && (
          <td
            rowSpan={opts.rowSpan}
            className="border border-slate-900 px-3 py-1.5 text-center font-mono font-bold align-middle whitespace-nowrap bg-slate-50/70"
          >
            <div className="text-[10px] font-semibold text-slate-500">
              {opts.subTotalLabel}
            </div>
            <div className="text-slate-900">{opts.subTotalValue}</div>
          </td>
        )}
        <td className="border border-slate-900 px-3 py-1.5 text-center font-mono">
          {row.isZeroServed ? '-' : row.count17_21.toLocaleString()}
        </td>
        <td className="border border-slate-900 px-3 py-1.5 text-center font-mono">
          {row.isZeroServed ? '-' : row.count22_27.toLocaleString()}
        </td>
        <td className="border border-slate-900 px-3 py-1.5 text-center font-mono text-blue-700">
          {row.isZeroServed ? '-' : perDay17.toLocaleString()}
        </td>
        <td className="border border-slate-900 px-3 py-1.5 text-center font-mono text-blue-700">
          {row.isZeroServed ? '-' : perDay22.toLocaleString()}
        </td>
        <td className="border border-slate-900 px-3 py-1.5 text-center font-mono font-semibold text-blue-900">
          {row.isZeroServed ? '-' : perDayTotal.toLocaleString()}
        </td>
      </>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-xs">
        <div>
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Table2 className="h-4 w-4 text-blue-600" aria-hidden="true" />
            <span>orderd_customer base summary</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Direct Main Cohort summary grouped by Customer_Status_Details after exclusive priority left-join (KAM &rarr; Metabase_DND &rarr; Manual_Exclude &rarr; Never_Ans)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700">
            <span className="font-semibold text-slate-600 whitespace-nowrap">Per Day Divisor (Days):</span>
            <input
              type="number"
              min={1}
              max={366}
              value={perDayInput}
              onChange={(e) => {
                const raw = e.target.value;
                if (raw === '') {
                  setPerDayInput('');
                  return;
                }
                const n = Number(raw);
                if (Number.isFinite(n)) {
                  setPerDayInput(String(Math.min(366, Math.max(0, Math.floor(n)))));
                }
              }}
              onBlur={() => {
                const n = Number(perDayInput);
                if (!Number.isFinite(n) || n < 1) {
                  setPerDayInput('50');
                } else {
                  setPerDayInput(String(Math.min(366, Math.floor(n))));
                }
              }}
              className="w-16 rounded border border-slate-300 bg-white px-2 py-0.5 text-center font-mono text-xs font-bold text-slate-900 focus:border-blue-500 focus:outline-none"
            />
          </label>

          <button
            type="button"
            disabled={isProcessing || isExporting || !summary.isLoaded}
            onClick={() => void handleExport()}
            className={`inline-flex items-center justify-center gap-1.5 min-w-[126px] rounded-lg border px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors ${
              isExporting
                ? 'border-emerald-700 bg-emerald-700 ring-2 ring-emerald-300 cursor-wait'
                : 'border-emerald-300 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50'
            }`}
          >
            {isExporting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>Exporting...</span>
              </>
            ) : (
              <>
                <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Export XLSX</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Source & DND Join Coverage Badges */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-md border border-slate-200 bg-white px-3 py-1 font-mono text-slate-700">
          Main Cohort:{' '}
          <strong className="text-slate-900 tabular-nums">
            {summary.totalRows.toLocaleString()}
          </strong>
        </span>
        <span className="rounded-md border border-slate-200 bg-white px-3 py-1 font-mono text-slate-700">
          KAM:{' '}
          <strong className="text-slate-900 tabular-nums">
            {summary.dndSourceCounts.kam.toLocaleString()}
          </strong>
        </span>
        <span className="rounded-md border border-slate-200 bg-white px-3 py-1 font-mono text-slate-700">
          Metabase_DND:{' '}
          <strong className="text-slate-900 tabular-nums">
            {summary.dndSourceCounts.metabaseDnd.toLocaleString()}
          </strong>
        </span>
        <span className="rounded-md border border-slate-200 bg-white px-3 py-1 font-mono text-slate-700">
          Manual_Exclude:{' '}
          <strong className="text-slate-900 tabular-nums">
            {summary.dndSourceCounts.manualExclude.toLocaleString()}
          </strong>
        </span>
        <span className="rounded-md border border-slate-200 bg-white px-3 py-1 font-mono text-slate-700">
          Never_Ans:{' '}
          <strong className="text-slate-900 tabular-nums">
            {summary.dndSourceCounts.neverAns.toLocaleString()}
          </strong>
        </span>
      </div>

      {!summary.isLoaded ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-xs text-slate-500">
          Main Cohort data is not loaded yet. Import and process files on the Import Data tab to generate orderd_customer base summary.
        </div>
      ) : (
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs text-slate-900 tabular-nums">
              <thead>
                <tr className="bg-[#26105B] text-white font-semibold">
                  <th className="border border-slate-900 px-3 py-2 text-left whitespace-nowrap sticky left-0 z-20 bg-[#26105B]">
                    Customer_status_details
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center whitespace-nowrap">
                    Lead Count
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center whitespace-nowrap">
                    KAM
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center whitespace-nowrap">
                    Metabase_DND
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center whitespace-nowrap">
                    Manual_Exclude
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center whitespace-nowrap">
                    Never_Ans
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center whitespace-nowrap">
                    Total DND
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center whitespace-nowrap">
                    Non_DND
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center whitespace-nowrap">
                    Ratio
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center whitespace-nowrap">
                    Sub Total
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center whitespace-nowrap">
                    2017 to 2021
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center whitespace-nowrap">
                    2022 to 2027
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center whitespace-nowrap">
                    Per Day 2017 to 2021
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center whitespace-nowrap">
                    Per Day 2022 to 2027
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center whitespace-nowrap">
                    Per Day Total
                  </th>
                </tr>
              </thead>
              <tbody>
                {summary.greaterThanZeroRows.map((row, idx) => (
                  <tr key={row.customerStatusDetails} className="hover:bg-slate-50/70">
                    {renderRowCells(row, {
                      showMergedSubTotal: idx === 0,
                      rowSpan: summary.greaterThanZeroRows.length,
                      subTotalLabel: '1 to 20+ served',
                      subTotalValue: `${summary.subTotalGreaterThanZero.toLocaleString()} (${summary.subTotalGreaterThanZeroRatio}%)`,
                    })}
                  </tr>
                ))}
                {summary.zeroServedRows.map((row, idx) => (
                  <tr key={row.customerStatusDetails} className="bg-amber-50/30 hover:bg-amber-50/60">
                    {renderRowCells(row, {
                      showMergedSubTotal: idx === 0,
                      rowSpan: summary.zeroServedRows.length,
                      subTotalLabel: '0 served cold',
                      subTotalValue: `${summary.subTotalZeroServed.toLocaleString()} (${summary.subTotalZeroServedRatio}%)`,
                    })}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-[#D9E1F2] font-bold text-slate-950">
                  <td className="border border-slate-900 px-3 py-2 text-left whitespace-nowrap sticky left-0 z-10 bg-[#D9E1F2]">
                    Grand Total
                  </td>
                  <td className="border border-slate-900 px-3 py-2 text-center font-mono">
                    {summary.totals.leadCount.toLocaleString()}
                  </td>
                  <td className="border border-slate-900 px-3 py-2 text-center font-mono">
                    {summary.totals.kam.toLocaleString()}
                  </td>
                  <td className="border border-slate-900 px-3 py-2 text-center font-mono">
                    {summary.totals.metabaseDnd.toLocaleString()}
                  </td>
                  <td className="border border-slate-900 px-3 py-2 text-center font-mono">
                    {summary.totals.manualExclude.toLocaleString()}
                  </td>
                  <td className="border border-slate-900 px-3 py-2 text-center font-mono">
                    {summary.totals.neverAns.toLocaleString()}
                  </td>
                  <td className="border border-slate-900 px-3 py-2 text-center font-mono">
                    {summary.totals.totalDnd.toLocaleString()}
                  </td>
                  <td className="border border-slate-900 px-3 py-2 text-center font-mono">
                    {summary.totals.nonDnd.toLocaleString()}
                  </td>
                  <td className="border border-slate-900 px-3 py-2 text-center font-mono">
                    {summary.totals.nonDnd > 0 ? '100.00%' : '0.00%'}
                  </td>
                  <td className="border border-slate-900 px-3 py-2 text-center font-mono" />
                  <td className="border border-slate-900 px-3 py-2 text-center font-mono">
                    {summary.totals.count17_21.toLocaleString()}
                  </td>
                  <td className="border border-slate-900 px-3 py-2 text-center font-mono">
                    {summary.totals.count22_27.toLocaleString()}
                  </td>
                  <td className="border border-slate-900 px-3 py-2 text-center font-mono">
                    {perDayTotals.perDay17.toLocaleString()}
                  </td>
                  <td className="border border-slate-900 px-3 py-2 text-center font-mono">
                    {perDayTotals.perDay22.toLocaleString()}
                  </td>
                  <td className="border border-slate-900 px-3 py-2 text-center font-mono">
                    {perDayTotals.perDayTotal.toLocaleString()}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      )}
    </div>
  );
});
