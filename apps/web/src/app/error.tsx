'use client';

import React, { useEffect } from 'react';

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Route error:', error);
  }, [error]);

  return (
    <div className="min-h-dvh flex items-center justify-center bg-slate-50 p-6">
      <div className="max-w-md w-full bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)]-xl p-6 shadow-sm space-y-4">
        <h2 className="text-base font-semibold text-slate-900">Something went wrong</h2>
        <p className="text-sm text-slate-600">
          {error.message || 'An unexpected error occurred while loading this view.'}
        </p>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={reset}
            className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg-lg hover:bg-slate-800"
          >
            Try again
          </button>
          <a
            href="/"
            className="px-4 py-2 text-sm font-medium border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50"
          >
            Return to Dashboard
          </a>
        </div>
      </div>
    </div>
  );
}
