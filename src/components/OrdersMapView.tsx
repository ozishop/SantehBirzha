import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  APILoadingStatus,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  useAdvancedMarkerRef,
  useApiLoadingStatus,
  useMap,
} from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  Compass,
  ExternalLink,
  Globe,
  List,
  LocateFixed,
  MapPin,
  RefreshCw,
  Zap,
} from 'lucide-react';
import type { GlobalSettings, Master, Order } from '../types/domain';
import { authorizedFetch } from '../lib/apiClient';
import {
  buildOrderGeocodeCacheKey,
  calculateLeadEconomics,
  canMasterClaimOrder,
  citiesMatch,
  deconflictMarkerPositions,
  formatMasterRatingDisplay,
  formatRub,
  getMasterLeague,
  getMasterXp,
  isQuotaExceededPayload,
  maskAddressForExchange,
  normalizeCity,
  summarizeOrdersByCity,
} from '../utils/exchangeLogic';

interface GeocodedLocation {
  lat: number;
  lng: number;
  precision: 'street' | 'city';
  formattedAddress?: string;
}

interface OrdersMapViewProps {
  allSearchingOrders: Order[];
  visibleOrders: Order[];
  activeMaster?: Master;
  masters: Master[];
  settings: GlobalSettings;
  activeMasterCity: string;
  cityScope: 'my_city' | 'all';
  onChangeCityScope: (scope: 'my_city' | 'all') => void;
  onClaimOrder: (order: Order) => Promise<void> | void;
  onSwitchToList?: () => void;
}

interface OrderMarkerItem {
  id: string;
  order: Order;
  lat: number;
  lng: number;
  displayLat: number;
  displayLng: number;
  precision: 'street' | 'city';
}

type AdvancedMarkerElement = NonNullable<ReturnType<typeof useAdvancedMarkerRef>[1]>;

interface AdvancedOrderMarkerProps {
  item: OrderMarkerItem;
  isSelected: boolean;
  zIndex: number;
  onSelect: (order: Order, marker: AdvancedMarkerElement | null) => void;
  onMarkerInstance: (orderId: string, marker: AdvancedMarkerElement | null) => void;
}

const AdvancedOrderMarker: React.FC<AdvancedOrderMarkerProps> = ({
  item,
  isSelected,
  zIndex,
  onSelect,
  onMarkerInstance,
}) => {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const isEmergency = item.order.urgency === 'emergency';

  useEffect(() => {
    onMarkerInstance(item.id, marker);
    return () => onMarkerInstance(item.id, null);
  }, [item.id, marker, onMarkerInstance]);

  return (
    <AdvancedMarker
      ref={markerRef}
      position={{ lat: item.displayLat, lng: item.displayLng }}
      zIndex={zIndex}
      title={`${item.order.number} · г. ${normalizeCity(item.order.city)} · ${formatRub(item.order.totalPrice)}`}
      onClick={() => onSelect(item.order, marker)}
    >
      <div className="flex flex-col items-center cursor-pointer select-none">
        <div
          className={`px-2.5 py-1 rounded-lg border text-xs font-extrabold shadow-md transition-transform flex items-center gap-1 whitespace-nowrap font-mono-num ${
            isSelected
              ? 'scale-110 bg-slate-900 text-white border-white ring-2 ring-sky-500'
              : isEmergency
              ? 'bg-amber-600 text-white border-amber-200 hover:scale-105'
              : 'bg-sky-700 text-white border-sky-200 hover:scale-105'
          }`}
        >
          {isEmergency && <Zap className="w-3 h-3 shrink-0" aria-hidden="true" />}
          <span>{formatRub(item.order.totalPrice)}</span>
        </div>
        <div
          aria-hidden="true"
          className={`w-2 h-2 rotate-45 -mt-1 border-r border-b ${
            isSelected
              ? 'bg-slate-900 border-white'
              : isEmergency
              ? 'bg-amber-600 border-amber-200'
              : 'bg-sky-700 border-sky-200'
          }`}
        />
      </div>
    </AdvancedMarker>
  );
};

interface MapViewportControllerProps {
  markers: OrderMarkerItem[];
  selectedOrderId: string | null;
  focusedCity: string | null;
  cityCenters: Record<string, { lat: number; lng: number }>;
  fitTrigger: number;
}

