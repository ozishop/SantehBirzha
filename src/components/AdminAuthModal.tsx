import React, { useState } from 'react';
import { ShieldCheck, Mail, ArrowRight, X } from 'lucide-react';
import { useApp } from '../context/AppContext';

export const AdminAuthModal: React.FC = () => {
  const { authenticateAdmin, setRole, openPrivacyModal } = useApp();
  const [emailInput, setEmailInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = emailInput.trim();
    if (!clean) {
      setErrorMsg('Введите адрес электронной почты администратора');
      return;
    }
    setErrorMsg(null);
    setBusy(true);
    try {
      const res = authenticateAdmin(clean);
      if (!res.ok) {
        setErrorMsg(res.error);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-auth-title"
      className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 sm:p-8 space-y-6 animate-in fade-in zoom-in-95 duration-200">
        <div className="flex items-center justify-between">
          <div className="w-12 h-12 rounded-2xl bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-400 flex items-center justify-center">
            <ShieldCheck className="w-6 h-6" aria-hidden="true" />
          </div>
          <button
            type="button"
            onClick={() => setRole('master')}
            aria-label="Закрыть"
            className="min-h-[44px] min-w-[44px] rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-500 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-2">
          <h1
            id="admin-auth-title"
            className="text-xl font-extrabold text-slate-900 dark:text-slate-100 tracking-tight"
          >
            Вход в панель администратора
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
            Для первого входа и доступа к управлению тарифами и правами введите электронную почту, назначенную администратору.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="admin-auth-email"
              className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Электронная почта администратора
            </label>
            <div className="relative">
              <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                <Mail className="w-4 h-4" aria-hidden="true" />
              </span>
              <input
                id="admin-auth-email"
                type="email"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="admin@example.com"
                required
                autoFocus
                className="w-full min-h-[46px] pl-10 pr-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 p-3 text-xs font-semibold text-rose-800 dark:text-rose-300"
            >
              {errorMsg}
            </div>
          )}

          <div className="pt-2 flex items-center gap-3">
            <button
              type="button"
              onClick={() => setRole('master')}
              className="flex-1 min-h-[46px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold text-xs sm:text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              На главную
            </button>
            <button
              type="submit"
              disabled={busy}
              className="flex-1 min-h-[46px] px-4 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-2 shadow-lg shadow-sky-700/20 transition-colors cursor-pointer disabled:opacity-60"
            >
              <span>{busy ? 'Проверка...' : 'Войти'}</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
          <p className="text-[11px] text-center text-slate-500 dark:text-slate-400">
            <button
              type="button"
              onClick={() => openPrivacyModal('policy')}
              className="font-semibold text-sky-700 dark:text-sky-400 underline cursor-pointer"
            >
              Политика обработки персональных данных (152-ФЗ)
            </button>
          </p>
        </form>
      </div>
    </div>
  );
};
