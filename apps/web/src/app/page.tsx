'use client';

import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { UserDTO } from '@virallens/shared';
import { api } from '@/lib/api';
import { AuthScreen } from '@/components/auth/AuthScreen';
import { Workspace } from '@/components/workspace/Workspace';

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
      <div className="h-screen flex items-center justify-center bg-slate-50 text-slate-500 gap-2 text-sm">
        <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
        <span>Loading private workspace...</span>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onAuthenticated={setUser} />;
  }

  return <Workspace user={user} onLogout={() => setUser(null)} />;
}
