import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  ChevronRight,
  Clock,
  MapPin,
  Phone,
  Plus,
  ShieldCheck,
  Star,
  User,
  Wrench,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  PHOTO_LEAKY_FAUCET,
  PHOTO_PIPE_LEAK,
  PHOTO_TOWEL_RAIL,
  PHOTO_WATER_METERS,
} from '../data/seedData';
import type { Order, OrderUrgency, OrderWorkItem, ServiceCategory } from '../types/domain';
import { calculateOrderTotal, formatFullAddress, formatRub } from '../utils/exchangeLogic';
import { OrderPhoto } from './OrderPhoto';
import { PWAInstallButton } from './PWAInstallButton';

type ClientScreen = 'home' | 'create' | 'order_detail';

const SAMPLE_PHOTOS = [
  { label: 'Течёт смеситель', url: PHOTO_LEAKY_FAUCET },
  { label: 'Протечка трубы', url: PHOTO_PIPE_LEAK },
  { label: 'Счётчики воды', url: PHOTO_WATER_METERS },
  { label: 'Полотенцесушитель', url: PHOTO_TOWEL_RAIL },
];

const TRACKER_STEPS = [
  { key: 'searching', label: 'Поиск мастера' },
  { key: 'assigned', label: 'Мастер назначен' },
  { key: 'on_site', label: 'В работе' },
  { key: 'completed', label: 'Выполнено' },
] as const;

function getStepIndex(status: Order['status']): number {
  if (status === 'searching') return 0;
  if (status === 'assigned' || status === 'en_route') return 1;
  if (status === 'on_site') return 2;
  return 3;
}

