/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { TopBar } from './components/TopBar';
import { ClientPortal } from './components/ClientPortal';
import { MasterPortal } from './components/MasterPortal';
import { AdminPortal } from './components/AdminPortal';
import { OfflineIndicator } from './components/OfflineIndicator';

const WorkspaceShell: React.FC = () => {
  const { role } = useApp();

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors">
      <TopBar />
      <main>
        {role === 'client' && <ClientPortal />}
        {role === 'master' && <MasterPortal />}
        {role === 'admin' && <AdminPortal />}
      </main>
      <OfflineIndicator />
    </div>
  );
};

export default function App() {
  return (
    <AppProvider>
      <WorkspaceShell />
    </AppProvider>
  );
}
