import { memo } from 'react';
import type {
  CallDetailsFilterConfig,
  CustomDndSource,
  CustomPathDefinition,
  LeadDndMappingMap,
} from '../types';

interface Page4FinalLeadProps {
  dataVersion: number;
  isProcessing: boolean;
  filters: CallDetailsFilterConfig;
  dndMappings: Partial<LeadDndMappingMap>;
  customDndSources?: CustomDndSource[];
  customPaths?: CustomPathDefinition[];
}

export const Page4FinalLead = memo(function Page4FinalLead(_props: Page4FinalLeadProps) {
  return (
    <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/70 px-5 py-3">
        <div>
          <h2 className="text-xs font-bold text-slate-900">Final Lead</h2>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Final lead configuration will appear here
          </p>
        </div>
      </div>

      <div className="flex min-h-[280px] items-center justify-center px-6 py-16 text-center">
        <p className="text-xs text-slate-400">Final Lead page is currently empty.</p>
      </div>
    </section>
  );
});
