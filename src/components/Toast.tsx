'use client';

import { Icon } from './Icon';
import { useLedger } from './LedgerProvider';

/** Always mounted so screen readers announce changes (aria-live), with Undo for 6 seconds. */
export function ToastHost() {
  const { toast, dismissToast } = useLedger();
  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-[480px] justify-center px-4"
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      {toast ? (
        <div
          key={toast.id}
          className={`pointer-events-auto flex w-full animate-fade items-center gap-2 rounded-2xl py-2 pl-4 pr-2 shadow-fab ${
            toast.tone === 'error' ? 'bg-owe text-canvas' : 'bg-ink text-canvas'
          }`}
        >
          <span className="flex-1 text-sm font-medium">{toast.message}</span>
          {toast.undo ? (
            <button
              type="button"
              className="tap inline-flex items-center gap-1.5 rounded-full border border-canvas/40 px-3 text-sm font-bold text-canvas"
              onClick={() => {
                toast.undo?.();
              }}
            >
              <Icon name="undo" size={18} />
              Undo
            </button>
          ) : (
            <button
              type="button"
              className="tap rounded-full px-2 opacity-80"
              aria-label="Dismiss"
              onClick={dismissToast}
            >
              <Icon name="x" size={18} />
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}
