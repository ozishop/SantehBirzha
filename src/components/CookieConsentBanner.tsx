import React from 'react';
import { Cookie } from 'lucide-react';
import type { PrivacyModalTab } from './PrivacyPolicyModal';

interface CookieConsentBannerProps {
  visible: boolean;
  hasMobileBottomNav: boolean;
  onAccept: () => void;
  onOpenPolicy: (tab: PrivacyModalTab) => void;
}

export const CookieConsentBanner: React.FC<CookieConsentBannerProps> = ({
  visible,
  hasMobileBottomNav,
  onAccept,
  onOpenPolicy,
}) => {
  if (!visible) return null;

  return (
    <aside
      aria-label="Уведомление об использовании cookie и локального хранилища"
      data-testid="cookie-consent-banner"
      className={`fixed left-3 right-3 md:left-auto md:right-4 md:max-w-lg z-40 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200 dark:border-slate-700 shadow-lg px-3.5 py-2.5 sm:px-4 sm:py-3 ${
        hasMobileBottomNav ? 'bottom-[72px] md:bottom-4' : 'bottom-3 sm:bottom-4'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <Cookie
            className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <p className="text-[11px] sm:text-xs text-slate-700 dark:text-slate-300 leading-snug">
            Мы используем cookie и локальное хранилище (localStorage) для входа, сохранения города и работы офлайн по 152-ФЗ.
          </p>
        </div>
        <div className="flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onOpenPolicy('cookies')}
            className="min-h-[38px] px-2.5 rounded-xl text-[11px] font-semibold text-sky-700 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/40 whitespace-nowrap cursor-pointer"
          >
            Подробнее
          </button>
          <button
            type="button"
            onClick={onAccept}
            className="min-h-[38px] px-3.5 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-[11px] font-bold whitespace-nowrap cursor-pointer"
          >
            Принять
          </button>
        </div>
      </div>
    </aside>
  );
};
