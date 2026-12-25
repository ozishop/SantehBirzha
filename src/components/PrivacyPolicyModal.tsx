import React, { useState } from 'react';
import {
  CheckCircle2,
  Cookie,
  FileText,
  RotateCcw,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { LEGAL_OPERATOR_INFO } from '../utils/exchangeLogic';

export type PrivacyModalTab = 'policy' | 'consent' | 'p2p' | 'cookies';

interface PrivacyPolicyModalProps {
  isOpen: boolean;
  activeTab: PrivacyModalTab;
  onChangeTab: (tab: PrivacyModalTab) => void;
  onClose: () => void;
  onWithdrawLocalConsent: () => void;
}

export const PrivacyPolicyModal: React.FC<PrivacyPolicyModalProps> = ({
  isOpen,
  activeTab,
  onChangeTab,
  onClose,
  onWithdrawLocalConsent,
}) => {
  const [withdrawnFeedback, setWithdrawnFeedback] = useState(false);

  if (!isOpen) return null;

  const tabs: Array<{ id: PrivacyModalTab; label: string; icon: React.ReactNode }> = [
    { id: 'policy', label: 'Политика 152-ФЗ', icon: <FileText className="w-3.5 h-3.5" aria-hidden="true" /> },
    { id: 'consent', label: 'Согласие на ПДн', icon: <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" /> },
    { id: 'p2p', label: 'Передача лидов и ИИ', icon: <Users className="w-3.5 h-3.5" aria-hidden="true" /> },
    { id: 'cookies', label: 'Cookies и отзыв', icon: <Cookie className="w-3.5 h-3.5" aria-hidden="true" /> },
  ];

  const handleWithdraw = () => {
    onWithdrawLocalConsent();
    setWithdrawnFeedback(true);
    window.setTimeout(() => setWithdrawnFeedback(false), 4000);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="privacy-policy-modal-title"
      className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
    >
      <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-400 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2
                id="privacy-policy-modal-title"
                className="text-sm sm:text-lg font-extrabold text-slate-900 dark:text-slate-100 leading-snug"
              >
                Персональные данные и правовая информация (152-ФЗ)
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                {LEGAL_OPERATOR_INFO.lawTitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть правовую информацию"
            className="min-h-[44px] min-w-[44px] rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div
          role="tablist"
          aria-label="Разделы политики конфиденциальности"
          className="px-4 sm:px-6 py-2.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 shrink-0"
        >
          {tabs.map((t) => {
            const selected = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onChangeTab(t.id)}
                className={`min-h-[40px] px-2.5 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold inline-flex items-center justify-center sm:justify-start gap-1.5 transition-colors cursor-pointer ${
                  selected
                    ? 'bg-sky-700 text-white dark:bg-sky-600 shadow-sm'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {t.icon}
                <span className="truncate">{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-4 text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
          {activeTab === 'policy' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 space-y-1">
                <div className="font-bold text-slate-900 dark:text-slate-100">
                  1. Оператор персональных данных
                </div>
                <p>
                  Площадка <strong>«{LEGAL_OPERATOR_INFO.serviceName}»</strong> обрабатывает персональные данные пользователей в соответствии с требованиями закона: {LEGAL_OPERATOR_INFO.lawTitle}.
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Контакт для обращений субъектов ПДн и запросов на удаление/уточнение данных:{' '}
                  <a
                    href={`mailto:${LEGAL_OPERATOR_INFO.contactEmail}`}
                    className="font-semibold text-sky-700 dark:text-sky-400 underline"
                  >
                    {LEGAL_OPERATOR_INFO.contactEmail}
                  </a>
                  . Перед коммерческим запуском оператор дополняет этот раздел наименованием ИП/ООО, ИНН, ОГРН и юридическим адресом.
                </p>
              </div>

              <div className="space-y-1.5">
                <h3 className="font-bold text-slate-900 dark:text-slate-100">
                  2. Состав обрабатываемых данных и цели
                </h3>
                <ul className="list-disc pl-5 space-y-1">
                  <li>
                    <strong>Заказчики:</strong> имя, номер телефона, город, адрес выполнения работ (район, улица, дом, квартира/офис), описание и фотографии поломки — для оформления заявки, подбора сантехника, расчёта стоимости по прайсу и подтверждения завершения работ (PIN-код).
                  </li>
                  <li>
                    <strong>Мастера:</strong> ФИО, номер телефона, электронная почта, город работы, инвайт-код, рейтинг, учётный баланс комиссий, скриншоты чеков СБП, а также при добровольной привязке — Telegram Chat ID / username и ID профиля Авито.
                  </li>
                  <li>
                    <strong>Администраторы:</strong> ФИО, телефон, email, город — для модерации заявок, учёта комиссий и управления доступом.
                  </li>
                </ul>
              </div>

              <div className="space-y-1.5">
                <h3 className="font-bold text-slate-900 dark:text-slate-100">
                  3. Маскировка контактов и условия передачи третьим лицам
                </h3>
                <p>
                  До нажатия кнопки «Забрать заказ» в открытой ленте и на карте отображаются только город, район, улица, перечень работ и цена — номер телефона и точный номер квартиры скрыты. Полный адрес и телефон открываются исключительно мастеру, принявшему заявку в работу.
                </p>
                <p>
                  При использовании соответствующих функций данные могут передаваться уполномоченным технологическим сервисам строго в объёме задачи: картам и геокодеру (только город/район/улица без телефона и квартиры), Telegram Bot API (уведомления привязанным мастерам), Avito Messenger API и ИИ-модулю разбора заявок (при ручной отправке текста или скриншота мастером).
                </p>
              </div>

              <div className="space-y-1.5">
                <h3 className="font-bold text-slate-900 dark:text-slate-100">
                  4. Сроки хранения, локализация и удаление данных
                </h3>
                <p>
                  Фотографии поломки и фотоотчёты «После» автоматически очищаются из карточки заказа после его завершения. Персональные данные хранятся не дольше, чем этого требуют цели обслуживания заказа, учёт взаиморасчётов и требования законодательства РФ.
                </p>
                <p>
                  Базы данных с персональными данными граждан РФ при промышленной эксплуатации должны размещаться на серверах на территории Российской Федерации в соответствии с ч. 5 ст. 18 152-ФЗ.
                </p>
              </div>
            </div>
          )}

          {activeTab === 'consent' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
                <h3 className="font-bold text-slate-900 dark:text-slate-100">
                  Текст согласия субъекта на обработку персональных данных (ст. 9 152-ФЗ)
                </h3>
                <p>
                  Проставляя отметку (чекбокс) при регистрации, входе или оформлении заявки на сервисе «СантехБиржа», вы свободно, своей волей и в своём интересе даёте конкретное, предметное, информированное и однозначное согласие оператору сервиса на обработку следующих персональных данных:
                </p>
                <ul className="list-disc pl-5 space-y-1">
                  <li>фамилия, имя (отчество — при указании), контактный номер телефона, адрес электронной почты;</li>
                  <li>город, адрес оказания сантехнических услуг (район, улица, дом, квартира/офис);</li>
                  <li>фотографии поломки/результата работ и отзывы о качестве выполнения заказа;</li>
                  <li>технические идентификаторы браузера и мессенджеров (cookie/localStorage, Telegram ID при привязке).</li>
                </ul>
                <p>
                  Обработка включает сбор, запись, систематизацию, накопление, хранение, уточнение, использование, передачу (предоставление, доступ) выбранному исполнителю заказа, обезличивание, блокирование и удаление данных.
                </p>
                <p>
                  Согласие действует до достижения целей обработки либо до момента его отзыва. Вы вправе в любой момент отозвать согласие, направив обращение на{' '}
                  <a
                    href={`mailto:${LEGAL_OPERATOR_INFO.contactEmail}`}
                    className="font-semibold text-sky-700 dark:text-sky-400 underline"
                  >
                    {LEGAL_OPERATOR_INFO.contactEmail}
                  </a>{' '}
                  или сбросив локальные данные в разделе «Cookies и отзыв».
                </p>
              </div>
            </div>
          )}

          {activeTab === 'p2p' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800 space-y-2">
                <h3 className="font-bold text-slate-900 dark:text-slate-100">
                  Ответственность мастера при передаче лида коллеге (P2P / Авито / ИИ-парсер)
                </h3>
                <p>
                  Согласно ч. 8 ст. 9 и ст. 6 ФЗ № 152-ФЗ, при передаче заказа стороннего клиента другому мастеру через форму «Скинуть заказ коллегам», интеграцию Авито или ИИ-парсер переписок/скриншотов, отправляющий мастер обязан предварительно получить согласие клиента (например, устное или в переписке Авито/мессенджера) на передачу его телефона и адреса партнёру для выполнения работ.
                </p>
              </div>

              <div className="space-y-2">
                <h3 className="font-bold text-slate-900 dark:text-slate-100">
                  Обработка скриншотов, переписок и платёжных чеков
                </h3>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>
                    <strong>ИИ-распознавание (Gemini):</strong> текст переписки или скриншот заявки анализируются исключительно для сопоставления работ с единым прайсом и автозаполнения адреса/телефона в карточку заказа.
                  </li>
                  <li>
                    <strong>Защита избыточных ПДн:</strong> не загружайте в ИИ-парсер или при оплате комиссий по СБП фотографии паспортов, полные номера банковских карт, CVV-коды или постороннюю личную переписку — достаточно описания поломки, адреса или суммы/времени перевода СБП.
                  </li>
                </ul>
              </div>
            </div>
          )}

          {activeTab === 'cookies' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <h3 className="font-bold text-slate-900 dark:text-slate-100">
                  Использование Cookie, localStorage и офлайн-кэша (PWA)
                </h3>
                <p>
                  Для удобной работы без повторного ввода данных на стройобъекте приложение сохраняет в локальном хранилище браузера (localStorage) и кэше Service Worker:
                </p>
                <ul className="list-disc pl-5 space-y-1">
                  <li>выбранную роль (заказчик / мастер), статус авторизации и тему оформления (светлая/тёмная);</li>
                  <li>указанный телефон и рабочий город для фильтрации заказов;</li>
                  <li>единый прайс-лист и координаты районов карты для работы при слабом сигнале связи;</li>
                  <li>отметку о принятии уведомления о cookie и локальных согласиях 152-ФЗ.</li>
                </ul>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="font-bold text-slate-900 dark:text-slate-100">
                  Управление локальными данными и отзыв согласия
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Вы можете в любой момент очистить локально сохранённые на этом устройстве данные авторизации, предпочтения и отметки о согласии, выйдя из профиля. Для полного удаления серверных записей о заказах или профиле напишите оператору на{' '}
                  <a
                    href={`mailto:${LEGAL_OPERATOR_INFO.contactEmail}`}
                    className="font-semibold text-sky-700 dark:text-sky-400 underline"
                  >
                    {LEGAL_OPERATOR_INFO.contactEmail}
                  </a>
                  .
                </p>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleWithdraw}
                    className="min-h-[44px] px-4 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/50 text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" aria-hidden="true" />
                    <span>Отозвать локальное согласие и очистить данные</span>
                  </button>
                  {withdrawnFeedback && (
                    <span
                      role="status"
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400"
                    >
                      <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                      <span>Локальные данные очищены</span>
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-end gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-5 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs sm:text-sm font-bold cursor-pointer"
          >
            Закрыть
          </button>
        </div>
      </div>
    </div>
  );
};
