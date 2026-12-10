'use client';

import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { UserDTO } from '@virallens/shared';
import { api } from '@/lib/api';
import { AuthScreen } from '@/components/auth/AuthScreen';
import { Workspace } from '@/components/workspace/Workspace';
import { ThinkingAura } from '@/components/motion/LivingMotion';

export default function HomePage() {
  const [user, setUser] = useState<UserDTO | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    api
      .me()
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setChecking(false));
  }, []);

  if (checking) {
    return (
      <div className="h-screen flex items-center justify-center bg-[#F7F8FC]">
        <ThinkingAura compact />
      </div>
    );
  }

  return (
    <AnimatePresence mode="wait">
      {!user ? (
        <motion.div
          key="auth"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
          className="h-screen"
        >
          <AuthScreen onAuthenticated={setUser} />
        </motion.div>
      ) : (
        <motion.div
          key="workspace"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
          className="h-screen"
        >
          <Workspace user={user} onLogout={() => setUser(null)} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
