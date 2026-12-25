import React from 'react';
import { AlertTriangle, ArrowLeft, CheckCircle2, KeyRound, LogIn, Mail, Phone, RefreshCw, UserPlus, Wrench, X } from 'lucide-react';
import { CitySelect } from './CitySelect';
import { GoogleAuthButton } from './GoogleAuthButton';
import type { PrivacyModalTab } from './PrivacyPolicyModal';

export interface MasterGoogleCompletionState {
  email: string;
  fullName: string;
  phone: string;
  city: string;
  inviteCode: string;
  consentAccepted: boolean;
  error: string;
  source?: 'google' | 'email';
}

interface MasterAuthCardProps {
  mode: 'login' | 'register';
  onChangeMode: (mode: 'login' | 'register') => void;
  loginChannel?: 'email_link' | 'phone';
  onChangeLoginChannel?: (channel: 'email_link' | 'phone') => void;
  loginEmail?: string;
  onChangeLoginEmail?: (value: string) => void;
  onSubmitEmailLogin?: (e: React.FormEvent) => void;
  loginIdentifier: string;
  onChangeLoginIdentifier: (value: string) => void;
  loginError: string;
  loginBusy: boolean;
  onSubmitLogin: (e: React.FormEvent) => void;
  regName: string;
  onChangeRegName: (value: string) => void;
  regPhone: string;
  onChangeRegPhone: (value: string) => void;
  regEmail: string;
  onChangeRegEmail: (value: string) => void;
  regCity: string;
  onChangeRegCity: (value: string) => void;
  regInvite: string;
  onChangeRegInvite: (value: string) => void;
  inviterPreview?: { fullName: string; inviteCode: string; city?: string } | null;
  regConsentAccepted: boolean;
  onChangeRegConsentAccepted: (accepted: boolean) => void;
  regError: string;
  onSubmitRegister: (e: React.FormEvent) => void;
  pendingEmailAddress?: string | null;
  pendingEmailMasked?: string | null;
  pendingConfirmEmail?: string;
  onChangePendingConfirmEmail?: (value: string) => void;
  pendingEmailCodeInput?: string;
  onChangePendingEmailCodeInput?: (value: string) => void;
  pendingEmailBusy?: boolean;
  pendingEmailError?: string;
  pendingEmailNotice?: string;
  onVerifyPendingEmail?: (e: React.FormEvent) => void;
  onResendPendingEmail?: () => void;
  onCancelPendingEmail?: () => void;
  incomingEmailLink?: {
    hasErrorOnly: boolean;
    error?: string;
    maskedEmail?: string;
    emailValue: string;
    onChangeEmailValue: (val: string) => void;
    onSubmit: (e: React.FormEvent) => void;
    onReset: () => void;
    busy?: boolean;
  } | null;
  emailAutoBusy?: boolean;
  googleBusy?: boolean;
  onStartGoogleAuth?: () => void;
  googleCompletion?: MasterGoogleCompletionState | null;
  onChangeGoogleCompletion?: (patch: Partial<MasterGoogleCompletionState>) => void;
  onCancelGoogleCompletion?: () => void;
  onSubmitGoogleCompletion?: (e: React.FormEvent) => void;
  onOpenPrivacy: (tab?: PrivacyModalTab) => void;
  onClose?: () => void;
  onBackToRoleSelect?: () => void;
}

