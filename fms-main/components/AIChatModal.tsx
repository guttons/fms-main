import React, { useState, useEffect, useRef } from 'react';
import { Sparkles, Send, X, User as UserIcon, ArrowRight, Calendar } from 'lucide-react';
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
  user?: User | null;
}

export const AIChatModal: React.FC<AIChatModalProps> = ({
  isOpen,
  onClose,
  onNavigate,
  initialQuery = '',
  user
}) => {
  const { tanks, flightJobs, equipment, staff, alerts } = useOperationalData();
  const financeContext = useFinanceData();
  
  const [input, setInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [convCtx, setConvCtx] = useState<ConversationContext>({});
  const chatEndRef = useRef<HTMLDivElement>(null);

  // Initialize welcoming message
  useEffect(() => {
    if (messages.length === 0) {
      setMessages([
        {
          id: 'welcome-1',
          sender: 'ai',
          text: 'Hello! Welcome to MACL FMS Assistant.\n\nYou can search operational logs, fuel uplifts, sales summaries, tank storage levels, staff records, or refueler loading stats.',
          timestamp: serverTimeService.getServerTimeString().slice(0, 5)
        }
      ]);
    }
  }, []);

  // Process initial query if provided from top search bar or floating button
  useEffect(() => {
    if (initialQuery.trim() && isOpen) {
      handleSendQuery(initialQuery);
    }
  }, [initialQuery, isOpen]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isTyping]);

  if (!isOpen) return null;

  const handleSendQuery = async (textToSend?: string) => {
    const query = textToSend || input;
    if (!query.trim() || isTyping) return;

    const userMsg: Message = {
      id: `usr-${serverTimeService.getServerEpochMs()}`,
      sender: 'user',
      text: query,
      timestamp: serverTimeService.getServerTimeString().slice(0, 5)
    };

    setMessages(prev => [...prev, userMsg]);
    if (!textToSend) setInput('');
    setIsTyping(true);

    try {
      // Strictly scope sensitive financial & staff PII context by user role
      const role = user?.role;
      const canSeeFinance = role && [UserRole.ADMIN, UserRole.FINANCE, UserRole.COMMERCIAL, UserRole.EXECUTIVE, UserRole.FUEL_MANAGEMENT, UserRole.MACL_MANAGEMENT].includes(role);
      const canSeeStaff = role && role !== UserRole.CUSTOMER;

      const { response, updatedConvCtx } = await aiAssistantService.processQuery(query, {
        tanks: role === UserRole.CUSTOMER ? [] : tanks,
        flightJobs: role === UserRole.CUSTOMER ? [] : flightJobs,
        equipment: role === UserRole.CUSTOMER ? [] : equipment,
        staff: canSeeStaff ? staff : [],
        alerts: role === UserRole.CUSTOMER ? [] : alerts,
        financeCustomers: canSeeFinance ? financeContext?.customers : []
      }, convCtx);

      setConvCtx(updatedConvCtx);

      const aiMsg: Message = {
        id: `ai-${serverTimeService.getServerEpochMs()}`,
        sender: 'ai',
        text: response.answer,
        timestamp: serverTimeService.getServerTimeString().slice(0, 5),
        responseObj: response
      };

      setMessages(prev => [...prev, aiMsg]);
    } catch (err) {
      console.error('[Assistant Chat] Error processing query:', err);
      setMessages(prev => [
        ...prev,
        {
          id: `ai-err-${serverTimeService.getServerEpochMs()}`,
          sender: 'ai',
          text: 'I encountered an issue accessing historical operational logs. Showing available live system data.',
          timestamp: serverTimeService.getServerTimeString().slice(0, 5)
        }
      ]);
    } finally {
      setIsTyping(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-md animate-in fade-in duration-200">
      <div className="w-full max-w-2xl bg-surface border border-outline rounded-[36px] shadow-premium overflow-hidden flex flex-col h-[650px] max-h-[90dvh] relative">
        
        {/* Header - Adapts dynamically to Light / Dark / Black themes */}
        <div className="p-5 bg-surface-dim border-b border-outline flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-2xl kinetic-gradient flex items-center justify-center text-white shadow-premium">
              <Sparkles className="w-5 h-5 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h3 className="text-sm font-black text-on-surface uppercase tracking-tight">MACL FMS Assistant</h3>
                <span className="px-2 py-0.5 bg-primary/10 text-primary text-[8px] font-black rounded-full uppercase tracking-wider border border-primary/20">
                  Operations Engine
                </span>
              </div>
              <p className="text-[10px] font-bold text-on-surface-dim opacity-50 uppercase tracking-widest mt-0.5">
                Statistical Log & Operations Assistant
              </p>
            </div>
          </div>
          <button 
            onClick={onClose} 
            className="p-2 rounded-xl text-on-surface-dim hover:text-primary hover:bg-surface-container transition-all border border-transparent hover:border-outline"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Chat Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4 custom-scrollbar bg-surface-lowest/40">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex items-start space-x-3 ${msg.sender === 'user' ? 'flex-row-reverse space-x-reverse' : ''}`}
            >
              <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                msg.sender === 'user'
                  ? 'kinetic-gradient text-white shadow-sm'
                  : 'bg-surface-container-high text-primary border border-outline'
              }`}>
                {msg.sender === 'user' ? <UserIcon className="w-4 h-4" /> : <Logo className="w-4 h-4" />}
              </div>

              <div className={`max-w-[85%] rounded-3xl p-4 text-xs font-semibold leading-relaxed space-y-3 transition-all ${
                msg.sender === 'user'
                  ? 'kinetic-gradient text-white rounded-tr-none shadow-md font-bold'
                  : 'bg-surface border border-outline hover:border-primary/40 text-on-surface rounded-tl-none shadow-premium'
              }`}>
                
                {/* Date Range Badge for Responses */}
                {msg.responseObj?.dateRangeUsed && (
                  <div className="inline-flex items-center space-x-1.5 px-2.5 py-1 bg-primary/10 border border-primary/20 rounded-full text-[9px] font-black text-primary uppercase tracking-wider mb-1">
                    <Calendar className="w-3 h-3" />
                    <span>Analyzed Period: {msg.responseObj.dateRangeUsed}</span>
                  </div>
                )}

                {/* Sanitizes out any asterisks * and ** completely */}
                <div className="whitespace-pre-wrap">{msg.text.replace(/\*/g, '')}</div>

                {/* Response Highlights Badge Grid */}
                {msg.responseObj?.highlights && (
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-outline/40">
                    {msg.responseObj.highlights.map((h, i) => (
                      <div key={i} className="bg-surface-dim p-2 rounded-xl border border-outline/30">
                        <span className="text-[8px] font-black text-on-surface-dim opacity-50 uppercase tracking-widest block">{h.label}</span>
                        <span className="text-[11px] font-black text-primary">{h.value}</span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Direct Action Link Button */}
                {msg.responseObj?.action && (
                  <div className="pt-2">
                    <button
                      onClick={() => {
                        onClose();
                        onNavigate(msg.responseObj!.action!.view);
                      }}
                      className="w-full py-2.5 px-3 bg-primary/10 hover:bg-primary text-primary hover:text-black border border-primary/30 text-[10px] font-black uppercase tracking-widest rounded-xl transition-all flex items-center justify-center space-x-2 group shadow-sm active:scale-95"
                    >
                      <span className="group-hover:text-black transition-colors">{msg.responseObj.action.label}</span>
                      <ArrowRight className="w-3.5 h-3.5 group-hover:text-black group-hover:translate-x-1 transition-all" />
                    </button>
                  </div>
                )}

                <div className={`text-[8px] font-bold ${msg.sender === 'user' ? 'text-white/70 text-right' : 'text-on-surface-dim opacity-40'}`}>
                  {msg.timestamp}
                </div>
              </div>
            </div>
          ))}

          {isTyping && (
            <div className="flex items-center space-x-3 fade-in">
              <div className="w-8 h-8 rounded-xl bg-surface-container-high text-primary border border-outline flex items-center justify-center">
                <Logo className="w-4 h-4 animate-pulse text-primary" />
              </div>
              <div className="bg-surface border border-outline p-3 rounded-2xl text-xs font-bold text-on-surface-dim flex items-center space-x-2 shadow-sm">
                <span className="w-2 h-2 rounded-full bg-primary animate-ping"></span>
                <span>Querying BigQuery historical logs & computing statistics...</span>
              </div>
            </div>
          )}

          <div ref={chatEndRef} />
        </div>

        {/* Input Bar */}
        <form
          onSubmit={(e) => { e.preventDefault(); handleSendQuery(); }}
          className="p-4 bg-surface-dim border-t border-outline flex items-center space-x-3"
        >
          <div className="relative flex-1">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Search or ask..."
              className="w-full pl-11 pr-4 py-3 bg-surface border border-outline focus:border-primary rounded-2xl text-xs font-bold text-on-surface focus:outline-none transition-all placeholder:text-on-surface-dim/40"
            />
            <Sparkles className="w-4 h-4 text-primary absolute left-4 top-1/2 -translate-y-1/2" />
          </div>
          <button
            type="submit"
            disabled={!input.trim() || isTyping}
            className="w-12 h-12 rounded-2xl kinetic-gradient text-white flex items-center justify-center hover:scale-105 active:scale-95 transition-all disabled:opacity-40 shadow-premium shrink-0"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
};
