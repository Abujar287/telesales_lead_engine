import { memo, useMemo } from 'react';
import { Columns3, RotateCcw, Wand2 } from 'lucide-react';
import {
  AUTO_EXTRA_LEAD_COLUMNS,
  READY_LEAD_DEFINITIONS,
  STANDARD_LEAD_COLUMNS,
} from '../lib/defaultPaths';
import {
  autoMatchSourceColumnForTarget,
  COLUMN_MAPPING_NONE_SENTINEL,
  getColumnsForReadyLeadList,
} from '../lib/clientProcessor';
import type { ListColumnMappingMap, ReadyLeadListId } from '../types';

interface PageColumnMappingProps {
  dataVersion: number;
  listColumnMappings: ListColumnMappingMap;
  onChangeCell: (listName: ReadyLeadListId, targetCol: string, sourceCol: string) => void;
  onBulkReplaceMappings: (next: ListColumnMappingMap) => void;
}

export const PageColumnMapping = memo(function PageColumnMapping({
  dataVersion,
  listColumnMappings,
  onChangeCell,
  onBulkReplaceMappings,
}: PageColumnMappingProps) {
  const listColumnsMap = useMemo(() => {
    void dataVersion;
    const map = new Map<ReadyLeadListId, string[]>();
    for (const def of READY_LEAD_DEFINITIONS) {
      map.set(def.id, getColumnsForReadyLeadList(def.id));
    }
    return map;
  }, [dataVersion]);

  const autoExtraSet = useMemo(
    () =>
      new Set([
        ...AUTO_EXTRA_LEAD_COLUMNS.map((c) => c.toLowerCase()),
        'clm_mapping',
      ]),
    []
  );

  const stats = useMemo(() => {
    let loadedLists = 0;
    let mappedCells = 0;
    for (const def of READY_LEAD_DEFINITIONS) {
      const cols = listColumnsMap.get(def.id) ?? [];
      if (cols.length > 0) loadedLists++;
      const rowMap = listColumnMappings[def.id];
      for (const stdCol of STANDARD_LEAD_COLUMNS) {
        const explicit = rowMap?.[stdCol];
        if (explicit && explicit !== COLUMN_MAPPING_NONE_SENTINEL) {
          mappedCells++;
        } else if (!explicit && (autoExtraSet.has(stdCol.toLowerCase()) || autoMatchSourceColumnForTarget(cols, stdCol))) {
          mappedCells++;
        }
      }
    }
    return {
      totalLists: READY_LEAD_DEFINITIONS.length,
      loadedLists,
      totalColumns: STANDARD_LEAD_COLUMNS.length,
      mappedCells,
    };
  }, [listColumnsMap, listColumnMappings, autoExtraSet]);

  const handleAutoMatchAll = () => {
    const next: ListColumnMappingMap = {};
    for (const def of READY_LEAD_DEFINITIONS) {
      const cols = listColumnsMap.get(def.id) ?? [];
      const rowMap: Record<string, string> = {};
      for (const stdCol of STANDARD_LEAD_COLUMNS) {
        if (autoExtraSet.has(stdCol.toLowerCase())) continue;
        const matched = autoMatchSourceColumnForTarget(cols, stdCol);
        if (matched) {
          rowMap[stdCol] = matched;
        }
      }
      if (Object.keys(rowMap).length > 0) {
        next[def.id] = rowMap;
      }
    }
    onBulkReplaceMappings(next);
  };

  const handleClearAll = () => {
    onBulkReplaceMappings({});
  };

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <Columns3 className="h-4 w-4 text-blue-600" aria-hidden="true" />
              <h2 className="text-sm font-bold text-slate-900">column mapping</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-600 tabular-nums">
              <span>{stats.totalLists} lists</span>
              <span className="text-slate-300">·</span>
              <span>{stats.totalColumns} columns</span>
              <span className="text-slate-300">·</span>
              <span>
                Loaded:{' '}
                <strong className="font-semibold text-slate-900">
                  {stats.loadedLists}/{stats.totalLists}
                </strong>
              </span>
              <span className="text-slate-300">·</span>
              <span>
                Mapped:{' '}
                <strong className="font-semibold text-emerald-700">{stats.mappedCells}</strong>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleAutoMatchAll}
              disabled={stats.loadedLists === 0}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-45"
            >
              <Wand2 className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
              <span>Auto Match</span>
            </button>
            <button
              type="button"
              onClick={handleClearAll}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            >
              <RotateCcw className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              <span>Reset</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-300 bg-slate-50 text-[11px] text-slate-700">
                <th className="sticky left-0 z-20 min-w-[215px] border-r border-slate-300 bg-slate-50 py-2.5 pl-5 pr-3 font-bold whitespace-nowrap">
                  List Name
                </th>
                {STANDARD_LEAD_COLUMNS.map((stdCol) => (
                  <th
                    key={stdCol}
                    className="min-w-[165px] border-r border-slate-200 py-2.5 px-2.5 font-mono text-[11px] font-semibold text-slate-800 whitespace-nowrap last:border-r-0"
                  >
                    {stdCol}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {READY_LEAD_DEFINITIONS.map((def) => {
                const srcCols = listColumnsMap.get(def.id) ?? [];
                const rowMapping = listColumnMappings[def.id] ?? {};

                return (
                  <tr key={def.id} className="group hover:bg-slate-50/70">
                    <td className="sticky left-0 z-10 border-r border-slate-300 bg-white py-2.5 pl-5 pr-3 align-middle whitespace-nowrap group-hover:bg-slate-50">
                      <div className="flex items-center justify-between gap-2">
                        <code className="font-mono text-xs font-semibold text-slate-900">
                          {def.id}
                        </code>
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                            srcCols.length > 0
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-slate-200 bg-slate-50 text-slate-400'
                          }`}
                        >
                          {srcCols.length > 0 ? `${srcCols.length} cols` : 'empty'}
                        </span>
                      </div>
                    </td>

                    {STANDARD_LEAD_COLUMNS.map((stdCol) => {
                      const explicit = rowMapping[stdCol] ?? '';
                      const isAutoRule = autoExtraSet.has(stdCol.toLowerCase());
                      const autoMatched = isAutoRule
                        ? null
                        : autoMatchSourceColumnForTarget(srcCols, stdCol);
                      const isNone = explicit === COLUMN_MAPPING_NONE_SENTINEL;
                      const isExplicit = Boolean(explicit) && !isNone;
                      const hasUnknownSaved =
                        isExplicit && !srcCols.some((c) => c === explicit);

                      return (
                        <td
                          key={stdCol}
                          className="border-r border-slate-200 p-1.5 align-middle last:border-r-0"
                        >
                          <select
                            aria-label={`${def.id} ${stdCol} column mapping`}
                            value={explicit}
                            onChange={(e) => onChangeCell(def.id, stdCol, e.target.value)}
                            className={`w-full min-w-[150px] rounded border px-2 py-1 font-mono text-[11px] transition-colors focus:border-blue-600 focus:outline-hidden focus:ring-1 focus:ring-blue-600 ${
                              isExplicit
                                ? 'border-blue-400 bg-blue-50/50 font-semibold text-blue-900'
                                : isNone
                                ? 'border-slate-200 bg-slate-100 text-slate-400'
                                : isAutoRule
                                ? 'border-indigo-200 bg-indigo-50/40 text-indigo-800'
                                : autoMatched
                                ? 'border-emerald-300 bg-emerald-50/40 text-emerald-900'
                                : 'border-slate-200 bg-white text-slate-500'
                            }`}
                          >
                            <option value="">
                              {isAutoRule
                                ? 'Auto (Rule)'
                                : autoMatched
                                ? `Auto (${autoMatched})`
                                : '— Select —'}
                            </option>
                            <option value={COLUMN_MAPPING_NONE_SENTINEL}>— Blank —</option>
                            {hasUnknownSaved && (
                              <option value={explicit}>{explicit} (saved)</option>
                            )}
                            {srcCols.map((srcCol) => (
                              <option key={srcCol} value={srcCol}>
                                {srcCol}
                              </option>
                            ))}
                          </select>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
});
