import { Check, Cloud } from 'lucide-react';
import {
  AUTO_PATH_DEFINITIONS,
  LOCAL_PATH_DEFINITIONS,
  PATH_DEFINITIONS,
  SEGMENTS,
} from '../lib/defaultPaths';
import type {
  MatchFilter,
  PathKey,
  PathMap,
  StagedMatchInfo,
} from '../types';

interface MappedSegmentsListProps {
  paths: PathMap;
  stagedMatches: Partial<Record<PathKey, StagedMatchInfo>>;
  activeFilter: MatchFilter;
  onChangeFilter: (filter: MatchFilter) => void;
}

function getDisplayFilename(pathStr: string): string {
  const clean = pathStr.replace(/\\/g, '/').trim();
  const parts = clean.split('/');
  return parts[parts.length - 1] || pathStr;
}

function resolveDisplayFullPath(
  configuredPath: string,
  matchedRelativePath?: string
): string {
  if (!matchedRelativePath) {
    return configuredPath || 'No path configured';
  }
  const cleanRel = matchedRelativePath.replace(/\\/g, '/').trim();
  if (!configuredPath) {
    return cleanRel;
  }
  const cleanConfigured = configuredPath.replace(/\\/g, '/').trim();
  const rootSeg = cleanRel.split('/')[0];
  if (rootSeg) {
    const marker = `/${rootSeg}/`;
    const idx = cleanConfigured.toLowerCase().indexOf(marker.toLowerCase());
    if (idx !== -1) {
      return `${cleanConfigured.slice(0, idx + 1)}${cleanRel}`;
    }
  }
  return cleanRel.includes('/') ? `${cleanConfigured} (Matched: ${cleanRel})` : cleanConfigured;
}

export function MappedSegmentsList({
  paths,
  stagedMatches,
  activeFilter,
  onChangeFilter,
}: MappedSegmentsListProps) {
  const matchedLocalTotal = LOCAL_PATH_DEFINITIONS.filter((d) =>
    Boolean(stagedMatches[d.key])
  ).length;
  const unmatchedLocalTotal = LOCAL_PATH_DEFINITIONS.length - matchedLocalTotal;
  const autoTotal = AUTO_PATH_DEFINITIONS.length;

  const filterButtons: Array<{ id: MatchFilter; label: string; count: number }> = [
    { id: 'all', label: 'All Items', count: PATH_DEFINITIONS.length },
    { id: 'matched', label: 'Matched Local', count: matchedLocalTotal },
    { id: 'unmatched', label: 'Not Found', count: unmatchedLocalTotal },
    { id: 'auto', label: 'Auto Cloud', count: autoTotal },
  ];

  return (
    <section aria-label="Mapped File Status List" className="space-y-4">
      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-white p-1"
          role="group"
          aria-label="Filter mapped items"
        >
          {filterButtons.map((btn) => {
            const isActive = activeFilter === btn.id;
            return (
              <button
                key={btn.id}
                type="button"
                onClick={() => onChangeFilter(btn.id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span>{btn.label}</span>
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    isActive ? 'text-slate-300' : 'text-slate-400'
                  }`}
                >
                  ({btn.count})
                </span>
              </button>
            );
          })}
        </div>

        <p className="text-xs text-slate-500">
          Read-only status · Automatically matched across selected main folder & subfolders.
        </p>
      </div>

      {/* 5 Read-Only Segment Status Cards */}
      <div className="space-y-4">
        {SEGMENTS.map((segment) => {
          const segmentDefs = PATH_DEFINITIONS.filter((d) => d.segment === segment.id);
          const localDefs = segmentDefs.filter((d) => d.fileType !== 'GOOGLE SHEET - AUTO');
          const autoDefs = segmentDefs.filter((d) => d.fileType === 'GOOGLE SHEET - AUTO');
          const segMatchedCount = localDefs.filter((d) => Boolean(stagedMatches[d.key])).length;

          const visibleDefs = segmentDefs.filter((def) => {
            const isAuto = def.fileType === 'GOOGLE SHEET - AUTO';
            const isMatched = Boolean(stagedMatches[def.key]);
            if (activeFilter === 'auto') return isAuto;
            if (activeFilter === 'matched') return !isAuto && isMatched;
            if (activeFilter === 'unmatched') return !isAuto && !isMatched;
            return true;
          });

          if (visibleDefs.length === 0) return null;

          return (
            <div
              key={segment.id}
              className="overflow-hidden rounded-lg border border-slate-200 bg-white"
            >
              {/* Segment Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-2.5">
                <h2 className="text-xs font-bold text-slate-900">{segment.title}</h2>
                <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums whitespace-nowrap">
                  <span className="font-semibold text-slate-800">
                    {segMatchedCount} / {localDefs.length} Matched
                  </span>
                  {autoDefs.length > 0 && (
                    <>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="font-medium text-blue-700">
                        {autoDefs.length} Auto Cloud
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Read-Only Table: File Name | Full Path | Matched Status Badge */}
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 bg-white text-[11px] text-slate-400">
                      <th className="py-2 pl-4 pr-3 font-medium w-[34%]">File Name</th>
                      <th className="py-2 px-3 font-medium">Full Path</th>
                      <th className="py-2 pl-3 pr-4 font-medium text-right w-32">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleDefs.map((def) => {
                      const configuredPath = paths[def.key] || '';
                      const isAuto = def.fileType === 'GOOGLE SHEET - AUTO';
                      const matchInfo = stagedMatches[def.key];
                      const isMatched = Boolean(matchInfo);
                      const displayName = isAuto
                        ? def.label
                        : matchInfo?.file?.name || getDisplayFilename(configuredPath);
                      const fullPath = isAuto
                        ? configuredPath
                        : resolveDisplayFullPath(configuredPath, matchInfo?.matchedRelativePath);

                      return (
                        <tr
                          key={def.key}
                          className="hover:bg-slate-50/80 transition-colors"
                        >
                          {/* 1. File Name */}
                          <td className="py-2.5 pl-4 pr-3 align-middle">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-medium text-slate-900">
                                {displayName}
                              </span>
                              <code className="font-mono text-[11px] text-slate-500">
                                {def.key}
                              </code>
                              <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600">
                                {def.fileType === 'GOOGLE SHEET - AUTO' ? 'CSV URL' : def.fileType}
                              </span>
                              {def.ruleNote && (
                                <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-800">
                                  {def.ruleNote}
                                </span>
                              )}
                            </div>
                          </td>

                          {/* 2. Full Path (includes subfolder path when found in subfolder) */}
                          <td className="py-2.5 px-3 align-middle max-w-md">
                            <div
                              className="font-mono text-[11px] text-slate-600 break-all"
                              title={fullPath}
                            >
                              {fullPath}
                            </div>
                          </td>

                          {/* 3. Matched Status Badge */}
                          <td className="py-2.5 pl-3 pr-4 align-middle text-right whitespace-nowrap">
                            {isAuto ? (
                              <span className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700">
                                <Cloud className="h-3 w-3" aria-hidden="true" />
                                <span>Auto Cloud</span>
                              </span>
                            ) : isMatched ? (
                              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700">
                                <Check className="h-3 w-3" aria-hidden="true" />
                                <span>Matched</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-500">
                                Not Found
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