const MapViewportController: React.FC<MapViewportControllerProps> = ({
  markers,
  selectedOrderId,
  focusedCity,
  cityCenters,
  fitTrigger,
}) => {
  const map = useMap();
  const lastAppliedSigRef = useRef<string>('');

  useEffect(() => {
    if (!map) return;

    const selected = selectedOrderId ? markers.find((m) => m.id === selectedOrderId) : undefined;
    if (selected && fitTrigger === 0) {
      const sig = `sel:${selected.id}`;
      if (lastAppliedSigRef.current === sig) return;
      lastAppliedSigRef.current = sig;
      map.panTo({ lat: selected.displayLat, lng: selected.displayLng });
      const currentZoom = map.getZoom() ?? 10;
      if (currentZoom < 12) {
        map.setZoom(13);
      }
      return;
    }

    const cityFiltered = focusedCity
      ? markers.filter((m) => citiesMatch(m.order.city, focusedCity))
      : markers;

    const sig = `fit:${focusedCity || 'all'}:${cityFiltered.map((m) => `${m.id}@${m.displayLat},${m.displayLng}`).join('|')}:${fitTrigger}`;
    if (lastAppliedSigRef.current === sig) return;
    lastAppliedSigRef.current = sig;

    if (cityFiltered.length === 1) {
      map.panTo({ lat: cityFiltered[0].displayLat, lng: cityFiltered[0].displayLng });
      map.setZoom(13);
      return;
    }

    if (cityFiltered.length > 1) {
      let north = -90;
      let south = 90;
      let east = -180;
      let west = 180;
      for (const m of cityFiltered) {
        if (m.displayLat > north) north = m.displayLat;
        if (m.displayLat < south) south = m.displayLat;
        if (m.displayLng > east) east = m.displayLng;
        if (m.displayLng < west) west = m.displayLng;
      }
      map.fitBounds({ north, south, east, west }, { top: 48, right: 48, bottom: 48, left: 48 });
      return;
    }

    const targetCity = focusedCity || Object.keys(cityCenters)[0] || null;
    if (targetCity) {
      const matchedCenter = Object.entries(cityCenters).find(([cityName]) =>
        citiesMatch(cityName, targetCity)
      )?.[1];
      if (matchedCenter) {
        map.panTo(matchedCenter);
        map.setZoom(11);
      }
    }
  }, [map, markers, selectedOrderId, focusedCity, cityCenters, fitTrigger]);

  return null;
};

const MapApiStatusObserver: React.FC<{
  onStatusChange: (status: APILoadingStatus) => void;
}> = ({ onStatusChange }) => {
  const status = useApiLoadingStatus();
  useEffect(() => {
    onStatusChange(status);
  }, [status, onStatusChange]);
  return null;
};

