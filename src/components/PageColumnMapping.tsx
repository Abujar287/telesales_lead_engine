import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { Check, Columns3, Pencil, RotateCcw, Wand2, X } from 'lucide-react';
import {
  AUTO_EXTRA_LEAD_COLUMNS,
  DEFAULT_CUSTOMER_STATUS_DETAILS_BY_LIST,
  READY_LEAD_DEFINITIONS,
  STANDARD_LEAD_COLUMNS,
} from '../lib/defaultPaths';
import {
  autoMatchSourceColumnForTarget,
  COLUMN_MAPPING_NONE_SENTINEL,
  getColumnsForReadyLeadList,
} from '../lib/clientProcessor';
import type { ListColumnMappingMap, ReadyLeadListId } from '../types';

const MANUAL_INPUT_TRIGGER = '__MANUAL_INPUT__';

interface PageColumnMappingProps {
  dataVersion: number;
  isActivePage?: boolean;
  listColumnMappings: ListColumnMappingMap;
  onChangeCell: (listName: ReadyLeadListId, targetCol: string, sourceCol: string) => void;
  onBulkReplaceMappings: (next: ListColumnMappingMap) => void;
}

interface ColumnMappingRowProps {
  listId: ReadyLeadListId;
  srcCols: string[];
  rowMapping: Record<string, string>;
  autoMatches: Record<string, string | null>;
  autoExtraSet: Set<string>;
  editingCol: string | null;
  manualDraft: string;
  onChangeManualDraft: (val: string) => void;
  onStartManualEdit: (listId: ReadyLeadListId, stdCol: string, currentVal: string) => void;
  onCommitManualEdit: (listId: ReadyLeadListId, stdCol: string) => void;
  onCancelManualEdit: () => void;
  onChangeCell: (listName: ReadyLeadListId, targetCol: string, sourceCol: string) => void;
}

const ColumnMappingRow = memo(function ColumnMappingRow({
  listId,
  srcCols,
  rowMapping,
  autoMatches,
  autoExtraSet,
  editingCol,
  manualDraft,
  onChangeManualDraft,
  onStartManualEdit,
  onCommitManualEdit,
  onCancelManualEdit,
  onChangeCell,
}: ColumnMappingRowProps) {
  const srcColSet = useMemo(() => new Set(srcCols), [srcCols]);

  return (
    <tr className="group hover:bg-slate-50/70">
      <td className="sticky left-0 z-10 border-r border-slate-300 bg-white py-2.5 pl-5 pr-3 align-middle whitespace-nowrap group-hover:bg-slate-50">
        <div className="flex items-center justify-between gap-2">
          <code className="font-mono text-xs font-semibold text-slate-900">{listId}</code>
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
        const defaultStatusVal =
          stdCol === 'Customer_Status_Details'
            ? DEFAULT_CUSTOMER_STATUS_DETAILS_BY_LIST[listId] ?? null
            : null;
        const autoMatched = autoMatches[stdCol] ?? null;
        const isNone = explicit === COLUMN_MAPPING_NONE_SENTINEL;
        const isDash = explicit === '-';
        const isExplicit = Boolean(explicit) && !isNone;
        const isManualCustom = isExplicit && !isDash && !srcColSet.has(explicit);
        const isEditing = editingCol === stdCol;

        return (
          <td
            key={stdCol}
            className="border-r border-slate-200 p-1.5 align-middle last:border-r-0"
          >
            {isEditing ? (
              <div className="flex items-center gap-1 min-w-[150px]">
                <input
                  type="text"
                  autoFocus
                  aria-label={`${listId} ${stdCol} manual mapping`}
                  value={manualDraft}
                  onChange={(e) => onChangeManualDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      onCommitManualEdit(listId, stdCol);
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      onCancelManualEdit();
                    }
                  }}
                  placeholder="Column or value..."
                  className="w-full min-w-[96px] rounded border border-blue-500 bg-white px-2 py-1 font-mono text-[11px] text-slate-900 focus:outline-hidden focus:ring-1 focus:ring-blue-600"
                />
                <button
                  type="button"
                  title="Apply manual value"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onCommitManualEdit(listId, stdCol);
                  }}
                  className="rounded border border-emerald-300 bg-emerald-50 p-1 text-emerald-700 hover:bg-emerald-100"
                >
                  <Check className="h-3 w-3" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  title="Cancel manual input"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onCancelManualEdit();
                  }}
                  className="rounded border border-slate-200 bg-slate-50 p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1 min-w-[150px]">
                <select
                  aria-label={`${listId} ${stdCol} column mapping`}
                  value={explicit}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    if (nextVal === MANUAL_INPUT_TRIGGER) {
                      onStartManualEdit(listId, stdCol, explicit);
                      return;
                    }
                    onChangeCell(listId, stdCol, nextVal);
                  }}
                  className={`w-full rounded border px-2 py-1 font-mono text-[11px] transition-colors focus:border-blue-600 focus:outline-hidden focus:ring-1 focus:ring-blue-600 ${
                    isExplicit
                      ? 'border-blue-400 bg-blue-50/50 font-semibold text-blue-900'
                      : isNone
                      ? 'border-slate-200 bg-slate-100 text-slate-400'
                      : isAutoRule
                      ? 'border-indigo-200 bg-indigo-50/40 text-indigo-800'
                      : defaultStatusVal
                      ? 'border-emerald-300 bg-emerald-50/40 text-emerald-900'
                      : autoMatched
                      ? 'border-emerald-300 bg-emerald-50/40 text-emerald-900'
                      : 'border-slate-200 bg-white text-slate-500'
                  }`}
                >
                  <option value="">
                    {isAutoRule
                      ? 'Auto (Rule)'
                      : defaultStatusVal
                      ? `Default (${defaultStatusVal})`
                      : autoMatched
                      ? `Auto (${autoMatched})`
                      : 'Default (-)'}
                  </option>
                  <option value={COLUMN_MAPPING_NONE_SENTINEL}>Blank (-)</option>
                  <option value="-">-</option>
                  <option value={MANUAL_INPUT_TRIGGER}>✎ Manual Input...</option>
                  {isManualCustom && <option value={explicit}>{explicit} (manual)</option>}
                  {srcCols.map((srcCol) => (
                    <option key={srcCol} value={srcCol}>
                      {srcCol}
                    </option>
                  ))}
                </select>
                {isManualCustom && (
                  <button
                    type="button"
                    title="Edit manual value"
                    onClick={() => onStartManualEdit(listId, stdCol, explicit)}
                    className="shrink-0 rounded border border-blue-200 bg-blue-50 p-1 text-blue-700 hover:bg-blue-100"
                  >
                    <Pencil className="h-3 w-3" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
          </td>
        );
      })}
    </tr>
  );
});

