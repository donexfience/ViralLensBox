'use client';

import React from 'react';
import { motion } from 'framer-motion';

/**
 * Pure graphical living motion while AI is reading & composing — zero static waiting text.
 */
export function ThinkingAura({ compact = false }: { compact?: boolean }) {
  const barHeights = [10, 22, 16, 28, 14, 24, 12];

  return (
    <div className="space-y-4 py-1" aria-label="Working on your answer" role="status">
      <div className="flex items-center gap-4">
        {/* Morphing luminous orbital core */}
        <div className="relative w-10 h-10 flex items-center justify-center shrink-0">
          <motion.div
            className="absolute inset-0 rounded-full bg-gradient-to-tr from-indigo-500/30 via-violet-500/30 to-sky-400/30 blur-md"
            animate={{ scale: [1, 1.35, 0.95, 1], rotate: [0, 180, 360] }}
            transition={{ duration: 3.4, repeat: Infinity, ease: 'easeInOut' }}
          />
          <motion.svg
            viewBox="0 0 44 44"
            className="w-10 h-10 relative z-10"
            animate={{ rotate: 360 }}
            transition={{ duration: 5.5, repeat: Infinity, ease: 'linear' }}
          >
            <defs>
              <linearGradient id="vl-ring-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#6366f1" />
                <stop offset="50%" stopColor="#8b5cf6" />
                <stop offset="100%" stopColor="#06b6d4" />
              </linearGradient>
            </defs>
            <circle
              cx="22"
              cy="22"
              r="18"
              fill="none"
              stroke="url(#vl-ring-grad)"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray="34 22 14 22"
            />
          </motion.svg>
          <motion.div
            className="absolute w-3.5 h-3.5 rounded-full bg-gradient-to-br from-indigo-500 via-violet-500 to-cyan-400 shadow-[0_0_14px_rgba(99,102,241,0.65)]"
            animate={{ scale: [0.85, 1.2, 0.85] }}
            transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
          />
        </div>

        {/* Kinetic equalizer waves */}
        <div className="flex items-center gap-1.5 h-7">
          {barHeights.map((h, i) => (
            <motion.span
              key={i}
              className="w-1 rounded-full bg-gradient-to-t from-indigo-500 via-violet-500 to-sky-400"
              animate={{
                height: [6, h, 8, Math.max(8, h * 0.6), 6],
                opacity: [0.45, 1, 0.65, 0.95, 0.45],
              }}
              transition={{
                duration: 1.35,
                repeat: Infinity,
                delay: i * 0.11,
                ease: 'easeInOut',
              }}
            />
          ))}
        </div>
      </div>

      {/* Flowing iridescent wave lines (pure motion, no static words) */}
      {!compact && (
        <div className="space-y-2.5 pt-1">
          {[92, 76, 54].map((widthPct, idx) => (
            <motion.div
              key={idx}
              style={{ width: `${widthPct}%` }}
              className="h-2.5 rounded-full bg-gradient-to-r from-slate-200/70 via-indigo-200/80 to-slate-200/70 bg-[length:220%_100%] animate-shimmer"
              initial={{ opacity: 0, x: -8 }}
              animate={{ opacity: [0.55, 1, 0.55], x: 0 }}
              transition={{
                opacity: { duration: 1.8, repeat: Infinity, delay: idx * 0.2 },
                x: { duration: 0.35, delay: idx * 0.08 },
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Flowing top light ribbon while tokens are actively streaming in.
 */
export function StreamingShimmerEdge() {
  return (
    <div className="absolute inset-x-0 top-0 h-[3px] overflow-hidden rounded-t-2xl">
      <motion.div
        className="h-full w-1/2 bg-gradient-to-r from-transparent via-indigo-500 via-50% to-cyan-400"
        animate={{ x: ['-100%', '300%'] }}
        transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}
      />
    </div>
  );
}

/**
 * Subtle animated orbital dots shown next to live streaming text.
 */
export function LivePulseOrb() {
  return (
    <span className="inline-flex items-center gap-1 align-middle ml-1.5" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <motion.span
          key={i}
          className="w-1.5 h-1.5 rounded-full bg-gradient-to-tr from-indigo-500 to-cyan-400"
          animate={{ scale: [0.6, 1.25, 0.6], opacity: [0.4, 1, 0.4] }}
          transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.16, ease: 'easeInOut' }}
        />
      ))}
    </span>
  );
}

/**
 * Circular animated progress ring for files being processed.
 */
export function UploadRing({ progress }: { progress: number }) {
  const radius = 10;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(8, Math.min(100, progress));
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <div className="relative w-7 h-7 flex items-center justify-center shrink-0">
      <svg className="w-7 h-7 -rotate-90" viewBox="0 0 26 26">
        <circle
          cx="13"
          cy="13"
          r={radius}
          fill="none"
          stroke="#e2e8f0"
          strokeWidth="2.5"
        />
        <motion.circle
          cx="13"
          cy="13"
          r={radius}
          fill="none"
          stroke="#6366f1"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          animate={{ strokeDashoffset: offset }}
          transition={{ duration: 0.4, ease: 'easeOut' }}
        />
      </svg>
      <span className="absolute text-[8px] font-semibold text-indigo-700">{clamped}%</span>
    </div>
  );
}

/**
 * Slow drifting ambient aurora mesh for modern editorial depth.
 */
export function AmbientAurora({ variant = 'light' }: { variant?: 'light' | 'dark' }) {
  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none select-none">
      <motion.div
        className={
          variant === 'dark'
            ? 'absolute -top-24 -left-24 w-96 h-96 rounded-full bg-indigo-500/25 blur-3xl'
            : 'absolute -top-24 left-1/4 w-96 h-96 rounded-full bg-indigo-400/12 blur-3xl'
        }
        animate={{ x: [0, 40, -20, 0], y: [0, 30, -15, 0], scale: [1, 1.12, 0.96, 1] }}
        transition={{ duration: 16, repeat: Infinity, ease: 'easeInOut' }}
      />
      <motion.div
        className={
          variant === 'dark'
            ? 'absolute bottom-0 right-0 w-[28rem] h-[28rem] rounded-full bg-violet-500/20 blur-3xl'
            : 'absolute top-1/3 right-1/4 w-80 h-80 rounded-full bg-cyan-400/12 blur-3xl'
        }
        animate={{ x: [0, -35, 25, 0], y: [0, -25, 20, 0], scale: [1, 0.92, 1.1, 1] }}
        transition={{ duration: 19, repeat: Infinity, ease: 'easeInOut' }}
      />
    </div>
  );
}
