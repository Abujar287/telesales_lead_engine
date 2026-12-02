import { memo, useMemo, useState } from 'react';
import { Eye, Lock } from 'lucide-react';
import {
  getClmMappingSummaries,
  type DatasetPreviewTarget,
} from '../lib/clientProcessor';
import type {
  CallDetailsFilterConfig,
  CustomDndSource,
  CustomPathDefinition,
  LeadDndMappingMap,
} from '../types';
import { LeadDatasetPreviewModal } from './LeadDatasetPreviewModal';

interface PageClmWiseProps {
  dataVersion: number;
  isProcessing: boolean;
  filters: CallDetailsFilterConfig;
  dndMappings: Partial<LeadDndMappingMap>;
  customDndSources?: CustomDndSource[];
  customPaths?: CustomPathDefinition[];
}

function formatCleanSourceName(sourceLabel: string): string {
  return sourceLabel.replace(/\.(xlsx|xls|xlsb|csv|txt)$/i, '').trim();
}

export const PageClmWise = memo(function PageClmWise({
  dataVersion,
  isProcessing,
  filters,
  dndMappings,
  customDndSources = [],
  customPaths = [],
}: PageClmWiseProps) {
  const [previewTarget, setPreviewTarget] = useState<DatasetPreviewTarget | null>(null);

  const clmRows = useMemo(() => {
    void dataVersion;
    return getClmMappingSummaries(dndMappings, filters, customDndSources, customPaths);
  }, [dataVersion, dndMappings, filters, customDndSources, customPaths]);

  const groupedRows = useMemo(() => {
    return clmRows.map((item, idx) => {
      const prev = idx > 0 ? clmRows[idx - 1] : null;
      const next = idx < clmRows.length - 1 ? clmRows[idx + 1] : null;

      const isListStart = !prev || prev.listName !== item.listName;
      const isListEnd = !next || next.listName !== item.listName;
      let listSpan = 0;
      let listGrandTotal = 0;
      if (isListStart) {
        let j = idx;
        while (j < clmRows.length && clmRows[j].listName === item.listName) {
          listSpan++;
          listGrandTotal += clmRows[j].rowCount;
          j++;
        }
      }

      const isMainStart =
        !prev ||
        prev.listName !== item.listName ||
        prev.mainLeadMapping !== item.mainLeadMapping;
      const isMainEnd =
        !next ||
        next.listName !== item.listName ||
        next.mainLeadMapping !== item.mainLeadMapping;
      let mainSpan = 0;
      let mainSubTotal = 0;
      let mainGroupEndsAtListEnd = false;
      if (isMainStart) {
        let j = idx;
        while (
          j < clmRows.length &&
          clmRows[j].listName === item.listName &&
          clmRows[j].mainLeadMapping === item.mainLeadMapping
        ) {
          mainSpan++;
          mainSubTotal += clmRows[j].rowCount;
          j++;
        }
        mainGroupEndsAtListEnd = j >= clmRows.length || clmRows[j].listName !== item.listName;
      }

      return {
        item,
        isListStart,
        isListEnd,
        listSpan,
        listGrandTotal,
        isMainStart,
        isMainEnd,
        mainSpan,
        mainSubTotal,
        mainGroupEndsAtListEnd,
      };
    });
  }, [clmRows]);

  const totalLeadCount = useMemo(
    () => clmRows.reduce((sum, row) => sum + row.rowCount, 0),
    [clmRows]
  );

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-5 py-3">
          <div>
            <h2 className="text-xs font-bold text-slate-900">CLM Wise</h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              After-exclude leads breakdown by main_lead_mapping &amp; sub_lead_mapping ({clmRows.length} segments across ready lead lists)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-600 tabular-nums">
            <span>{clmRows.length} segments</span>
            <span className="text-slate-300">·</span>
            <span>
              Total Lead Count:{' '}
              <strong className="font-bold text-emerald-700">
                {totalLeadCount.toLocaleString()}
              </strong>
            </span>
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
                  main_lead_mapping
                </th>
                <th className="border-r border-slate-200 py-2.5 px-3 font-semibold whitespace-nowrap">
                  sub_lead_mapping
                </th>
                <th className="border-r border-slate-200 py-2.5 px-3 font-semibold whitespace-nowrap">
                  File Source
                </th>
                <th className="border-r border-slate-200 py-2.5 px-3 font-semibold whitespace-nowrap w-28">
                  Lead Count
                </th>
                <th className="border-r border-slate-200 py-2.5 px-3 font-semibold whitespace-nowrap w-28">
                  sub_total
                </th>
                <th className="border-r border-slate-200 py-2.5 px-3 font-semibold text-center whitespace-nowrap w-28">
                  Preview
                </th>
                <th className="py-2.5 pl-3 pr-5 font-semibold text-right whitespace-nowrap w-32">
                  Grand Total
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
                  listGrandTotal,
                  isMainStart,
                  mainSpan,
                  mainSubTotal,
                  mainGroupEndsAtListEnd,
                }) => {
                  const locked = isProcessing || item.rowCount === 0;
                  const cleanSource = formatCleanSourceName(item.sourceLabel);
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

                      {/* 2. main_lead_mapping (grouped) */}
                      {isMainStart && (
                        <td
                          rowSpan={mainSpan}
                          className={`border-r border-b ${
                            mainGroupEndsAtListEnd ? 'border-b-slate-300 border-r-slate-200' : 'border-slate-200'
                          } bg-white py-2.5 px-3 align-middle whitespace-nowrap`}
                        >
                          <code className="font-mono text-xs font-semibold text-slate-800">
                            {item.mainLeadMapping}
                          </code>
                        </td>
                      )}

                      {/* 3. sub_lead_mapping */}
                      <td
                        className="border-r border-slate-100 py-2.5 px-3 align-middle whitespace-nowrap"
                        title={item.ruleNote}
                      >
                        <code className="font-mono text-xs font-semibold text-blue-700">
                          {item.id}
                        </code>
                      </td>

                      {/* 4. File Source */}
                      <td
                        className="border-r border-slate-100 py-2.5 px-3 align-middle whitespace-nowrap text-xs text-slate-600"
                        title={
                          item.ruleNote
                            ? `${item.sourceLabel} · ${item.ruleNote}`
                            : item.sourceLabel
                        }
                      >
                        {cleanSource}
                      </td>

                      {/* 5. Lead Count */}
                      <td className="border-r border-slate-100 py-2.5 px-3 align-middle font-mono text-xs font-bold text-slate-900 tabular-nums whitespace-nowrap">
                        {item.rowCount.toLocaleString()}
                      </td>

                      {/* 6. sub_total (grouped by main_lead_mapping) */}
                      {isMainStart && (
                        <td
                          rowSpan={mainSpan}
                          className={`border-r border-b ${
                            mainGroupEndsAtListEnd ? 'border-b-slate-300 border-r-slate-200' : 'border-slate-200'
                          } bg-slate-50/40 py-2.5 px-3 align-middle font-mono text-xs font-bold text-slate-900 tabular-nums whitespace-nowrap`}
                        >
                          {mainSubTotal.toLocaleString()}
                        </td>
                      )}

                      {/* 7. Preview */}
                      <td className="border-r border-slate-200 py-2.5 px-3 align-middle text-center whitespace-nowrap">
                        <button
                          type="button"
                          disabled={locked}
                          title={
                            isProcessing
                              ? 'Preview locked until processing completes'
                              : item.rowCount === 0
                              ? 'No rows available'
                              : `Preview ${item.id}`
                          }
                          onClick={() =>
                            setPreviewTarget({
                              kind: 'clm_mapping',
                              clmId: item.id,
                              listName: item.listName,
                              title: item.id,
                              subtitle: `${item.listName} · ${item.mainLeadMapping} · ${cleanSource} · ${item.ruleNote}`,
                              dndIds: dndMappings[item.listName] ?? [],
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

                      {/* 8. Grand Total (grouped by List Name) */}
                      {isListStart && (
                        <td
                          rowSpan={listSpan}
                          className="border-b border-slate-300 bg-emerald-50/35 py-2.5 pl-3 pr-5 align-middle text-right font-mono text-xs font-bold text-emerald-800 tabular-nums whitespace-nowrap"
                        >
                          {listGrandTotal.toLocaleString()}
                        </td>
                      )}
                    </tr>
                  );
                }
              )}
            </tbody>
          </table>
        </div>
      </section>

      <LeadDatasetPreviewModal
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
      />
    </div>
  );
});
