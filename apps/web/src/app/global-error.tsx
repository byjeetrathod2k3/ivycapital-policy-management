'use client';

import React from 'react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body className="min-h-dvh flex items-center justify-center bg-slate-50 p-6 text-slate-900">
        <div className="max-w-md w-full bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)]-xl p-6 shadow-sm space-y-4">
          <h2 className="text-base font-semibold">Application Error</h2>
          <p className="text-sm text-slate-600">
            {error.message || 'A critical error occurred. Please reload the page.'}
          </p>
          <button
            type="button"
            onClick={reset}
            className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg-lg hover:bg-slate-800"
          >
            Reload
          </button>
        </div>
      </body>
    </html>
  );
}
