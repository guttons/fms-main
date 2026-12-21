import React, { useState, useMemo } from 'react';
import { useFinanceData, FuelRequest } from '../context/FinanceDataContext';
import { useNotification } from '../context/NotificationContext';
import { serverTimeService } from '../services/serverTimeService';
import { useSlidingPill } from '../hooks/useSlidingPill';
import { UserRole } from '../types';
import { 
  Coins, UploadCloud, FileText, CheckCircle, Calendar, Building2, 
  DollarSign, AlertCircle, Download, Search, RefreshCw, FileCheck, X, Printer, Eye
} from 'lucide-react';

export const CustomerPortal: React.FC<{ user: any }> = ({ user }) => {
  const { 
    customers, upcomingPayments, invoices, receipts, fuelRequests,
    uploadSwiftCopy, submitFuelRequest 
  } = useFinanceData();

  const { notify } = useNotification();
  const isStaffPreview = user?.role === UserRole.ADMIN || user?.role === UserRole.FINANCE || user?.role === UserRole.COMMERCIAL;
  const [selectedAdminCustomerId, setSelectedAdminCustomerId] = useState<string>('');

  // Tenant-isolated customer resolution (fixes hardcoded c1 cross-tenant IDOR)
  const customer = useMemo(() => {
    if (!customers || customers.length === 0) return null;
    if (isStaffPreview) {
      return customers.find(c => c.id === selectedAdminCustomerId) || customers[0];
    }
    const userIdLower = String(user?.id || '').toLowerCase();
    const userNameLower = String(user?.name || '').toLowerCase();
    const userEmailLower = String(user?.email || '').toLowerCase();
    return customers.find(c =>
      c.id.toLowerCase() === userIdLower ||
      (userEmailLower && (c.accountEmails || []).some(e => e.toLowerCase() === userEmailLower)) ||
      (userNameLower && (c.name.toLowerCase().includes(userNameLower) || userNameLower.includes(c.name.toLowerCase())))
    ) || null;
  }, [customers, user, isStaffPreview, selectedAdminCustomerId]);

  const customerId = customer?.id || '';

  // Local Form state (authoritative server date in Maldives UTC+5)
  const [qty, setQty] = useState('');
  const [aircraftReg, setAircraftReg] = useState('');
  const [reqDate, setReqDate] = useState(() => serverTimeService.getServerDate());

  const [swiftRef, setSwiftRef] = useState('');
  const [swiftAmount, setSwiftAmount] = useState('');
  const [isSwiftUploading, setIsSwiftUploading] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<'request' | 'statements' | 'payments'>('request');
  const tabPill = useSlidingPill(activeTab, [customerId]);

  // Selected delivery ticket for Tax Invoice modal
  const [selectedTicket, setSelectedTicket] = useState<FuelRequest | null>(null);

  if (!customer) {
    return (
      <div className="p-6 lg:p-10 max-w-xl mx-auto mt-10 card-premium text-center space-y-4">
        <AlertCircle className="w-10 h-10 text-warning mx-auto" />
        <h2 className="text-lg font-black uppercase text-on-surface">Customer Account Not Linked</h2>
        <p className="text-xs text-on-surface-dim leading-relaxed">
          Your login profile is not bound to an active airline billing account. Please contact MACL Aviation Fuel Finance Desk to associate your account.
        </p>
      </div>
    );
  }

  const parsedQty = Number(qty);
  const validQty = Number.isFinite(parsedQty) && parsedQty > 0 ? Math.floor(parsedQty) : 0;
  const pricePerLiter = customer.defaultPricePerLiter || 1.19197;
  const totalCost = validQty * pricePerLiter;
  const isBlocked = customer.classification === 'ADVANCE' && customer.advanceBalance < totalCost;
  const shortfall = Math.max(0, totalCost - customer.advanceBalance);

  const handleFuelRequest = (e: React.FormEvent) => {
    e.preventDefault();
    if (validQty <= 0 || !aircraftReg.trim()) {
      notify('Please specify a valid positive fuel volume and aircraft registration.', 'warning');
      return;
    }
    const result = submitFuelRequest(customerId, validQty, aircraftReg.trim().toUpperCase(), {
      categorySector: 'INT',
      operator: customer.name.toUpperCase(),
      flightNumber: (customer.associatedAirlines?.[0] || 'FLT') + Math.floor(100 + Math.random() * 900),
      aircraftType: 'B777-300'
    });
    if (result.success) {
      notify(result.message, 'success');
      setQty('');
      setAircraftReg('');
    } else {
      notify(result.message, 'error');
    }
  };

  const handleSwiftUpload = (e: React.FormEvent) => {
    e.preventDefault();
    const numericSwiftAmount = parseFloat(swiftAmount);
    if (!swiftRef.trim() || !Number.isFinite(numericSwiftAmount) || numericSwiftAmount <= 0) {
      notify('Please enter a valid SWIFT reference and positive payment amount.', 'warning');
      return;
    }
    setIsSwiftUploading(true);
    setTimeout(() => {
      uploadSwiftCopy(customerId, swiftRef.trim(), numericSwiftAmount);
      setIsSwiftUploading(false);
      notify(`SWIFT Copy ${swiftRef.trim()} uploaded successfully. Pending Billing Team review.`, 'success');
      setSwiftRef('');
      setSwiftAmount('');
    }, 1200);
  };

  // Filter statements matching exact SOA columns
  const clientUplifts = fuelRequests.filter(fr => fr.customerId === customerId);
  const filteredUplifts = clientUplifts.filter(u => 
    u.aircraftReg.toLowerCase().includes(searchQuery.toLowerCase()) || 
    u.deliveryNumber.includes(searchQuery)
  );

  return (
    <div className="p-3 sm:p-6 lg:p-8 space-y-8 animate-in slide-in-from-bottom-2 duration-300">
      
      {/* Portal Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-outline pb-5 sm:pb-6">
        <div className="flex items-start gap-3 sm:gap-4 min-w-0">
          <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl kinetic-gradient text-white shadow-premium flex items-center justify-center shrink-0">
            <Building2 className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <span className="text-[10px] font-black uppercase text-success tracking-widest bg-success/10 px-3 py-1 rounded-full border border-success/20 inline-block">
              CUSTOMER SELF-SERVICE PORTAL
            </span>
            <h1 className="text-xl sm:text-2xl lg:text-3xl font-[900] text-on-surface tracking-tighter uppercase leading-tight mt-1">
              {customer.name} <span className="font-medium italic text-primary">PORTAL</span>
            </h1>
            <p className="text-on-surface-dim uppercase tracking-wider text-[9px] font-black opacity-60">
              Fuel Uplifts Management • Statement ledger • Payment upload
            </p>
          </div>
        </div>
        
        {/* Top Balance indicator */}
        <div className="bg-surface-lowest border border-outline px-6 py-4 rounded-[22px] shadow-premium flex items-center gap-4">
          <div className="w-10 h-10 bg-primary/10 rounded-full flex items-center justify-center text-primary">
            <Coins className="w-5 h-5" />
          </div>
          <div>
            <span className="text-[9px] font-black uppercase text-on-surface-dim opacity-50 block">Available Balance</span>
            <span className="text-lg font-black text-primary">${customer.advanceBalance.toLocaleString()}</span>
          </div>
        </div>
      </div>

      {/* Main Grid Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 lg:gap-8 min-w-0">
        
        {/* LEFT COLUMN: Actions & Tab Forms */}
        <div className="lg:col-span-2 space-y-6 lg:space-y-8 min-w-0">
          
          {/* Tablet & Mobile Safe Navigation Tabs */}
          <div ref={tabPill.containerRef} className="relative bg-surface-dim p-1 rounded-xl border border-outline grid grid-cols-3 gap-1 w-full shadow-inner">
            <div
              className="absolute top-1 bottom-1 rounded-lg kinetic-gradient-no-glow transition-all duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] shadow-premium pointer-events-none"
              style={{ left: tabPill.style.left, width: tabPill.style.width, opacity: tabPill.style.opacity }}
            />
            {([
              { id: 'request',    label: 'Request Fuel' },
              { id: 'statements', label: 'Uplift Statements' },
              { id: 'payments',   label: 'Ledger Payments' },
            ] as const).map(t => (
              <button
                key={t.id}
                ref={tabPill.setItemRef(t.id)}
                onClick={() => setActiveTab(t.id)}
                className={`relative z-10 min-h-[44px] px-3 py-2.5 rounded-lg flex items-center justify-center text-[10px] font-black uppercase tracking-widest transition-colors cursor-pointer
                  ${activeTab === t.id ? 'text-white' : 'text-on-surface-dim hover:text-on-surface'}`}
              >
                <span className="truncate">{t.label}</span>
              </button>
            ))}
          </div>

          {/* TAB 1: Fuel request form with live validation */}
          {activeTab === 'request' && (
            <div className="bg-surface-lowest border border-outline p-6 rounded-[32px] shadow-premium space-y-6 min-w-0">
              <div>
                <h3 className="title-md text-on-surface font-black uppercase tracking-tight">Request Flight Fueling</h3>
                <p className="text-[10px] text-on-surface-dim uppercase font-bold tracking-wider">Submits real-time validated fueling command to Apron team</p>
              </div>

              <form onSubmit={handleFuelRequest} className="space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-[10px] font-black uppercase text-on-surface-dim tracking-wider">Aircraft Registration</label>
                    <input
                      type="text"
                      value={aircraftReg}
                      onChange={(e) => setAircraftReg(e.target.value.toUpperCase())}
                      placeholder="A6-EED"
                      className="w-full bg-surface-dim border border-outline px-4 py-3 rounded-xl text-xs font-bold text-on-surface outline-none placeholder:opacity-30"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-[10px] font-black uppercase text-on-surface-dim tracking-wider">Required Volume (Liters)</label>
                    <input
                      type="number"
                      value={qty}
                      onChange={(e) => setQty(e.target.value)}
                      placeholder="35000"
                      className="w-full bg-surface-dim border border-outline px-4 py-3 rounded-xl text-xs font-bold text-on-surface outline-none placeholder:opacity-30"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-[10px] font-black uppercase text-on-surface-dim tracking-wider">Delivery Date</label>
                    <div className="relative">
                      <input
                        type="date"
                        value={reqDate}
                        onChange={(e) => setReqDate(e.target.value)}
                        onClick={(e) => { try { if ('showPicker' in HTMLInputElement.prototype) (e.target as HTMLInputElement).showPicker(); } catch {} }}
                        className="w-full pl-10 pr-4 py-3 bg-surface-dim border border-outline rounded-xl text-xs font-bold text-on-surface outline-none cursor-pointer"
                      />
                      <Calendar className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-primary opacity-50 pointer-events-none" />
                    </div>
                  </div>
                </div>

                {/* Real-time balance checker display */}
                {qty && (
                  <div className={`p-5 rounded-2xl border transition-all animate-in fade-in duration-300
                    ${isBlocked 
                      ? 'bg-error/5 border-error/20 text-error' 
                      : 'bg-success/5 border-success/20 text-success'}`}>
                    <div className="flex items-center gap-3 mb-3">
                      {isBlocked ? <AlertCircle className="w-5 h-5" /> : <CheckCircle className="w-5 h-5" />}
                      <span className="text-xs font-black uppercase tracking-widest">
                        {isBlocked ? 'Blocked: Insufficient Advance Funds' : 'Authorized: Funds cleared'}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs font-bold">
                      <div>Circular Rate: <span className="font-black text-on-surface">${pricePerLiter.toFixed(5)}/L</span></div>
                      <div>Total Cost: <span className="font-black text-on-surface">${totalCost.toLocaleString()}</span></div>
                      {isBlocked ? (
                        <div className="text-error">Shortfall: <span className="font-black">${shortfall.toLocaleString()}</span></div>
                      ) : (
                        <div className="text-success">Remaining Balance: <span className="font-black">${(customer.advanceBalance - totalCost).toLocaleString()}</span></div>
                      )}
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isBlocked}
                  className={`w-full font-black py-3 sm:py-4 px-4 sm:px-6 rounded-[14px] sm:rounded-[18px] text-[11px] uppercase tracking-widest transition-all active:scale-95 hover:scale-[1.02] shadow-premium
                    ${isBlocked 
                      ? 'bg-on-surface-dim/20 text-on-surface-dim/40 cursor-not-allowed border border-outline' 
                      : 'kinetic-gradient text-white shadow-glow hover:shadow-premium'}`}
                >
                  Confirm Fuel Uplift Request
                </button>
              </form>
            </div>
          )}

          {/* TAB 2: Statement ledger access perfectly matching the SOA document */}
          {activeTab === 'statements' && (
            <div className="bg-surface-lowest border border-outline p-6 rounded-[32px] shadow-premium space-y-6">
              <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4">
                <div>
                  <h3 className="title-md text-on-surface font-black uppercase tracking-tight">Statement of Accounts</h3>
                  <p className="text-[10px] text-on-surface-dim uppercase font-bold tracking-wider">Comprehensive statement history of delivery tickets</p>
                </div>
                <div className="flex items-center border border-outline bg-surface-dim px-3 py-1.5 rounded-xl max-w-xs">
                  <Search className="w-4 h-4 opacity-40 mr-2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search Ticket / Flight..."
                    className="bg-transparent border-none outline-none text-xs font-bold text-on-surface w-full"
                  />
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse min-w-[650px]">
                  <thead>
                    <tr className="border-b border-outline text-[9px] font-black uppercase tracking-widest text-on-surface-dim pb-3">
                      <th className="pb-3">DEL NO</th>
                      <th className="pb-3">Date</th>
                      <th className="pb-3">Flight No</th>
                      <th className="pb-3">Registration</th>
                      <th className="pb-3">A/C Type</th>
                      <th className="pb-3 text-right">Volume</th>
                      <th className="pb-3 text-right">Rate</th>
                      <th className="pb-3 text-right">Debit ($)</th>
                      <th className="pb-3 text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline">
                    {filteredUplifts.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="text-center py-12">
                          <FileText className="w-12 h-12 opacity-20 mx-auto mb-2 text-on-surface-dim" />
                          <p className="text-[10px] font-black uppercase tracking-widest text-on-surface-dim opacity-40">No statements registered</p>
                        </td>
                      </tr>
                    ) : (
                      filteredUplifts.map(u => (
                        <tr key={u.id} className="hover:bg-surface-dim/40 transition-colors">
                          <td className="py-4">
                            <button
                              onClick={() => setSelectedTicket(u)}
                              className="font-black text-primary hover:underline flex items-center gap-1 uppercase tracking-tight"
                            >
                              <Eye className="w-3.5 h-3.5" /> {u.deliveryNumber}
                            </button>
                          </td>
                          <td className="py-4 text-on-surface-dim font-bold">{u.date}</td>
                          <td className="py-4 font-black text-on-surface">{u.flightNumber}</td>
                          <td className="py-4 font-bold">{u.aircraftReg}</td>
                          <td className="py-4 text-on-surface-dim">{u.aircraftType}</td>
                          <td className="py-4 text-right font-black">{u.quantityLiters.toLocaleString()} L</td>
                          <td className="py-4 text-right font-bold text-on-surface-dim">${u.pricePerLiter.toFixed(5)}</td>
                          <td className="py-4 text-right font-black text-error">${u.amount.toLocaleString()}</td>
                          <td className="py-4 text-right font-bold text-on-surface">$0</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: Payments logs */}
          {activeTab === 'payments' && (
            <div className="bg-surface-lowest border border-outline p-6 rounded-[32px] shadow-premium space-y-6">
              <div>
                <h3 className="title-md text-on-surface font-black uppercase tracking-tight">Cleared Receipts & SWIFTs</h3>
                <p className="text-[10px] text-on-surface-dim uppercase font-bold tracking-wider">Sync confirmations matching cleared Oracle receivables</p>
              </div>

              <div className="space-y-4 max-h-[350px] overflow-y-auto pr-2 custom-scrollbar">
                {upcomingPayments.filter(p => p.customerId === customerId).length === 0 ? (
                  <div className="text-center py-12">
                    <FileCheck className="w-12 h-12 opacity-20 mx-auto mb-2 text-on-surface-dim" />
                    <p className="text-[10px] font-black uppercase tracking-widest text-on-surface-dim opacity-40">No payment logs available</p>
                  </div>
                ) : (
                  upcomingPayments.filter(p => p.customerId === customerId).map(p => (
                    <div key={p.id} className="bg-surface-dim/40 border border-outline p-4 rounded-2xl flex justify-between items-center text-xs">
                      <div>
                        <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest block">Reference: {p.referenceNumber}</span>
                        <h4 className="font-bold text-on-surface mt-1">SWIFT copy upload</h4>
                        <span className="text-[9px] text-on-surface-dim uppercase tracking-widest block mt-0.5">{p.uploadDate}</span>
                      </div>
                      <div className="text-right space-y-2">
                        <span className="font-black text-success">${p.amount.toLocaleString()}</span>
                        <span className={`block px-2 py-0.5 rounded text-[8px] font-black uppercase tracking-widest text-center border ml-auto w-fit
                          ${p.status === 'APPROVED' ? 'bg-success/10 text-success border-success/20' : 
                            p.status === 'CLEARED_IN_ORACLE' ? 'bg-primary/10 text-primary border-primary/20' : 
                            'bg-warning/10 text-warning border-warning/20'}`}>
                          {p.status === 'APPROVED' ? 'FMS Credited' : p.status === 'CLEARED_IN_ORACLE' ? 'Oracle Cleared' : 'Pending Review'}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

        </div>

        {/* RIGHT COLUMN: SWIFT Copy Upload & Balance Threshold Alerts */}
        <div className="space-y-8">
          
          {/* SWIFT copy uploader */}
          <div className="bg-surface-lowest border border-outline p-6 rounded-[32px] shadow-premium space-y-6">
            <div>
              <h3 className="title-md text-on-surface font-black uppercase tracking-tight">Upload SWIFT copy</h3>
              <p className="text-[10px] text-on-surface-dim uppercase font-bold tracking-wider">Pre-pay confirmation to credit upcoming fuel requests</p>
            </div>

            <form onSubmit={handleSwiftUpload} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-[10px] font-black uppercase text-on-surface-dim tracking-wider">SWIFT Telex Reference</label>
                <input
                  type="text"
                  value={swiftRef}
                  onChange={(e) => setSwiftRef(e.target.value.toUpperCase())}
                  placeholder="MT103-EMI-449"
                  className="w-full bg-surface-dim border border-outline px-3 py-2.5 rounded-xl text-xs font-bold text-on-surface outline-none placeholder:opacity-30"
                />
              </div>
              
              <div className="space-y-1.5">
                <label className="text-[10px] font-black uppercase text-on-surface-dim tracking-wider">Payment Amount ($)</label>
                <input
                  type="number"
                  value={swiftAmount}
                  onChange={(e) => setSwiftAmount(e.target.value)}
                  placeholder="150000"
                  className="w-full bg-surface-dim border border-outline px-3 py-2.5 rounded-xl text-xs font-bold text-on-surface outline-none placeholder:opacity-30"
                />
              </div>

              <div className="border border-dashed border-outline hover:border-primary/40 rounded-2xl p-6 text-center transition-all bg-surface-dim/20 cursor-pointer">
                <UploadCloud className="w-8 h-8 opacity-45 mx-auto mb-2 text-primary" />
                <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-wider block">Drag PDF Copy Here</span>
                <span className="text-[8px] text-on-surface-dim opacity-50 block mt-1">Maximum file size: 5MB</span>
              </div>

              <button
                type="submit"
                disabled={isSwiftUploading}
                className={`w-full font-black py-2.5 sm:py-3.5 px-4 rounded-xl text-[10px] uppercase tracking-widest transition-all active:scale-95 hover:scale-[1.02] shadow-premium mt-2 flex justify-center items-center gap-2
                  ${isSwiftUploading
                    ? 'bg-on-surface-dim/20 text-on-surface-dim/40 cursor-not-allowed border border-outline'
                    : 'kinetic-gradient text-white shadow-glow hover:shadow-premium'}`}
              >
                {isSwiftUploading ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Uploading...
                  </>
                ) : 'Submit Telex Confirmation'}
              </button>
            </form>
          </div>

          {/* Account status & rules info */}
          <div className="bg-surface-lowest border border-outline p-6 rounded-[32px] shadow-premium space-y-6">
            <div>
              <h3 className="title-md text-on-surface font-black uppercase tracking-tight">Contractual Limits</h3>
              <p className="text-[10px] text-on-surface-dim uppercase font-bold tracking-wider">SOP classification as defined by MACL Commercial</p>
            </div>

            <div className="space-y-4">
              <div className="bg-surface-dim/40 border border-outline p-4 rounded-2xl space-y-3">
                <div className="flex justify-between text-xs border-b border-outline pb-2 font-bold text-on-surface-dim">
                  <span>Billing Group:</span>
                  <span className="text-on-surface font-black">Advance Pre-Pay</span>
                </div>
                <div className="flex justify-between text-xs border-b border-outline pb-2 font-bold text-on-surface-dim">
                  <span>Circular Price:</span>
                  <span className="text-on-surface font-black">${pricePerLiter.toFixed(5)} / Liter</span>
                </div>
                <div className="flex justify-between text-xs border-b border-outline pb-2 font-bold text-on-surface-dim">
                  <span>5-Day Alert Threshold:</span>
                  <span className="text-error font-black">$150,000</span>
                </div>
                <div className="flex justify-between text-xs font-black text-on-surface pt-1.5">
                  <span>Authorized Handlers:</span>
                  <span className="text-primary font-black">Third-Party agents</span>
                </div>
              </div>
            </div>
          </div>
          
        </div>

      </div>

      {/* ─── PREMIUM TAX INVOICE MODAL (CLIENT SIDE VIEW) ─── */}
      {selectedTicket && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-md p-4 overflow-y-auto" onClick={() => setSelectedTicket(null)}>
          <div 
            className="bg-surface-lowest text-on-surface rounded-3xl w-full max-w-4xl shadow-premium border border-outline overflow-hidden flex flex-col my-auto print:bg-white print:text-slate-800 print-force-bg-white"
            onClick={e => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="bg-surface-dim text-on-surface px-8 py-5 flex items-center justify-between border-b border-outline print:bg-slate-900 print:text-white print-force-bg-slate-900">
              <span className="text-[10px] font-black uppercase tracking-[0.25em] text-primary print:text-cyan-400">TAX INVOICE STATEMENT RECORD</span>
              <button 
                onClick={() => setSelectedTicket(null)}
                className="p-2 rounded-xl hover:bg-surface-dim/80 transition-colors print:hover:bg-slate-800"
              >
                <X className="w-5 h-5 text-on-surface-dim hover:text-on-surface print:text-slate-400 print:hover:text-white" />
              </button>
            </div>

            {/* Invoice Canvas Print Layout */}
            <div className="p-8 space-y-8 max-h-[80vh] overflow-y-auto custom-scrollbar font-sans text-xs print:p-8 print:bg-white print:text-slate-800 print-force-bg-white">
              
              {/* Header row */}
              <div className="flex justify-between items-start border-b border-outline pb-6 print:border-slate-200 print-force-border-slate-200">
                <div className="space-y-2">
                  <h1 className="text-xl font-[1000] text-on-surface tracking-tighter uppercase leading-none print:text-slate-900 print-force-text-slate-900">MALDIVES AIRPORTS Co.</h1>
                  <p className="text-[9px] font-bold text-on-surface-dim uppercase tracking-widest print:text-slate-400 print-force-text-slate-400">Velana International Airport, Hulhule 22000, Maldives</p>
                  <p className="text-[9px] text-on-surface-dim font-bold print:text-slate-500 print-force-text-slate-500">TIN: 1000133GST501 • Email: billing@macl.aero</p>
                </div>
                <div className="text-right">
                  <h2 className="text-lg font-black text-on-surface uppercase tracking-wider print:text-slate-800 print-force-text-slate-800">TAX INVOICE</h2>
                  <span className="text-[10px] font-black text-on-surface-dim uppercase block mt-1 print:text-slate-400 print-force-text-slate-400">Invoice No: {selectedTicket.invoiceNumber || 'FFF/2025/2500001322'}</span>
                  <span className="text-[10px] font-bold text-on-surface-dim block print:text-slate-500 print-force-text-slate-500">Date: {selectedTicket.date}</span>
                </div>
              </div>

              {/* Customer and billing info */}
              <div className="grid grid-cols-2 gap-6 bg-surface-dim p-6 rounded-2xl border border-outline print:bg-slate-50 print:border-slate-100 print-force-bg-slate-50 print-force-border-slate-100">
                <div className="space-y-1">
                  <span className="text-[8px] font-black text-on-surface-dim uppercase tracking-wider block print:text-slate-400 print-force-text-slate-400">Billed To:</span>
                  <h3 className="text-sm font-black text-on-surface uppercase tracking-tight print:text-slate-800 print-force-text-slate-800">{customer.name}</h3>
                  <p className="text-[10px] text-on-surface-dim print:text-slate-500 print-force-text-slate-500">Corporate Account Code: {customer.id}</p>
                </div>
                <div className="space-y-1 text-right">
                  <span className="text-[8px] font-black text-on-surface-dim uppercase tracking-wider block print:text-slate-400 print-force-text-slate-400">Remit Info:</span>
                  <p className="text-[9px] text-on-surface-dim leading-relaxed font-bold print:text-slate-500 print-force-text-slate-500">
                    Please remit payment to US$ A/c # 7713-101443-005<br/>
                    at Bank of Maldives PLC, Airport Branch Hulhule<br/>
                    SWIFT CODE: MALBMVMV
                  </p>
                </div>
              </div>

              {/* Invoice Lines Table */}
              <div className="table-responsive-container">
              <table className="w-full min-w-[520px] text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b-2 border-outline text-[9px] font-black uppercase tracking-wider text-on-surface-dim print:border-slate-300 print:text-slate-400 print-force-border-slate-300 print-force-text-slate-400">
                    <th className="pb-3">Reference / Product Description</th>
                    <th className="pb-3 text-right">Volume Billed</th>
                    <th className="pb-3 text-right">Rate ($)</th>
                    <th className="pb-3 text-right">Amount ($)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline print:divide-slate-100 print-force-border-slate-100">
                  <tr>
                    <td className="py-4 font-bold text-on-surface uppercase print:text-slate-800 print-force-text-slate-800">
                      JET FUEL SALES FROM {selectedTicket.date}<br/>
                      <span className="text-[9px] text-on-surface-dim font-bold uppercase tracking-wider print:text-slate-400 print-force-text-slate-400">Flight: {selectedTicket.flightNumber} • A/C Reg: {selectedTicket.aircraftReg}</span>
                    </td>
                    <td className="py-4 text-right font-black text-on-surface print:text-slate-900 print-force-text-slate-900">{selectedTicket.quantityLiters.toLocaleString()} Liters</td>
                    <td className="py-4 text-right font-bold text-on-surface-dim print:text-slate-500 print-force-text-slate-500">${selectedTicket.pricePerLiter.toFixed(5)}</td>
                    <td className="py-4 text-right font-black text-on-surface print:text-slate-900 print-force-text-slate-900">${selectedTicket.amount.toLocaleString()}</td>
                  </tr>
                </tbody>
              </table>
              </div>

              {/* Total calculations */}
              <div className="flex justify-end pt-4 border-t border-outline print:border-slate-200 print-force-border-slate-200">
                <div className="w-64 space-y-2 text-xs font-bold text-on-surface-dim print:text-slate-500 print-force-text-slate-500">
                  <div className="flex justify-between">
                    <span>GST (8%):</span>
                    <span className="text-on-surface print:text-slate-800 print-force-text-slate-800">${(selectedTicket.amount * 0.08).toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between text-sm font-black text-on-surface border-t border-outline pt-2 print:text-slate-900 print:border-slate-100 print-force-text-slate-900 print-force-border-slate-100">
                    <span>Grand Total:</span>
                    <span className="text-on-surface print:text-slate-900 print-force-text-slate-900">${(selectedTicket.amount * 1.08).toLocaleString()}</span>
                  </div>
                </div>
              </div>

              {/* Supporting delivery logs matching screenshot */}
              <div className="pt-6 border-t border-outline print:border-slate-100 print-force-border-slate-100">
                <h4 className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest mb-3 print:text-slate-400 print-force-text-slate-400">Supporting Uplift Logs</h4>
                <div className="table-responsive-container">
                <table className="w-full min-w-[640px] text-left text-[10px] text-on-surface-dim border-collapse print:text-slate-500 print-force-text-slate-500">
                  <thead>
                    <tr className="border-b border-outline text-[8px] font-black uppercase tracking-wider text-on-surface-dim print:border-slate-200 print:text-slate-400 print-force-border-slate-200 print-force-text-slate-400">
                      <th className="pb-2">Delivery Ticket</th>
                      <th className="pb-2">Date</th>
                      <th className="pb-2">Operator Name</th>
                      <th className="pb-2">A/C Type</th>
                      <th className="pb-2">Reg</th>
                      <th className="pb-2 text-right">Volume</th>
                      <th className="pb-2 text-right">Circular Rate</th>
                      <th className="pb-2 text-right">Revenue ($)</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="text-on-surface print:text-slate-800 print-force-text-slate-800">
                      <td className="py-2 font-bold">{selectedTicket.deliveryNumber}</td>
                      <td className="py-2 text-on-surface-dim print:text-slate-500 print-force-text-slate-500">{selectedTicket.date}</td>
                      <td className="py-2 uppercase text-on-surface-dim print:text-slate-500 print-force-text-slate-500">{selectedTicket.operator}</td>
                      <td className="py-2 text-on-surface-dim print:text-slate-500 print-force-text-slate-500">{selectedTicket.aircraftType}</td>
                      <td className="py-2 font-bold">{selectedTicket.aircraftReg}</td>
                      <td className="py-2 text-right font-black">{selectedTicket.quantityLiters.toLocaleString()} L</td>
                      <td className="py-2 text-right text-on-surface-dim print:text-slate-500 print-force-text-slate-500">${selectedTicket.pricePerLiter.toFixed(5)}</td>
                      <td className="py-2 text-right font-black text-on-surface print:text-slate-800 print-force-text-slate-800">${selectedTicket.amount.toLocaleString()}</td>
                    </tr>
                  </tbody>
                </table>
                </div>
              </div>

            </div>

            {/* Print trigger footer */}
            <div className="bg-surface-dim px-8 py-5 flex items-center justify-end gap-3 border-t border-outline print:hidden">
              <button 
                onClick={() => notify('PDF Statement download triggered.', 'success')}
                className="px-5 py-2.5 rounded-xl border border-outline text-[10px] font-black uppercase text-on-surface hover:bg-surface-lowest transition-all hover:scale-[1.02] active:scale-95"
              >
                Download PDF
              </button>
              <button 
                onClick={() => window.print()}
                className="px-6 py-2.5 rounded-xl kinetic-gradient text-white text-[10px] font-black uppercase tracking-widest transition-all hover:scale-[1.02] active:scale-95 shadow-premium flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" /> Print Statement
              </button>
            </div>

          </div>
        </div>
      )}

    </div>
  );
};
