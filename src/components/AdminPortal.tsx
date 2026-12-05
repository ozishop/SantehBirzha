import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Bell,
  CheckCheck,
  CheckCircle2,
  ClipboardList,
  Clock,
  Edit3,
  MessageCircle,
  Plus,
  Receipt,
  RotateCcw,
  Settings,
  ShieldCheck,
  Sliders,
  Trash2,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { Master, ServiceCategory } from '../types/domain';
import { evaluateMasterDebtBlocking, formatRub } from '../utils/exchangeLogic';
import { OrderPhoto } from './OrderPhoto';

type AdminTab = 'masters' | 'tariffs' | 'orders';
type MasterFilter = 'all' | 'debtors' | 'blocked' | 'review';

const CATEGORIES: ServiceCategory[] = [
  'Смесители и раковины',
  'Унитазы и инсталляции',
  'Засоры и канализация',
  'Счетчики и арматура',
  'Отопление и полотенцесушители',
  'Аварийный ремонт',
];

export const AdminPortal: React.FC = () => {
  const {
    masters,
    settings,
    updateSettings,
    priceList,
    addPriceItem,
    updatePriceItem,
    deletePriceItem,
    orders,
    transactions,
    paymentReceipts,
    approvePaymentReceipt,
    notifications,
    markNotificationsRead,
    toggleMasterBlock,
    clearMasterReviewFlag,
    clearMasterDebt,
    setMasterDebt,
    integrations,
    resetDemoData,
  } = useApp();

  const [tab, setTab] = useState<AdminTab>('masters');
  const [masterFilter, setMasterFilter] = useState<MasterFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Debt adjustment modal
  const [adjustingMaster, setAdjustingMaster] = useState<Master | null>(null);
  const [adjustDebtValue, setAdjustDebtValue] = useState('');
  const [adjustReason, setAdjustReason] = useState('');

  // New price item form
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState<ServiceCategory>('Смесители и раковины');
  const [newPrice, setNewPrice] = useState('2500');
  const [newUnit, setNewUnit] = useState('шт.');
  const [newMinutes, setNewMinutes] = useState('60');
  const [priceFormError, setPriceFormError] = useState('');

  const filteredMasters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return masters.filter((m) => {
      if (masterFilter === 'debtors' && m.debtBalance <= 0) return false;
      if (masterFilter === 'blocked' && !m.isBlocked) return false;
      if (masterFilter === 'review' && !m.needsAdminReview) return false;
      if (q && !m.fullName.toLowerCase().includes(q) && !m.phone.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [masters, masterFilter, searchQuery]);

  const pendingReceipts = useMemo(
    () => paymentReceipts.filter((r) => r.status === 'pending'),
    [paymentReceipts]
  );

  const adminNotifications = useMemo(
    () => notifications.filter((n) => n.targetRole === 'admin'),
    [notifications]
  );

  const unreadAdminNotifications = useMemo(
    () => adminNotifications.filter((n) => !n.isRead).length,
    [adminNotifications]
  );

  const reviewCount = useMemo(
    () => masters.filter((m) => m.needsAdminReview).length,
    [masters]
  );

  const totalDebt = useMemo(
    () => masters.reduce((sum, m) => sum + m.debtBalance, 0),
    [masters]
  );
  const debtorsCount = useMemo(
    () => masters.filter((m) => m.debtBalance > 0).length,
    [masters]
  );
  const blockedCount = useMemo(
    () => masters.filter((m) => m.isBlocked).length,
    [masters]
  );

  const openDebtModal = (m: Master) => {
    setAdjustingMaster(m);
    setAdjustDebtValue(String(m.debtBalance));
    setAdjustReason('');
  };

  const handleSaveDebtAdjustment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustingMaster) return;
    const parsed = Number(adjustDebtValue);
    if (!Number.isFinite(parsed) || parsed < 0) return;
    setMasterDebt(adjustingMaster.id, parsed, adjustReason);
    setAdjustingMaster(null);
  };

  const handleAddPriceItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) {
      setPriceFormError('Введите название работы');
      return;
    }
    const priceNum = Number(newPrice);
    const minNum = Number(newMinutes);
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      setPriceFormError('Укажите корректную цену больше 0');
      return;
    }
    setPriceFormError('');
    addPriceItem({
      title: newTitle.trim(),
      category: newCategory,
      basePrice: Math.round(priceNum),
      unit: newUnit.trim() || 'шт.',
      estimatedMinutes: Number.isFinite(minNum) && minNum > 0 ? Math.round(minNum) : 60,
      active: true,
    });
    setNewTitle('');
    setNewPrice('2500');
  };

  return (
    <section className="max-w-6xl mx-auto px-3 sm:px-6 py-6 pb-20 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-slate-100">
            Панель администратора
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Управление тарифами P2P, единым прайс-листом, долговыми балансами и блокировками мастеров.
          </p>
        </div>

        <button
          type="button"
          onClick={resetDemoData}
          className="min-h-[40px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 self-start sm:self-auto whitespace-nowrap cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Сбросить демо-данные</span>
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Всего мастеров</div>
          <div className="mt-1 text-2xl font-extrabold font-mono-num text-slate-900 dark:text-slate-100">
            {masters.length}
          </div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Мастера с долгом</div>
          <div className="mt-1 text-2xl font-extrabold font-mono-num text-amber-600 dark:text-amber-400">
            {debtorsCount}
          </div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Заблокировано на бирже</div>
          <div className="mt-1 text-2xl font-extrabold font-mono-num text-rose-600 dark:text-rose-400">
            {blockedCount}
          </div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Совокупный долг</div>
          <div className="mt-1 text-2xl font-extrabold font-mono-num text-slate-900 dark:text-slate-100">
            {formatRub(totalDebt)}
          </div>
        </div>
      </div>

      {/* Admin Sub-Navigation */}
      <div
        role="tablist"
        aria-label="Разделы администратора"
        className="flex items-center gap-1.5 p-1.5 rounded-2xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'masters'}
          onClick={() => setTab('masters')}
          className={`min-h-[42px] px-4 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer ${
            tab === 'masters'
              ? 'bg-white dark:bg-slate-800 text-sky-800 dark:text-sky-300 shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Users className="w-4 h-4" aria-hidden="true" />
          <span>
            Реестр мастеров и долги
            {pendingReceipts.length + unreadAdminNotifications + reviewCount > 0
              ? ` (${pendingReceipts.length + unreadAdminNotifications + reviewCount})`
              : ''}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={tab === 'tariffs'}
          onClick={() => setTab('tariffs')}
          className={`min-h-[42px] px-4 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer ${
            tab === 'tariffs'
              ? 'bg-white dark:bg-slate-800 text-sky-800 dark:text-sky-300 shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Sliders className="w-4 h-4" aria-hidden="true" />
          <span>Тарифы и прайс-лист</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={tab === 'orders'}
          onClick={() => setTab('orders')}
          className={`min-h-[42px] px-4 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer ${
            tab === 'orders'
              ? 'bg-white dark:bg-slate-800 text-sky-800 dark:text-sky-300 shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <ClipboardList className="w-4 h-4" aria-hidden="true" />
          <span>Все заказы и журнал</span>
        </button>
      </div>

      {/* TAB 1: MASTERS REGISTRY & DEBT CONTROL */}
      {tab === 'masters' && (
        <div className="space-y-4">
          {/* Pending Payment Receipts Queue */}
          {pendingReceipts.length > 0 && (
            <div className="rounded-2xl bg-amber-50/80 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-900/60 p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-amber-900 dark:text-amber-300">
                  <Receipt className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <h2 className="text-sm font-extrabold">
                    Чеки оплаты комиссии на проверке ({pendingReceipts.length})
                  </h2>
                </div>
              </div>

              <div className="space-y-3">
                {pendingReceipts.map((rcpt) => {
                  const sender = masters.find((m) => m.id === rcpt.masterId);
                  return (
                    <div
                      key={rcpt.id}
                      className="rounded-xl bg-white dark:bg-slate-900 border border-amber-200/80 dark:border-slate-800 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <OrderPhoto
                          src={rcpt.receiptUrl}
                          alt={`Чек оплаты от ${sender?.fullName ?? rcpt.masterId}`}
                          className="w-16 h-16 rounded-xl shrink-0 border border-slate-200 dark:border-slate-700"
                        />
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                            <span className="font-bold text-slate-900 dark:text-slate-100">
                              {sender?.fullName ?? rcpt.masterId}
                            </span>
                            <span className="font-extrabold font-mono-num text-emerald-700 dark:text-emerald-400">
                              {formatRub(rcpt.amount)}
                            </span>
                          </div>
                          {rcpt.comment && (
                            <p className="text-xs text-slate-600 dark:text-slate-300">
                              {rcpt.comment}
                            </p>
                          )}
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {new Date(rcpt.createdAt).toLocaleString('ru-RU')}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => approvePaymentReceipt(rcpt.id)}
                        className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>Подтвердить оплату и разблокировать</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Antifraud / Cancellation Alerts */}
          {adminNotifications.length > 0 && (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100">
                  <Bell className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
                  <h2 className="text-sm font-extrabold">
                    Уведомления и контроль отмен ({adminNotifications.length})
                  </h2>
                </div>
                {unreadAdminNotifications > 0 && (
                  <button
                    type="button"
                    onClick={markNotificationsRead}
                    className="min-h-[38px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Отметить прочитанными</span>
                  </button>
                )}
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {adminNotifications.slice(0, 6).map((n) => (
                  <div key={n.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                        <span>{n.title}</span>
                        {!n.isRead && (
                          <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                            · Новое
                          </span>
                        )}
                      </div>
                      <p className="text-slate-600 dark:text-slate-300">{n.message}</p>
                    </div>
                    <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                      {new Date(n.createdAt).toLocaleTimeString('ru-RU', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
              {(
                [
                  { id: 'all', label: 'Все мастера' },
                  { id: 'debtors', label: 'Только должники' },
                  { id: 'blocked', label: 'Заблокированные' },
                  { id: 'review', label: `На проверке${reviewCount > 0 ? ` (${reviewCount})` : ''}` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setMasterFilter(f.id)}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    masterFilter === f.id
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск по ФИО или телефону..."
              aria-label="Поиск мастера"
              className="w-full sm:w-64 min-h-[40px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          {filteredMasters.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Мастеров по выбранному фильтру не найдено.
            </div>
          ) : (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredMasters.map((m) => {
                  const debtStatus = evaluateMasterDebtBlocking(m, settings);
                  const tgBound = Boolean(m.telegramNotificationsEnabled && m.telegramChatId);
                  const avitoInteg = integrations.find((i) => i.masterId === m.id);
                  const avitoModeLabel =
                    avitoInteg?.mode === 'auto_busy'
                      ? 'Авто-сброс'
                      : avitoInteg?.mode === 'manual_phrase'
                      ? 'По кодовой фразе'
                      : 'Резерв TG';
                  return (
                    <div
                      key={m.id}
                      className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-base font-bold text-slate-900 dark:text-slate-100">
                            {m.fullName}
                          </span>
                          <span className="text-xs font-semibold text-amber-600 dark:text-amber-400 tabular-nums">
                            ★ {m.rating.toFixed(1)} ({m.ratingScore} б.)
                          </span>
                          {m.verifiedByInvite && (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                              Инвайт
                            </span>
                          )}
                          {m.isBlocked && (
                            <span className="text-xs font-bold text-rose-600 dark:text-rose-400">
                              · Доступ заблокирован
                            </span>
                          )}
                          {m.needsAdminReview && (
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-600 dark:text-rose-400">
                              <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                              На проверку админу ({m.unconfirmedCancellations} спорн. отмен)
                            </span>
                          )}
                        </div>

                        <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="tabular-nums">{m.phone}</span>
                          <span aria-hidden="true">·</span>
                          <span>Код: <strong className="font-mono-num">{m.inviteCode}</strong></span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {m.invitedByName
                              ? `Пригласил: ${m.invitedByName}`
                              : 'Свободная регистрация'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              tgBound
                                ? 'text-sky-700 dark:text-sky-400'
                                : 'text-slate-400 dark:text-slate-500'
                            }`}
                          >
                            <MessageCircle className="w-3 h-3" aria-hidden="true" />
                            {tgBound
                              ? `TG подключён${m.telegramUsername ? ` (@${m.telegramUsername.replace(/^@+/, '')})` : ''}`
                              : 'TG не привязан'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              avitoInteg?.isActive
                                ? 'text-indigo-700 dark:text-indigo-400'
                                : 'text-slate-400 dark:text-slate-500'
                            }`}
                          >
                            <Zap className="w-3 h-3" aria-hidden="true" />
                            {avitoInteg?.isActive
                              ? `Авито: Активно (${avitoModeLabel})`
                              : 'Авито не привязан'}
                          </span>
                        </div>

                        <div className="pt-0.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                          <span className="text-slate-600 dark:text-slate-300">
                            Заработано на передаче:{' '}
                            <strong className="font-mono-num text-emerald-700 dark:text-emerald-400">
                              {formatRub(m.earnedFromReferrals)}
                            </strong>
                          </span>
                          <span className="text-slate-600 dark:text-slate-300">
                            Учётный долг:{' '}
                            <strong
                              className={`font-mono-num ${
                                m.debtBalance > 0
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {formatRub(m.debtBalance)}
                            </strong>
                          </span>
                          {m.debtBalance > 0 && debtStatus.overdueHours !== undefined && (
                            <span className="inline-flex items-center gap-1 font-semibold text-rose-600 dark:text-rose-400 tabular-nums">
                              <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                              Просрочка {debtStatus.overdueHours} ч (лимит {settings.debtGraceHours} ч)
                            </span>
                          )}
                          {!m.needsAdminReview && m.unconfirmedCancellations > 0 && (
                            <span className="text-amber-700 dark:text-amber-400 font-semibold tabular-nums">
                              Спорных отмен: {m.unconfirmedCancellations} / 2
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Admin Controls */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {m.needsAdminReview && (
                          <button
                            type="button"
                            onClick={() => clearMasterReviewFlag(m.id)}
                            className="min-h-[40px] px-3 rounded-xl border border-amber-400 dark:border-amber-700 text-xs font-bold text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                          >
                            <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Снять отметку проверки</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => openDebtModal(m)}
                          className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Скорректировать долг</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => clearMasterDebt(m.id)}
                          disabled={m.debtBalance === 0 && !m.isBlocked}
                          className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap ${
                            m.debtBalance > 0 || m.isBlocked
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
                          }`}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Подтвердить оплату</span>
                        </button>

                        <button
                          type="button"
                          role="switch"
                          aria-checked={m.isBlocked}
                          onClick={() => toggleMasterBlock(m.id)}
                          className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                            m.isBlocked
                              ? 'bg-rose-600 text-white hover:bg-rose-700'
                              : 'border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                          }`}
                        >
                          <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {m.isBlocked ? 'Доступ заблокирован (Разбл.)' : 'Заблокировать доступ к бирже'}
                          </span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: GLOBAL SETTINGS & UNIFIED PRICE LIST */}
      {tab === 'tariffs' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Global Settings */}
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-5 h-fit">
            <div className="flex items-center gap-2">
              <Settings className="w-5 h-5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
              <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
                Тарифы и правила P2P
              </h2>
            </div>

            <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Вознаграждение мастеру за лид
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {settings.p2pRewardEnabled ? 'ВКЛ — начисляется за P2P' : 'ВЫКЛ — без выплаты'}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.p2pRewardEnabled}
                onClick={() => updateSettings({ p2pRewardEnabled: !settings.p2pRewardEnabled })}
                className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                  settings.p2pRewardEnabled
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-300 dark:bg-slate-700 text-slate-800 dark:text-slate-200'
                }`}
              >
                {settings.p2pRewardEnabled ? 'ВКЛ' : 'ВЫКЛ'}
              </button>
            </div>

            <div className="space-y-3.5">
              <div>
                <label
                  htmlFor="setting-p2p-percent"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Процент мастеру за переданный заказ (%)
                </label>
                <input
                  id="setting-p2p-percent"
                  type="number"
                  min={0}
                  max={50}
                  value={settings.p2pRewardPercent}
                  onChange={(e) =>
                    updateSettings({ p2pRewardPercent: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="setting-p2p-fixed"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Фиксированный бонус за переданный лид (₽)
                </label>
                <input
                  id="setting-p2p-fixed"
                  type="number"
                  min={0}
                  step={50}
                  value={settings.p2pFixedBonus}
                  onChange={(e) =>
                    updateSettings({ p2pFixedBonus: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="setting-platform-fee"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Комиссия площадки (%)
                </label>
                <input
                  id="setting-platform-fee"
                  type="number"
                  min={0}
                  max={30}
                  step={0.5}
                  value={settings.platformFeePercent}
                  onChange={(e) =>
                    updateSettings({
                      platformFeePercent: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="setting-max-debt"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Лимит долга до автоблокировки (₽)
                </label>
                <input
                  id="setting-max-debt"
                  type="number"
                  min={0}
                  step={500}
                  value={settings.maxDebtLimit}
                  onChange={(e) =>
                    updateSettings({
                      maxDebtLimit: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="setting-debt-grace"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Срок погашения комиссии (часов)
                </label>
                <input
                  id="setting-debt-grace"
                  type="number"
                  min={0}
                  step={6}
                  value={settings.debtGraceHours}
                  onChange={(e) =>
                    updateSettings({
                      debtGraceHours: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100"
                />
                <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Автоблокировка срабатывает при долге свыше {formatRub(settings.maxDebtLimit)} или просрочке более {settings.debtGraceHours} ч.
                </p>
              </div>
            </div>
          </div>

          {/* Unified Price List Editor */}
          <div className="lg:col-span-2 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-5">
            <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
              Единый базовый прайс-лист ({priceList.length} поз.)
            </h2>

            {/* Add New Position */}
            <form
              onSubmit={handleAddPriceItem}
              className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3"
            >
              <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
                Добавить новую работу в прайс
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Название работы (например, Установка фильтра)"
                  aria-label="Название новой работы"
                  className="min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                />
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as ServiceCategory)}
                  aria-label="Категория работы"
                  className="min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
                <input
                  type="number"
                  min={100}
                  step={100}
                  value={newPrice}
                  onChange={(e) => setNewPrice(e.target.value)}
                  aria-label="Базовая цена в рублях"
                  placeholder="Цена ₽"
                  className="min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-num text-slate-900 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={newUnit}
                  onChange={(e) => setNewUnit(e.target.value)}
                  aria-label="Единица измерения"
                  placeholder="шт."
                  className="min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                />
                <input
                  type="number"
                  min={15}
                  step={15}
                  value={newMinutes}
                  onChange={(e) => setNewMinutes(e.target.value)}
                  aria-label="Время в минутах"
                  placeholder="мин."
                  className="min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-num text-slate-900 dark:text-slate-100"
                />
                <button
                  type="submit"
                  className="col-span-3 sm:col-span-1 min-h-[42px] px-4 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>Добавить</span>
                </button>
              </div>
              {priceFormError && (
                <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {priceFormError}
                </p>
              )}
            </form>

            {/* Editable Price List */}
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {priceList.map((item) => (
                <div
                  key={item.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div
                      className={`text-sm font-semibold ${
                        item.active
                          ? 'text-slate-900 dark:text-slate-100'
                          : 'text-slate-400 line-through'
                      }`}
                    >
                      {item.title}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {item.category} · {item.unit} · ~{item.estimatedMinutes} мин
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      type="number"
                      min={100}
                      step={100}
                      aria-label={`Цена для ${item.title}`}
                      value={item.basePrice}
                      onChange={(e) =>
                        updatePriceItem(item.id, {
                          basePrice: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-28 min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-right text-sm font-bold font-mono-num text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => updatePriceItem(item.id, { active: !item.active })}
                      className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold cursor-pointer ${
                        item.active
                          ? 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                          : 'border-amber-400 text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {item.active ? 'Активна' : 'Скрыта'}
                    </button>
                    <button
                      type="button"
                      onClick={() => deletePriceItem(item.id)}
                      aria-label={`Удалить ${item.title}`}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: ALL ORDERS & TRANSACTIONS */}
      {tab === 'orders' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
              Все заказы площадки ({orders.length})
            </h2>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {orders.map((o) => {
                const sender = masters.find((m) => m.id === o.senderMasterId);
                const executor = masters.find((m) => m.id === o.assignedMasterId);
                return (
                  <div key={o.id} className="py-3 flex items-start justify-between gap-3 text-sm">
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5">
                        <span className="font-mono-num font-bold text-slate-800 dark:text-slate-200">
                          {o.number}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{o.source === 'master' ? `P2P (${sender?.fullName})` : 'Клиент'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold">
                          {o.status === 'searching'
                            ? 'На бирже'
                            : o.status === 'completed'
                            ? 'Выполнен'
                            : 'В работе'}
                        </span>
                        {o.leadChannel === 'avito' && (
                          <span className="inline-flex items-center gap-1 font-bold text-indigo-700 dark:text-indigo-400">
                            · <Zap className="w-3 h-3" aria-hidden="true" /> Авито-партнер
                          </span>
                        )}
                        {o.isRepeatOrder && (
                          <span className="font-bold text-amber-700 dark:text-amber-400">
                            · Повторная заявка
                          </span>
                        )}
                      </div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {o.items.map((i) => i.title).join(', ')}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2">
                        <span>
                          {executor ? `Исполнитель: ${executor.fullName}` : 'Исполнитель не назначен'}
                        </span>
                        {o.completionPin && (
                          <span className="font-mono-num">· PIN: {o.completionPin}</span>
                        )}
                        {o.afterPhotoUrl && (
                          <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                            · Фото «После» загружено
                          </span>
                        )}
                      </div>
                      {o.cancelReason && (
                        <div className="text-xs text-rose-600 dark:text-rose-400">
                          Причина прошлой отмены: {o.cancelReason}
                          {o.clientCancelConfirmation === 'disputed' ? ' (оспорено клиентом)' : ''}
                          {o.clientCancelConfirmation === 'confirmed' ? ' (подтверждено клиентом)' : ''}
                        </div>
                      )}
                    </div>
                    <span className="font-bold font-mono-num text-slate-900 dark:text-slate-100 shrink-0">
                      {formatRub(o.totalPrice)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
              Журнал финансовых операций ({transactions.length})
            </h2>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {transactions.map((tx) => {
                const master = masters.find((m) => m.id === tx.masterId);
                return (
                  <div key={tx.id} className="py-3 flex items-start justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        {master?.fullName ?? tx.masterId}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {tx.description}
                      </div>
                    </div>
                    <span className="font-bold font-mono-num text-slate-900 dark:text-slate-100 shrink-0">
                      {tx.type === 'invite_bonus' ? `+${tx.amount} б.` : formatRub(tx.amount)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Debt Adjustment Modal */}
      {adjustingMaster && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="adjust-debt-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl">
            <div className="flex items-center justify-between gap-4">
              <h2
                id="adjust-debt-title"
                className="text-base font-extrabold text-slate-900 dark:text-slate-100"
              >
                Корректировка долга
              </h2>
              <button
                type="button"
                onClick={() => setAdjustingMaster(null)}
                aria-label="Закрыть окно"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Мастер: <strong>{adjustingMaster.fullName}</strong>
            </p>

            <form onSubmit={handleSaveDebtAdjustment} className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="adjust-debt-amount"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Новая сумма долга (₽)
                </label>
                <input
                  id="adjust-debt-amount"
                  type="number"
                  min={0}
                  value={adjustDebtValue}
                  onChange={(e) => setAdjustDebtValue(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono-num text-base font-bold text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label
                  htmlFor="adjust-debt-reason"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Комментарий (необязательно)
                </label>
                <input
                  id="adjust-debt-reason"
                  type="text"
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  placeholder="Частичное погашение переводом"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              <button
                type="submit"
                className="w-full min-h-[46px] rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-sm font-bold cursor-pointer"
              >
                Сохранить сумму долга
              </button>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
