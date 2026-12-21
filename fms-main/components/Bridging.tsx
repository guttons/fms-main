import React, { useState, useEffect } from 'react';
import { FuelType, BridgingLog, UserRole, EquipmentType, EquipmentStatus, User } from '../types';
import { Droplet, Truck, CheckCircle, AlertTriangle, Save, Clock, ArrowRight, History, FileText, Users, Calendar } from 'lucide-react';
import { supabaseService } from '../services/supabaseService';
import { useNotification } from '../context/NotificationContext';
import { useOperationalData } from '../context/OperationalDataContext';
import { serverTimeService } from '../services/serverTimeService';
import { ManualTimeInput } from './ManualTimeInput';

interface BridgingProps {
  user?: User | null;
  setActiveView?: (view: string) => void;
}

const formatRequestedDateTime = (raw?: string): string => {
  if (!raw || raw === '--:--') return '--:--';
  if (/^\d{2}:\d{2}(:\d{2})?$/.test(raw.trim())) return raw.trim();
  try {
    const d = new Date(raw);
    if (!isNaN(d.getTime())) {
      const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
      const day = String(d.getDate()).padStart(2, '0');
      const month = months[d.getMonth()];
      const year = d.getFullYear();
      const hours = String(d.getHours()).padStart(2, '0');
      const minutes = String(d.getMinutes()).padStart(2, '0');
      if (!raw.includes('T') && !raw.includes(':')) return `${day}-${month}-${year}`;
      return `${day}-${month}-${year} • ${hours}:${minutes}`;
    }
  } catch {}
  return raw;
};