export const MasterAuthCard: React.FC<MasterAuthCardProps> = ({
  mode,
  onChangeMode,
  loginChannel = 'email_link',
  onChangeLoginChannel,
  loginEmail = '',
  onChangeLoginEmail,
  onSubmitEmailLogin,
  loginIdentifier,
  onChangeLoginIdentifier,
  loginError,
  loginBusy,
  onSubmitLogin,
  regName,
  onChangeRegName,
  regPhone,
  onChangeRegPhone,
  regEmail,
  onChangeRegEmail,
  regCity,
  onChangeRegCity,
  regInvite,
  onChangeRegInvite,
  inviterPreview = null,
  regConsentAccepted,
  onChangeRegConsentAccepted,
  regError,
  onSubmitRegister,
  pendingEmailAddress,
  pendingEmailMasked,
  pendingConfirmEmail = '',
  onChangePendingConfirmEmail,
  pendingEmailCodeInput = '',
  onChangePendingEmailCodeInput,
  pendingEmailBusy = false,
  pendingEmailError = '',
  pendingEmailNotice = '',
  onVerifyPendingEmail,
  onResendPendingEmail,
  onCancelPendingEmail,
  incomingEmailLink,
  emailAutoBusy = false,
  googleBusy = false,
  onStartGoogleAuth,
  googleCompletion,
  onChangeGoogleCompletion,
  onCancelGoogleCompletion,
  onSubmitGoogleCompletion,
  onOpenPrivacy,
  onClose,
  onBackToRoleSelect,
}) => {
  const hasPendingEmail = Boolean(pendingEmailAddress || pendingEmailMasked);
  const pendingDisplayEmail = pendingEmailAddress || pendingEmailMasked || '';

  const headerTitle = emailAutoBusy
    ? 'Проверка ссылки из письма...'
    : incomingEmailLink
    ? 'Вход по ссылке из письма'
    : hasPendingEmail
    ? 'Подтвердите Email'
    : googleCompletion
    ? googleCompletion.source === 'email'
      ? 'Завершение регистрации'
      : 'Завершение входа через Google'
    : mode === 'login'
    ? 'Вход для мастера'
    : 'Регистрация мастера';

  return (
    <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl max-h-[92vh] overflow-y-auto">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <span className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
            <Wrench className="w-4 h-4" aria-hidden="true" />
          </span>
          <h2
            id="register-master-title"
            className="text-lg font-extrabold text-slate-900 dark:text-slate-100"
          >
            {headerTitle}
          </h2>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть окно входа и регистрации"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        )}
      </div>

      {emailAutoBusy ? (
        <div className="mt-5 py-6 text-center space-y-2">
          <div className="w-8 h-8 mx-auto rounded-full border-2 border-sky-600 border-t-transparent animate-spin" />
          <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
            Проверяем код подтверждения Firebase...
          </p>
        </div>
      ) : incomingEmailLink ? (
        <div className="mt-4 space-y-4">
          {incomingEmailLink.hasErrorOnly ? (
            <>
              <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200">
                {incomingEmailLink.error || 'Ссылка для входа недействительна или устарела.'}
              </div>
              <button
                type="button"
                onClick={incomingEmailLink.onReset}
                className="w-full min-h-[48px] rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white font-bold text-sm cursor-pointer"
              >
                Запросить новое письмо
              </button>
            </>
          ) : (
            <form onSubmit={incomingEmailLink.onSubmit} className="space-y-4">
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Вы открыли ссылку подтверждения из письма Firebase. Введите email
                {incomingEmailLink.maskedEmail ? ` (${incomingEmailLink.maskedEmail})` : ''}, на который было отправлено письмо, чтобы завершить вход.
              </p>
              <div>
                <label
                  htmlFor="master-incoming-email"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Ваш Email
                </label>
                <input
                  id="master-incoming-email"
                  type="email"
                  autoFocus
                  value={incomingEmailLink.emailValue}
                  onChange={(e) => incomingEmailLink.onChangeEmailValue(e.target.value)}
                  placeholder={incomingEmailLink.maskedEmail || 'master@example.com'}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              {incomingEmailLink.error && (
                <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {incomingEmailLink.error}
                </p>
              )}
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={incomingEmailLink.busy}
                  className="flex-1 min-h-[46px] rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white font-bold text-sm cursor-pointer disabled:opacity-60"
                >
                  {incomingEmailLink.busy ? 'Проверка...' : 'Завершить вход'}
                </button>
                <button
                  type="button"
                  onClick={incomingEmailLink.onReset}
                  className="min-h-[46px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Отмена
                </button>
              </div>
            </form>
          )}
        </div>
      ) : hasPendingEmail && onVerifyPendingEmail && onChangePendingEmailCodeInput ? (
        <div className="mt-4 space-y-4">
          <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 flex items-center justify-between gap-2">
            <div className="min-w-0 flex items-center gap-2 text-xs text-sky-900 dark:text-sky-200">
              <Mail className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" aria-hidden="true" />
              <div className="truncate">
                <div className="font-bold">Пароль-ссылка отправлена (Firebase)</div>
                <div className="truncate text-[11px] text-sky-800/85 dark:text-sky-300/85">
                  {pendingDisplayEmail}
                </div>
              </div>
            </div>
            {onCancelPendingEmail && (
              <button
                type="button"
                onClick={onCancelPendingEmail}
                className="min-h-[34px] px-2.5 rounded-lg text-xs font-semibold text-sky-800 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/40 shrink-0 cursor-pointer"
              >
                Изменить
              </button>
            )}
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Откройте письмо на <span className="font-semibold text-slate-800 dark:text-slate-200">{pendingDisplayEmail}</span> и нажмите на ссылку входа — либо вставьте ссылку / код (<span className="font-mono-num">oobCode</span>) из письма ниже:
          </p>

          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/80 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Письма с подтверждением иногда попадают в папку <strong>«Спам»</strong> или «Промоакции» — обязательно проверьте её, если письма нет во «Входящих».
            </span>
          </div>

          <form onSubmit={onVerifyPendingEmail} className="space-y-4">
            {!pendingEmailAddress && onChangePendingConfirmEmail && (
              <div>
                <label
                  htmlFor="master-pending-confirm-email"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Подтвердите ваш Email {pendingEmailMasked ? `(${pendingEmailMasked})` : ''}
                </label>
                <input
                  id="master-pending-confirm-email"
                  type="email"
                  autoFocus
                  value={pendingConfirmEmail}
                  onChange={(e) => onChangePendingConfirmEmail(e.target.value)}
                  placeholder={pendingEmailMasked || 'master@example.com'}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="master-email-code-input"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Ссылка или код подтверждения (oobCode)
              </label>
              <input
                id="master-email-code-input"
                type="text"
                autoFocus={Boolean(pendingEmailAddress)}
                value={pendingEmailCodeInput}
                onChange={(e) => onChangePendingEmailCodeInput(e.target.value)}
                placeholder="Вставьте ссылку из письма или код..."
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            {pendingEmailNotice && (
              <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                {pendingEmailNotice}
              </p>
            )}

            {pendingEmailError && (
              <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                {pendingEmailError}
              </p>
            )}

            <button
              type="submit"
              disabled={pendingEmailBusy}
              className="w-full min-h-[48px] rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <KeyRound className="w-4 h-4" aria-hidden="true" />
              <span>{pendingEmailBusy ? 'Проверка...' : 'Подтвердить и войти'}</span>
            </button>

            {onResendPendingEmail && (
              <button
                type="button"
                disabled={pendingEmailBusy}
                onClick={onResendPendingEmail}
                className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Отправить письмо повторно</span>
              </button>
            )}
          </form>
        </div>
      ) : googleCompletion && onChangeGoogleCompletion && onSubmitGoogleCompletion ? (
        <div className="mt-4 space-y-4">
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 flex items-center justify-between gap-2">
            <div className="min-w-0 flex items-center gap-2 text-xs text-emerald-900 dark:text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              <div className="truncate">
                <div className="font-bold">
                  {googleCompletion.source === 'email'
                    ? 'Email подтверждён'
                    : 'Google-аккаунт подтверждён'}
                </div>
                <div className="truncate text-[11px] text-emerald-800/80 dark:text-emerald-300/80">
                  {googleCompletion.email}
                </div>
              </div>
            </div>
            {onCancelGoogleCompletion && (
              <button
                type="button"
                onClick={onCancelGoogleCompletion}
                className="min-h-[34px] px-2.5 rounded-lg text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 shrink-0 cursor-pointer"
              >
                Сменить
              </button>
            )}
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-400">
            Укажите рабочий телефон и город — это нужно один раз для приёма заявок и связи с заказчиками.
          </p>

          <form onSubmit={onSubmitGoogleCompletion} className="space-y-4">
            <div>
              <label
                htmlFor="google-master-name"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                ФИО мастера
              </label>
              <input
                id="google-master-name"
                type="text"
                value={googleCompletion.fullName}
                onChange={(e) => onChangeGoogleCompletion({ fullName: e.target.value, error: '' })}
                placeholder="Павел Кузнецов"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="google-master-phone"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Телефон
              </label>
              <input
                id="google-master-phone"
                type="tel"
                autoFocus
                value={googleCompletion.phone}
                onChange={(e) => onChangeGoogleCompletion({ phone: e.target.value, error: '' })}
                placeholder="+7 (999) 123-45-67"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 tabular-nums"
              />
            </div>

            <CitySelect
              id="google-master-city"
              label="Город работы"
              value={googleCompletion.city}
              onChange={(city) => onChangeGoogleCompletion({ city, error: '' })}
              placeholder="Например: Нижний Новгород"
              helperText="По этому городу вам будут приходить заказы"
            />

            <div>
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor="google-master-invite"
                  className="text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Инвайт-код (необязательно)
                </label>
                <button
                  type="button"
                  onClick={() => onChangeGoogleCompletion({ inviteCode: 'UCHIN-77' })}
                  className="text-[11px] font-semibold text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
                >
                  Подставить UCHIN-77
                </button>
              </div>
              <input
                id="google-master-invite"
                type="text"
                value={googleCompletion.inviteCode}
                onChange={(e) => onChangeGoogleCompletion({ inviteCode: e.target.value, error: '' })}
                placeholder="Например, UCHIN-77"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono-num uppercase text-slate-900 dark:text-slate-100"
              />
            </div>

            <label className="min-h-[44px] flex items-start gap-2.5 py-1 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
              <input
                id="google-master-consent"
                type="checkbox"
                checked={googleCompletion.consentAccepted}
                onChange={(e) =>
                  onChangeGoogleCompletion({
                    consentAccepted: e.target.checked,
                    error: e.target.checked ? '' : googleCompletion.error,
                  })
                }
                className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-sky-700 focus:ring-sky-600 shrink-0 cursor-pointer"
              />
              <span className="leading-relaxed">
                Даю{' '}
                <button
                  type="button"
                  onClick={() => onOpenPrivacy('consent')}
                  className="font-semibold text-sky-700 dark:text-sky-400 underline cursor-pointer"
                >
                  согласие на обработку ПДн (152-ФЗ)
                </button>{' '}
                и показ моих имени, телефона и рейтинга заказчикам по принятым заказам.{' '}
                <button
                  type="button"
                  onClick={() => onOpenPrivacy('policy')}
                  className="font-semibold text-sky-700 dark:text-sky-400 underline cursor-pointer"
                >
                  Политика
                </button>
              </span>
            </label>

            {googleCompletion.error && (
              <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                {googleCompletion.error}
              </p>
            )}

            <button
              type="submit"
              disabled={googleBusy}
              className="w-full min-h-[48px] rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white font-bold text-sm cursor-pointer disabled:opacity-60"
            >
              {googleBusy ? 'Сохранение...' : 'Завершить вход и открыть биржу'}
            </button>
          </form>
        </div>
      ) : (
        <>
          <div
            role="tablist"
            aria-label="Режим авторизации мастера"
            className="mt-4 grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              onClick={() => onChangeMode('login')}
              className={`min-h-[40px] px-3 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                mode === 'login'
                  ? 'bg-white dark:bg-slate-900 text-sky-800 dark:text-sky-300 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Вход</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              onClick={() => onChangeMode('register')}
              className={`min-h-[40px] px-3 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                mode === 'register'
                  ? 'bg-white dark:bg-slate-900 text-sky-800 dark:text-sky-300 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Регистрация</span>
            </button>
          </div>

          {onStartGoogleAuth && (
            <div className="mt-4 space-y-3">
              <GoogleAuthButton
                label={mode === 'login' ? 'Войти через Google' : 'Регистрация через Google'}
                busy={googleBusy}
                onClick={onStartGoogleAuth}
              />
              <div className="relative flex items-center justify-center">
                <span className="h-px w-full bg-slate-200 dark:bg-slate-800" aria-hidden="true" />
                <span className="px-2.5 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-400 dark:text-slate-500 whitespace-nowrap">
                  или по email / телефону
                </span>
                <span className="h-px w-full bg-slate-200 dark:bg-slate-800" aria-hidden="true" />
              </div>
            </div>
          )}

          {mode === 'login' ? (
            <div className="mt-3">
              {onChangeLoginChannel && (
                <div
                  role="tablist"
                  aria-label="Способ входа мастера"
                  className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100/80 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={loginChannel === 'email_link'}
                    onClick={() => onChangeLoginChannel('email_link')}
                    className={`min-h-[38px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      loginChannel === 'email_link'
                        ? 'bg-white dark:bg-slate-900 text-sky-800 dark:text-sky-300 shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Mail className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>По email</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={loginChannel === 'phone'}
                    onClick={() => onChangeLoginChannel('phone')}
                    className={`min-h-[38px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      loginChannel === 'phone'
                        ? 'bg-white dark:bg-slate-900 text-sky-800 dark:text-sky-300 shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Phone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>По телефону</span>
                  </button>
                </div>
              )}

              {loginChannel === 'email_link' && onSubmitEmailLogin && onChangeLoginEmail ? (
                <form onSubmit={onSubmitEmailLogin} className="mt-3.5 space-y-4">
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Введите email — встроенная почта Firebase отправит одноразовую ссылку-код для входа без пароля.
                  </p>
                  <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/80 flex items-start gap-2 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      После отправки письма обязательно проверьте папку <strong>«Спам»</strong> в почте — письма с подтверждением иногда попадают туда.
                    </span>
                  </div>
                  <div>
                    <label
                      htmlFor="login-email-firebase"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Электронная почта (Email)
                    </label>
                    <input
                      id="login-email-firebase"
                      type="email"
                      value={loginEmail}
                      onChange={(e) => onChangeLoginEmail(e.target.value)}
                      placeholder="master@example.com"
                      autoFocus
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  {loginError && (
                    <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                      {loginError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={loginBusy || googleBusy || pendingEmailBusy}
                    className="w-full min-h-[48px] rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    <Mail className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {loginBusy || pendingEmailBusy
                        ? 'Отправка письма...'
                        : 'Отправить код на email'}
                    </span>
                  </button>

                  <div className="text-center pt-1 space-y-2">
                    <button
                      type="button"
                      onClick={() => onChangeMode('register')}
                      className="text-xs font-semibold text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
                    >
                      Нет аккаунта? Зарегистрироваться
                    </button>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Входя в профиль, вы подтверждаете ознакомление с{' '}
                      <button
                        type="button"
                        onClick={() => onOpenPrivacy('policy')}
                        className="font-semibold text-sky-700 dark:text-sky-400 underline cursor-pointer"
                      >
                        Политикой ПДн (152-ФЗ)
                      </button>
                      .
                    </p>
                  </div>
                </form>
              ) : (
                <div className="mt-3.5">
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Введите номер телефона, указанный при регистрации — одноразовый пароль-ссылка для входа будет отправлен на вашу зарегистрированную электронную почту.
                  </p>
                  <div className="mt-2.5 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/80 flex items-start gap-2 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      После отправки письма проверьте папку <strong>«Спам»</strong> в почте — письма с подтверждением иногда улетают туда.
                    </span>
                  </div>

                  <form onSubmit={onSubmitLogin} className="mt-4 space-y-4">
                    <div>
                      <label
                        htmlFor="login-identifier"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Номер телефона
                      </label>
                      <input
                        id="login-identifier"
                        type="tel"
                        value={loginIdentifier}
                        onChange={(e) => onChangeLoginIdentifier(e.target.value)}
                        placeholder="+7 (916) 111-22-33"
                        autoFocus
                        className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 tabular-nums"
                      />
                    </div>

                    {loginError && (
                      <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                        {loginError}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={loginBusy || googleBusy || pendingEmailBusy}
                      className="w-full min-h-[48px] rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                    >
                      <Mail className="w-4 h-4" aria-hidden="true" />
                      <span>{loginBusy ? 'Отправка на email...' : 'Отправить пароль на email'}</span>
                    </button>

                    <div className="text-center pt-1 space-y-2">
                      <button
                        type="button"
                        onClick={() => onChangeMode('register')}
                        className="text-xs font-semibold text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
                      >
                        Нет аккаунта? Зарегистрироваться
                      </button>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Входя в профиль, вы подтверждаете ознакомление с{' '}
                        <button
                          type="button"
                          onClick={() => onOpenPrivacy('policy')}
                          className="font-semibold text-sky-700 dark:text-sky-400 underline cursor-pointer"
                        >
                          Политикой ПДн (152-ФЗ)
                        </button>
                        .
                      </p>
                    </div>
                  </form>
                </div>
              )}
            </div>
          ) : (
            <div className="mt-3">
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Доступна свободная регистрация или вход по инвайт-коду действующего мастера (+10 к рейтингу обоим и пометка «Проверенный по приглашению»).
              </p>
              <div className="mt-2.5 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/80 flex items-start gap-2 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  После отправки кода на email проверьте не только «Входящие», но и папку <strong>«Спам»</strong> — письма с подтверждением иногда попадают туда.
                </span>
              </div>

              <form onSubmit={onSubmitRegister} className="mt-4 space-y-4">
                <div>
                  <label
                    htmlFor="reg-master-name"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    ФИО мастера
                  </label>
                  <input
                    id="reg-master-name"
                    type="text"
                    value={regName}
                    onChange={(e) => onChangeRegName(e.target.value)}
                    placeholder="Павел Кузнецов"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label
                    htmlFor="reg-master-phone"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Телефон
                  </label>
                  <input
                    id="reg-master-phone"
                    type="tel"
                    value={regPhone}
                    onChange={(e) => onChangeRegPhone(e.target.value)}
                    placeholder="+7 (999) 123-45-67"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 tabular-nums"
                  />
                </div>

                <div>
                  <label
                    htmlFor="reg-master-email"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Email
                  </label>
                  <input
                    id="reg-master-email"
                    type="email"
                    value={regEmail}
                    onChange={(e) => onChangeRegEmail(e.target.value)}
                    placeholder="master@example.com"
                    required
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>

                <CitySelect
                  id="reg-master-city"
                  label="Город работы"
                  value={regCity}
                  onChange={onChangeRegCity}
                  placeholder="Например: Нижний Новгород"
                  helperText="По этому городу вам будут приходить заказы"
                />

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="reg-master-invite"
                      className="text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      Инвайт-код (необязательно)
                    </label>
                    <button
                      type="button"
                      onClick={() => onChangeRegInvite('UCHIN-77')}
                      className="text-[11px] font-semibold text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
                    >
                      Подставить UCHIN-77
                    </button>
                  </div>
                  <input
                    id="reg-master-invite"
                    type="text"
                    value={regInvite}
                    onChange={(e) => onChangeRegInvite(e.target.value)}
                    placeholder="Например, UCHIN-77"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono-num uppercase text-slate-900 dark:text-slate-100"
                  />
                  {inviterPreview && (
                    <div
                      data-testid="master-inviter-preview"
                      className="mt-1.5 px-3 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        Приглашение от мастера: {inviterPreview.fullName}
                        {inviterPreview.city ? ` (г. ${inviterPreview.city})` : ''} · +10 к рейтингу
                      </span>
                    </div>
                  )}
                </div>

                <label className="min-h-[44px] flex items-start gap-2.5 py-1 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    id="reg-master-consent"
                    type="checkbox"
                    checked={regConsentAccepted}
                    onChange={(e) => onChangeRegConsentAccepted(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-sky-700 focus:ring-sky-600 shrink-0 cursor-pointer"
                  />
                  <span className="leading-relaxed">
                    Даю{' '}
                    <button
                      type="button"
                      onClick={() => onOpenPrivacy('consent')}
                      className="font-semibold text-sky-700 dark:text-sky-400 underline cursor-pointer"
                    >
                      согласие на обработку ПДн (152-ФЗ)
                    </button>{' '}
                    и показ моих имени, телефона и рейтинга заказчикам по принятым заказам.{' '}
                    <button
                      type="button"
                      onClick={() => onOpenPrivacy('policy')}
                      className="font-semibold text-sky-700 dark:text-sky-400 underline cursor-pointer"
                    >
                      Политика
                    </button>
                  </span>
                </label>

                {regError && (
                  <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                    {regError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={googleBusy || pendingEmailBusy}
                  className="w-full min-h-[48px] rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <Mail className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {pendingEmailBusy
                      ? 'Отправка письма...'
                      : 'Отправить код на email и зарегистрироваться'}
                  </span>
                </button>
              </form>
            </div>
          )}
        </>
      )}

      {onBackToRoleSelect && (
        <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={onBackToRoleSelect}
            className="w-full min-h-[40px] rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Назад к выбору роли</span>
          </button>
        </div>
      )}
    </div>
  );
};

