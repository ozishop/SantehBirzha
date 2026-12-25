import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  MessageSquare,
  Phone,
  RotateCcw,
  Send,
  Users,
  X,
} from 'lucide-react';
import {
  buildPoliteGeneralChatDebtInquiryMessage,
  formatRub,
  normalizePhoneDigits,
  type SupplierReceivablesBreakdown,
} from '../utils/exchangeLogic';

interface SupplierReceivablesModalProps {
  isOpen: boolean;
  onClose: () => void;
  breakdown: SupplierReceivablesBreakdown;
  generalThreadId: string | null;
  activeBanReason?: string | null;
  onSendGeneralMessage: (body: string) => Promise<{ ok: boolean; error?: string }>;
  onOpenGeneralChatWithDraft: (draftText: string) => void;
  onOpenGeneralChat: () => void;
}

const formatDebtDate = (iso?: string): string => {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  return new Date(ts).toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
};

export const SupplierReceivablesModal: React.FC<SupplierReceivablesModalProps> = ({
  isOpen,
  onClose,
  breakdown,
  generalThreadId,
  activeBanReason,
  onSendGeneralMessage,
  onOpenGeneralChatWithDraft,
  onOpenGeneralChat,
}) => {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [copiedPhoneId, setCopiedPhoneId] = useState<string | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [sentIds, setSentIds] = useState<Record<string, boolean>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!isOpen) return;
    setDrafts((prev) => {
      const next: Record<string, string> = {};
      for (const debtor of breakdown.debtors) {
        next[debtor.debtorId] =
          prev[debtor.debtorId] ??
          buildPoliteGeneralChatDebtInquiryMessage({
            debtorName: debtor.debtorName,
            amount: debtor.amount,
            orderNumbers: debtor.orderNumbers,
          });
      }
      return next;
    });
    setRowErrors({});
  }, [isOpen, breakdown.debtors]);

  if (!isOpen) return null;

  const handleCopyPhone = (debtorId: string, phone: string) => {
    if (!phone || typeof navigator === 'undefined' || !navigator.clipboard) return;
    navigator.clipboard
      .writeText(phone)
      .then(() => {
        setCopiedPhoneId(debtorId);
        setTimeout(() => {
          setCopiedPhoneId((curr) => (curr === debtorId ? null : curr));
        }, 2000);
      })
      .catch(() => {
        // clipboard unavailable
      });
  };

  const handleResetTemplate = (
    debtorId: string,
    debtorName: string,
    amount: number,
    orderNumbers: string[]
  ) => {
    const defaultText = buildPoliteGeneralChatDebtInquiryMessage({
      debtorName,
      amount,
      orderNumbers,
    });
    setDrafts((prev) => ({ ...prev, [debtorId]: defaultText }));
    setRowErrors((prev) => {
      const next = { ...prev };
      delete next[debtorId];
      return next;
    });
  };

  const handleSendToGeneralChat = async (debtorId: string) => {
    if (sendingId || activeBanReason || !generalThreadId) return;
    const text = (drafts[debtorId] || '').trim();
    if (!text) {
      setRowErrors((prev) => ({
        ...prev,
        [debtorId]: 'Введите текст сообщения перед отправкой в общий чат',
      }));
      return;
    }

    setSendingId(debtorId);
    setRowErrors((prev) => {
      const next = { ...prev };
      delete next[debtorId];
      return next;
    });

    try {
      const res = await onSendGeneralMessage(text);
      if (!res.ok) {
        setRowErrors((prev) => ({
          ...prev,
          [debtorId]: res.error || 'Не удалось отправить сообщение в общий чат',
        }));
        return;
      }
      setSentIds((prev) => ({ ...prev, [debtorId]: true }));
    } finally {
      setSendingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="supplier-receivables-title"
    >
      <div className="w-full sm:max-w-2xl max-h-[92vh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Дебиторка поставщика заказов</span>
            </div>
            <h3
              id="supplier-receivables-title"
              className="mt-0.5 text-lg font-extrabold text-slate-900 dark:text-slate-100"
            >
              Кто должен мне за переданные заказы
            </h3>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Позвоните исполнителю напрямую или вежливо уточните срок перевода в общем чате мастеров — так все участники видят дисциплину расчётов.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть окно должников"
            className="min-w-[44px] min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Summary Strip */}
        <div className="px-5 py-3 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
            <div>
              <span className="text-xs text-slate-500 dark:text-slate-400">Всего к получению: </span>
              <span className="text-base font-extrabold font-mono-num text-emerald-700 dark:text-emerald-400">
                {formatRub(breakdown.totalReceivable)}
              </span>
            </div>
            <div>
              <span className="text-xs text-slate-500 dark:text-slate-400">Должников в списке: </span>
              <span className="text-sm font-bold font-mono-num text-slate-900 dark:text-slate-100">
                {breakdown.debtors.length}
              </span>
            </div>
          </div>
          {breakdown.unattributedReceivable > 0 && (
            <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              Ещё {formatRub(breakdown.unattributedReceivable)} — начисления без привязки к текущему заказу
            </div>
          )}
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {activeBanReason && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-xs text-rose-800 dark:text-rose-200">
              Отправка сообщений в общий чат временно ограничена ({activeBanReason}), но вы можете позвонить исполнителю по номеру телефона ниже.
            </div>
          )}

          {breakdown.debtors.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 p-6 text-center space-y-2">
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Активных должников по заказам нет
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                Когда мастер-исполнитель закроет переданный вами заказ, его имя, телефон и сумма вознаграждения появятся здесь для быстрого контроля оплаты.
              </p>
            </div>
          ) : (
            breakdown.debtors.map((debtor) => {
              const telDigits = normalizePhoneDigits(debtor.debtorPhone);
              const draftValue = drafts[debtor.debtorId] ?? '';
              const isSending = sendingId === debtor.debtorId;
              const isSent = Boolean(sentIds[debtor.debtorId]);
              const rowErr = rowErrors[debtor.debtorId];
              const debtDateLabel = formatDebtDate(debtor.oldestDebtAt);

              return (
                <article
                  key={debtor.debtorId}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/40 p-4 space-y-3"
                >
                  {/* Debtor Identity & Amount */}
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <h4 className="text-base font-extrabold text-slate-900 dark:text-slate-100 truncate">
                        {debtor.debtorName}
                      </h4>
                      <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                        {debtor.debtorCity && <span>{debtor.debtorCity}</span>}
                        {debtor.orderNumbers.length > 0 && (
                          <span className="font-semibold text-slate-700 dark:text-slate-300 font-mono-num">
                            Заказы: {debtor.orderNumbers.join(', ')}
                          </span>
                        )}
                        {debtDateLabel && <span>с {debtDateLabel}</span>}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        Сумма долга
                      </div>
                      <div className="text-xl font-extrabold font-mono-num text-rose-600 dark:text-rose-400">
                        {formatRub(debtor.amount)}
                      </div>
                    </div>
                  </div>

                  {/* Executor Phone + Call & Copy Actions */}
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <Phone className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" aria-hidden="true" />
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          Телефон мастера-исполнителя
                        </div>
                        <div className="text-sm font-bold font-mono-num text-slate-900 dark:text-slate-100 truncate">
                          {debtor.debtorPhone || 'Телефон не указан'}
                        </div>
                      </div>
                    </div>

                    {debtor.debtorPhone && (
                      <div className="flex items-center gap-2">
                        {telDigits && (
                          <a
                            href={`tel:+${telDigits}`}
                            className="min-h-[44px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
                          >
                            <Phone className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Позвонить</span>
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCopyPhone(debtor.debtorId, debtor.debtorPhone)}
                          className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          {copiedPhoneId === debtor.debtorId ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                              <span>Скопировано</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Копировать</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>

                  {debtor.hasPendingReceipt && (
                    <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 px-3.5 py-2 text-xs font-medium text-amber-800 dark:text-amber-300">
                      Исполнитель уже прикрепил чек на {formatRub(debtor.pendingReceiptAmount)} — проверьте поступление в разделе подтверждения чеков.
                    </div>
                  )}

                  {/* Editable Polite Pre-fill Message for General Chat */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor={`debt-inquiry-${debtor.debtorId}`}
                        className="text-xs font-bold text-slate-700 dark:text-slate-300"
                      >
                        Вежливая предзапись для общего чата мастеров
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          handleResetTemplate(
                            debtor.debtorId,
                            debtor.debtorName,
                            debtor.amount,
                            debtor.orderNumbers
                          )
                        }
                        className="min-h-[32px] px-2 rounded-lg text-[11px] font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" aria-hidden="true" />
                        <span>Сбросить шаблон</span>
                      </button>
                    </div>
                    <textarea
                      id={`debt-inquiry-${debtor.debtorId}`}
                      rows={4}
                      value={draftValue}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDrafts((prev) => ({ ...prev, [debtor.debtorId]: val }));
                        setSentIds((prev) => {
                          if (!prev[debtor.debtorId]) return prev;
                          const next = { ...prev };
                          delete next[debtor.debtorId];
                          return next;
                        });
                      }}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                    />
                  </div>

                  {rowErr && (
                    <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                      {rowErr}
                    </p>
                  )}

                  {isSent && (
                    <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-emerald-800 dark:text-emerald-300 inline-flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>Сообщение отправлено в общий чат мастеров</span>
                      </div>
                      <button
                        type="button"
                        onClick={onOpenGeneralChat}
                        className="min-h-[36px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                      >
                        Перейти в общий чат
                      </button>
                    </div>
                  )}

                  {/* Chat Actions */}
                  <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={isSending || Boolean(activeBanReason) || !generalThreadId}
                      onClick={() => handleSendToGeneralChat(debtor.debtorId)}
                      className="flex-1 min-h-[44px] px-4 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <Send className="w-4 h-4" aria-hidden="true" />
                      <span>{isSending ? 'Отправка...' : 'Отправить в общий чат'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenGeneralChatWithDraft(draftValue)}
                      className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <MessageSquare className="w-4 h-4" aria-hidden="true" />
                      <span>Открыть в общем чате</span>
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
