import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Receipt,
  RotateCcw,
  RotateCw,
  Wrench,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { PaymentReceiptSubmission } from '../types/domain';
import { formatRub } from '../utils/exchangeLogic';
import {
  formatZoomPercent,
  nextReceiptRotation,
  RECEIPT_ZOOM_MAX,
  RECEIPT_ZOOM_MIN,
  RECEIPT_ZOOM_STEP,
  stepReceiptZoom,
  toggleReceiptZoom,
} from '../utils/receiptPreview';

interface ReceiptPreviewModalProps {
  receipt: PaymentReceiptSubmission;
  senderName: string;
  creditorName?: string;
  onClose: () => void;
  onApprove?: () => void | Promise<void>;
  approveLabel?: string;
  approving?: boolean;
}

export const ReceiptPreviewModal: React.FC<ReceiptPreviewModalProps> = ({
  receipt,
  senderName,
  creditorName,
  onClose,
  onApprove,
  approveLabel,
  approving = false,
}) => {
  const [zoom, setZoom] = useState(RECEIPT_ZOOM_MIN);
  const [rotation, setRotation] = useState(0);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setZoom(RECEIPT_ZOOM_MIN);
    setRotation(0);
    setImgFailed(false);
  }, [receipt.id, receipt.receiptUrl]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setZoom((prev) => stepReceiptZoom(prev, RECEIPT_ZOOM_STEP));
      } else if (e.key === '-') {
        e.preventDefault();
        setZoom((prev) => stepReceiptZoom(prev, -RECEIPT_ZOOM_STEP));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const isP2p = receipt.targetType === 'p2p_master';
  const isRotatedSideways = rotation === 90 || rotation === 270;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-preview-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-5"
    >
      <div className="w-full max-w-3xl max-h-[92vh] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 sm:px-5 sm:py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Receipt className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
              <h2
                id="receipt-preview-title"
                className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-slate-100"
              >
                Чек оплаты — {senderName}
              </h2>
              <span className="font-extrabold font-mono-num text-sm sm:text-base text-emerald-700 dark:text-emerald-400">
                {formatRub(receipt.amount)}
              </span>
              <span
                className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                  isP2p
                    ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                    : 'bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300'
                }`}
              >
                {isP2p
                  ? `P2P мастеру: ${creditorName || receipt.creditorMasterId || 'коллеге'}`
                  : 'Комиссия площадки'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-600 dark:text-slate-300">
              {(receipt.bankName || receipt.recipientPhone) && (
                <span className="font-semibold font-mono-num">
                  СБП: {[receipt.bankName, receipt.recipientPhone].filter(Boolean).join(' · ')}
                </span>
              )}
              <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                {new Date(receipt.createdAt).toLocaleString('ru-RU')}
              </span>
            </div>
            {receipt.comment && (
              <p className="text-xs text-slate-600 dark:text-slate-400 break-words">
                {receipt.comment}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть окно просмотра чека"
            className="min-h-[40px] min-w-[40px] shrink-0 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Zoom & Rotation Toolbar */}
        <div className="px-4 py-2 bg-slate-100 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setZoom((prev) => stepReceiptZoom(prev, -RECEIPT_ZOOM_STEP))}
              disabled={zoom <= RECEIPT_ZOOM_MIN}
              aria-label="Уменьшить чек"
              className="min-h-[40px] min-w-[40px] px-2.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold inline-flex items-center justify-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              <ZoomOut className="w-4 h-4" aria-hidden="true" />
              <span className="hidden sm:inline">Уменьшить</span>
            </button>

            <span
              data-testid="receipt-zoom-level"
              className="min-w-[54px] text-center font-mono-num text-xs font-extrabold text-slate-800 dark:text-slate-100"
            >
              {formatZoomPercent(zoom)}
            </span>

            <button
              type="button"
              onClick={() => setZoom((prev) => stepReceiptZoom(prev, RECEIPT_ZOOM_STEP))}
              disabled={zoom >= RECEIPT_ZOOM_MAX}
              aria-label="Увеличить чек"
              className="min-h-[40px] min-w-[40px] px-2.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold inline-flex items-center justify-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              <ZoomIn className="w-4 h-4" aria-hidden="true" />
              <span className="hidden sm:inline">Увеличить</span>
            </button>

            <button
              type="button"
              onClick={() => setRotation((prev) => nextReceiptRotation(prev))}
              aria-label="Повернуть чек на 90 градусов"
              className="min-h-[40px] min-w-[40px] px-2.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
            >
              <RotateCw className="w-4 h-4" aria-hidden="true" />
              <span className="hidden sm:inline">Повернуть</span>
            </button>

            {(zoom > RECEIPT_ZOOM_MIN || rotation !== 0) && (
              <button
                type="button"
                onClick={() => {
                  setZoom(RECEIPT_ZOOM_MIN);
                  setRotation(0);
                }}
                aria-label="Сбросить масштаб чека"
                className="min-h-[40px] px-2.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
                <span>Сбросить</span>
              </button>
            )}
          </div>

          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Нажмите на изображение для быстрого увеличения ×2
          </span>
        </div>

        {/* Image Viewport */}
        <div className="flex-1 min-h-[260px] sm:min-h-[380px] bg-slate-900 overflow-auto p-3 sm:p-4 flex">
          {!receipt.receiptUrl || imgFailed ? (
            <div className="m-auto flex flex-col items-center justify-center text-slate-400 py-12">
              <Wrench className="w-10 h-10 mb-2" aria-hidden="true" />
              <span className="text-sm font-semibold">Изображение чека не найдено</span>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setZoom((prev) => toggleReceiptZoom(prev))}
              aria-label={
                zoom > RECEIPT_ZOOM_MIN
                  ? 'Вернуть исходный масштаб чека'
                  : 'Увеличить изображение чека в 2 раза'
              }
              className={`m-auto shrink-0 inline-flex items-center justify-center rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500 ${
                zoom > RECEIPT_ZOOM_MIN ? 'cursor-zoom-out' : 'cursor-zoom-in max-w-full'
              } ${
                zoom >= 3
                  ? 'w-[300%]'
                  : zoom >= 2.5
                    ? 'w-[250%]'
                    : zoom >= 2
                      ? 'w-[200%]'
                      : zoom >= 1.5
                        ? 'w-[150%]'
                        : ''
              }`}
            >
              <img
                src={receipt.receiptUrl}
                alt={`Увеличенный чек оплаты от ${senderName}`}
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className={`object-contain rounded-lg shadow-2xl bg-slate-800 transition-transform duration-150 ${
                  zoom > RECEIPT_ZOOM_MIN
                    ? 'w-full h-auto'
                    : isRotatedSideways
                      ? 'max-w-full max-h-[50vh]'
                      : 'max-w-full max-h-[60vh]'
                } ${
                  rotation === 90
                    ? 'rotate-90'
                    : rotation === 180
                      ? 'rotate-180'
                      : rotation === 270
                        ? '-rotate-90'
                        : ''
                }`}
              />
            </button>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 sm:px-5 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            Закрыть
          </button>

          {onApprove && (
            <button
              type="button"
              disabled={approving}
              onClick={() => void onApprove()}
              className="w-full sm:w-auto min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                {approving
                  ? 'Подтверждаем...'
                  : approveLabel ||
                    (isP2p ? 'Подтвердить P2P-чек' : 'Подтвердить оплату и разблокировать')}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
