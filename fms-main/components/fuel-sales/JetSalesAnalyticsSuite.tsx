import React, { useEffect, useState } from 'react';
import { Equipment, FlightLog } from '../../types';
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
  activeView: JetSalesViewMode;
}

export const JetSalesAnalyticsSuite: React.FC<JetSalesAnalyticsSuiteProps> = ({
  flightLogs,
  equipment,
  activeView,
}) => {
  const [metadata, setMetadata] = useState<JetSalesMetadata>({
    airlines: [],
    flights: [],
    equipmentIds: [],
  });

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
