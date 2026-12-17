import React, { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  CalendarRange,
  LayoutDashboard,
  TrendingUp,
  Zap,
} from 'lucide-react';
import { Equipment, FlightLog } from '../../types';
import { useSlidingPill } from '../../hooks/useSlidingPill';
import { jetSalesAnalyticsService } from '../../services/jetSalesAnalyticsService';
import { JetSalesMetadata, JetSalesViewMode } from './types';
import { JetSalesOverviewView } from './JetSalesOverviewView';
import { WeeklySummaryView } from './WeeklySummaryView';
import { YoySpikeAnalysisView } from './YoySpikeAnalysisView';
import { EquipmentCompareView } from './EquipmentCompareView';
import { PatternVolatilityView } from './PatternVolatilityView';

interface JetSalesAnalyticsSuiteProps {
  flightLogs: FlightLog[];
  equipment: Equipment[];
}

const VIEW_TABS: Array<{
  id: JetSalesViewMode;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
}> = [
  { id: 'overview', label: 'Overview Dashboard', shortLabel: 'Overview', icon: LayoutDashboard, accent: 'text-sky-400' },
  { id: 'weekly', label: 'Weekly Summary', shortLabel: 'Weekly', icon: CalendarRange, accent: 'text-blue-400' },
  { id: 'spike', label: 'YoY Spike Analysis', shortLabel: 'YoY Spike', icon: TrendingUp, accent: 'text-purple-400' },
  { id: 'equipment', label: 'Equipment Compare', shortLabel: 'Equipment', icon: ArrowLeftRight, accent: 'text-teal-400' },
  { id: 'volatility', label: 'Pattern & Volatility', shortLabel: 'Volatility', icon: Zap, accent: 'text-amber-400' },
];

export const JetSalesAnalyticsSuite: React.FC<JetSalesAnalyticsSuiteProps> = ({
  flightLogs,
  equipment,
}) => {
  const [activeView, setActiveView] = useState<JetSalesViewMode>('overview');
  const [metadata, setMetadata] = useState<JetSalesMetadata>({
    airlines: [],
    flights: [],
    equipmentIds: [],
  });

  const pill = useSlidingPill(activeView);

  useEffect(() => {
    let cancelled = false;
    jetSalesAnalyticsService.getMetadata(flightLogs).then(meta => {
      if (!cancelled) setMetadata(meta);
    });
    return () => {
      cancelled = true;
    };
  }, [flightLogs]);

  return (
    <div className="space-y-6">
      {/* ── Analytics Module Switcher (MACL FMS Sliding Pill Design) ── */}
      <div className="w-full overflow-x-auto pb-1">
        <div
          ref={pill.containerRef}
          className="relative inline-flex min-w-full sm:min-w-0 bg-surface-dim p-1.5 rounded-2xl border border-outline shadow-inner gap-1"
        >
          <div
            className="absolute top-1.5 bottom-1.5 rounded-xl kinetic-gradient shadow-premium transition-all duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] pointer-events-none"
            style={{
              left: `${pill.style.left}px`,
              width: `${pill.style.width}px`,
              opacity: pill.style.opacity,
            }}
          />
          {VIEW_TABS.map(tab => {
            const Icon = tab.icon;
            const isActive = activeView === tab.id;
            return (
              <button
                key={tab.id}
                ref={pill.setItemRef(tab.id)}
                type="button"
                onClick={() => setActiveView(tab.id)}
                className={`relative z-10 flex items-center justify-center gap-2 px-3.5 sm:px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-colors cursor-pointer ${
                  isActive
                    ? 'text-white'
                    : 'text-on-surface-dim hover:text-on-surface opacity-75 hover:opacity-100'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-white' : tab.accent}`} />
                <span className="hidden md:inline">{tab.label}</span>
                <span className="md:hidden">{tab.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ── Active Jet A-1 Analytics View ── */}
      {activeView === 'overview' && (
        <JetSalesOverviewView flightLogs={flightLogs} equipment={equipment} metadata={metadata} />
      )}
      {activeView === 'weekly' && <WeeklySummaryView flightLogs={flightLogs} />}
      {activeView === 'spike' && <YoySpikeAnalysisView flightLogs={flightLogs} />}
      {activeView === 'equipment' && <EquipmentCompareView flightLogs={flightLogs} />}
      {activeView === 'volatility' && <PatternVolatilityView flightLogs={flightLogs} />}
    </div>
  );
};
