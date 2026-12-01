import { Eye } from 'lucide-react';
import { PATH_DEFINITIONS, SEGMENTS } from '../lib/defaultPaths';
import type {
  ColumnMappingRule,
  LoadDataResponse,
  PathKey,
  SegmentId,
  StagedMatchInfo,
} from '../types';

interface SegmentSummaryGridProps {
  stagedMatches: Partial<Record<PathKey, StagedMatchInfo>>;
  loadResult: LoadDataResponse | null;
  columnMappings: ColumnMappingRule[];
  onPreviewSegment: (segment: SegmentId, title: string) => void;
  onPreviewFile: (segment: SegmentId, key: PathKey, title: string) => void;
}

export function SegmentSummaryGrid({
  stagedMatches,
  loadResult,
  columnMappings,
  onPreviewSegment,
  onPreviewFile,
}: SegmentSummaryGridProps) {
  return (
    <section aria-label="Segment-Wise Summary and Preview" className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-bold uppercase tracking-wide text-slate-600">
          Segment-Wise Summary & Preview
        </h2>
        {loadResult && (
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            {loadResult.summary.readableFilesCount} loaded ·{' '}
            {(
              loadResult.summary.totalLoadedRows + loadResult.summary.totalExcludedRows
            ).toLocaleString()}{' '}
            total rows
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {SEGMENTS.map((seg) => {
          const defs = PATH_DEFINITIONS.filter((d) => d.segment === seg.id);
          const loadedFiles = defs.filter(
            (d) => loadResult?.files[d.key]?.status === 'success'
          );
          const readyOrMatchedCount = defs.filter(
            (d) => d.fileType === 'GOOGLE SHEET - AUTO' || Boolean(stagedMatches[d.key])
          ).length;

          const totalSegmentRows = defs.reduce(
            (sum, d) => sum + (loadResult?.files[d.key]?.rowCount ?? 0),
            0
          );

          const segmentMappedCols = columnMappings.filter((m) =>
            defs.some((d) => d.key === m.targetKey)
          ).length;

          const canPreviewSegment = loadedFiles.length > 0;

          return (
            <div
              key={seg.id}
              className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-4 space-y-3"
            >
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-xs font-bold text-slate-900 leading-snug">
                    {seg.title}
                  </h3>
                  <button
                    type="button"
                    disabled={!canPreviewSegment}
                    onClick={() => onPreviewSegment(seg.id, seg.title)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0"
                  >
                    <Eye className="h-3 w-3" aria-hidden="true" />
                    <span>Preview</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
                  <span className="font-mono font-semibold text-slate-900">
                    {loadedFiles.length > 0
                      ? `${loadedFiles.length} / ${defs.length} files`
                      : `${readyOrMatchedCount} / ${defs.length} ready`}
                  </span>
                  <span className="text-slate-300">·</span>
                  <span className="font-mono font-semibold text-slate-700">
                    {loadResult ? `${totalSegmentRows.toLocaleString()} rows` : 'Not processed'}
                  </span>
                  {segmentMappedCols > 0 && (
                    <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-blue-700">
                      +{segmentMappedCols} mapped {segmentMappedCols === 1 ? 'col' : 'cols'}
                    </span>
                  )}
                </div>
              </div>

              {/* Per-file quick preview links inside the segment */}
              <div className="flex flex-wrap gap-1.5 border-t border-slate-100 pt-2.5">
                {defs.map((def) => {
                  const fileRes = loadResult?.files[def.key];
                  const isOk = fileRes?.status === 'success';
                  return (
                    <button
                      key={def.key}
                      type="button"
                      disabled={!isOk}
                      onClick={() => onPreviewFile(seg.id, def.key, def.label)}
                      title={
                        isOk
                          ? `Preview ${def.label} (${fileRes.rowCount.toLocaleString()} rows)`
                          : `${def.label} (not loaded)`
                      }
                      className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[10px] transition-colors ${
                        isOk
                          ? 'border-slate-200 bg-slate-50 text-slate-800 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700'
                          : 'border-slate-100 bg-slate-50/50 text-slate-400 cursor-not-allowed'
                      }`}
                    >
                      <span>{def.key}</span>
                      {isOk && (
                        <span className="text-slate-500 tabular-nums">
                          ({fileRes.rowCount.toLocaleString()})
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
