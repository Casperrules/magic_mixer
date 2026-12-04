import React from 'react';
import { CreditCard, Lock, X } from 'lucide-react';

interface PaywallModalProps {
  message: string;
  amountCents: number;
  currency: string;
  filename: string;
  onClose: () => void;
}

export const PaywallModal: React.FC<PaywallModalProps> = ({
  message,
  amountCents,
  currency,
  filename,
  onClose,
}) => {
  const formattedPrice = `${currency} ${(amountCents / 100).toFixed(2)}`;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-xl border border-amber-500/40 bg-studio-panel p-6 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 text-amber-400">
            <div className="w-9 h-9 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-100">Download Locked — Paywall</h2>
              <p className="text-[11px] text-slate-400 font-mono truncate max-w-[260px]">
                {filename}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded bg-studio-surface hover:bg-slate-700 text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-slate-300 leading-relaxed">{message}</p>

        <div className="rounded-lg border border-studio-border bg-studio-bg p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-slate-400">Fixed Per-Download Fee</div>
            <div className="text-[11px] text-slate-500">
              Flat rate irrespective of audio count
            </div>
          </div>
          <div className="text-xl font-bold font-mono text-emerald-400">{formattedPrice}</div>
        </div>

        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2 rounded-lg text-xs font-medium bg-studio-surface hover:bg-slate-700 border border-studio-border text-slate-200 transition"
          >
            Back to Timeline
          </button>
          <button
            type="button"
            disabled
            title="Payment checkout will activate once payment gateway checkout webhook is connected"
            className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold bg-amber-600/80 text-white opacity-80 cursor-not-allowed"
          >
            <CreditCard className="w-3.5 h-3.5" />
            <span>Pay {formattedPrice} to Download</span>
          </button>
        </div>
      </div>
    </div>
  );
};
