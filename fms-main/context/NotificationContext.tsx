import React, { createContext, useContext, useState, useCallback, ReactNode, useEffect } from 'react';
import { CheckCircle, AlertTriangle, Info, X, AlertOctagon, Download, BellRing } from 'lucide-react';
import { sendNativeNotification } from '../utils/pwa';

export type NotificationType = 'success' | 'error' | 'warning' | 'info' | 'critical';

interface NotificationAction {
  label: string;
  onClick: () => void;
}

interface Notification {
  id: string;
  message: string;
  type: NotificationType;
  action?: NotificationAction;
  /** Duration in ms before auto-dismiss. Defaults to 5000. Pass 0 to persist until closed. */
  duration?: number;
}

interface NotificationPayload {
  message?: string;
  title?: string;
  type?: NotificationType;
}

interface NotificationContextType {
  notify: (messageOrPayload: string | NotificationPayload, type?: NotificationType) => void;
  notifyWithAction: (message: string, type: NotificationType, action: NotificationAction, duration?: number) => string;
  dismiss: (id: string) => void;
  clear: () => void;
}

const NotificationContext = createContext<NotificationContextType | undefined>(undefined);

export const useNotification = () => {
  const context = useContext(NotificationContext);
  if (!context) {
    throw new Error('useNotification must be used within a NotificationProvider');
  }
  return context;
};

