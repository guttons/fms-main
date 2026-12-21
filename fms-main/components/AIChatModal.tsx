import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Sparkles,
  Send,
  X,
  User as UserIcon,
  ArrowRight,
  Calendar,
  Copy,
  Check,
  RotateCcw,
  AlertTriangle,
  Database,
  Brain,
} from 'lucide-react';
import { Logo } from './Logo';
import { aiAssistantService, AIResponse, ConversationContext } from '../services/aiAssistantService';
import { useOperationalData } from '../context/OperationalDataContext';
import { useFinanceData } from '../context/FinanceDataContext';
import { serverTimeService } from '../services/serverTimeService';
import { User, UserRole } from '../types';

interface Message {
  id: string;
  sender: 'user' | 'ai';
  text: string;
  timestamp: string;
  responseObj?: AIResponse;
}

interface AIChatModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigate: (view: string) => void;
  initialQuery?: string;
  initialQueryNonce?: number;
  user?: User | null;
}

const FINANCE_ROLES = [
  UserRole.ADMIN,
  UserRole.FINANCE,
  UserRole.COMMERCIAL,
  UserRole.EXECUTIVE,
  UserRole.FUEL_MANAGEMENT,
  UserRole.MACL_MANAGEMENT,
];

const BAR_COLOR_MAP: Record<string, string> = {
  primary: 'bg-primary',
  success: 'bg-success',
  warning: 'bg-warning',
  error: 'bg-error',
};

