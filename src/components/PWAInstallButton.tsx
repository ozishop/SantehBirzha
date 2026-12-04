import React, { useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'banner';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'compact' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleAction = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    setShowGuide(true);
  };

  return (
    <>
      {variant === 'compact' ? (
        isInstallable || isIOS ? (
          <button
            type="button"
            onClick={handleAction}
            aria-label="Установить приложение на экран"
            className="inline-flex items-center gap-1.5 min-h-[38px] sm:min-h-[40px] px-2.5 sm:px-3 py-1.5 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden md:inline">Установить</span>
          </button>
        ) : null
      ) : (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-400 flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Приложение «СантехБиржа» на смартфон
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Быстрый запуск с экрана и офлайн-доступ к прайс-листу в подвалах без сети.
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleAction}
            className="min-h-[44px] px-4 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>Установить приложение на экран</span>
          </button>
        </div>
      )}

      {showGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-guide-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl">
            <div className="flex items-center justify-between gap-4">
              <h3
                id="pwa-install-guide-title"
                className="text-base font-extrabold text-slate-900 dark:text-slate-100"
              >
                Установить приложение на экран
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Закрыть инструкцию"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            {isIOS ? (
              <div className="mt-3 space-y-3 text-sm text-slate-600 dark:text-slate-300">
                <p className="font-medium text-slate-800 dark:text-slate-200">
                  Инструкция для iPhone / iPad (Safari):
                </p>
                <ol className="space-y-2 list-decimal list-inside">
                  <li className="flex items-center gap-1.5">
                    <span>1. Нажмите</span>
                    <Share className="w-4 h-4 text-sky-600 inline shrink-0" aria-hidden="true" />
                    <strong>«Поделиться»</strong>
                    <span>в нижней панели Safari.</span>
                  </li>
                  <li>2. Выберите пункт <strong>«На экран «Домой»»</strong>.</li>
                  <li>3. Подтвердите нажатием <strong>«Добавить»</strong>.</li>
                </ol>
              </div>
            ) : (
              <div className="mt-3 space-y-3 text-sm text-slate-600 dark:text-slate-300">
                <p className="font-medium text-slate-800 dark:text-slate-200">
                  Для Android / Chrome и iOS Safari:
                </p>
                <ul className="space-y-2 text-xs leading-relaxed">
                  <li>
                    <strong>Android / Chrome:</strong> откройте меню браузера (⋮) и нажмите <strong>«Установить приложение»</strong> или «Добавить на гл. экран».
                  </li>
                  <li>
                    <strong>iOS Safari:</strong> нажмите <strong>Поделиться</strong> → <strong>На экран «Домой»</strong>.
                  </li>
                </ul>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full min-h-[44px] rounded-xl bg-slate-900 dark:bg-sky-600 text-white text-sm font-semibold hover:bg-slate-800 dark:hover:bg-sky-500 transition-colors cursor-pointer"
            >
              Понятно
            </button>
          </div>
        </div>
      )}
    </>
  );
};
