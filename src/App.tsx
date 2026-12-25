/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Bell, MessageSquare, X } from 'lucide-react';
import { AppProvider, useApp } from './context/AppContext';
import { ChatProvider, useChat } from './context/ChatContext';
import { TopBar } from './components/TopBar';
import { ClientPortal } from './components/ClientPortal';
import { MasterPortal } from './components/MasterPortal';
import { AdminPortal } from './components/AdminPortal';
import { AdminAuthModal } from './components/AdminAuthModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { RoleOnboardingScreen } from './components/RoleOnboardingScreen';
import { PrivacyPolicyModal } from './components/PrivacyPolicyModal';
import { CookieConsentBanner } from './components/CookieConsentBanner';
import { LEGAL_OPERATOR_INFO } from './utils/exchangeLogic';

const ChatIncomingToast: React.FC<{
  canShowChatToast: boolean;
  canShowOrderToast: boolean;
}> = ({ canShowChatToast, canShowOrderToast }) => {
  const { incomingAlert, dismissIncomingAlert, requestOpenThread } = useChat();
  const { incomingOrderAlert, dismissIncomingOrderAlert, requestOpenOrder } = useApp();

  const visibleChatAlert = canShowChatToast ? incomingAlert : null;
  const visibleOrderAlert = canShowOrderToast ? incomingOrderAlert : null;

  if (!visibleChatAlert && !visibleOrderAlert) return null;

  return (
    <div className="fixed top-16 right-3 sm:right-5 z-40 w-[calc(100vw-1.5rem)] max-w-sm space-y-2.5">
      {visibleOrderAlert && (
        <div
          role="status"
          aria-live="polite"
          data-testid="order-incoming-toast"
          className="rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-emerald-200 dark:border-emerald-800 shadow-lg p-3.5 flex items-start gap-3"
        >
          <div className="w-9 h-9 rounded-xl bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
            <Bell className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="text-xs font-extrabold text-slate-900 dark:text-slate-100 truncate">
              {visibleOrderAlert.title}
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 break-words">
              {visibleOrderAlert.body}
            </p>
            <div className="pt-1 flex items-center gap-2">
              {visibleOrderAlert.orderId && (
                <button
                  type="button"
                  onClick={() => {
                    requestOpenOrder(visibleOrderAlert.orderId!);
                    dismissIncomingOrderAlert();
                  }}
                  className="min-h-[32px] px-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                >
                  Открыть заказ
                </button>
              )}
              <button
                type="button"
                onClick={dismissIncomingOrderAlert}
                className="min-h-[32px] px-2 rounded-lg text-xs font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
              >
                Скрыть
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={dismissIncomingOrderAlert}
            aria-label="Закрыть уведомление о заказе"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {visibleChatAlert && (
        <div
          role="status"
          aria-live="polite"
          data-testid="chat-incoming-toast"
          className="rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-sky-200 dark:border-sky-800 shadow-lg p-3.5 flex items-start gap-3"
        >
          <div className="w-9 h-9 rounded-xl bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0">
            {visibleChatAlert.kind === 'notice' ? (
              <Bell className="w-4 h-4" aria-hidden="true" />
            ) : (
              <MessageSquare className="w-4 h-4" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="text-xs font-extrabold text-slate-900 dark:text-slate-100 truncate">
              {visibleChatAlert.title}
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 break-words">
              {visibleChatAlert.body}
            </p>
            <div className="pt-1 flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  requestOpenThread(visibleChatAlert.threadId || '__open_chat__');
                  dismissIncomingAlert();
                }}
                className="min-h-[32px] px-2.5 rounded-lg bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-bold cursor-pointer"
              >
                Открыть
              </button>
              <button
                type="button"
                onClick={dismissIncomingAlert}
                className="min-h-[32px] px-2 rounded-lg text-xs font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
              >
                Скрыть
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={dismissIncomingAlert}
            aria-label="Закрыть уведомление чата"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
};

const WorkspaceShell: React.FC = () => {
  const {
    role,
    needsRoleSelection,
    isAdminAuthenticated,
    isMasterAuthenticated,
    isClientAuthenticated,
    activeMaster,
    privacyModalOpen,
    privacyModalTab,
    openPrivacyModal,
    closePrivacyModal,
    setPrivacyModalTab,
    cookieNoticeAccepted,
    acceptCookieNotice,
    withdrawLocalPrivacyConsent,
    bootstrapError,
    retryBootstrap,
    masters,
    admins,
  } = useApp();
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);

  useEffect(() => {
    const handleQuotaExceeded = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuotaExceeded);
  }, []);

  const hasMobileBottomNav =
    !needsRoleSelection &&
    role === 'master' &&
    isMasterAuthenticated &&
    Boolean(activeMaster);

  const canShowChatToast =
    !needsRoleSelection &&
    ((role === 'master' && isMasterAuthenticated && Boolean(activeMaster)) ||
      (role === 'admin' && isAdminAuthenticated));

  const canShowOrderToast =
    !needsRoleSelection &&
    (canShowChatToast || (role === 'client' && isClientAuthenticated));

  return (
    <>
      {needsRoleSelection ? (
        <>
          <RoleOnboardingScreen />
          <OfflineIndicator />
        </>
      ) : (
        <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors">
          {gmpQuotaExceeded && (
            <div
              role="alert"
              className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm"
            >
              <span>
                Google Maps Platform quota reached. If you are the app owner, visit{' '}
                <a
                  href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline font-semibold text-amber-950 hover:text-amber-800"
                >
                  maps developer site
                </a>{' '}
                for instructions to update your account.
              </span>
            </div>
          )}
          <TopBar />
          <ChatIncomingToast
            canShowChatToast={canShowChatToast}
            canShowOrderToast={canShowOrderToast}
          />
          <main className="flex-1">
            {bootstrapError && masters.length === 0 && admins.length === 0 ? (
              <div
                role="alert"
                data-testid="bootstrap-error-banner"
                className="max-w-lg mx-auto my-12 p-6 rounded-2xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 shadow-sm text-center space-y-3"
              >
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Временный сбой связи с базой данных
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Реальные аккаунты не подменяются демо-данными ({bootstrapError}). Нажмите кнопку ниже, чтобы повторить подключение к Cloud SQL.
                </p>
                <button
                  type="button"
                  onClick={() => void retryBootstrap()}
                  className="min-h-[44px] px-5 rounded-xl bg-sky-700 hover:bg-sky-800 text-white text-sm font-bold cursor-pointer"
                >
                  Повторить подключение
                </button>
              </div>
            ) : (
              <>
                {bootstrapError && (
                  <div
                    role="alert"
                    data-testid="bootstrap-error-banner"
                    className="max-w-6xl mx-auto mt-3 px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-100"
                  >
                    <span>
                      Ошибка обновления данных Cloud SQL ({bootstrapError}). Показаны ранее загруженные аккаунты.
                    </span>
                    <button
                      type="button"
                      onClick={() => void retryBootstrap()}
                      className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-semibold cursor-pointer"
                    >
                      Повторить
                    </button>
                  </div>
                )}
                {role === 'client' && <ClientPortal />}
                {role === 'master' && <MasterPortal />}
                {role === 'admin' && (isAdminAuthenticated ? <AdminPortal /> : <AdminAuthModal />)}
              </>
            )}
          </main>
          <OfflineIndicator />
        </div>
      )}

      <CookieConsentBanner
        visible={!cookieNoticeAccepted}
        hasMobileBottomNav={hasMobileBottomNav}
        onAccept={acceptCookieNotice}
        onOpenPolicy={openPrivacyModal}
      />

      <PrivacyPolicyModal
        isOpen={privacyModalOpen}
        activeTab={privacyModalTab}
        onChangeTab={setPrivacyModalTab}
        onClose={closePrivacyModal}
        onWithdrawLocalConsent={withdrawLocalPrivacyConsent}
      />
    </>
  );
};

export default function App() {
  return (
    <AppProvider>
      <ChatProvider>
        <WorkspaceShell />
      </ChatProvider>
    </AppProvider>
  );
}