export const Bridging: React.FC<BridgingProps> = ({ user, setActiveView }) => {
  const { tanks, updateTankLevel, alerts, acknowledgeAlert, createAlert, equipment, updateEquipment, staff } = useOperationalData();
  const [logs, setLogs] = useState<BridgingLog[]>([]);
  const { notify } = useNotification();

  const isOperator = user?.role === UserRole.DEPOT_OPERATOR;

  // Filter alerts/equipment status for replenishment requests to highlight them in the active feed as long as loading hasn't been completed/initiated
  const refuelingVehicles = (equipment || []).filter(
    eq => eq.type === EquipmentType.REFUELLER && eq.status === EquipmentStatus.REFUELLING
  );

  const replenishmentRequests = refuelingVehicles.map(rf => {
    const matchingAlert = (alerts || [])
      .filter(a =>
        a &&
        a.message.toUpperCase().includes(rf.id.toUpperCase()) &&
        a.message.toLowerCase().includes('request') &&
        (a.message.toLowerCase().includes('replenish') || a.message.toLowerCase().includes('refuel'))
      )
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))[0];

    const currentVol = rf.currentVolume ?? 0;
    const maxCap = rf.maxCapacity ?? 0;

    return {
      id: matchingAlert ? matchingAlert.id : `synth-${rf.id}`,
      alertId: matchingAlert && !matchingAlert.acknowledged ? matchingAlert.id : undefined,
      vehicleId: rf.id,
      currentVolume: currentVol,
      maxCapacity: maxCap,
      message: `Replenishment requested for unit ${rf.id} (Balance: ${currentVol.toLocaleString()}L / ${maxCap.toLocaleString()}L)`,
      timestamp: matchingAlert ? matchingAlert.timestamp : (rf.lastUpdated || '--:--'),
      acknowledged: matchingAlert ? matchingAlert.acknowledged : false
    };
  });

  // Extract staff roles for personnel dropdowns
  const activeOperators = (staff || []).filter(s => [UserRole.DEPOT_OPERATOR, UserRole.ITP_OPERATOR, UserRole.ITP_SUPERVISOR].includes(s.role));
  const activeOfficers = (staff || []).filter(s => [UserRole.DEPOT_MANAGER, UserRole.ITP_MANAGER, UserRole.ADMIN].includes(s.role));

  const handleBridgingComplete = async (vehicleId: string) => {
    // Acknowledge any unacknowledged replenishment REQUEST alerts for this vehicle
    const relevantAlerts = (alerts || []).filter(a => 
      a && !a.acknowledged && 
      a.message.toLowerCase().includes('request') &&
      (a.message.toLowerCase().includes('replenish') || a.message.toLowerCase().includes('refuel')) &&
      a.message.toUpperCase().includes(vehicleId.toUpperCase())
    );
    for (const relevantAlert of relevantAlerts) {
      await acknowledgeAlert(relevantAlert.id);
    }
  };

  const getTodayDateString = () => {
    return serverTimeService.getServerDate();
  };

  const [formData, setFormData] = useState({
    sourceTankId: '',
    vehicleId: '',
    volume: '',
    startTime: '',
    endTime: '',
    date: getTodayDateString(),
    visualCheckPassed: false,
    cwdCheckPassed: false,
    density: '',
    temperature: '',
    operatorName: '',
    supervisorName: '',
  });
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);

  const requestedRFs = (equipment || [])
    .filter(eq => eq.type === EquipmentType.REFUELLER && eq.status === EquipmentStatus.REFUELLING)
    .map(eq => eq.id);

  const availableRefuelers = (equipment || [])
    .filter(eq => eq.type === EquipmentType.REFUELLER && (
      eq.status === EquipmentStatus.AVAILABLE || 
      eq.status === EquipmentStatus.REFUELLING || 
      requestedRFs.includes(eq.id) ||
      formData.vehicleId === eq.id // Always include currently selected vehicle to avoid blank dropdown selection
    ));

  const sendInitiatedAlert = async (vehicleId: string) => {
    try {
      await createAlert({
        severity: 'low',
        message: `Replenishment Initiated: Refueller ${vehicleId} is being loaded at the depot`,
        timestamp: serverTimeService.getServerIso(),
        acknowledged: false,
        targetRole: UserRole.ITP_MANAGER
      });
    } catch (err) {
      console.error("Failed to create replenishment initiated alert:", err);
    }
  };

  // Prefill vehicle from dashboard "Dispatch" or alert modal "Initiate Loading" action
  useEffect(() => {
    const applyInitiatedVehicle = (vehicleId: string) => {
      if (!vehicleId) return;
      setFormData(prev => ({ ...prev, vehicleId }));
      localStorage.removeItem('fms_initiate_loading_vehicle');
      notify(`Initiated loading for unit ${vehicleId} based on ITP request.`, 'info');
      sendInitiatedAlert(vehicleId);
      handleBridgingComplete(vehicleId);
    };

    const prefilled = localStorage.getItem('fms_initiate_loading_vehicle');
    if (prefilled) {
      applyInitiatedVehicle(prefilled);
    }

    const handleCustomInitiate = (e: Event) => {
      const customEvent = e as CustomEvent<{ vehicleId?: string }>;
      if (customEvent.detail?.vehicleId) {
        applyInitiatedVehicle(customEvent.detail.vehicleId);
      }
    };

    window.addEventListener('fms-initiate-loading', handleCustomInitiate);
    return () => window.removeEventListener('fms-initiate-loading', handleCustomInitiate);
  }, [notify]);

  // Fetch logs from Firebase on mount
  useEffect(() => {
    const fetchLogs = async () => {
      try {
        const fetchedLogs = await supabaseService.getBridgingLogs();
        setLogs(fetchedLogs?.logs || []);
      } catch (error) {
        console.error('Error fetching bridging logs:', error);
      }
    };
    fetchLogs();
  }, []);

  const allowedTankNames = ['TK-101', 'TK-102', 'TK-103', 'TK-7', 'TK-8', 'TK-9'];
  const jetA1Tanks = (tanks || [])
    .filter(t => t && t.type === FuelType.JET_A1)
    .filter(t => {
      if (!t || !t.name) return false;
      return allowedTankNames.some(name => t.name.includes(name));
    });

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    const checked = (e.target as HTMLInputElement).checked;
    
    setFormData(prev => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value
    }));

    if (name === 'vehicleId' && value && requestedRFs.includes(value)) {
      notify(`Initiated loading for unit ${value}`, 'success');
      sendInitiatedAlert(value);
    }
  };

  const setNow = (field: 'startTime' | 'endTime') => {
    setFormData(prev => ({ ...prev, [field]: serverTimeService.getServerTimeString() }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // ── Manual validation (form uses noValidate to avoid browser focus hijack) ──
    const transferVol = parseInt((formData.volume || '').toString().replace(/,/g, ''));
    if (!formData.sourceTankId) {
      notify('Please select a Source Tank.', 'warning');
      return;
    }
    if (!formData.vehicleId) {
      notify('Please select a Target Refueler.', 'warning');
      return;
    }
    if (!formData.volume || isNaN(transferVol) || transferVol <= 0) {
      notify('Please enter a valid fuel volume greater than 0.', 'warning');
      return;
    }
    // Volume capacity check: cannot exceed remaining space in the refueler
    const selectedRefueler = (equipment || []).find(eq => eq.id === formData.vehicleId);
    if (selectedRefueler) {
      const remainingCapacity = (selectedRefueler.maxCapacity || 0) - (selectedRefueler.currentVolume || 0);
      if (transferVol > remainingCapacity) {
        notify(
          `Volume exceeds refueler capacity. Max fillable: ${remainingCapacity.toLocaleString()}L (current: ${(selectedRefueler.currentVolume || 0).toLocaleString()}L, max: ${selectedRefueler.maxCapacity.toLocaleString()}L).`,
          'error'
        );
        return;
      }
    }
    if (!formData.startTime) {
      notify('Please enter commencement time.', 'warning');
      return;
    }
    if (!formData.endTime) {
      notify('Please enter completion time.', 'warning');
      return;
    }
    if (!formData.operatorName) {
      notify('Please select a Fueling Operator.', 'warning');
      return;
    }
    if (!formData.supervisorName) {
      notify('Please select a Verifying Officer.', 'warning');
      return;
    }
    if (!formData.visualCheckPassed || !formData.cwdCheckPassed) {
      notify('Both quality checks must be confirmed before submitting.', 'warning');
      return;
    }

    setLoading(true);
    
    try {
        // Update Tank Level
        const tank = (tanks || []).find(t => t && t.id === formData.sourceTankId);
        if (tank) {
            const transferVol = parseInt(formData.volume);
            if (!isNaN(transferVol)) {
                const newLevel = tank.currentLevel - transferVol;
                await updateTankLevel(tank.id, newLevel < 0 ? 0 : newLevel);
            }
        }

        // Update Refueller Volume and Status to AVAILABLE
        const refueller = (equipment || []).find(eq => eq.id === formData.vehicleId);
        if (refueller) {
            const transferVol = parseInt(formData.volume);
            if (!isNaN(transferVol)) {
                const current = refueller.currentVolume || 0;
                const maxCap = refueller.maxCapacity || 0;
                const newVol = current + transferVol;
                await updateEquipment(refueller.id, {
                    currentVolume: newVol > maxCap ? maxCap : newVol,
                    status: EquipmentStatus.AVAILABLE
                });
            }
        }

        const logToSave: Omit<BridgingLog, 'id'> = {
          sourceTankId: formData.sourceTankId,
          vehicleId: formData.vehicleId,
          volume: parseInt(formData.volume),
          startTime: formData.startTime,
          endTime: formData.endTime,
          visualCheckPassed: formData.visualCheckPassed,
          cwdCheckPassed: formData.cwdCheckPassed,
          operatorId: formData.operatorName || user?.name || 'System Admin',
          co: formData.supervisorName,
          density: formData.density ? parseFloat(formData.density) : undefined,
          temperature: formData.temperature ? parseFloat(formData.temperature) : undefined,
          date: formData.date
        };

        await supabaseService.createBridgingLog(logToSave);
        try {
          const raw = localStorage.getItem('fms_bridging_logs');
          const list = raw ? JSON.parse(raw) : [];
          list.unshift({ ...logToSave, id: `bl-${serverTimeService.getServerEpochMs()}` });
          localStorage.setItem('fms_bridging_logs', JSON.stringify(list.slice(0, 500)));
        } catch {}
        
        // Acknowledge the alert
        await handleBridgingComplete(formData.vehicleId);

        // Notify ITP Duty Manager of replenishment completion
        try {
          await createAlert({
            severity: 'low',
            message: `Replenishment Complete: Refueller ${formData.vehicleId} loaded with ${Number(formData.volume).toLocaleString()}L by ${formData.operatorName || user?.name || 'Operator'}`,
            timestamp: serverTimeService.getServerIso(),
            acknowledged: false,
            targetRole: UserRole.ITP_MANAGER
          });
        } catch (alertErr) {
          console.warn('Replenishment completion alert warning:', alertErr);
        }
        
        setLoading(false);
        setSuccess(true);
        
        // Refresh logs
        const updatedLogs = await supabaseService.getBridgingLogs();
        setLogs(updatedLogs?.logs || []);

        // Reset form
        setTimeout(() => {
            setSuccess(false);
            setFormData({
                sourceTankId: '',
                vehicleId: '',
                volume: '',
                startTime: '',
                endTime: '',
                date: getTodayDateString(),
                visualCheckPassed: false,
                cwdCheckPassed: false,
                density: '',
                temperature: '',
                operatorName: '',
                supervisorName: '',
            });
        }, 3000);
    } catch (error) {
        console.error('Error saving bridging log:', error);
        notify('Failed to save log. Please try again.', 'error');
        setLoading(false);
    }
  };

  if (success) {
    return (
      <div className="flex flex-col items-center justify-center h-full p-12 text-center animate-in fade-in zoom-in duration-500 bg-surface">
        <div className="w-32 h-32 bg-primary/10 rounded-[40px] flex items-center justify-center mb-8 border border-primary/20 shadow-premium">
          <Truck className="w-12 h-12 text-primary shadow-glow" />
        </div>
        <h2 className="text-2xl sm:text-4xl font-[900] text-on-surface mb-4 tracking-tighter uppercase italic">TRANSFER LOGGED</h2>
        <p className="text-on-surface-dim max-w-md uppercase tracking-widest text-[10px] font-black opacity-60">
          Refueler {formData.vehicleId} loaded with {formData.volume}L. Inventory databases synchronized across all sectors.
        </p>
        <button 
          onClick={() => setSuccess(false)}
          className="mt-12 px-10 py-4 kinetic-gradient-no-glow text-white font-black text-[11px] uppercase rounded-2xl transition-all hover:scale-105 active:scale-95 cursor-pointer"
        >
          INITIATE NEW LOAD
        </button>
      </div>
    );
  }

  return (
    <div className="p-3 sm:p-6 lg:p-8 space-y-6 lg:space-y-10">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 lg:gap-10 border-b border-outline pb-5 sm:pb-6">
        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
          <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl kinetic-gradient text-white shadow-premium flex items-center justify-center shrink-0">
            <Droplet className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl lg:text-3xl font-[900] text-on-surface tracking-tighter uppercase leading-tight mb-1">
              REFUELER <span className="font-medium italic text-primary">LOADING</span>
            </h1>
            <div className="flex items-center space-x-3">
               <span className="text-[10px] font-black text-on-surface-dim opacity-40 uppercase tracking-[0.3em] font-mono">Registry: DEPOT → ITP</span>
               <div className="h-1 w-1 rounded-full bg-on-surface-dim opacity-20"></div>
               <span className="text-[10px] font-black text-primary uppercase tracking-[0.3em]">Jet A-1 Bridging Protocol</span>
            </div>
          </div>
        </div>
        <div className="px-6 py-3 bg-surface-container-low p-1.5 rounded-2xl border-transparent flex relative w-full max-w-[320px] text-on-surface-dim items-center">
           <Droplet className="w-4 h-4 mr-3 text-primary" />
           RESOURCE: JET A-1
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 lg:gap-10">
        {/* Input Form */}
        <div className="xl:col-span-2 space-y-6">
            {/* Active Replenishment Requests Feed */}
            {replenishmentRequests.length > 0 && (
              <div className="card-premium p-6 border-l-4 border-l-primary bg-primary/[0.02]">
                <h3 className="text-xs font-black text-primary uppercase tracking-[0.2em] mb-4 flex items-center">
                  <Droplet className="w-3.5 h-3.5 mr-2 animate-bounce" />
                  Active ITP Replenishment Requests
                </h3>
                <div className="space-y-2">
                  {replenishmentRequests.map(req => {
                    const vehicleId = req.vehicleId;
                    return (
                      <div key={req.id} className="flex justify-between items-center bg-surface p-3.5 rounded-xl border border-outline/50 shadow-sm">
                        <div className="flex items-center space-x-3">
                          <Truck className="w-4 h-4 text-primary opacity-60 shrink-0" />
                          <div className="flex flex-col">
                            <span className="text-[11px] font-bold text-on-surface">{req.message}</span>
                            <span className="text-[9px] font-black text-on-surface-dim opacity-50 uppercase tracking-widest mt-1 flex items-center">
                              <Clock className="w-3 h-3 mr-1" />
                              Requested: {formatRequestedDateTime(req.timestamp)}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            if (vehicleId) {
                              setFormData(prev => ({ ...prev, vehicleId }));
                              notify(`Initiated loading for unit ${vehicleId}`, 'success');
                              sendInitiatedAlert(vehicleId);
                              await handleBridgingComplete(vehicleId);
                            }
                          }}
                          className="px-4 py-1.5 kinetic-gradient-no-glow text-white hover:scale-105 active:scale-95 rounded-lg text-[9px] font-black uppercase tracking-widest transition-all cursor-pointer"
                        >
                          Initiate
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="space-y-6 lg:space-y-10">
                {/* Source & Destination */}
                <div className="card-premium p-4 sm:p-6 lg:p-8">
                    <h3 className="text-sm font-black text-on-surface uppercase tracking-[0.3em] mb-5 sm:mb-8 flex items-center">
                        <ArrowRight className="w-4 h-4 mr-3 text-primary opacity-60" />
                        Transfer Mapping
                    </h3>
                    
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-8">
                    <div>
                        <label className="block text-[10px] font-black text-on-surface-dim uppercase mb-2.5 sm:mb-3 tracking-widest opacity-40">Source Asset</label>
                        <select 
                            name="sourceTankId"
                            required
                            value={formData.sourceTankId}
                            onChange={handleInputChange}
                            className="w-full px-4 py-3 sm:px-6 sm:py-4 bg-surface-dim border border-outline rounded-xl sm:rounded-2xl text-xs font-black uppercase tracking-wider sm:tracking-widest focus:ring-4 focus:ring-primary/10 focus:border-primary outline-none transition-all appearance-none"
                        >
                            <option value="">SELECT TANK...</option>
                            {jetA1Tanks.map(t => (
                                <option key={t.id} value={t.id}>{t.name} (AVAIL: {t.currentLevel.toLocaleString()}L)</option>
                            ))}
                        </select>
                    </div>

                    <div>
                        <label className="block text-[10px] font-black text-on-surface-dim uppercase mb-3 tracking-widest opacity-40">Target Vehicle (Refueler)</label>
                        <div className="relative">
                            <div className="absolute inset-y-0 left-6 flex items-center pointer-events-none">
                                <Truck className="h-4 w-4 text-primary opacity-40" />
                            </div>
                            <select 
                                name="vehicleId"
                                required
                                value={formData.vehicleId}
                                onChange={handleInputChange}
                                className="w-full pl-14 pr-6 py-4 bg-surface-dim border border-outline rounded-2xl text-[11px] font-black uppercase tracking-widest focus:ring-4 focus:ring-primary/10 focus:border-primary outline-none transition-all appearance-none"
                            >
                                <option value="">SELECT RF UNIT...</option>
                                {availableRefuelers.length === 0 ? (
                                    <option disabled>NO AVAILABLE REFUELERS</option>
                               ) : (
                                    availableRefuelers.map(rf => (
                                        <option key={rf.id} value={rf.id}>
                                            {rf.id} ({rf.currentVolume.toLocaleString()} / {rf.maxCapacity.toLocaleString()}L) {requestedRFs.includes(rf.id) ? '⚠ REPLENISH' : ''}
                                        </option>
                                    ))
                                )}
                            </select>
                        </div>
                        {(() => {
                          const req = (alerts || []).find(a => 
                            a && 
                            (a.message.toLowerCase().includes('replenish') || a.message.toLowerCase().includes('refuel')) &&
                            a.message.includes(`unit ${formData.vehicleId}`)
                          );
                          const isRefuelling = (equipment || []).some(
                            eq => eq.id === formData.vehicleId && eq.status === EquipmentStatus.REFUELLING
                          );
                          if (isRefuelling) {
                            const timeStr = req ? req.timestamp : '--:--';
                            return (
                              <div className="mt-2 text-[9px] font-black text-primary uppercase tracking-widest flex items-center bg-primary/5 px-3 py-1.5 rounded-lg border border-primary/10 animate-pulse">
                                <Clock className="w-3.5 h-3.5 mr-1.5" />
                                ITP Replenishment Request Sent At: {formatRequestedDateTime(timeStr)}
                              </div>
                            );
                          }
                          return null;
                        })()}
                    </div>
                    </div>
                    
                    <div className="mt-8 flex items-center justify-center text-on-surface-dim opacity-20">
                        <ArrowRight className="w-8 h-8 transform rotate-90 md:rotate-0" />
                    </div>

                    <div className="mt-4 p-2 lg:p-4">
                        <label className="block text-[10px] font-black text-on-surface uppercase mb-4 tracking-widest text-center opacity-60">Fuel Volume Provision (L)</label>
                        <div className="relative w-full max-w-md mx-auto">
                            <input 
                                type="text" 
                                name="volume"
                                required
                                placeholder="0,000"
                                inputMode="numeric"
                                value={formData.volume ? parseInt(formData.volume.toString().replace(/,/g, '')).toLocaleString() : ''}
                                onChange={(e) => {
                                    const val = e.target.value.replace(/,/g, '');
                                    if (val === '' || /^\d*\.?\d*$/.test(val)) {
                                        setFormData(prev => ({ ...prev, volume: val }));
                                    }
                                }}
                                className="w-full px-4 sm:px-8 pr-14 sm:pr-16 py-3.5 sm:py-5 lg:py-6 bg-surface-dim border border-outline rounded-2xl lg:rounded-[32px] text-3xl sm:text-4xl lg:text-5xl font-[900] text-primary tracking-tighter text-center outline-none focus:border-primary focus:ring-4 focus:ring-primary/10 transition-all font-mono placeholder:text-on-surface-dim/40"
                            />
                            <span className="absolute right-4 sm:right-6 lg:right-10 top-1/2 transform -translate-y-1/2 text-[10px] font-black text-on-surface-dim uppercase opacity-35">LTRS</span>
                        </div>
                    </div>
                </div>

                {/* Personnel Selector Grid (New Feature!) */}
                <div className="card-premium p-6 lg:p-8">
                    <h3 className="text-sm font-black text-on-surface uppercase tracking-[0.3em] mb-6 flex items-center">
                        <Users className="w-4 h-4 mr-3 text-primary opacity-60" />
                        Personnel Involved
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div>
                            <label className="block text-[10px] font-black text-on-surface-dim uppercase mb-3 tracking-widest opacity-40">Fueling Operator Name</label>
                            <select
                                name="operatorName"
                                required
                                value={formData.operatorName}
                                onChange={handleInputChange}
                                className="w-full px-6 py-4 bg-surface-dim border border-outline rounded-2xl text-[11px] font-black uppercase tracking-widest focus:ring-4 focus:ring-primary/10 focus:border-primary outline-none transition-all appearance-none"
                            >
                                <option value="">SELECT OPERATOR...</option>
                                {(activeOperators.length > 0 ? activeOperators : staff).map(op => (
                                    <option key={op.id} value={op.name}>{op.name}</option>
                                ))}
                            </select>
                        </div>
                        <div>
                            <label className="block text-[10px] font-black text-on-surface-dim uppercase mb-3 tracking-widest opacity-40">Verifying Officer Name</label>
                            <select
                                name="supervisorName"
                                required
                                value={formData.supervisorName}
                                onChange={handleInputChange}
                                className="w-full px-6 py-4 bg-surface-dim border border-outline rounded-2xl text-[11px] font-black uppercase tracking-widest focus:ring-4 focus:ring-primary/10 focus:border-primary outline-none transition-all appearance-none"
                            >
                                <option value="">SELECT OFFICER...</option>
                                {(activeOfficers.length > 0 ? activeOfficers : staff).map(off => (
                                    <option key={off.id} value={off.name}>{off.name}</option>
                                ))}
                            </select>
                        </div>
                    </div>
                </div>

                {/* Operations Timing & QC in a grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 lg:gap-10">
                    <div className="card-premium p-6 lg:p-8">
                        <h3 className="text-sm font-black text-on-surface uppercase tracking-[0.3em] mb-8 flex items-center">
                            <Clock className="w-4 h-4 mr-3 text-primary opacity-60" />
                            Chronology
                        </h3>
                        <div className="space-y-6">
                            <div>
                                <label className="block text-[10px] font-black text-on-surface-dim uppercase mb-3 tracking-widest opacity-40">Operational Date</label>
                                <div className="relative">
                                    <input 
                                        type="date" 
                                        name="date"
                                        required
                                        disabled={isOperator}
                                        value={formData.date}
                                        onChange={handleInputChange}
                                        onClick={(e) => { try { if ('showPicker' in HTMLInputElement.prototype) (e.target as HTMLInputElement).showPicker(); } catch {} }}
                                        className={`w-full pl-10 pr-4 py-4 bg-surface-dim border border-outline rounded-2xl text-[11px] font-black uppercase tracking-widest focus:ring-4 focus:ring-primary/10 focus:border-primary outline-none transition-all ${
                                          isOperator ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                                        }`}
                                    />
                                    <Calendar className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-primary opacity-50 pointer-events-none" />
                                </div>
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-on-surface-dim uppercase mb-3 tracking-widest opacity-40">Commencement</label>
                                <div className="flex gap-2">
                                    <ManualTimeInput
                                        name="startTime"
                                        required
                                        value={formData.startTime}
                                        onChange={(val) => setFormData(prev => ({ ...prev, startTime: val }))}
                                        className="flex-1 px-6 py-4 bg-surface-dim border border-outline rounded-2xl text-xs font-mono font-black tracking-widest text-on-surface placeholder:text-on-surface-dim/40 focus:ring-4 focus:ring-primary/10 focus:border-primary outline-none transition-all"
                                    />
                                    <button 
                                        type="button"
                                        onClick={() => setNow('startTime')}
                                        className="px-5 bg-surface-dim border border-outline rounded-2xl hover-kinetic-gradient transition-all text-on-surface-dim group active:scale-95 min-h-[48px] min-w-[52px] flex items-center justify-center cursor-pointer"
                                        title="Set current time"
                                    >
                                        <Clock className="w-4 h-4" />
                                    </button>
                                </div>
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-on-surface-dim uppercase mb-3 tracking-widest opacity-40">Completion</label>
                                <div className="flex gap-2">
                                    <ManualTimeInput
                                        name="endTime"
                                        required
                                        value={formData.endTime}
                                        onChange={(val) => setFormData(prev => ({ ...prev, endTime: val }))}
                                        className="flex-1 px-6 py-4 bg-surface-dim border border-outline rounded-2xl text-xs font-mono font-black tracking-widest text-on-surface placeholder:text-on-surface-dim/40 focus:ring-4 focus:ring-primary/10 focus:border-primary outline-none transition-all"
                                    />
                                    <button 
                                        type="button"
                                        onClick={() => setNow('endTime')}
                                        className="px-5 bg-surface-dim border border-outline rounded-2xl hover-kinetic-gradient transition-all text-on-surface-dim group active:scale-95 min-h-[48px] min-w-[52px] flex items-center justify-center cursor-pointer"
                                        title="Set current time"
                                    >
                                        <Clock className="w-4 h-4" />
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div className="card-premium p-8 border-l-4 border-l-primary">
                        <h3 className="text-sm font-black text-on-surface uppercase tracking-[0.3em] mb-8 flex items-center">
                            <CheckCircle className="w-4 h-4 mr-3 text-primary" />
                            Quality Assurance
                        </h3>
                        
                        <div className="space-y-4">
                            <label className={`flex items-center p-6 rounded-3xl border-2 cursor-pointer transition-all ${formData.visualCheckPassed ? 'border-success/40 bg-success/5' : 'border-outline bg-surface-dim hover:border-primary/30'}`}>
                                <div className={`w-6 h-6 rounded-lg border-2 flex items-center justify-center transition-all ${formData.visualCheckPassed ? 'bg-success border-success' : 'border-outline bg-surface'}`}>
                                    {formData.visualCheckPassed && <CheckCircle className="w-4 h-4 text-white" />}
                                </div>
                                <input 
                                    type="checkbox" 
                                    name="visualCheckPassed"
                                    checked={formData.visualCheckPassed}
                                    onChange={handleInputChange}
                                    className="hidden"
                                />
                                <div className="ml-5">
                                    <span className="block text-[10px] font-[900] text-on-surface uppercase tracking-widest">Visual Clearance</span>
                                    <span className="block text-[9px] text-on-surface-dim opacity-40 uppercase tracking-widest mt-1">Clear, Bright, No Particulates</span>
                                </div>
                            </label>

                            <label className={`flex items-center p-6 rounded-3xl border-2 cursor-pointer transition-all ${formData.cwdCheckPassed ? 'border-success/40 bg-success/5' : 'border-outline bg-surface-dim hover:border-primary/30'}`}>
                                <div className={`w-6 h-6 rounded-lg border-2 flex items-center justify-center transition-all ${formData.cwdCheckPassed ? 'bg-success border-success' : 'border-outline bg-surface'}`}>
                                    {formData.cwdCheckPassed && <CheckCircle className="w-4 h-4 text-white" />}
                                </div>
                                <input 
                                    type="checkbox" 
                                    name="cwdCheckPassed"
                                    checked={formData.cwdCheckPassed}
                                    onChange={handleInputChange}
                                    className="hidden"
                                />
                                <div className="ml-5">
                                    <span className="block text-[10px] font-[900] text-on-surface uppercase tracking-widest">CWD Verification</span>
                                    <span className="block text-[9px] text-on-surface-dim opacity-40 uppercase tracking-widest mt-1">Chemical Water Detector OK</span>
                                </div>
                            </label>
                        </div>
                    </div>
                </div>

                <div className="bg-warning/10 p-6 rounded-3xl border border-warning/20 text-[10px] font-[900] uppercase tracking-widest text-warning flex items-start">
                    <AlertTriangle className="w-5 h-5 mr-4 flex-shrink-0" />
                    <p className="leading-relaxed">Bonding protocol must be established before transfer. Confirm emergency stop accessibility and sector clear.</p>
                </div>

                <button 
                    type="submit" 
                    disabled={loading || !formData.visualCheckPassed || !formData.cwdCheckPassed}
                    className="w-full py-6 kinetic-gradient text-white rounded-2xl font-[900] text-sm uppercase tracking-[0.4em] hover:scale-[1.02] active:scale-[0.98] transition-all disabled:opacity-20 disabled:scale-100 disabled:grayscale flex items-center justify-center shadow-premium"
                >
                    {loading ? 'SYNCHRONIZING...' : (
                    <>
                        <Save className="w-5 h-5 mr-4" />
                        SUBMIT COMMAND LOG
                    </>
                    )}
                </button>
            </form>
        </div>

        {/* Oversight / History Panel */}
        <div className="xl:col-span-1 h-full">
             <div className="card-premium h-full flex flex-col overflow-hidden">
                <div className="px-8 py-6 border-b border-outline bg-surface-dim/30 flex items-center justify-between">
                    <h3 className="text-[10px] font-black text-on-surface uppercase tracking-[0.3em] flex items-center">
                        <History className="w-4 h-4 mr-3 text-primary" />
                        Transfer Logs
                    </h3>
                </div>
                <div className="flex-1 overflow-y-auto">
                    {(logs || []).length === 0 ? (
                        <div className="p-10 text-center text-[10px] font-black text-on-surface-dim uppercase tracking-widest opacity-40 italic">Retrieving shift data...</div>
                    ) : (
                        <div className="divide-y divide-outline">
                            {(logs || []).map(log => {
                                const tank = (tanks || []).find(t => t && t.id === log.sourceTankId);
                                return (
                                    <div key={log.id} className="p-8 hover:bg-primary/[0.02] transition-colors group">
                                        <div className="flex justify-between items-start mb-3">
                                            <span className="text-lg font-[900] text-on-surface tracking-tighter italic uppercase group-hover:text-primary transition-colors">{log.vehicleId}</span>
                                            <span className="text-[9px] font-black text-on-surface-dim opacity-30 uppercase tracking-widest">{log.startTime} - {log.endTime}</span>
                                        </div>
                                        <div className="flex justify-between items-center">
                                            <span className="text-xl font-[900] text-on-surface tracking-tighter italic">
                                                {(typeof log.volume === 'number' ? log.volume : parseInt(log.volume)).toLocaleString()} <span className="text-[10px] opacity-20">L</span>
                                            </span>
                                            <span className="text-[9px] font-black px-4 py-1 rounded-full bg-success/10 text-success border border-success/20 uppercase tracking-[0.2em]">
                                                PASSED
                                            </span>
                                        </div>
                                        <div className="mt-4 flex justify-between items-center text-[9px] font-black text-on-surface-dim opacity-40 uppercase tracking-widest">
                                            <span>SRC: {tank?.name || '---'}</span>
                                            {(() => {
                                              const req = (alerts || []).find(a => 
                                                a && 
                                                (a.message.toLowerCase().includes('replenish') || a.message.toLowerCase().includes('refuel')) &&
                                                a.message.includes(`unit ${log.vehicleId}`)
                                              );
                                              return req ? <span className="text-primary flex items-center"><Clock className="w-2.5 h-2.5 mr-1" />REQ: {formatRequestedDateTime(req.timestamp)}</span> : null;
                                            })()}
                                            <span>OP: {log.operatorId}</span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
                <div className="p-6 border-t border-outline bg-surface-dim/30">
                    <button 
                        onClick={() => {
                            localStorage.setItem('fms_log_history_default_tab', 'BRIDGING');
                            if (setActiveView) {
                                setActiveView('history');
                            }
                        }}
                        className="text-[10px] font-black text-primary hover:text-on-surface uppercase tracking-[0.3em] transition-all w-full flex items-center justify-center"
                    >
                        <FileText className="w-3.5 h-3.5 mr-3" />
                        ACCESS ARCHIVE
                    </button>
                </div>
             </div>
        </div>
      </div>
    </div>
  );
};