export const OrdersMapView: React.FC<OrdersMapViewProps> = ({
  allSearchingOrders,
  visibleOrders,
  activeMaster,
  masters,
  settings,
  activeMasterCity,
  cityScope,
  onChangeCityScope,
  onClaimOrder,
  onSwitchToList,
}) => {
  const buildMapsKey = ((import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '').trim();
  const [runtimeMapsKey, setRuntimeMapsKey] = useState<string>(buildMapsKey);
  const [configChecked, setConfigChecked] = useState<boolean>(Boolean(buildMapsKey));
  const [mapApiStatus, setMapApiStatus] = useState<APILoadingStatus>(APILoadingStatus.NOT_LOADED);
  const [mapRetryNonce, setMapRetryNonce] = useState<number>(0);

  useEffect(() => {
    if (buildMapsKey) {
      setRuntimeMapsKey(buildMapsKey);
      setConfigChecked(true);
      return;
    }
    let cancelled = false;
    authorizedFetch('/api/maps/client-config')
      .then((r) => (r.ok ? r.json() : {}))
      .then((data: { mapsApiKey?: string }) => {
        if (cancelled) return;
        const serverKey = typeof data?.mapsApiKey === 'string' ? data.mapsApiKey.trim() : '';
        if (serverKey) {
          setRuntimeMapsKey(serverKey);
        }
      })
      .catch(() => {
        // Ignore config lookup failures
      })
      .finally(() => {
        if (!cancelled) setConfigChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, [buildMapsKey]);

  const mapsApiKey = runtimeMapsKey;

  const [focusedCity, setFocusedCity] = useState<string | null>(
    cityScope === 'my_city' ? activeMasterCity : null
  );
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [selectedMarkerEl, setSelectedMarkerEl] = useState<AdvancedMarkerElement | null>(null);
  const [fitTrigger, setFitTrigger] = useState<number>(1);

  // Geocoded results keyed by normalized address key (using plain Record, never global Map)
  const [geoLocations, setGeoLocations] = useState<Record<string, GeocodedLocation>>({});
  const [cityCenters, setCityCenters] = useState<Record<string, { lat: number; lng: number }>>({});
  const [geocodingLoading, setGeocodingLoading] = useState(false);
  const [geocodingError, setGeocodingError] = useState<string | null>(null);

  const lastFetchedRequestKeyRef = useRef<string | null>(null);
  const inFlightKeyRef = useRef<string | null>(null);
  const failedAttemptKeysRef = useRef<Record<string, boolean>>({});
  const markerInstancesRef = useRef<Record<string, AdvancedMarkerElement | null>>({});

  useEffect(() => {
    if (cityScope === 'my_city') {
      setFocusedCity(activeMasterCity);
      setFitTrigger((n) => n + 1);
    } else if (focusedCity && citiesMatch(focusedCity, activeMasterCity)) {
      setFocusedCity(null);
      setFitTrigger((n) => n + 1);
    }
  }, [cityScope, activeMasterCity]);

  const citySummaries = useMemo(
    () => summarizeOrdersByCity(allSearchingOrders),
    [allSearchingOrders]
  );

  // Orders shown on the map respect city focus & Exchange filters
  const mapOrders = useMemo(() => {
    if (cityScope === 'my_city') {
      return visibleOrders;
    }
    if (focusedCity) {
      return visibleOrders.filter((o) => citiesMatch(o.city, focusedCity));
    }
    return visibleOrders;
  }, [visibleOrders, cityScope, focusedCity]);

  const pendingItems = useMemo(() => {
    const seen: Record<string, boolean> = {};
    const list: Array<{ key: string; city: string; district: string; street: string }> = [];
    for (const order of allSearchingOrders) {
      const key = buildOrderGeocodeCacheKey(order);
      if (seen[key] || geoLocations[key] || failedAttemptKeysRef.current[key]) continue;
      seen[key] = true;
      list.push({
        key,
        city: normalizeCity(order.city),
        district: order.district,
        street: order.street,
      });
    }
    return list;
  }, [allSearchingOrders, geoLocations]);

  const needsMasterCityCenter = useMemo(() => {
    const clean = normalizeCity(activeMasterCity);
    if (!clean) return false;
    return !Object.keys(cityCenters).some((c) => citiesMatch(c, clean));
  }, [activeMasterCity, cityCenters]);

  const pendingRequestKey = useMemo(() => {
    const itemPart = pendingItems.map((i) => i.key).sort().join('||');
    const cityPart = needsMasterCityCenter ? `city:${normalizeCity(activeMasterCity)}` : '';
    return [itemPart, cityPart].filter(Boolean).join('##');
  }, [pendingItems, needsMasterCityCenter, activeMasterCity]);

  const runGeocodeFetch = useCallback(
    async (
      itemsToFetch: Array<{ key: string; city: string; district: string; street: string }>,
      citiesToFetch: string[],
      requestSig: string
    ) => {
      if (!mapsApiKey || (itemsToFetch.length === 0 && citiesToFetch.length === 0)) return;
      if (inFlightKeyRef.current === requestSig || lastFetchedRequestKeyRef.current === requestSig) {
        return;
      }

      inFlightKeyRef.current = requestSig;
      setGeocodingLoading(true);
      setGeocodingError(null);

      try {
        const res = await authorizedFetch('/api/maps/geocode-orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: itemsToFetch, cities: citiesToFetch }),
        });

        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          locations?: Record<string, GeocodedLocation>;
          cityCenters?: Record<string, { lat: number; lng: number }>;
          warning?: string;
          error?: { status?: string; message?: string };
        };

        if (isQuotaExceededPayload(res.status, data)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          lastFetchedRequestKeyRef.current = requestSig;
          for (const item of itemsToFetch) {
            failedAttemptKeysRef.current[item.key] = true;
          }
          setGeocodingError('Превышен лимит запросов Google Maps API. Попробуйте позже.');
          return;
        }

        if (!res.ok) {
          lastFetchedRequestKeyRef.current = requestSig;
          for (const item of itemsToFetch) {
            failedAttemptKeysRef.current[item.key] = true;
          }
          setGeocodingError(
            data.error?.message || 'Не удалось определить координаты заказов на карте.'
          );
          return;
        }

        const nextLocations = data.locations || {};
        const nextCenters = data.cityCenters || {};

        setGeoLocations((prev) => ({ ...prev, ...nextLocations }));
        setCityCenters((prev) => ({ ...prev, ...nextCenters }));
        lastFetchedRequestKeyRef.current = requestSig;

        for (const item of itemsToFetch) {
          if (!nextLocations[item.key]) {
            failedAttemptKeysRef.current[item.key] = true;
          }
        }

        if (Object.keys(nextLocations).length === 0 && data.warning) {
          setGeocodingError(data.warning);
        }
      } catch {
        lastFetchedRequestKeyRef.current = requestSig;
        for (const item of itemsToFetch) {
          failedAttemptKeysRef.current[item.key] = true;
        }
        setGeocodingError('Ошибка соединения при геокодировании адресов заказов.');
      } finally {
        if (inFlightKeyRef.current === requestSig) {
          inFlightKeyRef.current = null;
        }
        setGeocodingLoading(false);
      }
    },
    [mapsApiKey]
  );

  useEffect(() => {
    if (!pendingRequestKey || !mapsApiKey) return;
    const citiesToFetch = needsMasterCityCenter ? [normalizeCity(activeMasterCity)] : [];
    void runGeocodeFetch(pendingItems, citiesToFetch, pendingRequestKey);
  }, [pendingRequestKey, mapsApiKey, pendingItems, needsMasterCityCenter, activeMasterCity, runGeocodeFetch]);

  const handleRetryGeocode = () => {
    failedAttemptKeysRef.current = {};
    lastFetchedRequestKeyRef.current = null;
    inFlightKeyRef.current = null;
    const citiesToFetch = needsMasterCityCenter ? [normalizeCity(activeMasterCity)] : [];
    if (pendingItems.length > 0 || citiesToFetch.length > 0) {
      void runGeocodeFetch(pendingItems, citiesToFetch, `${pendingRequestKey}#retry#${Date.now()}`);
    }
  };

  const markerItems = useMemo<OrderMarkerItem[]>(() => {
    const resolved: Array<{
      id: string;
      order: Order;
      lat: number;
      lng: number;
      precision: 'street' | 'city';
    }> = [];

    for (const order of mapOrders) {
      const key = buildOrderGeocodeCacheKey(order);
      const loc = geoLocations[key];
      if (loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lng)) {
        resolved.push({
          id: order.id,
          order,
          lat: loc.lat,
          lng: loc.lng,
          precision: loc.precision,
        });
      }
    }

    return deconflictMarkerPositions(resolved);
  }, [mapOrders, geoLocations]);

  const selectedMarker = useMemo(
    () => (selectedOrderId ? markerItems.find((m) => m.id === selectedOrderId) ?? null : null),
    [markerItems, selectedOrderId]
  );

  useEffect(() => {
    if (selectedOrderId && !mapOrders.some((o) => o.id === selectedOrderId)) {
      setSelectedOrderId(null);
      setSelectedMarkerEl(null);
    }
  }, [mapOrders, selectedOrderId]);

  const handleSelectCityChip = (city: string | null) => {
    setSelectedOrderId(null);
    setSelectedMarkerEl(null);
    if (city === null) {
      onChangeCityScope('all');
      setFocusedCity(null);
      setFitTrigger((n) => n + 1);
      return;
    }
    if (citiesMatch(city, activeMasterCity)) {
      setFocusedCity(city);
      setFitTrigger((n) => n + 1);
      return;
    }
    onChangeCityScope('all');
    setFocusedCity(city);
    setFitTrigger((n) => n + 1);
  };

  const handleMarkerInstance = useCallback(
    (orderId: string, marker: AdvancedMarkerElement | null) => {
      if (marker) {
        markerInstancesRef.current[orderId] = marker;
      } else {
        delete markerInstancesRef.current[orderId];
      }
    },
    []
  );

  const handleMarkerClick = useCallback(
    (order: Order, marker: AdvancedMarkerElement | null) => {
      setSelectedOrderId(order.id);
      setSelectedMarkerEl(marker);
      setFitTrigger(0);
    },
    []
  );

  const handleFocusOrderFromList = (order: Order) => {
    setSelectedOrderId(order.id);
    setSelectedMarkerEl(markerInstancesRef.current[order.id] ?? null);
    setFitTrigger(0);
  };

  const defaultCenter = useMemo(() => {
    const masterCenter = Object.entries(cityCenters).find(([city]) =>
      citiesMatch(city, activeMasterCity)
    )?.[1];
    if (masterCenter) return masterCenter;
    if (markerItems.length > 0) {
      return { lat: markerItems[0].displayLat, lng: markerItems[0].displayLng };
    }
    const firstCityCenter = Object.values(cityCenters)[0];
    if (firstCityCenter) return firstCityCenter;
    return { lat: 0, lng: 0 };
  }, [cityCenters, activeMasterCity, markerItems]);

  const hasResolvedInitialViewport =
    markerItems.length > 0 || Object.keys(cityCenters).length > 0;

  const isMapScriptError =
    mapApiStatus === APILoadingStatus.FAILED || mapApiStatus === APILoadingStatus.AUTH_FAILURE;

  const handleRetryMapLoad = () => {
    setMapApiStatus(APILoadingStatus.NOT_LOADED);
    setMapRetryNonce((n) => n + 1);
  };

  if (!configChecked) {
    return (
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center space-y-2">
        <RefreshCw className="w-6 h-6 text-sky-700 dark:text-sky-400 mx-auto animate-spin" aria-hidden="true" />
        <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
          Подключаем карту заказов...
        </p>
      </div>
    );
  }

  if (!mapsApiKey) {
    return (
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 text-center space-y-3">
        <MapPin className="w-8 h-8 text-slate-400 mx-auto" aria-hidden="true" />
        <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
          Ключ Google Maps API не настроен
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Добавьте переменную окружения VITE_GOOGLE_MAPS_API_KEY, чтобы просматривать заказы на карте.
        </p>
        {onSwitchToList && (
          <button
            type="button"
            onClick={onSwitchToList}
            className="min-h-[40px] px-4 rounded-xl bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <List className="w-4 h-4" aria-hidden="true" />
            <span>Вернуться к списку заказов</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="orders-map-view">
      {/* City Quick-Navigator Strip */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 sm:px-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
            <Compass className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <span>Города с заказами на бирже</span>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            {geocodingLoading && (
              <span className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-400 font-semibold">
                <RefreshCw className="w-3 h-3 animate-spin" aria-hidden="true" />
                Определяем адреса...
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-600 inline-block" />
              Срочно
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-sky-700 inline-block" />
              Планово
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
          <button
            type="button"
            onClick={() => handleSelectCityChip(null)}
            aria-pressed={cityScope === 'all' && focusedCity === null}
            className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              cityScope === 'all' && focusedCity === null
                ? 'border-sky-700 bg-sky-700 text-white'
                : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Globe className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Все города</span>
            <span className="font-mono-num opacity-85">({allSearchingOrders.length})</span>
          </button>

          {citySummaries.map((summary) => {
            const isSelectedCity =
              (cityScope === 'my_city' && citiesMatch(summary.city, activeMasterCity)) ||
              (focusedCity !== null && citiesMatch(summary.city, focusedCity));
            return (
              <button
                key={summary.city}
                type="button"
                onClick={() => handleSelectCityChip(summary.city)}
                aria-pressed={isSelectedCity}
                className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  isSelectedCity
                    ? 'border-sky-700 bg-sky-50 dark:bg-sky-950/50 text-sky-900 dark:text-sky-200'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <MapPin className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400 shrink-0" aria-hidden="true" />
                <span>г. {summary.city}</span>
                <span className="font-mono-num font-bold">({summary.totalCount})</span>
                {summary.emergencyCount > 0 && (
                  <span
                    title={`Срочных заказов: ${summary.emergencyCount}`}
                    className="w-2 h-2 rounded-full bg-amber-600 shrink-0"
                  />
                )}
              </button>
            );
          })}
        </div>

        {geocodingError && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
            <span>{geocodingError}</span>
            <button
              type="button"
              onClick={handleRetryGeocode}
              className="min-h-[32px] px-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
            >
              Повторить
            </button>
          </div>
        )}
      </div>

      {/* Main Split: Interactive Google Map + Synchronized Order List */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div
          className={`lg:col-span-8 relative w-full rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 ${
            isMapScriptError ? 'min-h-[260px] lg:h-[460px]' : 'h-[380px] sm:h-[460px]'
          }`}
        >
          {isMapScriptError ? (
            <div
              role="alert"
              className="h-full w-full flex flex-col p-4 sm:p-5 bg-white dark:bg-slate-900 overflow-y-auto gap-3"
            >
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-3.5 flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1 text-xs">
                  <div className="font-bold text-amber-950 dark:text-amber-200">
                    {mapApiStatus === APILoadingStatus.AUTH_FAILURE
                      ? 'Карта Google Maps заблокирована настройками ключа или лимитом'
                      : 'Не удалось загрузить карту Google Maps на этом устройстве'}
                  </div>
                  <p className="text-amber-900 dark:text-amber-300 leading-relaxed">
                    {mapApiStatus === APILoadingStatus.AUTH_FAILURE
                      ? 'Проверьте ограничения HTTP-доменов для ключа Google Maps API или откройте точку заказа напрямую в приложении Карт.'
                      : 'Возможна проблема с сетью, VPN или блокировщиком на телефоне. Вы можете открыть адрес в приложении Карт или выбрать заказ из списка.'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleRetryMapLoad}
                  className="min-h-[40px] px-3.5 rounded-xl bg-sky-700 hover:bg-sky-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Повторить загрузку карты</span>
                </button>
                {onSwitchToList && (
                  <button
                    type="button"
                    onClick={onSwitchToList}
                    className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <List className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Открыть списком</span>
                  </button>
                )}
              </div>

              {mapOrders.length > 0 && (
                <div className="space-y-2 flex-1 min-h-0 overflow-y-auto">
                  <div className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                    Быстрые ссылки на адреса ({mapOrders.length}):
                  </div>
                  <div className="space-y-1.5">
                    {mapOrders.slice(0, 5).map((order) => {
                      const geo = geoLocations[buildOrderGeocodeCacheKey(order)];
                      const queryText = geo
                        ? `${geo.lat},${geo.lng}`
                        : `г. ${normalizeCity(order.city)}, ${maskAddressForExchange(order.district, order.street)}`;
                      const externalMapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(queryText)}`;
                      return (
                        <div
                          key={order.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                              {order.number} · {formatRub(order.totalPrice)}
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                              г. {normalizeCity(order.city)} · {maskAddressForExchange(order.district, order.street)}
                            </div>
                          </div>
                          <a
                            href={externalMapUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-sky-700 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                          >
                            <span>На карте</span>
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <APIProvider
              key={mapRetryNonce}
              apiKey={mapsApiKey}
              libraries={['marker']}
              language="ru"
              region="RU"
              authReferrerPolicy="origin"
            >
              <MapApiStatusObserver onStatusChange={setMapApiStatus} />
              <GoogleMap
                mapId="DEMO_MAP_ID"
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                defaultCenter={defaultCenter}
                defaultZoom={hasResolvedInitialViewport ? 11 : 2}
                gestureHandling="greedy"
                streetViewControl={false}
                mapTypeControl={false}
                fullscreenControl={true}
                colorScheme="LIGHT"
                className="w-full h-full"
              onClick={() => {
                setSelectedOrderId(null);
                setSelectedMarkerEl(null);
              }}
            >
              <MapViewportController
                markers={markerItems}
                selectedOrderId={selectedOrderId}
                focusedCity={focusedCity}
                cityCenters={cityCenters}
                fitTrigger={fitTrigger}
              />

              {markerItems.map((item, idx) => {
                const isSelected = item.id === selectedOrderId;
                const zIndex = isSelected
                  ? 1000
                  : item.order.urgency === 'emergency'
                  ? 500 + idx
                  : 100 + idx;

                return (
                  <AdvancedOrderMarker
                    key={item.id}
                    item={item}
                    isSelected={isSelected}
                    zIndex={zIndex}
                    onSelect={handleMarkerClick}
                    onMarkerInstance={handleMarkerInstance}
                  />
                );
              })}

              {selectedMarker && (() => {
                const order = selectedMarker.order;
                const sender = order.senderMasterId
                  ? masters.find((m) => m.id === order.senderMasterId)
                  : undefined;
                const senderName = order.senderMasterName ?? sender?.fullName;
                const senderRating = order.senderMasterRating ?? sender?.rating;
                const senderRatingLabel = formatMasterRatingDisplay(
                  senderRating,
                  sender?.reviewsCount
                ).valueLabel;
                const senderLeagueId =
                  order.senderMasterLeague ??
                  (sender ? getMasterLeague(getMasterXp(sender)).id : undefined);
                const senderLeagueBadge =
                  senderLeagueId === 'legend'
                    ? 'Легенда'
                    : senderLeagueId === 'profi'
                    ? 'Профи'
                    : null;
                const econ = calculateLeadEconomics(
                  order.totalPrice,
                  order.source,
                  settings,
                  activeMaster
                );
                const claimCheck = canMasterClaimOrder(activeMaster, order, settings);
                const anchorEl =
                  selectedMarkerEl ?? markerInstancesRef.current[order.id] ?? null;

                return (
                  <InfoWindow
                    anchor={anchorEl || undefined}
                    position={
                      anchorEl
                        ? undefined
                        : { lat: selectedMarker.displayLat, lng: selectedMarker.displayLng }
                    }
                    maxWidth={310}
                    headerContent={
                      <div className="flex items-center gap-2 text-xs pr-2">
                        {order.isTurbo && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-extrabold">
                            ⚡ Турбо
                          </span>
                        )}
                        <span className="font-extrabold font-mono-num text-slate-900">
                          {order.number}
                        </span>
                        <span
                          className={`font-bold ${
                            order.urgency === 'emergency' ? 'text-amber-700' : 'text-sky-700'
                          }`}
                        >
                          {order.urgency === 'emergency' ? 'Срочно / Авария' : 'Планово'}
                        </span>
                      </div>
                    }
                    onCloseClick={() => {
                      setSelectedOrderId(null);
                      setSelectedMarkerEl(null);
                    }}
                  >
                    <div className="space-y-1.5 pr-1.5 text-slate-900 max-w-[245px]">
                      <div className="text-[13px] font-bold leading-snug text-slate-900">
                        {order.items.map((i) => i.title).join(' + ')}
                      </div>

                      <div className="text-xs text-slate-700 flex items-start gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-sky-700 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>
                          г. {normalizeCity(order.city)} ·{' '}
                          {maskAddressForExchange(order.district, order.street)}
                        </span>
                      </div>

                      {selectedMarker.precision === 'city' && (
                        <div className="text-[11px] text-slate-500">
                          Точка показана по центру города (квартира и телефон скрыты до взятия).
                        </div>
                      )}

                      <div className="text-[11px] text-slate-600">
                        {order.leadChannel === 'avito' && senderName
                          ? `Авито-партнер · от ${senderName}${senderLeagueBadge ? ` [${senderLeagueBadge}]` : ''} (★ ${senderRatingLabel})`
                          : order.source === 'master' && senderName
                          ? `От мастера: ${senderName}${senderLeagueBadge ? ` [${senderLeagueBadge}]` : ''} (★ ${senderRatingLabel})`
                          : 'От клиента напрямую'}
                      </div>

                      <div className="pt-1 border-t border-slate-200 flex items-center justify-between gap-2">
                        <div>
                          <div className="text-[10px] text-slate-500">По прайсу</div>
                          <div className="text-sm font-extrabold font-mono-num text-slate-900">
                            {formatRub(order.totalPrice)}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] text-slate-500">Комиссия</div>
                          <div className="text-xs font-bold font-mono-num text-slate-700">
                            {formatRub(econ.executorTotalDebt)}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={!claimCheck.allowed}
                        onClick={() => void onClaimOrder(order)}
                        className={`w-full min-h-[36px] px-3 rounded-lg text-xs font-bold transition-colors ${
                          claimCheck.allowed
                            ? 'bg-sky-700 hover:bg-sky-800 text-white cursor-pointer'
                            : 'bg-slate-200 text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        Забрать заказ
                      </button>
                      {!claimCheck.allowed && claimCheck.reason && (
                        <p className="text-[11px] text-rose-700 font-medium">{claimCheck.reason}</p>
                      )}
                    </div>
                  </InfoWindow>
                );
              })()}
            </GoogleMap>
          </APIProvider>
          )}

          {/* Subtle floating recenter button */}
          {!isMapScriptError && (
            <button
              type="button"
              onClick={() => {
                setSelectedOrderId(null);
                setSelectedMarkerEl(null);
                setFitTrigger((n) => n + 1);
              }}
              aria-label="Показать все метки в выбранной области"
              className="absolute bottom-3 left-3 z-10 min-h-[40px] px-3 rounded-xl bg-white/95 hover:bg-white text-slate-800 border border-slate-200 shadow-md text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <LocateFixed className="w-4 h-4 text-sky-700" aria-hidden="true" />
              <span>Обзор</span>
            </button>
          )}
        </div>

        {/* Synchronized Order Selector Rail */}
        <div className="lg:col-span-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 flex flex-col gap-3 lg:h-[460px]">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
                {focusedCity ? `г. ${focusedCity}` : 'Все города'}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Нажмите на заказ, чтобы подсветить точку на карте
              </p>
            </div>
            <span className="text-xs font-bold font-mono-num text-sky-700 dark:text-sky-400">
              {mapOrders.length} шт.
            </span>
          </div>

          {mapOrders.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-4 space-y-2">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                В выбранной области нет заказов по текущему фильтру.
              </p>
              <button
                type="button"
                onClick={() => handleSelectCityChip(null)}
                className="min-h-[40px] px-3.5 rounded-xl bg-sky-700 text-white text-xs font-semibold hover:bg-sky-800 cursor-pointer"
              >
                Показать все города
              </button>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto space-y-2.5 pr-0.5">
              {mapOrders.map((order) => {
                const isSelected = order.id === selectedOrderId;
                const claimCheck = canMasterClaimOrder(activeMaster, order, settings);
                const econ = calculateLeadEconomics(
                  order.totalPrice,
                  order.source,
                  settings,
                  activeMaster
                );
                const hasCoords = Boolean(geoLocations[buildOrderGeocodeCacheKey(order)]);

                return (
                  <div
                    key={order.id}
                    className={`p-3 rounded-xl border transition-colors space-y-2.5 ${
                      isSelected
                        ? 'border-sky-600 bg-sky-50/70 dark:bg-sky-950/30 dark:border-sky-500'
                        : order.isTurbo
                        ? 'border-amber-400 bg-amber-50/50 dark:bg-amber-950/20 dark:border-amber-600'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleFocusOrderFromList(order)}
                      className="w-full text-left space-y-1.5 cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-bold font-mono-num text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5">
                          {order.isTurbo && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-800 dark:text-amber-300 font-extrabold text-[10px]">
                              ⚡ Турбо
                            </span>
                          )}
                          <span>
                            {order.number}
                            {order.leadChannel === 'avito' && ' · Авито'}
                          </span>
                        </span>
                        <span
                          className={`font-bold ${
                            order.urgency === 'emergency'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {order.urgency === 'emergency' ? 'Срочно' : 'Планово'}
                        </span>
                      </div>

                      <div className="text-xs font-bold text-slate-900 dark:text-slate-100 leading-snug">
                        {order.items.map((i) => i.title).join(' + ')}
                      </div>

                      <div className="flex items-start gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                        <MapPin className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>
                          г. {normalizeCity(order.city)} ·{' '}
                          {maskAddressForExchange(order.district, order.street)}
                        </span>
                      </div>
                    </button>

                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70 dark:border-slate-800">
                      <div>
                        <div className="text-sm font-extrabold font-mono-num text-slate-900 dark:text-slate-100">
                          {formatRub(order.totalPrice)}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono-num">
                          Комиссия: {formatRub(econ.executorTotalDebt)}
                          {!hasCoords && !geocodingLoading ? ' · без координат' : ''}
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={!claimCheck.allowed}
                        onClick={() => void onClaimOrder(order)}
                        className={`min-h-[38px] px-3 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
                          claimCheck.allowed
                            ? 'bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white cursor-pointer'
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        Забрать заказ
                      </button>
                    </div>
                    {!claimCheck.allowed && claimCheck.reason && isSelected && (
                      <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                        {claimCheck.reason}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
