import React from 'react';
import { LogOut, Moon, ShieldCheck, Sun, Wrench } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { PWAInstallButton } from './PWAInstallButton';

export const TopBar: React.FC = () => {
  const {
    role,
    setRole,
    theme,
    toggleTheme,
    hasAdminAccess,
    isClientAuthenticated,
    isMasterAuthenticated,
    logoutAppUser,
  } = useApp();

  const canShowAdminBtn =
    hasAdminAccess &&
    role !== 'admin' &&
    ((role === 'master' && isMasterAuthenticated) ||
      (role === 'client' && isClientAuthenticated));

  return (
    <header className="sticky top-0 z-40 h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800">
      <div className="max-w-6xl mx-auto h-full px-3 sm:px-6 flex items-center justify-between gap-3 sm:gap-6">
        {/* Zone 1: Brand wordmark */}
        <div className="flex items-center gap-2 text-sm sm:text-lg font-extrabold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
          <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-sky-700 dark:bg-sky-600 text-white flex items-center justify-center shrink-0">
            <Wrench className="w-3.5 h-3.5 sm:w-4 sm:h-4" aria-hidden="true" />
          </span>
          <span>СантехБиржа</span>
        </div>

        {/* Zone 2: Utility actions (Admin access if permitted, PWA Install, Exit portal, Theme Toggle) */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {canShowAdminBtn && (
            <button
              type="button"
              onClick={() => setRole('admin')}
              className="min-h-[38px] sm:min-h-[42px] px-2.5 sm:px-3.5 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/60 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Админ</span>
            </button>
          )}
          <PWAInstallButton />
          {role !== 'admin' && (
            <button
              type="button"
              onClick={logoutAppUser}
              aria-label="Выйти на экран выбора роли"
              className="min-h-[38px] sm:min-h-[42px] px-2.5 sm:px-3.5 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-white dark:bg-slate-800 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Выйти</span>
            </button>
          )}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'}
            title={theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'}
            className="min-h-[38px] min-w-[38px] sm:min-h-[42px] sm:min-w-[42px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Moon className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
};

