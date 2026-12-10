'use client';

import React from 'react';
import * as Tooltip from '@radix-ui/react-tooltip';
import { MotionConfig } from 'framer-motion';

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <Tooltip.Provider delayDuration={180}>{children}</Tooltip.Provider>
    </MotionConfig>
  );
}