export const NotificationProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [notifications, setNotifications] = useState<Notification[]>([]);

  const removeNotification = useCallback((id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const addNotification = useCallback((notif: Notification) => {
    setNotifications((prev) => {
      const newNotifs = [...prev, notif];
      // Limit queue to 5 pending notifications
      return newNotifs.length > 5 ? newNotifs.slice(newNotifs.length - 5) : newNotifs;
    });
  }, []);

  const notify = useCallback((messageOrPayload: string | NotificationPayload, type: NotificationType = 'info') => {
    let finalMessage = '';
    let finalType: NotificationType = type;

    if (typeof messageOrPayload === 'object' && messageOrPayload !== null) {
      finalMessage = messageOrPayload.message || messageOrPayload.title || '';
      if (messageOrPayload.type && ['success', 'error', 'warning', 'info', 'critical'].includes(messageOrPayload.type)) {
        finalType = messageOrPayload.type;
      }
    } else {
      finalMessage = String(messageOrPayload ?? '');
    }

    // Auto-detect High Alerts from message content for unmistakable visual hierarchy
    const msgLower = finalMessage.toLowerCase();
    if (
      msgLower.includes('high alert') ||
      msgLower.includes('request fueling') ||
      msgLower.includes('no fuel required') ||
      msgLower.includes('no-uplift') ||
      msgLower.includes('critical')
    ) {
      finalType = 'critical';
    }

    const id = Math.random().toString(36).substring(2, 9);
    addNotification({ id, message: finalMessage, type: finalType });
    if (document.visibilityState === 'hidden') {
      sendNativeNotification(`FMS ${finalType.toUpperCase()}`, finalMessage);
    }
  }, [addNotification]);

  const notifyWithAction = useCallback((
    message: string,
    type: NotificationType,
    action: NotificationAction,
    duration = 0
  ): string => {
    const id = Math.random().toString(36).substring(2, 9);
    addNotification({ id, message, type, action, duration });
    if (document.visibilityState === 'hidden') {
      sendNativeNotification(`FMS ${type.toUpperCase()}`, message);
    }
    return id;
  }, [addNotification]);

  const dismiss = useCallback((id: string) => {
    removeNotification(id);
  }, [removeNotification]);

  const clear = useCallback(() => {
    setNotifications([]);
  }, []);

  return (
    <NotificationContext.Provider value={{ notify, notifyWithAction, dismiss, clear }}>
      {children}
      <div className="fixed bottom-24 lg:bottom-6 right-4 left-4 sm:left-auto sm:right-6 z-[1000000] flex flex-col gap-2.5 pointer-events-none max-w-md w-auto sm:w-[400px]">
        {notifications.slice(0, 3).map((n) => (
          <Toast 
            key={n.id} 
            notification={n} 
            onClose={() => removeNotification(n.id)} 
          />
        ))}
      </div>
    </NotificationContext.Provider>
  );
};

const Toast: React.FC<{ notification: Notification; onClose: () => void }> = ({ notification, onClose }) => {
  const { type, message, action } = notification;
  const [isDismissing, setIsDismissing] = useState(false);
  const dur = notification.duration !== undefined ? notification.duration : 5000;

  useEffect(() => {
    if (dur > 0) {
      const timer = setTimeout(() => {
        setIsDismissing(true);
        setTimeout(onClose, 300); // Wait for transition out to finish
      }, dur);
      return () => clearTimeout(timer);
    }
  }, [notification.id, dur, onClose]);

  const handleDismiss = () => {
    setIsDismissing(true);
    setTimeout(onClose, 300);
  };

  const baseToastShadow =
    'shadow-[0_10px_28px_-6px_rgba(0,0,0,0.28),0_4px_12px_-2px_rgba(0,0,0,0.18)] dark:shadow-[0_14px_34px_-6px_rgba(0,0,0,0.68),0_4px_14px_-2px_rgba(0,0,0,0.45)] ring-1 ring-black/[0.04] dark:ring-white/[0.06] backdrop-blur-md';

  const config = {
    critical: {
      icon: <BellRing className="w-4 h-4 text-rose-500 animate-bounce" />,
      containerClasses: `bg-surface-container-lowest/95 text-on-surface border-rose-500/50 ring-1 ring-rose-500/25 shadow-[0_12px_32px_-6px_rgba(244,63,94,0.28),0_4px_14px_-2px_rgba(0,0,0,0.45)] backdrop-blur-md`,
      iconClasses: 'bg-rose-500/15 text-rose-500',
      labelColor: 'text-rose-500',
      progressBar: 'bg-rose-500',
      label: 'High Alert',
      isCritical: true,
    },
    error: {
      icon: <AlertOctagon className="w-4 h-4 text-rose-500" />,
      containerClasses: `bg-surface-container-lowest/95 text-on-surface border-outline ${baseToastShadow}`,
      iconClasses: 'bg-rose-500/12 text-rose-500',
      labelColor: 'text-rose-500',
      progressBar: 'bg-rose-500',
      label: 'Error',
      isCritical: false,
    },
    warning: {
      icon: <AlertTriangle className="w-4 h-4 text-amber-500" />,
      containerClasses: `bg-surface-container-lowest/95 text-on-surface border-outline ${baseToastShadow}`,
      iconClasses: 'bg-amber-500/12 text-amber-500',
      labelColor: 'text-amber-500',
      progressBar: 'bg-amber-500',
      label: 'Warning',
      isCritical: false,
    },
    success: {
      icon: <CheckCircle className="w-4 h-4 text-emerald-500" />,
      containerClasses: `bg-surface-container-lowest/95 text-on-surface border-outline ${baseToastShadow}`,
      iconClasses: 'bg-emerald-500/12 text-emerald-500',
      labelColor: 'text-emerald-500',
      progressBar: 'bg-emerald-500',
      label: 'Success',
      isCritical: false,
    },
    info: {
      icon: <Info className="w-4 h-4 text-sky-500" />,
      containerClasses: `bg-surface-container-lowest/95 text-on-surface border-outline ${baseToastShadow}`,
      iconClasses: 'bg-sky-500/12 text-sky-500',
      labelColor: 'text-sky-500',
      progressBar: 'bg-sky-500',
      label: 'Information',
      isCritical: false,
    }
  }[type];

  return (
    <div
      onClick={handleDismiss}
      className={`pointer-events-auto cursor-pointer relative overflow-hidden flex items-start gap-3 px-4 py-3.5 rounded-2xl border transition-all duration-300 transform group active:scale-[0.99] select-none ${
        config.containerClasses
      } ${
        isDismissing 
          ? 'opacity-0 translate-y-2 scale-95' 
          : 'opacity-100 translate-y-0 scale-100 animate-slide-up'
      }`}
      title="Click to dismiss notification"
    >
      <div className={`flex items-center justify-center w-8 h-8 rounded-xl shrink-0 mt-0.5 ${config.iconClasses}`}>
        {config.icon}
      </div>
      <div className="flex-1 flex flex-col justify-center min-w-0 pr-1">
        <div className="flex items-center gap-1.5 mb-0.5">
          {config.isCritical && (
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-rose-500"></span>
            </span>
          )}
          <span className={`text-[11px] font-bold tracking-tight ${config.labelColor}`}>
            {config.label}
          </span>
        </div>
        <p className="text-[13px] font-medium leading-snug text-on-surface break-words">
          {typeof message === 'object' && message !== null ? (message as any).message || (message as any).title || JSON.stringify(message) : String(message ?? '')}
        </p>
        {action && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              action.onClick();
              handleDismiss();
            }}
            className="mt-2.5 self-start flex items-center gap-1.5 px-3 py-1.5 kinetic-gradient text-white text-[11px] font-bold tracking-wide rounded-lg active:scale-95 transition-all cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            {action.label}
          </button>
        )}
      </div>
      <button
        onClick={(e) => {
          e.stopPropagation();
          handleDismiss();
        }}
        className="flex items-center justify-center w-7 h-7 -mr-1 -mt-0.5 rounded-lg hover:bg-surface-container-low text-on-surface-dim hover:text-on-surface transition-colors shrink-0 cursor-pointer"
        title="Dismiss notification"
      >
        <X className="w-3.5 h-3.5" />
      </button>

      {/* Subtle countdown progress bar */}
      {dur > 0 && (
        <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-outline-variant overflow-hidden">
          <div 
            className={`h-full ${config.progressBar}`}
            style={{
              animation: `toast-progress ${dur}ms linear forwards`
            }}
          />
        </div>
      )}
    </div>
  );
};
