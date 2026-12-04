import React from 'react';
import { Moon, Sun, Wrench } from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { UserRole } from '../types/domain';
import { PWAInstallButton } from './PWAInstallButton';

const ROLES: { id: UserRole; label: string }[] = [
  { id: 'client', label: 'Клиент' },
  { id: 'master', label: 'Мастер' },
  { id: 'admin', label: 'Админ' },
];

export const TopBar: React.FC = () => {
  const { role, setRole, theme, toggleTheme } = useApp();

  return (
    <header className="sticky top-0 z-40 h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800">
      <div className="max-w-6xl mx-auto h-full px-2.5 sm:px-6 flex items-center justify-between gap-1.5 sm:gap-6">
        {/* Zone 1: Brand wordmark */}
        <button
          type="button"
          onClick={() => setRole('master')}
          className="flex items-center gap-1.5 sm:gap-2 text-sm sm:text-lg font-extrabold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-sky-700 dark:bg-sky-600 text-white flex items-center justify-center shrink-0">
            <Wrench className="w-3.5 h-3.5 sm:w-4 sm:h-4" aria-hidden="true" />
          </span>
          <span>СантехБиржа</span>
        </button>

        {/* Zone 2: Quick Role Switcher for testing */}
        <nav
          aria-label="Переключатель ролей"
          className="flex items-center gap-0.5 sm:gap-1 p-0.5 sm:p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 shrink-0"
        >
          {ROLES.map((item) => {
            const active = role === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setRole(item.id)}
                aria-pressed={active}
                className={`min-h-[34px] px-2 sm:px-3.5 py-1 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-white dark:bg-slate-900 text-sky-800 dark:text-sky-300 shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Primary utility actions (PWA Install + Theme Toggle) */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <PWAInstallButton />
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'}
            title={theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'}
            className="min-h-[38px] min-w-[38px] sm:min-h-[44px] sm:min-w-[44px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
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
