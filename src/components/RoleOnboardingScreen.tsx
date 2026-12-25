import React from 'react';
import { ArrowRight, CheckCircle2, ShieldCheck, UserCheck, Wrench } from 'lucide-react';
import { useApp } from '../context/AppContext';

export const RoleOnboardingScreen: React.FC = () => {
  const { confirmInitialRole, openPrivacyModal } = useApp();

  return (
    <div
      data-testid="role-onboarding-screen"
      className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col justify-center px-4 pt-8 pb-24 sm:px-6"
    >
      <div className="w-full max-w-2xl mx-auto space-y-6">
        <div className="text-center space-y-3">
          <div className="inline-flex items-center gap-2.5 justify-center">
            <span className="w-10 h-10 rounded-xl bg-sky-700 dark:bg-sky-600 text-white flex items-center justify-center shrink-0">
              <Wrench className="w-5 h-5" aria-hidden="true" />
            </span>
            <span className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
              СантехБиржа
            </span>
          </div>

          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
            Кто вы? Выберите режим входа
          </h1>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 max-w-lg mx-auto">
            Мы запомним ваш выбор на этом устройстве, чтобы при следующем открытии сразу запускался нужный раздел.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <button
            type="button"
            onClick={() => confirmInitialRole('client')}
            className="group text-left rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-sky-600 dark:hover:border-sky-500 p-5 sm:p-6 shadow-sm transition-colors flex flex-col justify-between gap-5 min-h-[176px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600"
          >
            <div className="space-y-3">
              <div className="w-12 h-12 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-400 flex items-center justify-center">
                <UserCheck className="w-6 h-6" aria-hidden="true" />
              </div>
              <div className="space-y-1.5">
                <div className="text-lg font-extrabold text-slate-900 dark:text-slate-100">
                  Я заказчик
                </div>
                <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  Нужен сантехник — рассчитать работы по честному прайсу, вызвать мастера и отслеживать статус.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800 text-sm font-bold text-sky-700 dark:text-sky-400">
              <span>Перейти к вызову мастера</span>
              <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => confirmInitialRole('master')}
            className="group text-left rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-sky-600 dark:hover:border-sky-500 p-5 sm:p-6 shadow-sm transition-colors flex flex-col justify-between gap-5 min-h-[176px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600"
          >
            <div className="space-y-3">
              <div className="w-12 h-12 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 flex items-center justify-center">
                <Wrench className="w-6 h-6" aria-hidden="true" />
              </div>
              <div className="space-y-1.5">
                <div className="text-lg font-extrabold text-slate-900 dark:text-slate-100">
                  Я мастер
                </div>
                <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  Выполняю заказы — брать заявки из ленты и с карты города, сбрасывать лишние лиды коллегам.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800 text-sm font-bold text-slate-900 dark:text-slate-100">
              <span>Открыть биржу заказов</span>
              <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
            </div>
          </button>
        </div>

        <div className="space-y-2 text-center">
          <p className="flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
            <span>Чтобы сменить режим позже, нажмите «Выйти» в верхней панели приложения.</span>
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-slate-500 dark:text-slate-400">
            <button
              type="button"
              onClick={() => openPrivacyModal('policy')}
              className="inline-flex items-center gap-1.5 font-semibold text-sky-700 dark:text-sky-400 hover:underline min-h-[36px] cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Политика обработки ПДн (152-ФЗ)</span>
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => openPrivacyModal('cookies')}
              className="font-semibold text-slate-600 dark:text-slate-300 hover:underline min-h-[36px] cursor-pointer"
            >
              Cookies и локальные данные
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