export const AIChatModal: React.FC<AIChatModalProps> = ({
  isOpen,
  onClose,
  onNavigate,
  initialQuery = '',
  initialQueryNonce = 0,
  user,
}) => {
  const {
    tanks,
    flightJobs,
    equipment,
    staff,
    alerts,
    flightLogs,
    bridgingLogs,
    fillingStationLogs,
    shipments,
    delayLogs,
    qcEquipmentChecks,
    qcSamplingLogs,
    briefingInfo,
    internationalSchedules,
    serviceTankId,
  } = useOperationalData();
  const financeContext = useFinanceData();

  const [input, setInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [convCtx, setConvCtx] = useState<ConversationContext>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const lastProcessedRef = useRef<string>('');

  const canSeeFinance = Boolean(user?.role && FINANCE_ROLES.includes(user.role));
  const isCustomer = user?.role === UserRole.CUSTOMER;

  const starterPrompts = useMemo(() => {
    if (isCustomer) {
      return ['Show my fueling portal'];
    }
    const base = [
      "Today's operational briefing",
      'How many days of Jet A-1 stock left?',
      'Fleet status & equipment in maintenance',
      'Top 10 flights last 30 days',
      'Any uplift anomalies this month?',
      'Who is on duty today?',
      'QC compliance today',
    ];
    if (canSeeFinance) {
      base.splice(3, 0, 'Finance accounts below 5-day cover');
    }
    return base;
  }, [canSeeFinance, isCustomer]);

  const makeWelcomeMessage = (): Message => ({
    id: `welcome-${Date.now()}`,
    sender: 'ai',
    text: 'Welcome to MACL FMS Assistant.\n\nPowered by ML intent classification, statistical forecasting, and anomaly detection across live telemetry and historical operational logs.',
    timestamp: serverTimeService.getServerTimeString().slice(0, 5),
  });

  // Initialize welcome message
  useEffect(() => {
    if (messages.length === 0) {
      setMessages([makeWelcomeMessage()]);
    }
  }, []);

  // Process initial query strictly ONCE per (query + nonce)
  useEffect(() => {
    const trimmed = initialQuery.trim();
    if (!trimmed || !isOpen) return;
    const key = `${initialQueryNonce}::${trimmed}`;
    if (lastProcessedRef.current === key) return;
    lastProcessedRef.current = key;
    void handleSendQuery(trimmed);
  }, [initialQuery, initialQueryNonce, isOpen]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isTyping]);

  if (!isOpen) return null;

  const handleResetChat = () => {
    setConvCtx({});
    setMessages([makeWelcomeMessage()]);
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text.replace(/\*/g, ''));
      setCopiedId(id);
      setTimeout(() => setCopiedId(prev => (prev === id ? null : prev)), 1600);
    } catch {}
  };

  const handleActionClick = (action: NonNullable<AIResponse['action']>) => {
    if (action.view === 'history' && (action.logSearch !== undefined || action.logTab)) {
      try {
        if (action.logTab) localStorage.setItem('fms_log_history_default_tab', action.logTab);
        if (action.logSearch !== undefined) localStorage.setItem('fms_log_history_initial_search', action.logSearch);
      } catch {}
      window.dispatchEvent(
        new CustomEvent('fms-open-log-history', {
          detail: { tab: action.logTab, search: action.logSearch },
        })
      );
    }
    onClose();
    onNavigate(action.view);
  };

  const handleSendQuery = async (textToSend?: string) => {
    const query = (textToSend ?? input).trim();
    if (!query || isTyping) return;

    const userMsg: Message = {
      id: `usr-${serverTimeService.getServerEpochMs()}`,
      sender: 'user',
      text: query,
      timestamp: serverTimeService.getServerTimeString().slice(0, 5),
    };

    setMessages(prev => [...prev, userMsg]);
    if (!textToSend) setInput('');
    setIsTyping(true);

    try {
      const role = user?.role;
      const allowFinance = Boolean(role && FINANCE_ROLES.includes(role));
      const allowOps = Boolean(role && role !== UserRole.CUSTOMER);

      const { response, updatedConvCtx } = await aiAssistantService.processQuery(
        query,
        {
          tanks: allowOps ? tanks : [],
          flightJobs: allowOps ? flightJobs : [],
          equipment: allowOps ? equipment : [],
          staff: allowOps ? staff : [],
          alerts: allowOps ? alerts : [],
          flightLogs: allowOps ? flightLogs : [],
          bridgingLogs: allowOps ? bridgingLogs : [],
          fillingStationLogs: allowOps ? fillingStationLogs : [],
          shipments: allowOps ? shipments : [],
          delayLogs: allowOps ? delayLogs : [],
          qcEquipmentChecks: allowOps ? qcEquipmentChecks : [],
          qcSamplingLogs: allowOps ? qcSamplingLogs : [],
          briefingInfo: allowOps ? briefingInfo : undefined,
          internationalSchedules: allowOps ? internationalSchedules : [],
          serviceTankId: allowOps ? serviceTankId : undefined,
          financeCustomers: allowFinance ? financeContext?.customers : [],
          userRole: role,
        },
        convCtx
      );

      setConvCtx(updatedConvCtx);

      const aiMsg: Message = {
        id: `ai-${serverTimeService.getServerEpochMs()}`,
        sender: 'ai',
        text: response.answer,
        timestamp: serverTimeService.getServerTimeString().slice(0, 5),
        responseObj: response,
      };

      setMessages(prev => [...prev, aiMsg]);
    } catch (err) {
      console.error('[Assistant Chat] Error processing query:', err);
      setMessages(prev => [
        ...prev,
        {
          id: `ai-err-${serverTimeService.getServerEpochMs()}`,
          sender: 'ai',
          text: 'I encountered an issue analyzing that query. Please try rephrasing or check connectivity.',
          timestamp: serverTimeService.getServerTimeString().slice(0, 5),
        },
      ]);
    } finally {
      setIsTyping(false);
    }
  };

  const showStarters = messages.length <= 1 && !isTyping;

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-md animate-in fade-in duration-200">
      <div className="w-full max-w-2xl bg-surface border border-outline rounded-[36px] shadow-premium overflow-hidden flex flex-col h-[680px] max-h-[90dvh] relative">
        {/* Header */}
        <div className="p-5 bg-surface-dim border-b border-outline flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-2xl kinetic-gradient flex items-center justify-center text-white shadow-premium">
              <Sparkles className="w-5 h-5 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h3 className="text-sm font-black text-on-surface uppercase tracking-tight">MACL FMS Assistant</h3>
                <span className="px-2 py-0.5 bg-primary/10 text-primary text-[8px] font-black rounded-full uppercase tracking-wider border border-primary/20">
                  ML Operations Engine
                </span>
              </div>
              <p className="text-[10px] font-bold text-on-surface-dim opacity-50 uppercase tracking-widest mt-0.5">
                TF-IDF Intent • Regression • MAD Anomaly Detection
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {messages.length > 1 && (
              <button
                type="button"
                onClick={handleResetChat}
                className="p-2 rounded-xl text-on-surface-dim hover:text-primary hover:bg-surface-container transition-all border border-transparent hover:border-outline cursor-pointer"
                title="New conversation"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-on-surface-dim hover:text-primary hover:bg-surface-container transition-all border border-transparent hover:border-outline cursor-pointer"
              title="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Chat Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4 custom-scrollbar bg-surface-lowest/40">
          {messages.map((msg) => {
            const resp = msg.responseObj;
            return (
              <div
                key={msg.id}
                className={`flex items-start space-x-3 ${msg.sender === 'user' ? 'flex-row-reverse space-x-reverse' : ''}`}
              >
                <div
                  className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                    msg.sender === 'user'
                      ? 'kinetic-gradient text-white shadow-sm'
                      : 'bg-surface-container-high text-primary border border-outline'
                  }`}
                >
                  {msg.sender === 'user' ? <UserIcon className="w-4 h-4" /> : <Logo className="w-4 h-4" />}
                </div>

                <div
                  className={`max-w-[88%] rounded-3xl p-4 text-xs font-semibold leading-relaxed space-y-3 transition-all ${
                    msg.sender === 'user'
                      ? 'kinetic-gradient text-white rounded-tr-none shadow-md font-bold'
                      : 'bg-surface border border-outline hover:border-primary/40 text-on-surface rounded-tl-none shadow-premium'
                  }`}
                >
                  {/* Metadata Pills */}
                  {resp && (resp.dateRangeUsed || resp.mlConfidence || resp.dataSource) && (
                    <div className="flex flex-wrap items-center gap-1.5 pb-1">
                      {resp.dateRangeUsed && (
                        <div className="inline-flex items-center space-x-1 px-2 py-0.5 bg-primary/10 border border-primary/20 rounded-full text-[9px] font-black text-primary uppercase tracking-wider">
                          <Calendar className="w-2.5 h-2.5" />
                          <span>{resp.dateRangeUsed}</span>
                        </div>
                      )}
                      {resp.mlConfidence !== undefined && resp.mlConfidence > 0 && (
                        <div className="inline-flex items-center space-x-1 px-2 py-0.5 bg-success/10 border border-success/20 rounded-full text-[9px] font-black text-success uppercase tracking-wider">
                          <Brain className="w-2.5 h-2.5" />
                          <span>{resp.mlConfidence}% match</span>
                        </div>
                      )}
                      {resp.dataSource && (
                        <div className="inline-flex items-center space-x-1 px-2 py-0.5 bg-surface-dim border border-outline rounded-full text-[9px] font-bold text-on-surface-dim">
                          <Database className="w-2.5 h-2.5 opacity-60" />
                          <span>{resp.dataSource}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Main Text */}
                  <div className="whitespace-pre-wrap">{msg.text.replace(/\*/g, '')}</div>

                  {/* KPI Highlights Grid */}
                  {resp?.highlights && resp.highlights.length > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-outline/40">
                      {resp.highlights.map((h, i) => (
                        <div key={i} className="bg-surface-dim p-2.5 rounded-xl border border-outline/30">
                          <span className="text-[8px] font-black text-on-surface-dim opacity-55 uppercase tracking-widest block truncate">
                            {h.label}
                          </span>
                          <span className="text-[11px] font-black text-primary block mt-0.5 truncate">{h.value}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Inline Proportional Bar Visualization */}
                  {resp?.chartBars && resp.chartBars.length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-outline/40">
                      {resp.chartBars.map((bar, i) => (
                        <div key={i} className="space-y-1">
                          <div className="flex items-center justify-between text-[10px] font-bold">
                            <span className="text-on-surface truncate pr-2">{bar.label}</span>
                            <span className="font-mono text-on-surface-dim shrink-0">{bar.displayValue}</span>
                          </div>
                          <div className="h-2 rounded-full bg-surface-dim overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all duration-500 ${BAR_COLOR_MAP[bar.color || 'primary'] || 'bg-primary'}`}
                              style={{ width: `${Math.min(100, Math.max(3, bar.pct))}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Anomaly Alert Cards */}
                  {resp?.anomalies && resp.anomalies.length > 0 && (
                    <div className="space-y-1.5 pt-2 border-t border-outline/40">
                      {resp.anomalies.map((an, i) => (
                        <div
                          key={i}
                          className={`p-2.5 rounded-xl border flex items-start gap-2 ${
                            an.severity === 'high'
                              ? 'bg-error/10 border-error/25 text-error'
                              : 'bg-warning/10 border-warning/25 text-warning'
                          }`}
                        >
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <div className="text-[10px] font-black">{an.label}</div>
                            <div className="text-[10px] font-semibold opacity-90">{an.detail}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Compact Data Table */}
                  {resp?.table && resp.table.rows.length > 0 && (
                    <div className="pt-2 border-t border-outline/40">
                      {resp.table.title && (
                        <div className="text-[9px] font-black uppercase tracking-widest text-on-surface-dim opacity-60 mb-1.5">
                          {resp.table.title}
                        </div>
                      )}
                      <div className="overflow-x-auto rounded-xl border border-outline/40 bg-surface-dim/50">
                        <table className="w-full text-[10px]">
                          <thead>
                            <tr className="border-b border-outline/40 text-left">
                              {resp.table.columns.map((col, idx) => (
                                <th key={idx} className="px-2.5 py-1.5 font-black uppercase tracking-wider text-on-surface-dim opacity-70 whitespace-nowrap">
                                  {col}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-outline/30">
                            {resp.table.rows.map((row, rIdx) => (
                              <tr key={rIdx} className="hover:bg-primary/[0.04]">
                                {row.map((cell, cIdx) => (
                                  <td key={cIdx} className="px-2.5 py-1.5 font-semibold whitespace-nowrap font-mono">
                                    {cell}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Direct Action / Deep-Link Button */}
                  {resp?.action && (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => handleActionClick(resp.action!)}
                        className="w-full py-2.5 px-3 bg-primary/10 text-primary hover-kinetic-gradient border border-primary/30 text-[10px] font-black uppercase tracking-widest rounded-xl transition-all flex items-center justify-center space-x-2 group shadow-sm active:scale-95 cursor-pointer"
                      >
                        <span className="transition-colors">{resp.action.label}</span>
                        <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-all" />
                      </button>
                    </div>
                  )}

                  {/* Clickable Follow-up Chips */}
                  {resp?.followUps && resp.followUps.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {resp.followUps.map((f, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => void handleSendQuery(f)}
                          disabled={isTyping}
                          className="px-2.5 py-1 rounded-full bg-surface-dim hover:bg-primary/15 border border-outline hover:border-primary/40 text-[10px] font-bold text-on-surface-dim hover:text-primary transition-colors cursor-pointer disabled:opacity-40"
                        >
                          {f}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Footer: Timestamp + Copy */}
                  <div className={`flex items-center justify-between pt-0.5 text-[8px] font-bold ${msg.sender === 'user' ? 'text-white/70' : 'text-on-surface-dim opacity-50'}`}>
                    <span>{msg.timestamp}</span>
                    {msg.sender === 'ai' && (
                      <button
                        type="button"
                        onClick={() => void handleCopy(msg.id, msg.text)}
                        className="inline-flex items-center gap-1 hover:text-primary transition-colors cursor-pointer"
                        title="Copy response"
                      >
                        {copiedId === msg.id ? <Check className="w-2.5 h-2.5 text-success" /> : <Copy className="w-2.5 h-2.5" />}
                        <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {/* Starter Prompt Chips on Fresh Conversation */}
          {showStarters && (
            <div className="pl-11 space-y-2 animate-in fade-in duration-300">
              <div className="text-[9px] font-black uppercase tracking-widest text-on-surface-dim opacity-50">
                Try asking
              </div>
              <div className="flex flex-wrap gap-2">
                {starterPrompts.map(prompt => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void handleSendQuery(prompt)}
                    className="px-3 py-1.5 rounded-full bg-surface border border-outline hover:border-primary/50 hover:bg-primary/10 text-[11px] font-bold text-on-surface hover:text-primary transition-all cursor-pointer shadow-sm"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}

          {isTyping && (
            <div className="flex items-center space-x-3 fade-in">
              <div className="w-8 h-8 rounded-xl bg-surface-container-high text-primary border border-outline flex items-center justify-center">
                <Logo className="w-4 h-4 animate-pulse text-primary" />
              </div>
              <div className="bg-surface border border-outline p-3 rounded-2xl text-xs font-bold text-on-surface-dim flex items-center space-x-2 shadow-sm">
                <span className="w-2 h-2 rounded-full bg-primary animate-ping"></span>
                <span>Analyzing intent & running ML analytics...</span>
              </div>
            </div>
          )}

          <div ref={chatEndRef} />
        </div>

        {/* Input Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSendQuery();
          }}
          className="p-4 bg-surface-dim border-t border-outline flex items-center space-x-3"
        >
          <div className="relative flex-1">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask anything (e.g. 'Compare this week vs last week', 'Any anomalies?')..."
              className="w-full pl-11 pr-4 py-3 bg-surface border border-outline focus:border-primary rounded-2xl text-xs font-bold text-on-surface focus:outline-none transition-all placeholder:text-on-surface-dim/40"
            />
            <Sparkles className="w-4 h-4 text-primary absolute left-4 top-1/2 -translate-y-1/2" />
          </div>
          <button
            type="submit"
            disabled={!input.trim() || isTyping}
            className="w-12 h-12 rounded-2xl kinetic-gradient text-white flex items-center justify-center hover:scale-105 active:scale-95 transition-all disabled:opacity-40 shadow-premium shrink-0 cursor-pointer"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
};
