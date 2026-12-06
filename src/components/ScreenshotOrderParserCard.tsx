import React, { useEffect, useId, useRef, useState } from 'react';
import {
  CheckCircle2,
  ClipboardPaste,
  ImagePlus,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  PriceItem,
  ScreenshotParsedOrderResult,
  ScreenshotSourcePlatform,
} from '../types/domain';
import { formatRub, getScreenshotSourceLabel } from '../utils/exchangeLogic';

interface ScreenshotOrderParserCardProps {
  activePriceItems: PriceItem[];
  onApplyParsedOrder: (result: ScreenshotParsedOrderResult) => void;
}

type SourceHintOption = 'auto' | ScreenshotSourcePlatform;

const SOURCE_OPTIONS: Array<{ value: SourceHintOption; label: string }> = [
  { value: 'auto', label: 'Авто (любая система)' },
  { value: 'avito', label: 'Авито' },
  { value: 'profi', label: 'Профи.ру' },
  { value: 'yandex', label: 'Яндекс Услуги' },
  { value: 'messenger', label: 'WhatsApp / Telegram' },
  { value: 'other', label: 'CRM / Другая' },
];

async function prepareCompressedScreenshot(
  file: File
): Promise<{ dataUrl: string; mimeType: string; sizeKb: number }> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Не удалось прочитать файл изображения.'));
      }
    };
    reader.onerror = () => reject(new Error('Ошибка чтения файла.'));
    reader.readAsDataURL(file);
  });

  // Skip re-encoding small files unless needed, or normalize oversized camera screenshots via canvas
  if (file.size <= 900 * 1024 && (file.type === 'image/png' || file.type === 'image/jpeg' || file.type === 'image/webp')) {
    return {
      dataUrl: rawDataUrl,
      mimeType: file.type,
      sizeKb: Math.max(1, Math.round(file.size / 1024)),
    };
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1600;
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const targetW = Math.max(1, Math.round(img.width * scale));
      const targetH = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({
          dataUrl: rawDataUrl,
          mimeType: file.type || 'image/png',
          sizeKb: Math.max(1, Math.round(file.size / 1024)),
        });
        return;
      }
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const outputMime = 'image/jpeg';
      const compressed = canvas.toDataURL(outputMime, 0.86);
      const approxBytes = Math.floor((compressed.length * 3) / 4);
      resolve({
        dataUrl: compressed,
        mimeType: outputMime,
        sizeKb: Math.max(1, Math.round(approxBytes / 1024)),
      });
    };
    img.onerror = () => {
      resolve({
        dataUrl: rawDataUrl,
        mimeType: file.type || 'image/png',
        sizeKb: Math.max(1, Math.round(file.size / 1024)),
      });
    };
    img.src = rawDataUrl;
  });
}

