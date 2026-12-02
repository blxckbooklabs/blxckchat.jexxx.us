'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

export type EmpireToastVariant = 'info' | 'success' | 'warning' | 'error';

export interface EmpireToastPayload {
  title?: string;
  message: string;
  variant?: EmpireToastVariant;
  durationMs?: number;
}

interface ToastItem extends EmpireToastPayload {
  id: string;
  variant: EmpireToastVariant;
}

const TOAST_EVENT = 'blxckchat:empire-toast';

/** Dispatch a styled in-app BLXCKCHAT toast notification (never browser-native alert()). */
export function showEmpireToast(payload: EmpireToastPayload): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<EmpireToastPayload>(TOAST_EVENT, { detail: payload }));
}

export function EmpireToastHost() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    const onToast = (e: Event) => {
      const detail = (e as CustomEvent<EmpireToastPayload>).detail;
      if (!detail?.message) return;
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const item: ToastItem = {
        id,
        title: detail.title,
        message: detail.message,
        variant: detail.variant ?? 'info',
        durationMs: detail.durationMs ?? 6000,
      };
      setToasts((prev) => [...prev.slice(-3), item]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, item.durationMs);
    };

    window.addEventListener(TOAST_EVENT, onToast);
    return () => window.removeEventListener(TOAST_EVENT, onToast);
  }, []);

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-atomic="true"
      className="pointer-events-none fixed top-5 right-5 z-[120] flex w-full max-w-sm flex-col gap-2.5 px-4 sm:px-0"
    >
      {toasts.map((toast) => {
        const borderTone =
          toast.variant === 'error'
            ? 'border-rose-500/50 bg-zinc-950/95 text-rose-50 shadow-rose-950/40'
            : toast.variant === 'warning'
              ? 'border-amber-400/50 bg-zinc-950/95 text-amber-50 shadow-amber-950/30'
              : toast.variant === 'success'
                ? 'border-emerald-400/50 bg-zinc-950/95 text-emerald-50 shadow-emerald-950/30'
                : 'border-[#ec4899]/50 bg-zinc-950/95 text-zinc-50 shadow-pink-950/30';

        const Icon =
          toast.variant === 'error' || toast.variant === 'warning'
            ? AlertTriangle
            : toast.variant === 'success'
              ? CheckCircle2
              : Info;

        const iconColor =
          toast.variant === 'error'
            ? 'text-rose-400'
            : toast.variant === 'warning'
              ? 'text-amber-400'
              : toast.variant === 'success'
                ? 'text-emerald-400'
                : 'text-[#ec4899]';

        return (
          <div
            key={toast.id}
            role="status"
            className={`pointer-events-auto flex items-start gap-3 rounded-xl border px-4 py-3 shadow-2xl backdrop-blur-md transition-all ${borderTone}`}
          >
            <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColor}`} aria-hidden="true" />
            <div className="min-w-0 flex-1 text-xs leading-relaxed">
              {toast.title && (
                <p className="font-semibold tracking-wide text-white">{toast.title}</p>
              )}
              <p className="mt-0.5 whitespace-pre-line text-zinc-300">{toast.message}</p>
            </div>
            <button
              type="button"
              onClick={() => setToasts((prev) => prev.filter((t) => t.id !== toast.id))}
              aria-label="Dismiss notification"
              className="rounded-md p-1 text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
