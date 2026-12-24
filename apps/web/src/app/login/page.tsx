'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Lock, ShieldCheck } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function LoginPage() {
  const router = useRouter();
  const { refreshMe } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setHydrated(true);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await apiRequest('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      await refreshMe();
      router.push('/');
    } catch (err: any) {
      setError(err?.message || 'Sign in failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-dvh bg-[var(--ivy-bg)] flex flex-col justify-center items-center px-4 py-10">
      <div className="w-full max-w-md bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-7 sm:p-8">
        <div className="flex flex-col items-center text-center mb-6">
          <img
            src="/brand/logo.png"
            alt="Ivy Capital — Investing in Values with You"
            className="h-14 w-auto object-contain mb-3"
          />
          <h1 className="text-lg font-semibold text-slate-900">
            Insurance Business Operating System
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Authorized Employee, Partner & Operations Portal
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 px-3 py-2.5 text-xs bg-rose-50 border border-rose-200 text-rose-700 rounded"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="email" className="block text-xs font-medium text-slate-700 mb-1">
              Work Email
            </label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@ivycapital.in"
              className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg-lg focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15"
            />
          </div>

          <div>
            <label htmlFor="password" className="block text-xs font-medium text-slate-700 mb-1">
              Password
            </label>
            <input
              id="password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg-lg focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15"
            />
          </div>

          <button
            type="submit"
            disabled={!hydrated || loading}
            className="w-full h-10 flex items-center justify-center gap-2 px-4 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-medium rounded-lg transition-colors"
          >
            <Lock className="w-4 h-4" />
            {loading ? 'Signing in...' : 'Sign in to Ivy Capital'}
          </button>
        </form>

        <div className="mt-6 pt-4 border-t border-slate-200 flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
          <ShieldCheck className="w-3.5 h-3.5 text-teal-700" />
          <span>Encrypted session & audit trail enabled</span>
        </div>
      </div>
    </div>
  );
}
