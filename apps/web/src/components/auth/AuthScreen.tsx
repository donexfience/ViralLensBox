'use client';

import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowRight,
  BookOpenCheck,
  FileSpreadsheet,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import type { UserDTO } from '@virallens/shared';
import { api } from '@/lib/api';
import { AmbientAurora } from '@/components/motion/LivingMotion';

interface AuthScreenProps {
  onAuthenticated: (user: UserDTO) => void;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'signup' | 'login'>('signup');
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
      toast.success(mode === 'signup' ? `Welcome, ${res.user.name}!` : `Welcome back, ${res.user.name}!`);
      onAuthenticated(res.user);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#F7F8FC] overflow-y-auto">
      {/* Left Showcase Panel */}
      <div className="lg:w-[54%] bg-[#0B0F1A] text-white p-8 lg:p-14 flex flex-col justify-between relative overflow-hidden">
        <AmbientAurora variant="dark" />

        <div className="relative z-10 max-w-xl">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45 }}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/10 backdrop-blur-md border border-white/15 text-xs font-medium text-indigo-200 mb-7"
          >
            <Sparkles className="w-3.5 h-3.5 text-indigo-300" />
            ViralLens · Personal Document Assistant
          </motion.div>

          <motion.h1
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.06 }}
            className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-tight leading-[1.15]"
          >
            Find answers across all your files{' '}
            <span className="bg-gradient-to-r from-indigo-300 via-violet-300 to-cyan-300 bg-clip-text text-transparent">
              in seconds.
            </span>
          </motion.h1>

          <motion.p
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.12 }}
            className="mt-4 text-slate-300 text-sm sm:text-base leading-relaxed max-w-lg"
          >
            Upload contracts, reports, manuals, or PDFs full of tables. Ask in plain English and
            jump straight to the exact page behind every answer.
          </motion.p>

          {/* Animated Live Preview Card */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.2 }}
            className="mt-8 rounded-2xl bg-white/[0.06] backdrop-blur-xl border border-white/12 p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between text-[11px] text-slate-400 mb-3">
              <span className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                Acme_Agreement.pdf · v2
              </span>
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/20">
                Backed by your files
              </span>
            </div>
            <p className="text-xs text-indigo-200 font-medium mb-2">
              “What is the monthly price and uptime guarantee for Enterprise?”
            </p>
            <p className="text-sm text-slate-100 leading-relaxed">
              The Enterprise plan is <span className="font-semibold text-white">$4,500/month</span>{' '}
              with a <span className="font-semibold text-white">99.99% uptime</span> guarantee and
              24/7 dedicated support{' '}
              <motion.span
                animate={{ scale: [1, 1.12, 1] }}
                transition={{ duration: 2.4, repeat: Infinity }}
                className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-indigo-500 text-white text-[11px] font-semibold ml-0.5"
              >
                1
              </motion.span>
              .
            </p>
          </motion.div>

          {/* Friendly Benefit Pillars */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.6, delay: 0.3 }}
            className="mt-8 grid sm:grid-cols-2 gap-3.5"
          >
            <BenefitCard
              icon={<BookOpenCheck className="w-4 h-4 text-emerald-400" />}
              title="Every answer has a source"
              desc="Click any citation to read the exact passage—and if a file doesn't cover it, we'll tell you."
            />
            <BenefitCard
              icon={<Lock className="w-4 h-4 text-indigo-300" />}
              title="Completely private"
              desc="Your files belong only to you. Nobody else can view, search, or access them."
            />
            <BenefitCard
              icon={<RefreshCw className="w-4 h-4 text-sky-300" />}
              title="Always the latest version"
              desc="Upload a newer draft and older versions step aside automatically so answers stay current."
            />
            <BenefitCard
              icon={<FileSpreadsheet className="w-4 h-4 text-violet-300" />}
              title="Great with long PDFs & tables"
              desc="Reads pricing sheets, schedules, and multi-page tables without losing rows or columns."
            />
          </motion.div>
        </div>

        <div className="relative z-10 mt-10 pt-5 border-t border-white/10 flex items-center gap-2.5 text-xs text-slate-400">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>Delete a file anytime and it’s permanently removed from your workspace.</span>
        </div>
      </div>

      {/* Right Auth Card */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-12 relative">
        <AmbientAurora variant="light" />
        <motion.div
          initial={{ opacity: 0, y: 18, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.45, ease: 'easeOut' }}
          className="relative z-10 w-full max-w-[420px] bg-white/90 backdrop-blur-xl border border-slate-200/80 rounded-3xl shadow-[0_12px_40px_rgba(15,23,42,0.06)] p-8"
        >
          <div className="mb-6">
            <h2 className="font-display text-2xl font-bold text-slate-950 tracking-tight">
              {mode === 'signup' ? 'Create your space' : 'Welcome back'}
            </h2>
            <p className="text-sm text-slate-500 mt-1">
              {mode === 'signup'
                ? 'Start chatting with your documents in under a minute.'
                : 'Sign in to access your private library and chats.'}
            </p>
          </div>

          {/* Morphing Pill Tab Switcher */}
          <div className="relative grid grid-cols-2 p-1 bg-slate-100 rounded-xl mb-6 text-xs font-semibold">
            {(['signup', 'login'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setMode(tab);
                  setError(null);
                }}
                className={`relative z-10 py-2.5 rounded-lg transition-colors ${
                  mode === tab ? 'text-slate-950' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {mode === tab && (
                  <motion.div
                    layoutId="auth-tab-pill"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 bg-white rounded-lg shadow-sm -z-10"
                  />
                )}
                {tab === 'signup' ? 'Create Account' : 'Sign In'}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <AnimatePresence initial={false}>
              {mode === 'signup' && (
                <motion.div
                  key="name-field"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.2 }}
                  className="overflow-hidden"
                >
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Your name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="w-full px-4 py-3 text-sm rounded-xl border border-slate-200 bg-slate-50/50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 transition"
                  />
                </motion.div>
              )}
            </AnimatePresence>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Email address
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="alex@company.com"
                className="w-full px-4 py-3 text-sm rounded-xl border border-slate-200 bg-slate-50/50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 transition"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Password</label>
              <input
                type="password"
                required
                minLength={mode === 'signup' ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'signup' ? 'At least 8 characters' : 'Enter your password'}
                className="w-full px-4 py-3 text-sm rounded-xl border border-slate-200 bg-slate-50/50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 transition"
              />
            </div>

            <AnimatePresence>
              {error && (
                <motion.div
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700"
                >
                  {error}
                </motion.div>
              )}
            </AnimatePresence>

            <motion.button
              whileHover={{ scale: 1.01 }}
              whileTap={{ scale: 0.99 }}
              type="submit"
              disabled={loading}
              className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 disabled:opacity-60 text-white text-sm font-semibold transition shadow-md shadow-indigo-600/20 flex items-center justify-center gap-2"
            >
              <span>
                {loading
                  ? mode === 'signup'
                    ? 'Creating workspace...'
                    : 'Signing in...'
                  : mode === 'signup'
                    ? 'Get Started'
                    : 'Sign In'}
              </span>
              {!loading && <ArrowRight className="w-4 h-4" />}
            </motion.button>
          </form>
        </motion.div>
      </div>
    </div>
  );
}

function BenefitCard({
  icon,
  title,
  desc,
}: {
  icon: React.ReactNode;
  title: string;
  desc: string;
}) {
  return (
    <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 hover:bg-white/[0.07] transition">
      <div className="flex items-center gap-2 font-medium text-sm text-white">
        {icon}
        <span>{title}</span>
      </div>
      <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">{desc}</p>
    </div>
  );
}