export const ClientPortal: React.FC = () => {
  const {
    clientPhone,
    signInClientByPhone,
    verifyClientOtp,
    priceList,
    orders,
    masters,
    createOrder,
    confirmClientCancellation,
    rateOrder,
  } = useApp();

  const [isSignedIn, setIsSignedIn] = useState(true);
  const [phoneInput, setPhoneInput] = useState(clientPhone);
  const [otpPending, setOtpPending] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [phoneError, setPhoneError] = useState('');

  const [screen, setScreen] = useState<ClientScreen>('home');
  const [selectedCategory, setSelectedCategory] = useState<ServiceCategory | 'all'>('all');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);

  // Create order form state
  const [selectedWorks, setSelectedWorks] = useState<OrderWorkItem[]>([]);
  const [description, setDescription] = useState('');
  const [photoUrl, setPhotoUrl] = useState<string | undefined>(undefined);
  const [district, setDistrict] = useState('Советский р-н');
  const [street, setStreet] = useState('');
  const [apartment, setApartment] = useState('');
  const [urgency, setUrgency] = useState<OrderUrgency>('emergency');
  const [contactPhone, setContactPhone] = useState(clientPhone);
  const [clientName, setClientName] = useState('');
  const [formError, setFormError] = useState('');

  // Rating state
  const [ratingValue, setRatingValue] = useState(5);
  const [reviewText, setReviewText] = useState('');

  const activePriceItems = useMemo(
    () => priceList.filter((item) => item.active),
    [priceList]
  );

  const categories = useMemo(() => {
    const map = new Map<ServiceCategory, { count: number; minPrice: number }>();
    for (const item of activePriceItems) {
      const existing = map.get(item.category);
      if (!existing) {
        map.set(item.category, { count: 1, minPrice: item.basePrice });
      } else {
        map.set(item.category, {
          count: existing.count + 1,
          minPrice: Math.min(existing.minPrice, item.basePrice),
        });
      }
    }
    return Array.from(map.entries()).map(([name, meta]) => ({ name, ...meta }));
  }, [activePriceItems]);

  const myOrders = useMemo(() => {
    const cleanDigits = clientPhone.replace(/\D/g, '');
    return orders.filter(
      (o) =>
        o.source === 'client' &&
        (o.clientPhone.replace(/\D/g, '') === cleanDigits || o.id === selectedOrderId)
    );
  }, [orders, clientPhone, selectedOrderId]);

  const selectedOrder =
    orders.find((o) => o.id === selectedOrderId) ?? myOrders[0] ?? null;

  const estimatedTotal = calculateOrderTotal(selectedWorks);

  const handlePhoneLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (otpPending) {
      const verify = await verifyClientOtp(phoneInput.trim(), otpCode.trim());
      if (!verify.ok) {
        setPhoneError(verify.error);
        return;
      }
      setPhoneError('');
      setOtpPending(false);
      setOtpCode('');
      setContactPhone(phoneInput.trim());
      setIsSignedIn(true);
      return;
    }

    const res = await signInClientByPhone(phoneInput.trim());
    if (!res.ok) {
      setPhoneError(res.error);
      return;
    }
    setPhoneError('');
    if (res.requiresOtp) {
      setOtpPending(true);
      return;
    }
    setContactPhone(phoneInput.trim());
    setIsSignedIn(true);
  };

  const startCreateOrder = (category: ServiceCategory | 'all' = 'all') => {
    setSelectedCategory(category);
    setFormError('');
    setContactPhone(clientPhone);
    if (category !== 'all') {
      const firstInCat = activePriceItems.find((i) => i.category === category);
      if (firstInCat) {
        setSelectedWorks([
          {
            priceItemId: firstInCat.id,
            title: firstInCat.title,
            price: firstInCat.basePrice,
            quantity: 1,
          },
        ]);
      }
    }
    setScreen('create');
  };

  const toggleWorkItem = (priceItemId: string) => {
    const priceItem = activePriceItems.find((p) => p.id === priceItemId);
    if (!priceItem) return;
    setSelectedWorks((prev) => {
      const exists = prev.some((w) => w.priceItemId === priceItemId);
      if (exists) {
        return prev.filter((w) => w.priceItemId !== priceItemId);
      }
      return [
        ...prev,
        {
          priceItemId: priceItem.id,
          title: priceItem.title,
          price: priceItem.basePrice,
          quantity: 1,
        },
      ];
    });
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPhotoUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedWorks.length === 0) {
      setFormError('Выберите хотя бы одну услугу из прайс-листа');
      return;
    }
    if (!street.trim()) {
      setFormError('Укажите улицу и номер дома');
      return;
    }
    if (contactPhone.replace(/\D/g, '').length < 10) {
      setFormError('Укажите корректный контактный телефон');
      return;
    }
    if (!description.trim()) {
      setFormError('Кратко опишите проблему для мастера');
      return;
    }

    const created = await createOrder({
      source: 'client',
      clientPhone: contactPhone,
      clientName: clientName || 'Клиент',
      district: district || 'Город',
      street,
      apartment,
      urgency,
      items: selectedWorks,
      description,
      photoUrl,
    });

    setFormError('');
    setSelectedWorks([]);
    setDescription('');
    setStreet('');
    setApartment('');
    setPhotoUrl(undefined);
    setSelectedOrderId(created.id);
    setScreen('order_detail');
  };

  if (!isSignedIn) {
    return (
      <section className="max-w-md mx-auto px-4 py-10">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-sm">
          <div className="w-12 h-12 rounded-2xl bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-400 flex items-center justify-center mb-5">
            <Phone className="w-6 h-6" aria-hidden="true" />
          </div>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-slate-100">
            Вход для клиента
          </h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            Введите номер телефона — без паролей и сложной регистрации. Все заявки и чеки привязываются к номеру.
          </p>

          <form onSubmit={handlePhoneLogin} className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="client-login-phone"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Номер телефона
              </label>
              <input
                id="client-login-phone"
                type="tel"
                disabled={otpPending}
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="+7 (910) 451-22-18"
                className="w-full min-h-[48px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>

            {otpPending && (
              <div>
                <label
                  htmlFor="client-login-otp"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Код из SMS
                </label>
                <input
                  id="client-login-otp"
                  type="text"
                  inputMode="numeric"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  placeholder="123456"
                  className="w-full min-h-[48px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
              </div>
            )}

            {phoneError && (
              <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                {phoneError}
              </p>
            )}

            <button
              type="submit"
              className="w-full min-h-[48px] rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white font-semibold text-sm transition-colors cursor-pointer"
            >
              {otpPending ? 'Подтвердить код из SMS' : 'Войти по номеру телефона'}
            </button>
          </form>
        </div>
      </section>
    );
  }

  if (screen === 'create') {
    const visibleItems =
      selectedCategory === 'all'
        ? activePriceItems
        : activePriceItems.filter((i) => i.category === selectedCategory);

    return (
      <section className="max-w-4xl mx-auto px-4 py-6 pb-24">
        <div className="flex items-center justify-between gap-4 mb-6">
          <button
            type="button"
            onClick={() => setScreen('home')}
            className="inline-flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Назад</span>
          </button>
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
            {clientPhone}
          </span>
        </div>

        <form onSubmit={handleSubmitOrder} className="space-y-6">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6">
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-slate-100">
              Новая заявка на сантехнические работы
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Выберите нужные позиции из единого прайса — ориентировочная стоимость рассчитается сразу.
            </p>

            {/* Category filter bar */}
            <div className="mt-5 flex items-center gap-1.5 overflow-x-auto pb-2">
              <button
                type="button"
                onClick={() => setSelectedCategory('all')}
                className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  selectedCategory === 'all'
                    ? 'bg-sky-700 text-white dark:bg-sky-600'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                Все работы
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.name}
                  type="button"
                  onClick={() => setSelectedCategory(cat.name)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    selectedCategory === cat.name
                      ? 'bg-sky-700 text-white dark:bg-sky-600'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {cat.name}
                </button>
              ))}
            </div>

            {/* Price list items */}
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
              {visibleItems.map((item) => {
                const isSelected = selectedWorks.some((w) => w.priceItemId === item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => toggleWorkItem(item.id)}
                    aria-pressed={isSelected}
                    className={`min-h-[64px] text-left p-3.5 rounded-xl border transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                      isSelected
                        ? 'border-sky-600 bg-sky-50/70 dark:bg-sky-950/40 dark:border-sky-500'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {item.title}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {item.category} · ~{item.estimatedMinutes} мин
                      </div>
                    </div>
                    <div className="text-sm font-bold text-slate-900 dark:text-slate-100 font-mono-num whitespace-nowrap shrink-0">
                      {formatRub(item.basePrice)}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="text-sm font-medium text-slate-600 dark:text-slate-300">
                Выбрано позиций: <strong className="tabular-nums">{selectedWorks.length}</strong>
              </span>
              <div className="text-right">
                <div className="text-xs text-slate-500 dark:text-slate-400">Ориентировочная стоимость</div>
                <div className="text-xl font-extrabold text-sky-800 dark:text-sky-400 font-mono-num">
                  {formatRub(estimatedTotal)}
                </div>
              </div>
            </div>
          </div>

          {/* Details & Urgency */}
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5">
            <div>
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Срочность выезда
              </span>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setUrgency('emergency')}
                  aria-pressed={urgency === 'emergency'}
                  className={`min-h-[48px] px-4 rounded-xl border text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                    urgency === 'emergency'
                      ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                      : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Срочно / Авария</span>
                </button>
                <button
                  type="button"
                  onClick={() => setUrgency('planned')}
                  aria-pressed={urgency === 'planned'}
                  className={`min-h-[48px] px-4 rounded-xl border text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                    urgency === 'planned'
                      ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300'
                      : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Планово</span>
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="client-problem-desc"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Описание проблемы
              </label>
              <textarea
                id="client-problem-desc"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Например: течёт гибкая подводка под раковиной на кухне, перекрыть кран не удаётся"
                className="w-full p-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>

            <div>
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Фото поломки (необязательно, помогает мастеру взять нужные детали)
              </span>
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer">
                  <Camera className="w-4 h-4" aria-hidden="true" />
                  <span>Загрузить фото</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleFileUpload}
                    className="sr-only"
                  />
                </label>
                {SAMPLE_PHOTOS.slice(0, 2).map((sample) => (
                  <button
                    key={sample.label}
                    type="button"
                    onClick={() => setPhotoUrl(sample.url)}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                      photoUrl === sample.url
                        ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    Пример: {sample.label}
                  </button>
                ))}
                {photoUrl && (
                  <button
                    type="button"
                    onClick={() => setPhotoUrl(undefined)}
                    className="min-h-[44px] px-3 rounded-xl text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                  >
                    Удалить фото
                  </button>
                )}
              </div>
              {photoUrl && (
                <div className="mt-3 w-48 h-32 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700">
                  <OrderPhoto src={photoUrl} alt="Предпросмотр поломки" className="w-full h-full" />
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="client-district"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Район
                </label>
                <input
                  id="client-district"
                  type="text"
                  value={district}
                  onChange={(e) => setDistrict(e.target.value)}
                  placeholder="Советский р-н"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
              </div>
              <div className="sm:col-span-1">
                <label
                  htmlFor="client-street"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Улица и дом
                </label>
                <input
                  id="client-street"
                  type="text"
                  value={street}
                  onChange={(e) => setStreet(e.target.value)}
                  placeholder="ул. Ванеева, д. 22"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
              </div>
              <div>
                <label
                  htmlFor="client-apt"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Квартира / офис
                </label>
                <input
                  id="client-apt"
                  type="text"
                  value={apartment}
                  onChange={(e) => setApartment(e.target.value)}
                  placeholder="45"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="client-contact-phone"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Контактный телефон
                </label>
                <input
                  id="client-contact-phone"
                  type="tel"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
              </div>
              <div>
                <label
                  htmlFor="client-contact-name"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Ваше имя
                </label>
                <input
                  id="client-contact-name"
                  type="text"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="Например, Дмитрий"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
              </div>
            </div>

            {formError && (
              <div
                role="alert"
                className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-sm font-medium text-rose-700 dark:text-rose-300"
              >
                {formError}
              </div>
            )}

            <button
              type="submit"
              className="w-full min-h-[52px] rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white font-bold text-base transition-colors cursor-pointer"
            >
              Отправить заявку мастерам ({formatRub(estimatedTotal)})
            </button>
          </div>
        </form>
      </section>
    );
  }

  if (screen === 'order_detail' && selectedOrder) {
    const stepIndex = getStepIndex(selectedOrder.status);
    const assignedMaster = masters.find((m) => m.id === selectedOrder.assignedMasterId);

    return (
      <section className="max-w-3xl mx-auto px-4 py-6 pb-20 space-y-5">
        <div className="flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setScreen('home')}
            className="inline-flex items-center gap-2 min-h-[44px] px-3 rounded-xl text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Мои заявки</span>
          </button>
          <span className="text-sm font-bold text-slate-900 dark:text-slate-100 font-mono-num">
            Заказ {selectedOrder.number}
          </span>
        </div>

        {/* Status tracker */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6">
          <div className="flex items-center justify-between gap-4 mb-5">
            <div>
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Текущий статус заявки
              </div>
              <h1 className="text-xl font-extrabold text-slate-900 dark:text-slate-100 mt-0.5">
                {TRACKER_STEPS[stepIndex].label}
                {selectedOrder.status === 'en_route' ? ' · Мастер выехал' : ''}
              </h1>
            </div>
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              {selectedOrder.urgency === 'emergency' ? 'Срочный выезд' : 'Плановый визит'}
            </span>
          </div>

          <div className="grid grid-cols-4 gap-2">
            {TRACKER_STEPS.map((step, idx) => {
              const reached = idx <= stepIndex;
              return (
                <div key={step.key} className="space-y-2">
                  <div
                    className={`h-2 rounded-full transition-colors ${
                      reached
                        ? 'bg-sky-700 dark:bg-sky-500'
                        : 'bg-slate-200 dark:bg-slate-800'
                    }`}
                  />
                  <div
                    className={`text-[11px] sm:text-xs font-semibold leading-tight ${
                      reached
                        ? 'text-slate-900 dark:text-slate-100'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {step.label}
                  </div>
                </div>
              );
            })}
          </div>

          {/* 4-digit PIN confirmation code for client */}
          {selectedOrder.status !== 'completed' && selectedOrder.completionPin && (
            <div className="mt-5 p-4 rounded-xl bg-sky-50/80 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-sky-900 dark:text-sky-200">
                  PIN-код подтверждения закрытия заказа
                </div>
                <p className="text-xs text-sky-800/80 dark:text-sky-300/80 mt-0.5">
                  Назовите этот 4-значный код мастеру только после приёмки выполненных работ.
                </p>
              </div>
              <div className="text-2xl font-extrabold tracking-widest font-mono-num text-sky-800 dark:text-sky-300 bg-white dark:bg-slate-900 px-4 py-2 rounded-xl border border-sky-200 dark:border-sky-800 self-start sm:self-auto shrink-0">
                {selectedOrder.completionPin}
              </div>
            </div>
          )}
        </div>

        {/* Anti-Collusion Client Cancellation Confirmation */}
        {selectedOrder.clientCancelConfirmation === 'pending' && (
          <div
            role="region"
            aria-label="Подтверждение отмены заказа"
            className="rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 p-5 space-y-3"
          >
            <div className="text-sm font-extrabold text-amber-950 dark:text-amber-200">
              Мастер отметил отмену вызова
            </div>
            <p className="text-xs sm:text-sm text-amber-900 dark:text-amber-300">
              Указанная причина: «{selectedOrder.cancelReason || 'Без комментария'}». Вы действительно отменили вызов? Заявка возвращена в поиск другого мастера.
            </p>
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => confirmClientCancellation(selectedOrder.id, true)}
                className="min-h-[44px] px-4 rounded-xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 hover:bg-amber-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Да, я отменил
              </button>
              <button
                type="button"
                onClick={() => confirmClientCancellation(selectedOrder.id, false)}
                className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs sm:text-sm font-bold cursor-pointer"
              >
                Нет, мастер приезжал
              </button>
            </div>
          </div>
        )}

        {selectedOrder.clientCancelConfirmation === 'confirmed' && (
          <div className="rounded-2xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-600 dark:text-slate-300">
            Вы подтвердили отмену предыдущего выезда. Идёт подбор нового мастера на бирже.
          </div>
        )}

        {selectedOrder.clientCancelConfirmation === 'disputed' && (
          <div className="rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 p-4 text-xs font-semibold text-rose-800 dark:text-rose-200">
            Отметка сохранена: вы указали, что мастер приезжал. Информация передана администратору для проверки.
          </div>
        )}

        {/* Assigned Master Card */}
        {assignedMaster ? (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-3">
              Назначенный мастер
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 flex items-center justify-center font-bold text-base shrink-0">
                  {assignedMaster.fullName
                    .split(' ')
                    .map((n) => n[0])
                    .join('')
                    .slice(0, 2)}
                </div>
                <div>
                  <div className="text-base font-bold text-slate-900 dark:text-slate-100">
                    {assignedMaster.fullName}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                    <span className="inline-flex items-center gap-1 font-semibold text-amber-600 dark:text-amber-400 tabular-nums">
                      <Star className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                      {assignedMaster.rating.toFixed(1)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{assignedMaster.completedOrders} заказов</span>
                    {assignedMaster.verifiedByInvite && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                          Проверенный по приглашению
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>
              <a
                href={`tel:${assignedMaster.phone.replace(/[^\d+]/g, '')}`}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-900 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Phone className="w-4 h-4" aria-hidden="true" />
                <span className="tabular-nums">{assignedMaster.phone}</span>
              </a>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 text-sm text-slate-600 dark:text-slate-400">
            Заявка опубликована на закрытой бирже «СантехБиржа». Как только свободный мастер примет заказ, здесь появятся его имя, рейтинг и прямой телефон.
          </div>
        )}

        {/* Receipt & Details */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              {selectedOrder.status === 'completed' ? 'Итоговый чек' : 'Состав и адрес заявки'}
            </h2>
            <span className="text-lg font-extrabold text-slate-900 dark:text-slate-100 font-mono-num">
              {formatRub(selectedOrder.totalPrice)}
            </span>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 border-y border-slate-100 dark:border-slate-800">
            {selectedOrder.items.map((item) => (
              <div key={item.priceItemId} className="py-2.5 flex items-center justify-between gap-4 text-sm">
                <span className="text-slate-800 dark:text-slate-200">
                  {item.title} {item.quantity > 1 ? `× ${item.quantity}` : ''}
                </span>
                <span className="font-semibold text-slate-900 dark:text-slate-100 font-mono-num">
                  {formatRub(item.price * item.quantity)}
                </span>
              </div>
            ))}
          </div>

          <div className="text-sm text-slate-600 dark:text-slate-300 space-y-1.5">
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
              <span>
                {formatFullAddress(selectedOrder.district, selectedOrder.street, selectedOrder.apartment)}
              </span>
            </div>
            <p className="text-slate-600 dark:text-slate-400">{selectedOrder.description}</p>
          </div>

          {(selectedOrder.photoUrl || selectedOrder.afterPhotoUrl) && (
            <div className="pt-2 space-y-2">
              <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
                Фотоотчёт «До / После»
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {selectedOrder.photoUrl && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      До выполнения работ
                    </div>
                    <div className="w-full h-44 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800">
                      <OrderPhoto
                        src={selectedOrder.photoUrl}
                        alt={`Фото до работ по заказу ${selectedOrder.number}`}
                        className="w-full h-full"
                      />
                    </div>
                  </div>
                )}
                {selectedOrder.afterPhotoUrl && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                      После выполнения работ
                    </div>
                    <div className="w-full h-44 rounded-xl overflow-hidden border border-emerald-200 dark:border-emerald-800">
                      <OrderPhoto
                        src={selectedOrder.afterPhotoUrl}
                        alt={`Фотоотчёт после работ по заказу ${selectedOrder.number}`}
                        className="w-full h-full"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Review after completion */}
        {selectedOrder.status === 'completed' && (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6">
            {selectedOrder.clientRating !== undefined ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-sm font-bold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>Спасибо за оценку: {selectedOrder.clientRating} из 5</span>
                </div>
                {selectedOrder.clientReview && (
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    «{selectedOrder.clientReview}»
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Оцените работу мастера
                </h2>
                <div className="flex items-center gap-2">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setRatingValue(star)}
                      aria-label={`Оценка ${star}`}
                      className={`min-h-[44px] min-w-[44px] rounded-xl border flex items-center justify-center transition-colors cursor-pointer ${
                        star <= ratingValue
                          ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/40 text-amber-500'
                          : 'border-slate-200 dark:border-slate-700 text-slate-400'
                      }`}
                    >
                      <Star
                        className={`w-5 h-5 ${star <= ratingValue ? 'fill-current' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                  ))}
                </div>
                <textarea
                  rows={2}
                  value={reviewText}
                  onChange={(e) => setReviewText(e.target.value)}
                  placeholder="Короткий отзыв о качестве и пунктуальности (необязательно)"
                  className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
                <button
                  type="button"
                  onClick={() => rateOrder(selectedOrder.id, ratingValue, reviewText)}
                  className="min-h-[48px] px-6 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-sm font-bold transition-colors cursor-pointer"
                >
                  Отправить оценку
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    );
  }

  // Client Home Screen (Maximum minimalism)
  return (
    <section className="max-w-5xl mx-auto px-4 py-6 pb-20 space-y-8">
      {/* Hero Callout */}
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="max-w-xl">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <User className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="tabular-nums">{clientPhone}</span>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => {
                setPhoneInput(clientPhone);
                setIsSignedIn(false);
              }}
              className="text-sky-700 dark:text-sky-400 hover:underline font-semibold cursor-pointer"
            >
              Сменить номер
            </button>
          </div>
          <h1 className="mt-3 text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
            Вызов проверенного сантехника по единому прайсу
          </h1>
          <p className="mt-2 text-sm sm:text-base text-slate-600 dark:text-slate-400">
            Фиксированные базовые цены, быстрый выезд по району и прямой контакт мастера после принятия заявки.
          </p>
        </div>

        <button
          type="button"
          onClick={() => startCreateOrder('all')}
          className="min-h-[56px] px-7 py-3.5 rounded-2xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white font-bold text-base inline-flex items-center justify-center gap-2.5 shadow-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-5 h-5" aria-hidden="true" />
          <span>Вызвать мастера</span>
        </button>
      </div>

      {/* Quick Category Tiles */}
      <div>
        <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 mb-3.5">
          Быстрый выбор работ из прайс-листа
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {categories.map((cat) => (
            <button
              key={cat.name}
              type="button"
              onClick={() => startCreateOrder(cat.name)}
              className="min-h-[84px] p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-sky-500 dark:hover:border-sky-500 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer"
            >
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {cat.name}
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {cat.count} поз. · от {formatRub(cat.minPrice)}
                </div>
              </div>
              <span className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                <Wrench className="w-4 h-4" aria-hidden="true" />
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Client Orders List */}
      <div>
        <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 mb-3.5">
          Ваши заявки
        </h2>
        {myOrders.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center">
            <p className="text-sm text-slate-600 dark:text-slate-400">
              По номеру {clientPhone} пока нет активных заявок.
            </p>
            <button
              type="button"
              onClick={() => startCreateOrder('all')}
              className="mt-4 min-h-[44px] px-5 rounded-xl bg-sky-700 text-white text-sm font-semibold hover:bg-sky-800 transition-colors cursor-pointer"
            >
              Создать первую заявку
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {myOrders.map((order) => {
              const stepIdx = getStepIndex(order.status);
              const master = masters.find((m) => m.id === order.assignedMasterId);
              return (
                <button
                  key={order.id}
                  type="button"
                  onClick={() => {
                    setSelectedOrderId(order.id);
                    setScreen('order_detail');
                  }}
                  className="text-left p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-sky-500 dark:hover:border-sky-500 transition-colors flex flex-col justify-between gap-3 cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-medium text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                        <span className="font-mono-num">{order.number}</span>
                        <span aria-hidden="true">·</span>
                        <span>{TRACKER_STEPS[stepIdx].label}</span>
                        {order.completionPin && order.status !== 'completed' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-num font-bold text-sky-700 dark:text-sky-400">
                              PIN: {order.completionPin}
                            </span>
                          </>
                        )}
                        {order.clientCancelConfirmation === 'pending' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-bold text-amber-700 dark:text-amber-400">
                              Подтвердите отмену
                            </span>
                          </>
                        )}
                      </div>
                      <div className="mt-1 text-base font-bold text-slate-900 dark:text-slate-100">
                        {order.items.map((i) => i.title).join(', ')}
                      </div>
                    </div>
                    <span className="text-base font-extrabold text-slate-900 dark:text-slate-100 font-mono-num whitespace-nowrap shrink-0">
                      {formatRub(order.totalPrice)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <span>
                      {master ? `Мастер: ${master.fullName} (★ ${master.rating})` : 'Ищем ближайшего мастера'}
                    </span>
                    <ChevronRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
      <PWAInstallButton variant="banner" />
    </section>
  );
};
