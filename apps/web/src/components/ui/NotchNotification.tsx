'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2, X, XCircle } from 'lucide-react';

export type NotchVariant = 'success' | 'error' | 'warning' | 'info' | 'loading';

export interface NotchPayload {
  id: string;
  variant: NotchVariant;
  title: string;
  description?: string;
  durationMs?: number;
}

interface NotchContextValue {
  notify: (payload: Omit<NotchPayload, 'id'>) => string;
  dismiss: (id?: string) => void;
  success: (title: string, description?: string) => void;
  error: (title: string, description?: string) => void;
  warning: (title: string, description?: string) => void;
  info: (title: string, description?: string) => void;
}

const NotchContext = createContext<NotchContextValue | null>(null);

export function NotchProvider({ children }: { children: React.ReactNode }) {
  const [current, setCurrent] = useState<NotchPayload | null>(null);
  const [visible, setVisible] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const expandRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (clearRef.current) {
      clearTimeout(clearRef.current);
      clearRef.current = null;
    }
    if (expandRef.current) {
      clearTimeout(expandRef.current);
      expandRef.current = null;
    }
  }, []);

  const dismiss = useCallback(
    (id?: string) => {
      clearTimers();
      setVisible(false);
      setExpanded(false);
      clearRef.current = setTimeout(() => {
        setCurrent((prev) => {
          if (!prev) return null;
          if (id && prev.id !== id) return prev;
          return null;
        });
      }, 220);
    },
    [clearTimers],
  );

  const scheduleAutoDismiss = useCallback(
    (item: NotchPayload) => {
      const duration =
        item.durationMs ??
        (item.variant === 'loading' ? 0 : item.variant === 'error' ? 5500 : 3400);
      if (duration > 0) {
        timerRef.current = setTimeout(() => {
          dismiss(item.id);
        }, duration);
      }
    },
    [dismiss],
  );

  const notify = useCallback(
    (payload: Omit<NotchPayload, 'id'>) => {
      clearTimers();
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const item: NotchPayload = { ...payload, id };
      setCurrent(item);
      setExpanded(false);
      requestAnimationFrame(() => {
        setVisible(true);
        if (payload.description) {
          expandRef.current = setTimeout(() => setExpanded(true), 90);
        }
      });
      scheduleAutoDismiss(item);
      return id;
    },
    [clearTimers, scheduleAutoDismiss],
  );

  useEffect(() => clearTimers, [clearTimers]);

  const success = useCallback(
    (title: string, description?: string) => notify({ variant: 'success', title, description }),
    [notify],
  );
  const error = useCallback(
    (title: string, description?: string) => notify({ variant: 'error', title, description }),
    [notify],
  );
  const warning = useCallback(
    (title: string, description?: string) => notify({ variant: 'warning', title, description }),
    [notify],
  );
  const info = useCallback(
    (title: string, description?: string) => notify({ variant: 'info', title, description }),
    [notify],
  );

  const iconMap: Record<NotchVariant, React.ReactNode> = {
    success: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />,
    error: <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />,
    warning: <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />,
    info: <Info className="w-3.5 h-3.5 text-sky-400 shrink-0" />,
    loading: <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />,
  };

  const accentBorder: Record<NotchVariant, string> = {
    success: 'ring-emerald-400/25',
    error: 'ring-rose-400/35',
    warning: 'ring-amber-400/25',
    info: 'ring-sky-400/25',
    loading: 'ring-sky-400/25',
  };

  return (
    <NotchContext.Provider value={{ notify, dismiss, success, error, warning, info }}>
      {children}
      {current && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-[max(0.625rem,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 z-[100] pointer-events-none px-3 w-full flex justify-center"
        >
          <div
            role={current.description ? 'button' : undefined}
            tabIndex={current.description ? 0 : undefined}
            aria-expanded={current.description ? expanded : undefined}
            onClick={() => current.description && setExpanded((v) => !v)}
            onKeyDown={(e) => {
              if (current.description && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault();
                setExpanded((v) => !v);
              }
            }}
            onMouseEnter={() => {
              if (timerRef.current) clearTimeout(timerRef.current);
            }}
            onMouseLeave={() => {
              if (current) scheduleAutoDismiss(current);
            }}
            className={`pointer-events-auto select-none bg-neutral-950/92 backdrop-blur-xl text-white shadow-[0_10px_30px_-8px_rgba(0,0,0,0.55)] ring-1 ${
              accentBorder[current.variant]
            } transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
              visible
                ? 'opacity-100 translate-y-0 scale-100'
                : 'opacity-0 -translate-y-3 scale-95'
            } ${
              expanded && current.description
                ? 'rounded-2xl px-3.5 py-2.5 w-full max-w-[calc(100vw-1.5rem)] sm:max-w-sm cursor-pointer'
                : 'rounded-full pl-3 pr-2 py-1.5 w-auto max-w-[calc(100vw-1.5rem)] sm:max-w-xs cursor-pointer'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="flex items-center justify-center w-5 h-5 rounded-full bg-white/10 shrink-0">
                  {iconMap[current.variant]}
                </span>
                <span className="text-[12px] font-medium tracking-tight leading-tight truncate">
                  {current.title}
                </span>
              </div>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={(e) => {
                  e.stopPropagation();
                  dismiss(current.id);
                }}
                className="flex items-center justify-center w-6 h-6 text-neutral-400 hover:text-white hover:bg-white/10 rounded-full shrink-0 transition-colors"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
            {expanded && current.description && (
              <p className="mt-1.5 pl-7 pr-1 text-[11px] leading-snug text-neutral-300 break-words">
                {current.description}
              </p>
            )}
          </div>
        </div>
      )}
    </NotchContext.Provider>
  );
}

export function useNotch() {
  const ctx = useContext(NotchContext);
  if (!ctx) {
    return {
      notify: () => '',
      dismiss: () => undefined,
      success: () => undefined,
      error: () => undefined,
      warning: () => undefined,
      info: () => undefined,
    };
  }
  return ctx;
}
