import React, { useState } from 'react';
import { MapPin } from 'lucide-react';
import {
  DEFAULT_CITY,
  POPULAR_CITIES,
  normalizeOptionalCity,
} from '../utils/exchangeLogic';

interface CitySelectProps {
  id: string;
  label?: string;
  value: string;
  onChange: (city: string) => void;
  size?: 'md' | 'lg';
  className?: string;
  helperText?: string;
  placeholder?: string;
}

const CUSTOM_OPTION = '__custom__';

export const CitySelect: React.FC<CitySelectProps> = ({
  id,
  label,
  value,
  onChange,
  size = 'md',
  className = '',
  helperText,
  placeholder,
}) => {
  const allowEmpty = Boolean(placeholder);
  const normalizedInput = normalizeOptionalCity(value);
  const effectiveValue = normalizedInput || (allowEmpty ? '' : DEFAULT_CITY);
  const isKnown = effectiveValue
    ? POPULAR_CITIES.some(
        (c) => c.toLowerCase().replace(/ё/g, 'е') === effectiveValue.toLowerCase().replace(/ё/g, 'е')
      )
    : false;
  const selectValue = effectiveValue
    ? isKnown
      ? POPULAR_CITIES.find(
          (c) => c.toLowerCase().replace(/ё/g, 'е') === effectiveValue.toLowerCase().replace(/ё/g, 'е')
        ) || effectiveValue
      : effectiveValue
    : '';

  const [isCustomOpen, setIsCustomOpen] = useState(false);
  const [customDraft, setCustomDraft] = useState('');

  const minHeightClass = size === 'lg' ? 'min-h-[48px]' : 'min-h-[44px]';

  const commitCustomCity = () => {
    const cleaned = normalizeOptionalCity(customDraft);
    if (cleaned) {
      onChange(cleaned);
    }
    setIsCustomOpen(false);
    setCustomDraft('');
  };

  return (
    <div className={className}>
      {label && (
        <label
          htmlFor={isCustomOpen ? `${id}-custom` : id}
          className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
        >
          {label}
        </label>
      )}

      {!isCustomOpen ? (
        <div className="relative">
          <MapPin
            className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <select
            id={id}
            value={selectValue}
            onChange={(e) => {
              const next = e.target.value;
              if (next === CUSTOM_OPTION) {
                setCustomDraft(isKnown ? '' : effectiveValue);
                setIsCustomOpen(true);
                return;
              }
              onChange(next);
            }}
            className={`w-full ${minHeightClass} pl-9 pr-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600 ${
              effectiveValue
                ? 'text-slate-900 dark:text-slate-100 font-medium'
                : 'text-slate-400 dark:text-slate-500 font-normal'
            }`}
          >
            {allowEmpty && (
              <option value="" disabled hidden className="text-slate-400 dark:text-slate-500">
                {placeholder}
              </option>
            )}
            {effectiveValue && !isKnown && (
              <option value={effectiveValue} className="text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-950 font-medium">
                г. {effectiveValue}
              </option>
            )}
            {POPULAR_CITIES.map((city) => (
              <option
                key={city}
                value={city}
                className="text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-950 font-medium"
              >
                г. {city}
              </option>
            ))}
            <option value={CUSTOM_OPTION} className="text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-950 font-medium">
              Другой город (ввести вручную)...
            </option>
          </select>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <input
            id={`${id}-custom`}
            type="text"
            autoFocus
            value={customDraft}
            onChange={(e) => setCustomDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitCustomCity();
              } else if (e.key === 'Escape') {
                setIsCustomOpen(false);
                setCustomDraft('');
              }
            }}
            placeholder="Введите название города"
            className={`flex-1 min-w-0 ${minHeightClass} px-3.5 rounded-xl border border-sky-500 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600`}
          />
          <button
            type="button"
            onClick={commitCustomCity}
            className={`${minHeightClass} px-3.5 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-bold shrink-0 cursor-pointer`}
          >
            Ок
          </button>
          <button
            type="button"
            onClick={() => {
              setIsCustomOpen(false);
              setCustomDraft('');
            }}
            className={`${minHeightClass} px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer`}
          >
            Список
          </button>
        </div>
      )}

      {helperText && (
        <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{helperText}</p>
      )}
    </div>
  );
};