const EMPTY_ROW_MAPPING: Record<string, string> = {};

export const PageColumnMapping = memo(function PageColumnMapping({
  dataVersion,
  isActivePage = true,
  listColumnMappings,
  onChangeCell,
  onBulkReplaceMappings,
}: PageColumnMappingProps) {
  const [editingCell, setEditingCell] = useState<{
    listId: ReadyLeadListId;
    stdCol: string;
  } | null>(null);
  const [manualDraft, setManualDraft] = useState<string>('');

  const columnsCacheRef = useRef<{
    dataVersion: number;
    value: Map<ReadyLeadListId, string[]>;
  } | null>(null);

  const listColumnsMap = useMemo(() => {
    const cached = columnsCacheRef.current;
    if (cached && cached.dataVersion === dataVersion) {
      return cached.value;
    }
    if (!isActivePage && cached) {
      return cached.value;
    }
    const map = new Map<ReadyLeadListId, string[]>();
    for (const def of READY_LEAD_DEFINITIONS) {
      map.set(def.id, getColumnsForReadyLeadList(def.id));
    }
    columnsCacheRef.current = { dataVersion, value: map };
    return map;
  }, [dataVersion, isActivePage]);

  const autoExtraSet = useMemo(
    () =>
      new Set([
        ...AUTO_EXTRA_LEAD_COLUMNS.map((c) => c.toLowerCase()),
        'clm_mapping',
      ]),
    []
  );

  const autoMatchesCacheRef = useRef<{
    listColumnsMap: Map<ReadyLeadListId, string[]>;
    value: Map<ReadyLeadListId, Record<string, string | null>>;
  } | null>(null);

  const autoMatchesByList = useMemo(() => {
    const cached = autoMatchesCacheRef.current;
    if (cached && cached.listColumnsMap === listColumnsMap) {
      return cached.value;
    }
    if (!isActivePage && cached) {
      return cached.value;
    }
    const map = new Map<ReadyLeadListId, Record<string, string | null>>();
    for (const def of READY_LEAD_DEFINITIONS) {
      const cols = listColumnsMap.get(def.id) ?? [];
      const rowMatches: Record<string, string | null> = {};
      for (const stdCol of STANDARD_LEAD_COLUMNS) {
        rowMatches[stdCol] = autoExtraSet.has(stdCol.toLowerCase())
          ? null
          : autoMatchSourceColumnForTarget(cols, stdCol);
      }
      map.set(def.id, rowMatches);
    }
    autoMatchesCacheRef.current = { listColumnsMap, value: map };
    return map;
  }, [listColumnsMap, autoExtraSet, isActivePage]);

  const statsCacheRef = useRef<{
    deps: [Map<ReadyLeadListId, string[]>, ListColumnMappingMap, Map<ReadyLeadListId, Record<string, string | null>>];
    value: { totalLists: number; loadedLists: number; totalColumns: number; mappedCells: number };
  } | null>(null);

  const stats = useMemo(() => {
    const cached = statsCacheRef.current;
    if (
      cached &&
      cached.deps[0] === listColumnsMap &&
      cached.deps[1] === listColumnMappings &&
      cached.deps[2] === autoMatchesByList
    ) {
      return cached.value;
    }
    if (!isActivePage && cached) {
      return cached.value;
    }
    let loadedLists = 0;
    let mappedCells = 0;
    for (const def of READY_LEAD_DEFINITIONS) {
      const cols = listColumnsMap.get(def.id) ?? [];
      if (cols.length > 0) loadedLists++;
      const rowMap = listColumnMappings[def.id];
      const rowMatches = autoMatchesByList.get(def.id);
      for (const stdCol of STANDARD_LEAD_COLUMNS) {
        const explicit = rowMap?.[stdCol];
        if (explicit && explicit !== COLUMN_MAPPING_NONE_SENTINEL) {
          mappedCells++;
        } else if (
          !explicit &&
          (autoExtraSet.has(stdCol.toLowerCase()) ||
            (stdCol === 'Customer_Status_Details' &&
              Boolean(DEFAULT_CUSTOMER_STATUS_DETAILS_BY_LIST[def.id])) ||
            rowMatches?.[stdCol])
        ) {
          mappedCells++;
        }
      }
    }
    const nextVal = {
      totalLists: READY_LEAD_DEFINITIONS.length,
      loadedLists,
      totalColumns: STANDARD_LEAD_COLUMNS.length,
      mappedCells,
    };
    statsCacheRef.current = {
      deps: [listColumnsMap, listColumnMappings, autoMatchesByList],
      value: nextVal,
    };
    return nextVal;
  }, [listColumnsMap, listColumnMappings, autoMatchesByList, autoExtraSet, isActivePage]);

  const handleAutoMatchAll = () => {
    const next: ListColumnMappingMap = {};
    for (const def of READY_LEAD_DEFINITIONS) {
      const rowMatches = autoMatchesByList.get(def.id);
      const rowMap: Record<string, string> = {};
      for (const stdCol of STANDARD_LEAD_COLUMNS) {
        if (autoExtraSet.has(stdCol.toLowerCase())) continue;
        const matched = rowMatches?.[stdCol];
        if (matched) {
          rowMap[stdCol] = matched;
        }
      }
      if (Object.keys(rowMap).length > 0) {
        next[def.id] = rowMap;
      }
    }
    setEditingCell(null);
    onBulkReplaceMappings(next);
  };

  const handleClearAll = () => {
    setEditingCell(null);
    onBulkReplaceMappings({});
  };

  const startManualEdit = useCallback(
    (listId: ReadyLeadListId, stdCol: string, currentVal: string) => {
      const initial =
        currentVal && currentVal !== COLUMN_MAPPING_NONE_SENTINEL ? currentVal : '';
      setManualDraft(initial);
      setEditingCell({ listId, stdCol });
    },
    []
  );

  const commitManualEdit = useCallback(
    (listId: ReadyLeadListId, stdCol: string) => {
      const trimmed = manualDraft.trim();
      if (trimmed) {
        onChangeCell(listId, stdCol, trimmed);
      }
      setEditingCell(null);
    },
    [manualDraft, onChangeCell]
  );

  const cancelManualEdit = useCallback(() => {
    setEditingCell(null);
  }, []);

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
                const isRowEditing = editingCell?.listId === def.id;
                return (
                  <ColumnMappingRow
                    key={def.id}
                    listId={def.id}
                    srcCols={listColumnsMap.get(def.id) ?? []}
                    rowMapping={listColumnMappings[def.id] ?? EMPTY_ROW_MAPPING}
                    autoMatches={autoMatchesByList.get(def.id) ?? EMPTY_ROW_MAPPING}
                    autoExtraSet={autoExtraSet}
                    editingCol={isRowEditing ? editingCell.stdCol : null}
                    manualDraft={isRowEditing ? manualDraft : ''}
                    onChangeManualDraft={setManualDraft}
                    onStartManualEdit={startManualEdit}
                    onCommitManualEdit={commitManualEdit}
                    onCancelManualEdit={cancelManualEdit}
                    onChangeCell={onChangeCell}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
});