export const ScreenshotOrderParserCard: React.FC<ScreenshotOrderParserCardProps> = ({
  activePriceItems,
  onApplyParsedOrder,
}) => {
  const fileInputId = useId();
  const noteInputId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [sourceHint, setSourceHint] = useState<SourceHintOption>('auto');
  const [extraNote, setExtraNote] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [imageMimeType, setImageMimeType] = useState<string>('image/png');
  const [fileName, setFileName] = useState<string>('');
  const [fileSizeKb, setFileSizeKb] = useState<number>(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [lastResult, setLastResult] = useState<ScreenshotParsedOrderResult | null>(null);

  const handleSelectedFile = async (file: File) => {
    setErrorText('');
    setLastResult(null);

    if (!file.type.startsWith('image/')) {
      setErrorText('Выберите изображение (скриншот PNG, JPG или WEBP).');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setErrorText('Размер файла превышает 20 МБ.');
      return;
    }

    try {
      const prepared = await prepareCompressedScreenshot(file);
      setPreviewUrl(prepared.dataUrl);
      setImageMimeType(prepared.mimeType);
      setFileName(file.name || 'screenshot.png');
      setFileSizeKb(prepared.sizeKb);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Не удалось обработать скриншот.');
    }
  };

  useEffect(() => {
    const handleWindowPaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const pastedFile = item.getAsFile();
          if (pastedFile) {
            event.preventDefault();
            void handleSelectedFile(pastedFile);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', handleWindowPaste);
    return () => window.removeEventListener('paste', handleWindowPaste);
  }, []);

  const handleClearScreenshot = () => {
    setPreviewUrl(null);
    setFileName('');
    setFileSizeKb(0);
    setErrorText('');
    setLastResult(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleAnalyzeScreenshot = async () => {
    if (!previewUrl) {
      setErrorText('Сначала загрузите или вставьте скриншот заказа.');
      return;
    }
    if (activePriceItems.length === 0) {
      setErrorText('Прайс-лист пуст. Обратитесь к администратору.');
      return;
    }

    setErrorText('');
    setIsAnalyzing(true);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 45000);
    try {
      const res = await fetch('/api/orders/parse-screenshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          imageBase64: previewUrl,
          mimeType: imageMimeType,
          sourceHint,
          extraNote: extraNote.trim(),
          priceList: activePriceItems.map((p) => ({
            id: p.id,
            title: p.title,
            category: p.category,
            basePrice: p.basePrice,
            active: p.active,
          })),
        }),
      });

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        setErrorText(
          'ИИ-распознавание скриншотов недоступно на статическом хостинге без Node-сервера (/api/orders/parse-screenshot).'
        );
        return;
      }

      const data = (await res.json()) as ScreenshotParsedOrderResult & { error?: string };
      if (!res.ok) {
        setErrorText(data.error || 'Не удалось распознать заказ по скриншоту.');
        return;
      }

      setLastResult(data);
      onApplyParsedOrder(data);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setErrorText('Превышено время ожидания ответа от ИИ (45 сек). Попробуйте ещё раз.');
      } else {
        setErrorText('Ошибка соединения с сервером ИИ-распознавания.');
      }
    } finally {
      window.clearTimeout(timeoutId);
      setIsAnalyzing(false);
    }
  };

  return (
    <section
      aria-label="Распознавание заказа по скриншоту"
      className="rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/25 border border-indigo-200 dark:border-indigo-800/80 p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Быстрое заполнение с ИИ</span>
          </div>
          <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-slate-100 mt-0.5">
            Загрузить скриншот заказа (Авито, Профи.ру и др.)
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
            Сделайте скриншот переписки или карточки заявки в любой системе — ИИ подберёт работы по прайсу, выделит адрес, телефон и подставит всё в форму ниже.
          </p>
        </div>
        <div className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 bg-white/80 dark:bg-slate-900/80 border border-indigo-200 dark:border-indigo-800 px-2.5 py-1.5 rounded-xl shrink-0 self-start">
          <ClipboardPaste className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Поддерживает Ctrl+V</span>
        </div>
      </div>

      {/* Platform Hint Selector */}
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Источник скриншота">
        {SOURCE_OPTIONS.map((opt) => {
          const active = sourceHint === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => setSourceHint(opt.value)}
              className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                active
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {/* Upload Dropzone / Preview */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          const dropped = e.dataTransfer.files?.[0];
          if (dropped) void handleSelectedFile(dropped);
        }}
        className={`rounded-xl border-2 border-dashed p-3.5 sm:p-4 transition-colors ${
          isDragging
            ? 'border-indigo-500 bg-indigo-100/70 dark:bg-indigo-900/40'
            : 'border-indigo-300/80 dark:border-indigo-700/70 bg-white/85 dark:bg-slate-900/75'
        }`}
      >
        <input
          ref={fileInputRef}
          id={fileInputId}
          type="file"
          accept="image/*"
          onChange={(e) => {
            const chosen = e.target.files?.[0];
            if (chosen) void handleSelectedFile(chosen);
          }}
          className="sr-only"
        />

        {!previewUrl ? (
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-3 text-left">
              <div className="w-11 h-11 rounded-xl bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 flex items-center justify-center shrink-0">
                <ImagePlus className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Перетащите скриншот сюда или вставьте из буфера обмена
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  PNG, JPG, WEBP — переписка Авито, Профи.ру, Яндекс Услуги, WhatsApp, Telegram
                </div>
              </div>
            </div>
            <label
              htmlFor={fileInputId}
              className="min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer w-full sm:w-auto"
            >
              <Upload className="w-4 h-4" aria-hidden="true" />
              <span>Выбрать скриншот</span>
            </label>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row gap-3.5 items-start sm:items-center">
            <div className="w-full sm:w-32 h-28 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 shrink-0">
              <img
                src={previewUrl}
                alt="Предпросмотр скриншота заказа"
                className="w-full h-full object-contain"
              />
            </div>
            <div className="flex-1 min-w-0 space-y-2 w-full">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                    {fileName}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num">
                    {fileSizeKb} КБ · готов к анализу
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <label
                    htmlFor={fileInputId}
                    className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center cursor-pointer"
                  >
                    Заменить
                  </label>
                  <button
                    type="button"
                    onClick={handleClearScreenshot}
                    aria-label="Удалить скриншот"
                    className="min-h-[36px] min-w-[36px] rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <label htmlFor={noteInputId} className="sr-only">
                  Дополнительная заметка к скриншоту
                </label>
                <input
                  id={noteInputId}
                  type="text"
                  value={extraNote}
                  onChange={(e) => setExtraNote(e.target.value)}
                  placeholder="Заметка для ИИ (напр.: «срочно сегодня»)"
                  className="flex-1 min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  disabled={isAnalyzing}
                  onClick={() => void handleAnalyzeScreenshot()}
                  className="min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer"
                >
                  {isAnalyzing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      <span>Распознаём скриншот...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" aria-hidden="true" />
                      <span>Распознать заказ ИИ</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {errorText && (
        <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
          {errorText}
        </p>
      )}

      {lastResult && (
        <div
          role="status"
          className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-950 dark:text-emerald-200 space-y-1"
        >
          <div className="flex flex-wrap items-center gap-2 font-bold">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
            <span>
              Распознано ({getScreenshotSourceLabel(lastResult.detected_source)}): сумма по прайсу{' '}
              <span className="font-mono-num">{formatRub(lastResult.calculated_price)}</span>
            </span>
          </div>
          <p className="text-emerald-800 dark:text-emerald-300">
            Данные подставлены в форму ниже — проверьте адрес, телефон и работы, затем нажмите «Разместить на бирже».
          </p>
          {lastResult.confidence_note && (
            <p className="text-[11px] font-medium text-amber-800 dark:text-amber-300">
              Примечание ИИ: {lastResult.confidence_note}
            </p>
          )}
        </div>
      )}
    </section>
  );
};
