'use client';

import React, { useState } from 'react';
import {
  FileCheck2,
  GitBranch,
  Lock,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { UserDTO } from '@virallens/shared';
import { api } from '@/lib/api';

interface AuthScreenProps {
  onAuthenticated: (user: UserDTO) => void;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('signup');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res =
        mode === 'signup'
          ? await api.signup({ email, name, password })
          : await api.login({ email, password });
      onAuthenticated(res.user);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Left Value Pillar Panel */}
      <div className="lg:w-[52%] bg-slate-950 text-white p-8 lg:p-14 flex flex-col justify-between relative overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_20%,rgba(79,70,229,0.22),transparent_55%)] pointer-events-none" />
        <div className="relative z-10">
          <div className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-full bg-white/10 border border-white/15 text-xs font-medium text-indigo-200 mb-8">
            <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
            Grounded Document Intelligence
          </div>
          <h1 className="text-3xl lg:text-4xl font-semibold tracking-tight leading-tight max-w-lg">
            Ask hard questions across your documents—with proof on every line.
          </h1>
          <p className="mt-4 text-slate-300 text-sm lg:text-base max-w-lg leading-relaxed">
            Built for contracts, policies, manuals, and table-heavy PDFs where a wrong answer is
            worse than no answer at all.
          </p>

          <div className="mt-10 grid sm:grid-cols-2 gap-4 max-w-xl">
            <FeatureCard
              icon={<FileCheck2 className="w-4 h-4 text-emerald-400" />}
              title="Verifiable Citations & Abstention"
              desc="Hybrid semantic + keyword retrieval with clickable source passages and numeric faithfulness checks."
            />
            <FeatureCard
              icon={<Lock className="w-4 h-4 text-indigo-400" />}
              title="Strict Tenant Isolation"
              desc="Every query, index, and AES-256-GCM encrypted file is strictly scoped to your private workspace."
            />
            <FeatureCard
              icon={<GitBranch className="w-4 h-4 text-sky-400" />}
              title="Atomic Version Cutover"
              desc="Upload v2 and supersede v1 atomically—old chunks are purged so stale facts never resurface."
            />
            <FeatureCard
              icon={<ShieldCheck className="w-4 h-4 text-amber-400" />}
              title="Untrusted Doc Hardening"
              desc="Hidden-text PDF forensics, nonce spotlighting, and true zero-overwrite hard deletion."
            />
          </div>
        </div>

        <div className="relative z-10 mt-10 pt-6 border-t border-white/10 flex items-center gap-3 text-xs text-slate-400">
          <Trash2 className="w-4 h-4 text-slate-400 shrink-0" />
          <span>
            Cryptographic erasure + SQLite <code className="text-slate-200">secure_delete</code>{' '}
            ensures deleted files and indexes are permanently gone.
          </span>
        </div>
      </div>

      {/* Right Auth Form Panel */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-sm p-8">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h2 className="text-xl font-semibold text-slate-900">
                {mode === 'signup' ? 'Create your workspace' : 'Sign in to ViralLens'}
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                {mode === 'signup'
                  ? 'Your documents are encrypted and strictly private to your account.'
                  : 'Welcome back. Access your private indexed documents.'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg mb-6 text-xs font-medium">
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError(null);
              }}
              className={`py-2 rounded-md transition ${
                mode === 'signup'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Sign Up
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`py-2 rounded-md transition ${
                mode === 'login'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Sign In
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'signup' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Work email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="alex@company.com"
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Password</label>
              <input
                type="password"
                required
                minLength={mode === 'signup' ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'signup' ? 'At least 8 characters' : 'Enter your password'}
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
              />
            </div>

            {error && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-medium transition shadow-sm"
            >
              {loading
                ? 'Please wait...'
                : mode === 'signup'
                  ? 'Create Private Workspace'
                  : 'Sign In'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

function FeatureCard({
  icon,
  title,
  desc,
}: {
  icon: React.ReactNode;
  title: string;
  desc: string;
}) {
  return (
    <div className="p-4 rounded-xl bg-white/5 border border-white/10">
      <div className="flex items-center gap-2 font-medium text-sm text-white">
        {icon}
        <span>{title}</span>
      </div>
      <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">{desc}</p>
    </div>
  );
}
