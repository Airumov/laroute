import { parseRoutePdf } from './pdfParser.js';
import { geocodeStops, geocodeSingleAddress, setManualCoords, detectMainCity, isPointInDeliveryZone } from './geocoder.js';
import {
  buildIntervalColorMap,
  groupOrdersIntoStops,
  recomputeStopMetrics,
  analyzeOutliersAndRoute,
  parseIntervalMinutes,
  formatMinutesAsTime,
  matchPvzPoint
} from './routeAnalyzer.js';
import { fetchRoadRoute } from './osrmRouter.js';
import { DEMO_ROUTE_DATA } from './demoData.js';
import {
  getLearnedSpeedKmh,
  getLearnerStats,
  recordFieldDelivery,
  resetLearnerStats
} from './routeLearner.js';
import {
  getReschedulePhoneHashes,
  matchStopRescheduleClient,
  matchOrderReschedulePhone
} from './rescheduleClients.js';

// ---------- SVG-иконки: единый линейный набор (stroke, currentColor) ----------
const IC_PATHS = {
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  trash: '<path d="M4 7h16M10 7V5.5A1.5 1.5 0 0111.5 4h1A1.5 1.5 0 0114 5.5V7M6.5 7l1 12.5h9L17.5 7M10.5 10.5v6M13.5 10.5v6"/>',
  undo: '<path d="M9 14l-4.2-4.2L9 5.6M5.2 9.8H13a6 6 0 016 6V17"/>',
  compass: '<circle cx="12" cy="12" r="8.6"/><path d="M15.3 8.7l-1.9 4.7-4.7 1.9 1.9-4.7z"/>',
  ruler: '<path d="M3.8 14.2L14.2 3.8l6 6L9.8 20.2zM8 10.2l1.8 1.8M11 7.2l1.8 1.8"/>',
  pin: '<path d="M12 21s-6.4-5.1-6.4-9.9A6.4 6.4 0 0112 4.6a6.4 6.4 0 016.4 6.5c0 4.8-6.4 9.9-6.4 9.9z"/><circle cx="12" cy="11" r="2.1"/>',
  box: '<path d="M4 8l8-4.2L20 8v8l-8 4.2L4 16zM4 8l8 4.2L20 8M12 12.2v8"/>',
  warn: '<path d="M12 4.2L2.8 19.6h18.4L12 4.2zM12 10v4.2M12 16.9v.4"/>',
  alert: '<circle cx="12" cy="12" r="8.6"/><path d="M12 7.8v4.8M12 16v.4"/>',
  question: '<circle cx="12" cy="12" r="8.6"/><path d="M9.9 9.5a2.3 2.3 0 112.6 2.4c-.5.2-.9.6-.9 1.3M12 16.2v.3"/>',
  repeat: '<path d="M17 2.5l3.5 3.5L17 9.5M20.5 6H9.5a5.5 5.5 0 00-5.5 5.5M7 21.5L3.5 18 7 14.5M3.5 18h11a5.5 5.5 0 005.5-5.5"/>',
  chat: '<path d="M20.5 11.5a8 8 0 01-11.4 7.2L4 20l1.3-4.1A8 8 0 1120.5 11.5z"/>',
  phone: '<path d="M5.2 4.2h3.4l1.4 3.8-2 1.6a11.5 11.5 0 006.4 6.4l1.6-2 3.8 1.4v3.4a1.4 1.4 0 01-1.6 1.4A15.9 15.9 0 013.8 5.8a1.4 1.4 0 011.4-1.6z"/>',
  warehouse: '<path d="M3.5 20.5V9.2l8.5-4.7 8.5 4.7v11.3M8.5 20.5v-5.6h7v5.6M8.5 14.9h7"/>',
  flag: '<path d="M5.5 21V4.5M5.5 4.5h11.5l-2.4 3.8 2.4 3.8H5.5"/>',
  clock: '<circle cx="12" cy="12" r="8.6"/><path d="M12 7.5V12l3.4 2"/>',
  refresh: '<path d="M19.8 11.2A8 8 0 103.9 12.6M20.5 4.5v6.7h-6.7"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5.5 14.5V6.2A1.7 1.7 0 017.2 4.5h8.3"/>',
  truck: '<path d="M2.5 7.5H13v8.5H2.5zM13 10.5h3.8l3.7 3.3v2.2H13M6.8 19a1.7 1.7 0 100-3.4 1.7 1.7 0 000 3.4zM17.3 19a1.7 1.7 0 100-3.4 1.7 1.7 0 000 3.4z"/>',
  clipboard: '<rect x="6" y="5" width="12" height="15.5" rx="2"/><path d="M9.5 5a2 2 0 012-2h1a2 2 0 012 2M9.5 10h5M9.5 13.5h5M9.5 17h3"/>',
  bolt: '<path d="M13.2 3L5.5 13.6h5.1L9.8 21l7.7-10.6h-5.1z"/>',
  video: '<rect x="3" y="7" width="12" height="10" rx="2"/><path d="M15 10.6l5.5-3v8.8l-5.5-3"/>',
  users: '<circle cx="9" cy="8.6" r="3.1"/><path d="M3.8 20a5.4 5.4 0 0110.4 0M15.3 6.2a3.1 3.1 0 010 4.9M16.8 20h3.4a5 5 0 00-3.8-4.7"/>',
  heart: '<path d="M12 20.2S4.7 15.7 3 11.4A5.1 5.1 0 0112 6.9a5.1 5.1 0 019 4.5c-1.7 4.3-9 8.8-9 8.8z"/>',
  doc: '<path d="M6 3h8l4 4v14H6zM14 3v4h4M9.5 12h5M9.5 16h5"/>',
  eye: '<path d="M2.8 12S6.2 6 12 6s9.2 6 9.2 6-3.4 6-9.2 6-9.2-6-9.2-6z"/><circle cx="12" cy="12" r="2.7"/>',
  book: '<path d="M4 5.5A2.5 2.5 0 016.5 3H20v14.5H6.5A2.5 2.5 0 004 20zM4 18.5V20M8 7.5h8"/>',
  play: '<path d="M8.5 5.8l9.5 6.2-9.5 6.2z"/>',
  point: '<circle cx="12" cy="12" r="5" fill="currentColor" stroke="none"/>',
  edit: '<path d="M4.5 19.5l4.2-.9 9.4-9.4a2.1 2.1 0 00-3-3l-9.4 9.4zM14 6.6l2.9 2.9"/>',
  search: '<circle cx="11" cy="11" r="6.3"/><path d="M15.8 15.8l4.4 4.4"/>',
  chart: '<path d="M5 20v-6M10 20V8M15 20v-9M20 20v-4"/>'
};
const ic = (name, cls = 'ic') =>
  `<svg class="${cls}" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC_PATHS[name] || ''}</svg>`;
// ---------- конец SVG-иконки ----------

const DONE_STORAGE_KEY = 'routemap_done_orders_v1';
const REMOVED_STORAGE_KEY = 'routemap_removed_orders_v1';
const DAILY_SESSION_KEY = 'routemap_daily_session_v1';
const WAREHOUSE_STORAGE_KEY = 'routemap_warehouse_v1';
const PVZ_STORAGE_KEY = 'routemap_pvz_visible_v1';
const SMART_GPS_STORAGE_KEY = 'routemap_smart_gps_v1';
const SMART_GPS_HIDDEN_KEY = 'routemap_gps_hidden_v1';
const MAGNETIC_STORAGE_KEY = 'routemap_magnetic_focus_v1';
const SWAP_STORAGE_KEY = 'routemap_swap_detector_v1';
function loadMagneticFocusEnabled() {
  try {
    return localStorage.getItem(MAGNETIC_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}
const TELEMOST_URL = 'https://telemost.360.yandex.ru/join#e764e875-871e-4332-8ed4-59fa686af5e1';
const DEFAULT_WAREHOUSE = {
  address: 'Пермь, улица Чкалова, 7к',
  lat: 57.9847,
  lng: 56.2666
};

// Склады (утренний выезд / вечерний возврат) по городам: подставляются
// автоматически при загрузке маршрутника. Координаты взяты из локальных
// баз адресов — подстановка мгновенная и работает офлайн.
const WAREHOUSE_NNOVGOROD = { address: 'Нижний Новгород, улица Народная, 41д к1', lat: 56.33275, lng: 43.91947 };
const CITY_WAREHOUSES = {
  'пермь': { address: 'Пермь, улица Чкалова, 7к', lat: 57.9847, lng: 56.2666 },
  'уфа': { address: 'Уфа, улица Коралловая, 27', lat: 54.76979, lng: 55.95204 },
  'челябинск': { address: 'Челябинск, улица Карла Маркса, 131', lat: 55.16495, lng: 61.39424 },
  'казань': { address: 'Казань, Горьковское шоссе, 53г, корп. 5', lat: 55.82506, lng: 49.01906 },
  'екатеринбург': { address: 'Екатеринбург, улица Совхозная, 16', lat: 56.91007, lng: 60.62875 },
  'самара': { address: 'Самара, улица Авроры, 110 к1', lat: 53.19394, lng: 50.19017 },
  'нижний новгород': WAREHOUSE_NNOVGOROD,
  'н. новгород': WAREHOUSE_NNOVGOROD
};

// v 1.53.110: авто-депо для маршрутников по области без города в МЛ:
// если город не найден в CITY_WAREHOUSES, берём ближайшее депо к медиане
// геокодированных точек маршрута (в пределах DEPOT_AUTO_MAX_KM).
const DEPOT_AUTO_MAX_KM = 60;

function routeHaversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function routeMedianPoint(stops) {
  const pts = (Array.isArray(stops) ? stops : []).filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng));
  if (pts.length < 2) return null;
  const lats = pts.map((s) => s.lat).sort((a, b) => a - b);
  const lngs = pts.map((s) => s.lng).sort((a, b) => a - b);
  const mid = (arr) => (arr.length % 2 ? arr[(arr.length - 1) / 2] : (arr[arr.length / 2 - 1] + arr[arr.length / 2]) / 2);
  return { lat: mid(lats), lng: mid(lngs) };
}

function nearestDepotToMedian(stops) {
  const med = routeMedianPoint(stops);
  if (!med) return null;
  let best = null;
  let bestKm = Infinity;
  for (const wh of Object.values(CITY_WAREHOUSES)) {
    if (!wh || !Number.isFinite(wh.lat) || !Number.isFinite(wh.lng)) continue;
    const km = routeHaversineKm(med.lat, med.lng, wh.lat, wh.lng);
    if (km < bestKm) { bestKm = km; best = wh; }
  }
  return bestKm <= DEPOT_AUTO_MAX_KM ? best : null;
}

function loadWarehouse() {
  try {
    const raw = localStorage.getItem(WAREHOUSE_STORAGE_KEY);
    if (raw === null) return { ...DEFAULT_WAREHOUSE };
    return JSON.parse(raw);
  } catch {
    return { ...DEFAULT_WAREHOUSE };
  }
}

function saveWarehouse(wh) {
  try {
    if (wh) {
      localStorage.setItem(WAREHOUSE_STORAGE_KEY, JSON.stringify(wh));
    } else {
      localStorage.removeItem(WAREHOUSE_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

/** Подставляет склад выезда по определенному городу маршрутника. */
function applyCityWarehouse(stops) {
  try {
    if (!Array.isArray(stops) || !stops.length) return;
    const city = detectMainCity(stops);
    if (!city) return;
    const key = city.toLowerCase().replace(/ё/g, 'е').replace(/^(городской округ|город|гор|г)\s+/, '').trim();
    let wh = CITY_WAREHOUSES[key];
    if (!wh) {
      // v 1.53.110: город не из базы складов — ближайшее депо к медиане точек маршрута
      wh = nearestDepotToMedian(stops);
      if (!wh) return;
    }
    const current = (state.warehouse?.address || '').trim().toLowerCase().replace(/ё/g, 'е');
    const target = wh.address.trim().toLowerCase().replace(/ё/g, 'е');
    if (current === target) return;
    state.warehouse = { ...wh };
    state.warehouseAutoSet = true;
    saveWarehouse(state.warehouse);
    console.log(`[laRoute] Город ${city}: склад выезда установлен автоматически: ${wh.address}`);
  } catch {
    // автоподстановка склада не критична
  }
}

function loadSmartGpsEnabled() {
  try {
    return localStorage.getItem(SMART_GPS_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function loadGpsHiddenStops() {
  try {
    const arr = JSON.parse(sessionStorage.getItem(SMART_GPS_HIDDEN_KEY) || '[]');
    return Array.isArray(arr) ? new Set(arr) : new Set();
  } catch {
    return new Set();
  }
}

const state = {
  isRouteLoading: false,
  meta: null,
  orders: [],
  stops: [],
  intervalColors: {},
  analysis: { center: null, totalRouteKm: 0, firstStopKm: 0, returnKm: 0, outliersCount: 0, geocodedCount: 0, logisticsTips: [] },
  activeTab: 'map',
  activeFilter: 'all', // 'all' | 'outlier' | 'priority' | 'undone'
  selectedIntervals: new Set(),
  searchQuery: '',
  sortBy: 'recommended',
  showRouteLine: false,
  outlierThresholdKm: 7.0,
  serviceMinPerOrder: 10,
  shiftStartMin: 9 * 60,
  warehouse: loadWarehouse(),
  warehouseAutoSet: false,
  returnToWarehouse: false,
  pickingStopId: null,
  openPopupStopId: null,
  osrmRoute: null,
  osrmLoading: false,
  lastDelivered: null,
  workMode: 'planning', // 'planning' | 'delivery'
  reschedulePhoneHashes: getReschedulePhoneHashes(), // хеши телефонов, часто переносящих заказы
  isDemoRoute: false,
  doneOrders: loadDoneOrders(),
  removedOrders: loadRemovedOrders(),
  showPvz: loadPvzVisible(), // тумблер слоя ПВЗ (по умолчанию включён)
  swapDetector: loadSwapDetector(), // детектор риска подмен — включён по умолчанию (v1.043)
  smartGps: loadSmartGpsEnabled(), // умная подсказка GPS — выключена по умолчанию (BETA)
  magneticFocus: loadMagneticFocusEnabled(), // магнитный фокус у подъезда — выключен по умолчанию (BETA)
  magneticTarget: null, // ближайшая активная точка в радиусе 50 м: { id, distanceM }
  gpsHiddenStops: loadGpsHiddenStops(), // скрытые подсказки GPS — на текущую сессию/маршрут
  pvzPoints: [], // справочный слой ПВЗ (Пермь)
  cancelledOrders: new Set(),
  geocodeAbort: null
};

// v1.041-fix: GPS-опции взаимоисключающие — если после старого обновления включены обе,
// оставляем всплывающую подсказку GPS, магнитный фокус выключаем
if (state.smartGps && state.magneticFocus) {
  state.magneticFocus = false;
  try {
    localStorage.setItem(MAGNETIC_STORAGE_KEY, '0');
  } catch {
    // ignore
  }
}

// DOM Elements
const els = {
  brandHomeBtn: document.getElementById('brandHomeBtn'),
  pdfInput: document.getElementById('pdfInput'),
  topbarActions: document.getElementById('topbarActions'),
  btnDemoEmpty: document.getElementById('btnDemoEmpty'),
  btnResumeRoute: document.getElementById('btnResumeRoute'),
  btnLearnerStatus: document.getElementById('btnLearnerStatus'),
  learnerModal: document.getElementById('learnerModal'),
  learnerModalBody: document.getElementById('learnerModalBody'),
  learnerStatusBadge: document.getElementById('learnerStatusBadge'),
  btnCloseLearner: document.getElementById('btnCloseLearner'),
  btnLearnerOk: document.getElementById('btnLearnerOk'),
  btnResetLearner: document.getElementById('btnResetLearner'),
  routeMeta: document.getElementById('routeMeta'),
  progressBanner: document.getElementById('progressBanner'),
  progressText: document.getElementById('progressText'),
  progressBar: document.getElementById('progressBar'),
  routeLoadingOverlay: document.getElementById('routeLoadingOverlay'),
  routeLoadingTitle: document.getElementById('routeLoadingTitle'),
  routeLoadingSubtitle: document.getElementById('routeLoadingSubtitle'),
  routeLoadingBar: document.getElementById('routeLoadingBar'),
  btnCancelLoading: document.getElementById('btnCancelLoading'),
  supportToast: document.getElementById('supportToast'),
  btnSupportToastGo: document.getElementById('btnSupportToastGo'),
  btnSupportToastClose: document.getElementById('btnSupportToastClose'),
  guideModal: document.getElementById('guideModal'),
  btnGuideTop: document.getElementById('btnGuideTop'),
  btnGuideEmpty: document.getElementById('btnGuideEmpty'),
  btnCloseGuide: document.getElementById('btnCloseGuide'),
  btnGuideOk: document.getElementById('btnGuideOk'),
  btnGuideTryDemo: document.getElementById('btnGuideTryDemo'),
  mapSearchBox: document.getElementById('mapSearchBox'),
  mapSearchInput: document.getElementById('mapSearchInput'),
  btnMapSearchGo: document.getElementById('btnMapSearchGo'),
  btnMapSearchClose: document.getElementById('btnMapSearchClose'),
  btnWhatsNewEmpty: document.getElementById('btnWhatsNewEmpty'),
  whatsNewBadgePill: document.getElementById('whatsNewBadgePill'),
  whatsNewModal: document.getElementById('whatsNewModal'),
  whatsNewBadge: document.getElementById('whatsNewBadge'),
  whatsNewList: document.getElementById('whatsNewList'),
  btnCloseWhatsNew: document.getElementById('btnCloseWhatsNew'),
  btnWhatsNewOk: document.getElementById('btnWhatsNewOk'),
  btnCancelGeocode: document.getElementById('btnCancelGeocode'),
  controlsBar: document.getElementById('controlsBar'),
  statsRow: document.getElementById('statsRow'),
  trafficLightBar: document.getElementById('trafficLightBar'),
  liveStatusBar: document.getElementById('liveStatusBar'),
  filterRow: document.getElementById('filterRow'),
  emptyState: document.getElementById('emptyState'),
  viewMap: document.getElementById('viewMap'),
  viewList: document.getElementById('viewList'),
  viewAnalytics: document.getElementById('viewAnalytics'),
  viewSettings: document.getElementById('viewSettings'),
  bottomNav: document.getElementById('bottomNav'),
  outlierBadge: document.getElementById('outlierBadge'),
  btnToggleRoute: document.getElementById('btnToggleRoute'),
  pickBanner: document.getElementById('pickBanner'),
  pickBannerText: document.getElementById('pickBannerText'),
  btnCancelPick: document.getElementById('btnCancelPick'),
  searchInput: document.getElementById('searchInput'),
  sortSelect: document.getElementById('sortSelect'),
  stopsList: document.getElementById('stopsList'),
  analyticsContent: document.getElementById('analyticsContent'),
  settingsContent: document.getElementById('settingsContent')
};

// Leaflet Map
let map = null;
let markersLayer = null;
let routeLayer = null;
let outlierLinesLayer = null;
let pvzLayer = null; // справочный слой ПВЗ — отдельно от клиентских маркеров
let routeCanvasRenderer = null; // v 1.51.91: аппаратный canvas-рендерер для линий маршрута
let pvzMarkersById = new Map(); // v 1.51.91: инкрементальные маркеры ПВЗ
let mapSearchMarker = null;

function initMap() {
  if (map) return;
  L.Popup.prototype.options.maxWidth = 340;
  map = L.map('map', {
    zoomControl: true,
    attributionControl: false,
    zoomSnap: 0.25,
    zoomDelta: 0.5,
    wheelPxPerZoomLevel: 120,
    inertia: true,
  }).setView([58.0105, 56.2502], 11);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19
  }).addTo(map);

  outlierLinesLayer = L.layerGroup().addTo(map);
  routeLayer = L.layerGroup().addTo(map);
  markersLayer = L.layerGroup().addTo(map);
  pvzLayer = L.layerGroup().addTo(map);
  // v 1.51.91: аппаратный canvas-рендерер для линий маршрута и выбросов
  routeCanvasRenderer = L.canvas({ padding: 0.5 });
  // v 1.51.91: ПВЗ — перерисовка по видимой области при сдвиге/зуме карты
  map.on('moveend', renderPvzLayer);
  map.on('zoomend', renderPvzLayer);

  map.on('popupopen', () => {
    document.getElementById('viewMap')?.classList.add('has-open-popup');
  });
  map.on('popupclose', () => {
    document.getElementById('viewMap')?.classList.remove('has-open-popup');
  });

  map.on('click', (e) => {
    if (!state.pickingStopId) return;
    const stop = state.stops.find((s) => s.id === state.pickingStopId);
    if (stop) {
      stop.lat = e.latlng.lat;
      stop.lng = e.latlng.lng;
      stop.geocodeStatus = 'manual';
      setManualCoords(stop.normAddress, stop.lat, stop.lng);
      cancelPickOnMap();
      recalculateAnalysis();
      renderAll();
      saveDailySession();
      if (state.showRouteLine) updateRoadRoute();
    }
  });
}

function startPickOnMap(stopId, keepPopupOpen = false) {
  if (state.pickingStopId === stopId) {
    cancelPickOnMap();
    return;
  }
  const stop = state.stops.find((s) => s.id === stopId);
  if (!stop) return;
  state.pickingStopId = stopId;
  els.pickBannerText.textContent = `Кликните на карте, чтобы поставить точку: ${stop.normAddress}`;
  els.pickBanner.classList.remove('hidden');
  document.getElementById('map')?.classList.add('map-picking');
  switchTab('map');
  if (map) {
    if (!keepPopupOpen) {
      map.closePopup();
    }
    if (stop.lat != null && stop.lng != null) {
      map.setView([stop.lat, stop.lng], Math.max(map.getZoom() || 15, 15));
    }
  }
}

function cancelPickOnMap() {
  state.pickingStopId = null;
  els.pickBanner.classList.add('hidden');
  document.getElementById('map')?.classList.remove('map-picking');
}

function getOrderedWaypoints() {
  const withCoords = getFilteredStops().filter((s) => s.lat != null && s.lng != null && !isStopClosed(s));
  const ordered = [...withCoords].sort((a, b) => (a.recommendedIndex || 9999) - (b.recommendedIndex || 9999));
  const pts = [];
  if (state.lastDelivered?.lat != null && state.lastDelivered?.lng != null) {
    pts.push({ lat: state.lastDelivered.lat, lng: state.lastDelivered.lng });
  } else if (state.warehouse?.lat != null && state.warehouse?.lng != null) {
    pts.push({ lat: state.warehouse.lat, lng: state.warehouse.lng });
  }
  for (const s of ordered) {
    pts.push({ lat: s.lat, lng: s.lng });
  }
  if (state.returnToWarehouse && state.warehouse?.lat != null && state.warehouse?.lng != null) {
    pts.push({ lat: state.warehouse.lat, lng: state.warehouse.lng });
  }
  return pts;
}

// v 1.51.88: точечное обновление линии маршрута и метки кнопки без полного renderMap
// v 1.51.91: прореживание геометрии OSRM для отрисовки — шаг >= minStepMeters,
// первую и последнюю точку сохраняем всегда; дистанция distanceKm не меняется
function thinOsrmCoords(coords, minStepMeters = 15) {
  if (!Array.isArray(coords) || coords.length < 3) return coords;
  const out = [coords[0]];
  let last = coords[0];
  const mPerDeg = 111320;
  for (let i = 1; i < coords.length; i++) {
    const p = coords[i];
    const dx = (p[1] - last[1]) * mPerDeg * Math.cos((p[0] * Math.PI) / 180);
    const dy = (p[0] - last[0]) * mPerDeg;
    if (Math.hypot(dx, dy) >= minStepMeters) {
      out.push(p);
      last = p;
    }
  }
  if (out[out.length - 1] !== coords[coords.length - 1]) out.push(coords[coords.length - 1]);
  return out;
}

function updateRouteOverlayOnly() {
  if (routeLayer) routeLayer.clearLayers();
  if (state.showRouteLine) {
    const wps = getOrderedWaypoints();
    if (wps.length > 1) {
      const osrmCoords = state.osrmRoute?.drawCoords || state.osrmRoute?.coords;
      const polyCoords =
        osrmCoords?.length > 1
          ? osrmCoords
          : wps.map((p) => [p.lat, p.lng]);
      L.polyline(polyCoords, {
        color: '#2563eb',
        weight: 4,
        opacity: 0.8,
        dashArray: state.osrmRoute?.coords ? null : '6, 6',
        renderer: routeCanvasRenderer,
        smoothFactor: 2.0
      }).addTo(routeLayer);
    }
  }
  updateRouteButtonLabel();
}

async function updateRoadRoute() {
  const waypoints = getOrderedWaypoints();
  if (!state.showRouteLine || waypoints.length < 2) {
    state.osrmRoute = null;
    state.osrmLoading = false;
    updateRouteOverlayOnly();
    renderMileageCard();
    return;
  }
  state.osrmLoading = true;
  renderMap();
  const res = await fetchRoadRoute(waypoints);
  state.osrmLoading = false;
  state.osrmRoute = res;
  // v 1.51.91: прореженная геометрия для отрисовки — один проход на ответ OSRM
  if (res && Array.isArray(res.coords)) res.drawCoords = thinOsrmCoords(res.coords, 15);
  if (res && Number.isFinite(res.distanceKm)) mileagePlanOsrmUpdate(res.distanceKm);
  updateRouteOverlayOnly();
  renderMileageCard();
}

function getLocalDayKey() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getRouteProgressKey(meta) {
  const datePart = String(meta?.date || '').trim();
  const idPart = String(meta?.shiftId || meta?.route || 'default').trim();
  return `${datePart}|${idPart}`;
}

function loadDailySession() {
  try {
    const raw = localStorage.getItem(DAILY_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.dayKey !== getLocalDayKey()) {
      localStorage.removeItem(DAILY_SESSION_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

let dailySessionDirty = false;
let dailySessionSaveTimer = null;
let dailySessionPendingPrimary = false;
// v 1.51.88: отложенная запись сессии — синхронный джанк сериализации убран из тапов
function saveDailySession(forcePrimary = false) {
  dailySessionDirty = true;
  if (forcePrimary) dailySessionPendingPrimary = true;
  if (dailySessionSaveTimer) return;
  dailySessionSaveTimer = setTimeout(() => {
    dailySessionSaveTimer = null;
    if (!dailySessionDirty) return;
    dailySessionDirty = false;
    const fp = dailySessionPendingPrimary;
    dailySessionPendingPrimary = false;
    saveDailySessionNow(fp);
  }, 350);
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'hidden') return;
  if (dailySessionSaveTimer) { clearTimeout(dailySessionSaveTimer); dailySessionSaveTimer = null; }
  if (dailySessionDirty) {
    dailySessionDirty = false;
    const fp = dailySessionPendingPrimary;
    dailySessionPendingPrimary = false;
    saveDailySessionNow(fp);
  }
});
function saveDailySessionNow(forcePrimary = false) {
  if (state.isDemoRoute || !state.orders.length) return;
  try {
    const dayKey = getLocalDayKey();
    const existing = loadDailySession() || {
      dayKey,
      primaryRoute: null,
      progressByRoute: {},
      cancelledByRoute: {},
      removedByRoute: {}
    };
    const routeKey = getRouteProgressKey(state.meta);
    existing.progressByRoute = existing.progressByRoute || {};
    existing.cancelledByRoute = existing.cancelledByRoute || {};
    existing.removedByRoute = existing.removedByRoute || {};
    existing.progressByRoute[routeKey] = [...state.doneOrders];
    existing.cancelledByRoute[routeKey] = [...state.cancelledOrders];
    existing.removedByRoute[routeKey] = [...state.removedOrders];

    const primaryKey = existing.primaryRoute?.routeKey;
    const primaryHasProgress = primaryKey && (existing.progressByRoute[primaryKey]?.length || 0) > 0;
    const shouldUpdatePrimary =
      forcePrimary || !existing.primaryRoute || primaryKey === routeKey || !primaryHasProgress;

    if (shouldUpdatePrimary) {
      // v 1.51.98: замороженный План хранится внутри дневной сессии — при переключении
      // между маршрутниками отдельный ключ перезаписывается, а план смены остаётся нетронутым
      const curPlan = mileagePlanLoad();
      existing.primaryRoute = {
        routeKey,
        meta: state.meta,
        orders: state.orders,
        stopsCoords: state.stops.map((s) => ({
          id: s.id,
          lat: s.lat,
          lng: s.lng,
          geocodeStatus: s.geocodeStatus
        })),
        workMode: state.workMode,
        lastDelivered: state.lastDelivered,
        shiftStartMin: state.shiftStartMin,
        serviceMinPerOrder: state.serviceMinPerOrder,
        returnToWarehouse: state.returnToWarehouse,
        outlierThresholdKm: state.outlierThresholdKm,
        mileagePlan: curPlan && curPlan.sig === routeKey ? curPlan : null
      };
    }

    localStorage.setItem(DAILY_SESSION_KEY, JSON.stringify(existing));
    updateResumeButton();
  } catch {
    // ignore storage quota errors
  }
}

function updateResumeButton() {
  if (!els.btnResumeRoute) return;
  const session = loadDailySession();
  const primary = session?.primaryRoute;
  if (!primary || !Array.isArray(primary.orders) || !primary.orders.length) {
    els.btnResumeRoute.classList.add('hidden');
    return;
  }
  const doneList = session.progressByRoute?.[primary.routeKey] || [];
  const total = primary.orders.length;
  const labelRoute = primary.meta?.route ? `${primary.meta.route} · ` : '';
  els.btnResumeRoute.textContent = `▶ Продолжить (${labelRoute}${doneList.length}/${total})`;
  els.btnResumeRoute.classList.remove('hidden');
}

function loadSwapDetector() {
  try {
    return localStorage.getItem(SWAP_STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

function loadPvzVisible() {
  try {
    return localStorage.getItem(PVZ_STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

function loadDoneOrders() {
  try {
    return new Set(JSON.parse(localStorage.getItem(DONE_STORAGE_KEY) || '[]'));
  } catch {
    return new Set();
  }
}

function saveDoneOrders() {
  try {
    localStorage.setItem(DONE_STORAGE_KEY, JSON.stringify([...state.doneOrders]));
  } catch {
    // ignore
  }
}

// Заказы, удалённые из маршрута в режиме планирования (отменены клиентом в ЛК,
// но в маршрутнике не учтены). Живут день — как done/cancelled.
function loadRemovedOrders() {
  try {
    return new Set(JSON.parse(localStorage.getItem(REMOVED_STORAGE_KEY) || '[]'));
  } catch {
    return new Set();
  }
}

function saveRemovedOrders() {
  try {
    localStorage.setItem(REMOVED_STORAGE_KEY, JSON.stringify([...state.removedOrders]));
  } catch {
    // ignore
  }
}

function toggleOrderDone(orderId) {
  const wasDone = state.doneOrders.has(orderId);
  if (wasDone) {
    state.doneOrders.delete(orderId);
  } else {
    state.doneOrders.add(orderId);
  }
  saveDoneOrders();
  if (!wasDone) markDoneAt(orderId);
  else clearDoneAt(orderId);

  if (!wasDone) {
    state.workMode = 'delivery';
    const parentStop = state.stops.find((s) => s.orders.some((o) => o.orderId === orderId));
    if (parentStop && isStopDone(parentStop) && parentStop.lat != null && parentStop.lng != null) {
      const prevDelivered = state.lastDelivered;
      const nowMs = Date.now();
      const now = new Date(nowMs);
      state.lastDelivered = {
        stopId: parentStop.id,
        lat: parentStop.lat,
        lng: parentStop.lng,
        address: parentStop.normAddress,
        timeMin: now.getHours() * 60 + now.getMinutes(),
        timestampMs: nowMs
      };
      if (prevDelivered && prevDelivered.stopId !== parentStop.id && prevDelivered.timestampMs) {
        const elapsedMin = (nowMs - prevDelivered.timestampMs) / 60000;
        const stopServiceMin = Math.min(
          Math.max(20, state.serviceMinPerOrder),
          Math.max(1, parentStop.orders?.length || 1) * state.serviceMinPerOrder
        );
        recordFieldDelivery(
          { id: prevDelivered.stopId, lat: prevDelivered.lat, lng: prevDelivered.lng },
          parentStop,
          elapsedMin,
          stopServiceMin
        ).then((res) => {
          if (res.accepted) {
            recalculateAnalysis();
            renderStatsAndFilters();
            renderAnalytics();
            renderMileageCard();
          }
        });
      }
    }
  } else if (state.lastDelivered) {
    const stillHasDone = state.stops.some((s) => isStopDone(s) && s.lat != null);
    if (!stillHasDone) {
      state.lastDelivered = null;
      state.workMode = 'planning';
    } else {
      const lastStop = state.stops.find((s) => s.id === state.lastDelivered.stopId);
      if (!lastStop || !isStopDone(lastStop)) {
        const fallback = state.stops.find((s) => isStopDone(s) && s.lat != null);
        if (fallback) {
          state.lastDelivered.stopId = fallback.id;
          state.lastDelivered.lat = fallback.lat;
          state.lastDelivered.lng = fallback.lng;
          state.lastDelivered.address = fallback.normAddress;
        }
      }
    }
  }

  recalculateAnalysis();
  renderAll();
  saveDailySession(state.doneOrders.size > 0);
  if (state.showRouteLine) {
    updateRoadRoute();
  }
}

function markAllStopOrdersDone(stopId) {
  const stop = state.stops.find((s) => s.id === stopId);
  if (!stop) return;
  for (const o of stop.orders) {
    const wasDoneAll = state.doneOrders.has(o.orderId);
    state.doneOrders.add(o.orderId);
    if (!wasDoneAll) markDoneAt(o.orderId);
  }
  state.workMode = 'delivery';
  saveDoneOrders();
  if (stop.lat != null && stop.lng != null) {
    const prevDelivered = state.lastDelivered;
    const nowMs = Date.now();
    const now = new Date(nowMs);
    state.lastDelivered = {
      stopId: stop.id,
      lat: stop.lat,
      lng: stop.lng,
      address: stop.normAddress,
      timeMin: now.getHours() * 60 + now.getMinutes(),
      timestampMs: nowMs
    };
    if (prevDelivered && prevDelivered.stopId !== stop.id && prevDelivered.timestampMs) {
      const elapsedMin = (nowMs - prevDelivered.timestampMs) / 60000;
      const stopServiceMin = Math.min(
        Math.max(20, state.serviceMinPerOrder),
        Math.max(1, stop.orders?.length || 1) * state.serviceMinPerOrder
      );
      recordFieldDelivery(
        { id: prevDelivered.stopId, lat: prevDelivered.lat, lng: prevDelivered.lng },
        stop,
        elapsedMin,
        stopServiceMin
      ).then((res) => {
        if (res.accepted) {
          recalculateAnalysis();
          renderAll();
        }
      });
    }
  }
  recalculateAnalysis();
  renderAll();
  saveDailySession(true);
  if (state.showRouteLine) {
    updateRoadRoute();
  }
}

function resetAllDoneOrders() {
  state.doneOrders.clear();
  state.cancelledOrders.clear();
  state.lastDelivered = null;
  state.workMode = 'planning';
  state.selectedIntervals.clear();
  state.activeFilter = 'all';
  saveDoneOrders();
  recalculateAnalysis();
  renderAll();
  saveDailySession(false);
  if (state.showRouteLine) {
    updateRoadRoute();
  }
}

function isStopDone(stop) {
  return stop.orders.length > 0 && stop.orders.every((o) => state.doneOrders.has(o.orderId));
}

function isStopCancelled(stop) {
  return stop.orders.length > 0 && stop.orders.every((o) => state.cancelledOrders.has(o.orderId));
}

function isStopClosed(stop) {
  return isStopDone(stop) || isStopCancelled(stop);
}

function cancelAllStopOrders(stopId) {
  const stop = state.stops.find((s) => s.id === stopId);
  if (!stop) return;
  for (const o of stop.orders) {
    state.doneOrders.delete(o.orderId);
    state.cancelledOrders.add(o.orderId);
  }
  saveDoneOrders();
  recalculateAnalysis();
  renderAll();
  saveDailySession(state.doneOrders.size > 0 || state.cancelledOrders.size > 0);
  if (state.showRouteLine) {
    updateRoadRoute();
  }
}

// Режим планирования: убрать заказы точки с карты и из всех расчётов.
// Актуально для маршрутников, отстающих от реальности: клиент перенёс/отменил
// заказ в ЛК, а маршрутник перегенерирован не был.
function removeStopOrders(stopId) {
  const stop = state.stops.find((s) => s.id === stopId);
  if (!stop || !stop.orders.length) return;
  for (const o of stop.orders) {
    state.removedOrders.add(o.orderId);
    state.doneOrders.delete(o.orderId);
    state.cancelledOrders.delete(o.orderId);
  }
  state.orders = state.orders.filter((o) => !state.removedOrders.has(o.orderId));
  stop.orders = [];
  state.stops = state.stops.filter((s) => s.orders.length > 0);
  if (state.openPopupStopId === stop.id) state.openPopupStopId = null;
  if (state.pickingStopId === stop.id) state.pickingStopId = null;
  if (state.lastDelivered?.stopId === stop.id) state.lastDelivered = null;
  saveRemovedOrders();
  saveDailySession(state.doneOrders.size > 0 || state.cancelledOrders.size > 0);
  recalculateAnalysis();
  renderAll();
  if (state.showRouteLine) {
    updateRoadRoute();
  }
}

function restoreStopToRoute(stopId) {
  const stop = state.stops.find((s) => s.id === stopId);
  if (!stop) return;
  for (const o of stop.orders) {
    state.doneOrders.delete(o.orderId);
    state.cancelledOrders.delete(o.orderId);
  }
  saveDoneOrders();
  if (state.lastDelivered && state.lastDelivered.stopId === stop.id) {
    const fallback = state.stops.find((s) => isStopDone(s) && s.lat != null);
    if (fallback) {
      state.lastDelivered.stopId = fallback.id;
      state.lastDelivered.lat = fallback.lat;
      state.lastDelivered.lng = fallback.lng;
      state.lastDelivered.address = fallback.normAddress;
    } else {
      state.lastDelivered = null;
      state.workMode = 'planning';
    }
  } else if (state.doneOrders.size === 0) {
    state.workMode = 'planning';
  }
  recalculateAnalysis();
  renderAll();
  saveDailySession(state.doneOrders.size > 0 || state.cancelledOrders.size > 0);
  if (state.showRouteLine) {
    updateRoadRoute();
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const INTERVAL_RE = /(\d{1,2}):(\d{2})\s*[–-]\s*(\d{1,2}):(\d{2})/;

// «09:00–14:00» → «9–14» — короткая запись интервалов для интерфейса
function shortInterval(iv) {
  if (typeof iv !== 'string') return iv;
  return iv.replace(INTERVAL_RE, (m, h1, m1, h2, m2) => `${parseInt(h1, 10)}–${parseInt(h2, 10)}`);
}

function formatMoney(n) {
  return new Intl.NumberFormat('ru-RU').format(n || 0) + ' ₽';
}

function cleanPhoneHref(phone) {
  return 'tel:' + String(phone || '').replace(/[^\d+]/g, '');
}

function getCourierFirstName() {
  const raw = String(state.meta?.courier || '').trim();
  if (!raw) return '';
  const cleaned = raw.replace(/[^a-zA-Zа-яА-ЯёЁ\s-]/g, ' ').trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  // Usually "Фамилия Имя Отчество" -> take 2nd word; if single word -> take 1st
  return parts.length >= 2 ? parts[1] : parts[0];
}

function buildSmsHref(phone, stop, order) {
  const digits = String(phone || '').replace(/[^\d+]/g, '');
  const firstName = getCourierFirstName();
  const whoText = firstName
    ? `Это ${firstName}, сотрудник службы доставки lamoda`
    : `Сотрудник службы доставки lamoda`;

  if (state.workMode === 'planning') {
    const iv = order?.interval || stop?.primaryInterval || '';
    const text = iv
      ? `Здравствуйте. ${whoText}. Завтра запланирована доставка заказа в интервале ${iv}. Заказ актуален?`
      : `Здравствуйте. ${whoText}. Завтра запланирована доставка заказа. Заказ актуален?`;
    return `sms:${digits}?body=${encodeURIComponent(text)}`;
  }

  let timePhrase = '';
  if (stop?.etaMinutes != null && Number.isFinite(stop.etaMinutes)) {
    const startMin = Math.ceil(stop.etaMinutes / 5) * 5;
    const endMin = startMin + 20;
    timePhrase = `с ${formatMinutesAsTime(startMin)} до ${formatMinutesAsTime(endMin)}`;
  } else {
    const fallbackIv = order?.interval || stop?.primaryInterval || '';
    if (fallbackIv) timePhrase = `в интервале ${fallbackIv}`;
  }
  const text = timePhrase
    ? `Здравствуйте! ${whoText}. Приеду к вам ориентировочно ${timePhrase}. Будьте, пожалуйста, на связи.`
    : `Здравствуйте! ${whoText}. Скоро приеду к вам с доставкой. Будьте, пожалуйста, на связи.`;
  return `sms:${digits}?body=${encodeURIComponent(text)}`;
}

function recalculateAnalysis() {
  for (const s of state.stops) {
    if (isStopCancelled(s)) {
      s.recommendedIndex = null;
      s.etaMinutes = null;
      s.etaStatus = 'cancelled';
      s.isOutlier = false;
    }
    // Телефон из базы частых переносов — для пульсации маркера и плашки в карточке
    s.hasReschedulePhone =
      matchStopRescheduleClient(s, state.reschedulePhoneHashes) ||
      (state.isDemoRoute && s.orders.some((o) => o.demoReschedule));
    // Детектор ПВЗ: заказ оформлен на адрес пункта выдачи вместо самовывоза?
    s.pvzPoint = matchPvzPoint(s.rawAddress, s.lat, s.lng, state.pvzPoints);
  }
  const activeRouteStops = state.stops.filter((s) => !isStopCancelled(s));
  const doneStopIds = new Set(activeRouteStops.filter((s) => isStopDone(s)).map((s) => s.id));
  const liveState =
    state.lastDelivered && doneStopIds.size > 0
      ? {
          anchorStop: state.lastDelivered,
          startTimeMin: state.lastDelivered.timeMin,
          doneStopIds
        }
      : null;

  state.analysis = analyzeOutliersAndRoute(
    activeRouteStops,
    state.outlierThresholdKm,
    state.warehouse,
    state.returnToWarehouse,
    state.serviceMinPerOrder,
    state.shiftStartMin,
    liveState,
    (legKm) => getLearnedSpeedKmh(legKm),
    state.cancelledOrders
  );
  mileagePlanEnsure();
}

// Load route data (from PDF or Demo)
function showCenterLoader(title, subtitle, pct = 10) {
  if (!els.routeLoadingOverlay) return;
  els.routeLoadingOverlay.classList.remove('hidden');
  if (title) els.routeLoadingTitle.textContent = title;
  if (subtitle) els.routeLoadingSubtitle.textContent = subtitle;
  els.routeLoadingBar.style.transform = 'scaleX(' + (Math.max(5, Math.min(100, pct)) / 100).toFixed(4) + ')';
}

function hideCenterLoader() {
  state.isRouteLoading = false;
  if (window.maybeShowSummaryHint) { setTimeout(() => window.maybeShowSummaryHint(true), 1300); }
  if (!els.routeLoadingOverlay) return;
  els.routeLoadingOverlay.classList.add('hidden');
}

const SUPPORT_TOAST_KEY = 'routemap_support_toast_until_v1';

function hideSupportToast(snoozeDays = 0) {
  if (els.supportToast) {
    els.supportToast.classList.add('hidden');
  }
  if (snoozeDays > 0) {
    try {
      const until = Date.now() + snoozeDays * 24 * 60 * 60 * 1000;
      localStorage.setItem(SUPPORT_TOAST_KEY, String(until));
    } catch {
      // ignore storage errors
    }
  }
}

function initSupportToast() {
  if (!els.supportToast) return;
  try {
    const until = Number(localStorage.getItem(SUPPORT_TOAST_KEY) || '0');
    if (until > Date.now()) return;
  } catch {
    // ignore storage errors
  }

  setTimeout(() => {
    if (!state.stops.length && els.supportToast) {
      els.supportToast.classList.remove('hidden');
    }
  }, 1200);

  if (els.btnSupportToastClose) {
    els.btnSupportToastClose.addEventListener('click', () => hideSupportToast(5));
  }
  if (els.btnSupportToastGo) {
    els.btnSupportToastGo.addEventListener('click', () => hideSupportToast(30));
  }
}

async function loadRouteData(data, shouldGeocode = true, options = {}) {
  state.isRouteLoading = true;
  hideSupportToast(0);
  if (state.geocodeAbort) {
    state.geocodeAbort.abort();
    state.geocodeAbort = null;
  }

  state.isDemoRoute = Boolean(options.isDemo);
  const restored = options.restoredSession || null;
  const dailySession = !state.isDemoRoute ? loadDailySession() : null;
  const routeKey = getRouteProgressKey(data.meta);

  if (restored) {
    const savedDone = dailySession?.progressByRoute?.[routeKey] || [];
    const savedCancelled = dailySession?.cancelledByRoute?.[routeKey] || [];
    state.doneOrders = new Set(savedDone);
    state.cancelledOrders = new Set(savedCancelled);
    state.removedOrders = new Set(dailySession?.removedByRoute?.[routeKey] || []);
    state.lastDelivered = restored.lastDelivered || null;
    state.workMode =
      restored.workMode || (state.doneOrders.size > 0 ? 'delivery' : 'planning');
    if (Number.isFinite(restored.shiftStartMin)) state.shiftStartMin = restored.shiftStartMin;
    if (Number.isFinite(restored.serviceMinPerOrder)) state.serviceMinPerOrder = restored.serviceMinPerOrder;
    if (typeof restored.returnToWarehouse === 'boolean') state.returnToWarehouse = restored.returnToWarehouse;
    if (Number.isFinite(restored.outlierThresholdKm)) state.outlierThresholdKm = restored.outlierThresholdKm;
  } else if (
    !state.isDemoRoute &&
    (dailySession?.progressByRoute?.[routeKey] ||
      dailySession?.cancelledByRoute?.[routeKey] ||
      dailySession?.removedByRoute?.[routeKey])
  ) {
    state.doneOrders = new Set(dailySession.progressByRoute?.[routeKey] || []);
    state.cancelledOrders = new Set(dailySession.cancelledByRoute?.[routeKey] || []);
    state.removedOrders = new Set(dailySession.removedByRoute?.[routeKey] || []);
    state.lastDelivered =
      dailySession.primaryRoute?.routeKey === routeKey
        ? dailySession.primaryRoute.lastDelivered || null
        : null;
    state.workMode = state.doneOrders.size > 0 ? 'delivery' : 'planning';
  } else {
    state.doneOrders.clear();
    state.cancelledOrders.clear();
    state.removedOrders.clear();
    state.lastDelivered = null;
    state.workMode = 'planning';
  }
  saveDoneOrders();

  // v 1.51.88: сброс замороженного плана только при загрузке ДРУГОГО маршрутника
  // (сигнатура или число заказов отличается) — при перезагрузке того же листа план сохраняется
  // v 1.51.98: при возврате в смену через «Продолжить» План восстанавливается из
  // дневной сессии (primaryRoute.mileagePlan) — отдельный ключ мог быть перезаписан
  // другим маршрутником, а план смены внутри сессии остался нетронутым
  const nextSig = data.meta ? getRouteProgressKey(data.meta) : null;
  let prevPlan = mileagePlanLoad();
  if (nextSig && restored && restored.routeKey === nextSig &&
      restored.mileagePlan && restored.mileagePlan.sig === nextSig &&
      Number.isFinite(restored.mileagePlan.planKm) && restored.mileagePlan.planKm > 0 &&
      (!prevPlan || prevPlan.sig !== nextSig || !(Number.isFinite(prevPlan.planKm) && prevPlan.planKm > 0))) {
    mileagePlanSave({ ...restored.mileagePlan });
    prevPlan = mileagePlanLoad();
  }
  if (prevPlan && (!nextSig || prevPlan.sig !== nextSig ||
      (prevPlan.ordersN != null && Array.isArray(data.orders) && data.orders.length && prevPlan.ordersN !== data.orders.length))) {
    try { localStorage.removeItem(MILEAGE_PLAN_KEY); } catch (e) { /* ignore */ }
  }
  state.osrmRoute = null;
  state.osrmLoading = false;
  state.pickingStopId = null;
  state.gpsHiddenStops = new Set();
  state.magneticTarget = null;
  try {
    sessionStorage.removeItem(SMART_GPS_HIDDEN_KEY);
  } catch {
    // ignore
  }
  smartGpsHide();
  state.searchQuery = '';
  if (els.searchInput) els.searchInput.value = '';
  cancelPickOnMap();

  state.meta = data.meta;
  // Удалённые (в режиме планирования) заказы не попадают ни в группировку, ни в расчёты
  state.orders = data.orders.filter((o) => !state.removedOrders.has(o.orderId));
  state.intervalColors = buildIntervalColorMap(state.orders);
  state.stops = groupOrdersIntoStops(state.orders);
  // v1.040: применяем сохранённые смены интервалов для этого листа
  if (applyIntervalOverrides(state.orders)) {
    for (const s of state.stops) recomputeStopMetrics(s);
    state.intervalColors = buildIntervalColorMap(state.orders);
  }
  applyCityWarehouse(state.stops);
  if (restored?.stopsCoords?.length) {
    const coordMap = new Map(restored.stopsCoords.map((c) => [c.id, c]));
    for (const s of state.stops) {
      const saved = coordMap.get(s.id);
      if (saved && saved.lat != null && saved.lng != null) {
        s.lat = saved.lat;
        s.lng = saved.lng;
        s.geocodeStatus = saved.geocodeStatus || 'ok';
      }
    }
  }
  state.activeFilter = 'all';
  recalculateAnalysis();

  const navWasStart = !els.emptyState.classList.contains('hidden');
  els.emptyState.classList.add('hidden');
  els.topbarActions?.classList.remove('hidden');
  els.controlsBar.classList.remove('hidden');
  els.bottomNav.classList.remove('hidden');
  if (navWasStart) navPush('route:map');
  switchTab(state.activeTab);
  initMap();
  resetMarkerCache();
  renderAll();
  fitMapToStops();

  const pendingStops = shouldGeocode
    ? restored
      ? state.stops.filter((s) => s.lat == null || s.lng == null)
      : state.stops
    : [];

  if (pendingStops.length > 0) {
    const abortCtrl = new AbortController();
    state.geocodeAbort = abortCtrl;
    els.progressBanner.classList.remove('hidden');
    showCenterLoader('Формируем маршрут...', 'Поиск адресов на карте', 20);
    await geocodeStops(pendingStops, {
      signal: abortCtrl.signal,
      onProgress: (done, total, msg) => {
        if (state.geocodeAbort !== abortCtrl) return;
        const pct = total > 0 ? Math.round((done / total) * 100) : 100;
        els.progressText.textContent = msg;
        els.progressBar.style.transform = 'scaleX(' + (pct / 100).toFixed(4) + ')';
        showCenterLoader('Формируем маршрут...', msg, 20 + Math.round(pct * 0.65));
      },
      onStopGeocoded: () => {
        if (state.geocodeAbort !== abortCtrl) return;
        recalculateAnalysis();
        renderAll();
      }
    });
    if (state.geocodeAbort !== abortCtrl) return;
    els.progressBanner.classList.add('hidden');
    applyCityWarehouse(state.stops);
    recalculateAnalysis();
    renderAll();
    fitMapToStops();
    if (state.showRouteLine) {
      showCenterLoader('Почти готово...', 'Строим маршрут по дорогам', 92);
      await updateRoadRoute();
    }
    hideCenterLoader();
    setTimeout(() => fitMapToStops(), 120);
  } else {
    hideCenterLoader();
    setTimeout(() => fitMapToStops(), 120);
    if (state.showRouteLine) {
      updateRoadRoute();
    }
  }
  saveDailySessionNow(Boolean(restored));
}

async function resumeDailyRoute() {
  const session = loadDailySession();
  const primary = session?.primaryRoute;
  if (!primary || !Array.isArray(primary.orders) || !primary.orders.length) {
    updateResumeButton();
    return;
  }
  await loadRouteData(
    { meta: primary.meta, orders: primary.orders },
    true,
    { isDemo: false, restoredSession: primary }
  );
}

function getFilteredStops() {
  const q = state.searchQuery.trim().toLowerCase();
  return state.stops.filter((stop) => {
    if (state.activeFilter === 'outlier' && !stop.isOutlier) return false;
    if (state.activeFilter === 'priority' && !stop.isHighPriority) return false;
    if (state.activeFilter === 'undone' && isStopClosed(stop)) return false;
    if (
      state.selectedIntervals.size > 0 &&
      !stop.intervals.some((iv) => state.selectedIntervals.has(iv))
    ) {
      return false;
    }

    if (q) {
      const hay = [
        stop.rawAddress,
        stop.normAddress,
        ...stop.orders.map((o) => `${o.orderId} ${o.client} ${o.phone} ${o.comment}`)
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) {
        // v1.042: умный поиск по «чистым цифрам» — 1234 найдёт 12-34, +7 (900) 123-45-67, DEMO-1234
        const qDigits = q.replace(/\D/g, '');
        if (qDigits.length >= 2 && hay.replace(/\D/g, '').includes(qDigits)) {
          return true;
        }
        return false;
      }
    }
    return true;
  });
}

// Высота ряда капсул (они парят над картой) — для позиции кнопки «Маршрут»,
// зума и отступов списков
function syncOverlayPad() {
  const row = els.filterRow;
  const h = row && !row.classList.contains('hidden') && !row.classList.contains('filter-away') ? row.offsetHeight : 0;
  document.body.style.setProperty('--filter-h', h + 'px');
  const bar = els.controlsBar;
  if (bar && bar.classList.contains('tab-away')) {
    const strip = document.getElementById('summaryStrip');
    if (strip) bar.style.marginTop = `${-(strip.offsetHeight + 8)}px`;
  }
}
window.addEventListener('resize', syncOverlayPad);

function renderAll() {
  renderHeaderMeta();
  renderStatsAndFilters();
  renderMap();
  renderList();
  maybeMagneticAutoScroll();
  renderMileageCard();
  renderAnalytics();
  renderSettings();
}

function renderHeaderMeta() {
  if (!state.meta) return;
  const parts = [state.meta.route, state.meta.date, state.meta.courier].filter(Boolean);
  els.routeMeta.textContent = parts.join(' · ') || 'Маршрутный лист загружен';
}

function renderStatsAndFilters() {
  const totalOrders = state.orders.length;
  const totalStops = state.stops.length;
  const totalPacks = state.orders.reduce((s, o) => s + Math.max(1, o.packs?.length || 1), 0);
  const totalQty = state.orders.reduce((s, o) => s + (o.totalQty || 0), 0);
  const doneCount = state.orders.filter((o) => state.doneOrders.has(o.orderId)).length;

  const lr = getLearnerStats();
  const learnerPct = Math.min(100, Math.round((lr.samples / lr.minSamples) * 100));
  const bothBuckets = lr.shortSamples > 0 && lr.longSamples > 0;
  const learnerLabel = lr.samples === 0
    ? '🧠 0%'
    : bothBuckets
      ? `🧠 ~${Math.round(lr.shortSpeedKmh)}/${Math.round(lr.longSpeedKmh)} км/ч`
      : lr.active
        ? `🧠 ~${lr.speedKmh} км/ч`
        : `🧠 ${learnerPct}%`;
  const bucketInfo = bothBuckets
    ? `короткие перегоны ~${Math.round(lr.shortSpeedKmh)} км/ч, длинные ~${Math.round(lr.longSpeedKmh)} км/ч`
    : `средняя ~${lr.speedKmh} км/ч`;
  const learnerTitle = lr.active
    ? `Обучено по ${lr.samples} реальным переходам: ${bucketInfo} (отсеяно выбросов: ${lr.rejectedCount}). Нажмите для сброса.`
    : `Идёт сбор замеров скорости в полях (${lr.samples} из ${lr.minSamples}, отсеяно: ${lr.rejectedCount}). Нажмите для сброса.`;

  if (els.btnLearnerStatus) {
    els.btnLearnerStatus.textContent = learnerLabel;
    els.btnLearnerStatus.title = learnerTitle;
    els.btnLearnerStatus.dataset.learnerTitle = learnerTitle;
  }

  const deliveredOrders = state.orders.filter((o) => state.doneOrders.has(o.orderId));
  const deliveredPacks = deliveredOrders.reduce((s, o) => s + Math.max(1, o.packs?.length || 1), 0);
  const deliveredQty = deliveredOrders.reduce((s, o) => s + (o.totalQty || 0), 0);
  const deliveredStops = state.stops.filter((s) => isStopDone(s)).length;

  els.statsRow.innerHTML = `
    <span class="stat-item"><strong>${deliveredStops}<span class="stat-total">/${totalStops}</span></strong><span class="stat-label">Точек</span></span>
    <span class="stat-item"><strong>${doneCount}<span class="stat-total">/${totalOrders}</span></strong><span class="stat-label">Заказов</span></span>
    <span class="stat-item"><strong>${deliveredPacks}<span class="stat-total">/${totalPacks}</span></strong><span class="stat-label">Паков</span></span>
    <span class="stat-item"><strong>${deliveredQty}<span class="stat-total">/${totalQty}</span></strong><span class="stat-label">Вещей</span></span>
  `;

  // Render traffic-light schedule health bar + current interval finish + warehouse return ETA
  const slack = state.analysis.minSlackMin;
  const whReturnTime = state.analysis.warehouseReturnTimeMin;
  const curIv = state.analysis.currentIntervalInfo;
  const effectiveSlack =
    curIv && slack != null ? Math.min(curIv.slackMin, slack) : curIv ? curIv.slackMin : slack;

  if (state.analysis.geocodedCount > 0 && (effectiveSlack != null || whReturnTime != null)) {
    let zoneClass = 'zone-green';
    let zoneText = 'Все заказы доставлены';
    let markerPct = 90;

    if (effectiveSlack != null) {
      if (effectiveSlack < 0) {
        zoneClass = 'zone-red';
        zoneText = `Отставание ${Math.abs(effectiveSlack)} мин (${state.analysis.lateStopsCount} точ.)`;
        markerPct = Math.max(5, Math.min(35, 35 + (effectiveSlack / 60) * 30));
      } else if (effectiveSlack < 35) {
        zoneClass = 'zone-yellow';
        zoneText = `Запас +${effectiveSlack} мин · Идём впритык`;
        markerPct = 38 + (effectiveSlack / 35) * 24;
      } else {
        zoneClass = 'zone-green';
        zoneText = `Запас +${effectiveSlack} мин · Есть время на обед`;
        markerPct = Math.min(96, 65 + ((effectiveSlack - 35) / 85) * 31);
      }
    }

    const summaryStrip = document.getElementById('summaryStrip');
    if (summaryStrip) summaryStrip.dataset.zone = zoneClass;

    // Прогноз по интервалам смены: строка на каждое окно с финишем и запасом.
    // Широкие интервалы «весь день» (>8 ч) не показываем строкой — они всегда
    // с большим запасом и лишь заполняют светофор, а расчёт остаётся прежним
    const fmtSlackMin = (min) => {
      const a = Math.abs(min);
      const h = Math.floor(a / 60);
      const m = a % 60;
      const body = h > 0 ? `${h}ч${m ? ` ${m}м` : ''}` : `${m}м`;
      return min >= 0 ? `+${body}` : `опозд. ${body}`;
    };
    const forecast = Array.isArray(state.analysis.intervalForecast)
      ? state.analysis.intervalForecast
      : [];
    const ivForecastHtml = forecast
      .map((f) => {
        const w = parseIntervalMinutes(f.interval);
        if (w.duration > 8 * 60) return '';
        const fZone =
          f.slackMin < 0 ? 'zone-red' : f.slackMin < 35 ? 'zone-yellow' : 'zone-green';
        const col = state.intervalColors[f.interval] || '#2563eb';
        const isCur = curIv && curIv.interval === f.interval;
        const cnt = state.stops.filter(
          (s) => s.intervals.includes(f.interval) && !isStopClosed(s)
        ).length;
        return `
        <div class="iv-row ${fZone}${isCur ? ' iv-current' : ''}">
          <span class="iv-dot" style="background:${col}"></span>
          <span class="iv-name">${formatMinutesAsTime(w.start)}-${formatMinutesAsTime(w.end)}</span>
          <span class="iv-info">${cnt} точ. · финиш ~${formatMinutesAsTime(f.finishMinutes)}</span>
          <span class="iv-slack">${fmtSlackMin(f.slackMin)}</span>
        </div>`;
      })
      .join('');

    els.trafficLightBar.className = `traffic-light-bar ${zoneClass}`;
    els.trafficLightBar.innerHTML = `
      <div class="traffic-top" style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <span>${zoneText}</span>
        <button id="btnRefreshEta" class="btn-refresh-eta" type="button" title="Пересчитать на текущее время">${ic('refresh')} Обновить</button>
      </div>
      <div class="traffic-track">
        <div class="traffic-marker"></div>
      </div>
      ${ivForecastHtml ? `<div class="iv-forecast">${ivForecastHtml}</div>` : ''}
      <div class="traffic-bottom" style="flex-wrap:wrap;gap:4px 8px;">
        <span>${ic('flag')} Склад: <strong>~${formatMinutesAsTime(whReturnTime)}</strong></span>
      </div>
    `;
    // v 1.51.90: позиция маркера на GPU — translateX по ширине трека вместо left
    const trafficTrack = els.trafficLightBar.querySelector('.traffic-track');
    const trafficMarkerEl = els.trafficLightBar.querySelector('.traffic-marker');
    if (trafficTrack && trafficMarkerEl) {
      trafficMarkerEl.style.transform =
        'translateX(' + (trafficTrack.offsetWidth * markerPct / 100).toFixed(1) + 'px) translateX(-50%)';
    }
    const btnRefreshEta = document.getElementById('btnRefreshEta');
    if (btnRefreshEta) {
      btnRefreshEta.addEventListener('click', () => {
        const now = new Date();
        const nowMin = now.getHours() * 60 + now.getMinutes();
        if (state.lastDelivered) {
          state.lastDelivered.timeMin = nowMin;
        } else {
          state.shiftStartMin = nowMin;
        }
        recalculateAnalysis();
        renderAll();
      });
    }
  } else {
    const summaryStripOff = document.getElementById('summaryStrip');
    if (summaryStripOff) summaryStripOff.removeAttribute('data-zone');
    els.trafficLightBar.className = 'traffic-light-bar hidden';
    els.trafficLightBar.innerHTML = '';
  }

  if (state.lastDelivered || doneCount > 0) {
    els.liveStatusBar.classList.remove('hidden');
    els.liveStatusBar.innerHTML = `
      <span class="live-status-text">
        ${
          state.lastDelivered
            ? `<span class="ic-live">${ic('point')}</span> В пути от: <strong>${escapeHtml(state.lastDelivered.address)}</strong> (${formatMinutesAsTime(
                state.lastDelivered.timeMin
              )})`
            : `<span class="ic-live">${ic('point')}</span> Выполнено заказов: <strong>${doneCount} из ${totalOrders}</strong>`
        }
      </span>
      <button id="btnResetDone" class="btn-reset-done" type="button">Сбросить</button>
    `;
    const btnResetDone = document.getElementById('btnResetDone');
    if (btnResetDone) {
      btnResetDone.addEventListener('click', resetAllDoneOrders);
    }
  } else {
    els.liveStatusBar.classList.add('hidden');
    els.liveStatusBar.innerHTML = '';
  }

  const outlierStops = state.stops.filter((s) => s.isOutlier);
  const pvzWarningStops = state.stops.filter((s) => s.pvzPoint && !isStopCancelled(s));
  // Бейдж «Районы»: уникальные проблемные точки = случайные заказы + заказы на адрес ПВЗ
  const districtWarnIds = new Set();
  outlierStops.forEach((s) => districtWarnIds.add(s.id));
  pvzWarningStops.forEach((s) => districtWarnIds.add(s.id));
  const outlierCount = districtWarnIds.size;

  if (outlierCount > 0) {
    els.outlierBadge.textContent = String(outlierCount);
    els.outlierBadge.classList.remove('hidden');
  } else {
    els.outlierBadge.classList.add('hidden');
  }

  const pills = [];
  const isAllActive = state.activeFilter === 'all' && state.selectedIntervals.size === 0;
  pills.push(
    `<button class="filter-pill ${isAllActive ? 'active' : ''}" data-filter="all">Все (${totalStops})</button>`
  );

  for (const [interval, color] of Object.entries(state.intervalColors)) {
    const undoneCount = state.stops.filter(
      (s) => s.intervals.includes(interval) && !isStopClosed(s)
    ).length;
    if (undoneCount === 0) {
      state.selectedIntervals.delete(interval);
      continue;
    }
    const isSel = state.selectedIntervals.has(interval);
    pills.push(
      `<button class="filter-pill ${isSel ? 'active' : ''}" data-filter="${escapeHtml(
        interval
      )}"><span class="dot" style="background:${color}"></span>${escapeHtml(shortInterval(interval))} (${undoneCount})</button>`
    );
  }

  if (outlierCount > 0) {
    pills.push(
      `<button class="filter-pill outlier-pill ${
        state.activeFilter === 'outlier' ? 'active' : ''
      }" data-filter="outlier">${ic('warn')} Вне района (${outlierCount})</button>`
    );
  }

  pills.push(
    `<button class="filter-pill ${
      state.activeFilter === 'undone' ? 'active' : ''
    }" data-filter="undone">Только невыполненные</button>`
  );

  els.filterRow.innerHTML = pills.join('');
  syncOverlayPad();
}

// Кнопка «Маршрут»: километраж прямо в подписи, без отдельной плашки и минут
function updateRouteButtonLabel() {
  const btn = els.btnToggleRoute;
  if (!btn) return;
  if (!state.showRouteLine) {
    btn.innerHTML = ic('compass') + ' Маршрут';
    return;
  }
  if (state.osrmLoading) {
    btn.innerHTML = ic('compass') + ' Расчёт…';
  } else if (state.osrmRoute) {
    btn.innerHTML = ic('compass') + ` ${state.osrmRoute.distanceKm.toFixed(1)} км`;
  } else {
    btn.innerHTML = ic('ruler') + ` ~${state.analysis.totalRouteKm.toFixed(1)} км`;
  }
}

// ---------- v 1.51.89: инкрементальные маркеры карты ----------
let markerByStopId = new Map();
let markerByStopIdSig = new Map();
let warehouseMarker = null;
let warehouseSig = '';
// Полная очистка кэша и слоя маркеров — только при загрузке нового маршрутника
function resetMarkerCache() {
  if (markersLayer) markersLayer.clearLayers();
  markerByStopId.clear();
  markerByStopIdSig.clear();
  warehouseMarker = null;
  warehouseSig = '';
}

function renderMap() {
  if (!map) return;
  const reopenStopId = state.openPopupStopId;
  routeLayer.clearLayers();
  outlierLinesLayer.clearLayers();
  state.openPopupStopId = reopenStopId;

  const filtered = getFilteredStops();
  const withCoords = filtered.filter((s) => s.lat != null && s.lng != null);

  // Draw center & outlier lines if center exists
  if (state.analysis.center) {
    for (const stop of withCoords) {
      if (stop.isOutlier) {
        L.polyline(
          [
            [state.analysis.center.lat, state.analysis.center.lng],
            [stop.lat, stop.lng]
          ],
          { color: '#dc2626', weight: 2, dashArray: '6, 6', opacity: 0.7, renderer: routeCanvasRenderer }
        ).addTo(outlierLinesLayer);
      }
    }
  }

  // Draw warehouse marker (v 1.51.89: инкрементально, без пересоздания на каждый рендер)
  if (state.warehouse?.lat != null && state.warehouse?.lng != null) {
    const whKey = state.warehouse.lat.toFixed(6) + '|' + state.warehouse.lng.toFixed(6) + '|' + (state.warehouse.address || '');
    if (warehouseMarker && warehouseSig === whKey) {
      if (!markersLayer.hasLayer(warehouseMarker)) warehouseMarker.addTo(markersLayer);
    } else {
      if (warehouseMarker) markersLayer.removeLayer(warehouseMarker);
      const whIcon = L.divIcon({
        className: '',
        html: `<div class="warehouse-pin" title="Склад старта">${ic('warehouse')}</div>`,
        iconSize: [34, 34],
        iconAnchor: [17, 17]
      });
      warehouseMarker = L.marker([state.warehouse.lat, state.warehouse.lng], { icon: whIcon, zIndexOffset: 1000 });
      warehouseMarker.bindPopup(
        `<div class="popup-card"><div class="popup-address">${ic('warehouse')} Постоянный склад (старт)</div><div>${escapeHtml(
          state.warehouse.address
        )}</div></div>`
      );
      warehouseMarker.addTo(markersLayer);
      warehouseSig = whKey;
    }
  } else if (warehouseMarker) {
    markersLayer.removeLayer(warehouseMarker);
    warehouseMarker = null;
    warehouseSig = '';
  }

  // Draw recommended route polyline (OSRM road geometry or straight fallback)
  if (state.showRouteLine) {
    const waypoints = getOrderedWaypoints();
    if (waypoints.length > 1) {
      const osrmCoords = state.osrmRoute?.drawCoords || state.osrmRoute?.coords;
      const polyCoords =
        osrmCoords?.length > 1
          ? osrmCoords
          : waypoints.map((p) => [p.lat, p.lng]);

      L.polyline(polyCoords, {
        color: '#2563eb',
        weight: 4,
        opacity: 0.8,
        dashArray: state.osrmRoute?.coords ? null : '6, 6',
        renderer: routeCanvasRenderer,
        smoothFactor: 2.0
      }).addTo(routeLayer);
    }

  }
  updateRouteButtonLabel();

  // v 1.51.89: удаляем маркеры, которых больше нет в текущем фильтре
  if (markerByStopId.size) {
    const aliveIds = new Set(withCoords.map((s) => s.id));
    for (const [mid, m] of markerByStopId) {
      if (!aliveIds.has(mid)) {
        markersLayer.removeLayer(m);
        markerByStopId.delete(mid);
        markerByStopIdSig.delete(mid);
      }
    }
  }

  // Draw markers (with slight radial offset if multiple stops share exact same coordinates,
  // and always keep undelivered markers above delivered ones)
  const coordBuckets = new Map();
  for (const stop of withCoords) {
    const key = `${stop.lat.toFixed(4)},${stop.lng.toFixed(4)}`;
    if (!coordBuckets.has(key)) coordBuckets.set(key, []);
    coordBuckets.get(key).push(stop);
  }

  let markerToReopen = null;

  for (const group of coordBuckets.values()) {
    group.forEach((stop, gIdx) => {
      let plotLat = stop.lat;
      let plotLng = stop.lng;
      if (group.length > 1) {
        const angle = (2 * Math.PI * gIdx) / group.length;
        const radiusLat = 0.00018;
        const radiusLng = 0.00028;
        plotLat += radiusLat * Math.sin(angle);
        plotLng += radiusLng * Math.cos(angle);
      }

      const color = state.intervalColors[stop.primaryInterval] || '#2563eb';
      const done = isStopDone(stop);
      const cancelled = isStopCancelled(stop);
      const closed = done || cancelled;
      const label = state.showRouteLine
        ? done
          ? ic('check')
          : cancelled
          ? ic('x')
          : stop.recommendedIndex || ''
        : cancelled
        ? ic('x')
        : stop.orders.length > 1
        ? stop.orders.length
        : '';
      const tInfo = parseIntervalMinutes(stop.primaryInterval);
      const isShortWindow = tInfo.duration <= 90;
      const isMultiOrder = stop.orders.length >= 2;
      const baseSize = isMultiOrder ? 32 : state.showRouteLine ? 28 : 22;
      const size = isShortWindow ? baseSize + 5 : baseSize;
      const isSwapRisk = !!bestSwapRisk(stop);
      const isReschedule = !!(stop.hasReschedulePhone && state.workMode === 'planning');
      const isMagnetic = !!(state.magneticTarget && state.magneticTarget.id === stop.id);

      // v 1.51.89: сигнатура визуального состояния — если не изменилась, маркер не трогаем
      const iconSig = [
        plotLat.toFixed(6), plotLng.toFixed(6), String(size), color,
        isShortWindow ? '1' : '0', isMultiOrder ? '1' : '0', stop.isOutlier ? '1' : '0',
        isReschedule ? '1' : '0', isSwapRisk ? '1' : '0', isMagnetic ? '1' : '0', done ? '1' : '0', cancelled ? '1' : '0',
        String(label)
      ].join('|');

      // Earlier-ending (and shorter) undelivered intervals always render above later ones
      const zOffset = closed ? -500 : Math.max(100, 2200 - tInfo.end - Math.round(tInfo.duration * 0.05));

      const existingMarker = markerByStopId.get(stop.id);
      if (existingMarker && markerByStopIdSig.get(stop.id) === iconSig) {
        existingMarker.setZIndexOffset(zOffset);
        return;
      }

      const icon = L.divIcon({
        className: '',
        html: `<div class="custom-pin ${isShortWindow ? 'is-short-window' : ''} ${
          isMultiOrder ? 'is-multi-order' : ''
        } ${stop.isOutlier ? 'is-outlier' : ''} ${
          isReschedule ? 'is-reschedule' : ''
        } ${
          isSwapRisk ? 'is-swap-risk' : ''
        } ${
          isMagnetic ? 'is-magnetic' : ''
        } ${
          done ? 'is-done' : ''
        } ${cancelled ? 'is-cancelled' : ''}" style="width:${size}px;height:${size}px;background:${color};">${label}</div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2]
      });

      if (existingMarker) {
        // v 1.51.89: обновляем существующий маркер без пересоздания слушателей и попапа
        const cur = existingMarker.getLatLng();
        if (cur.lat !== plotLat || cur.lng !== plotLng) existingMarker.setLatLng([plotLat, plotLng]);
        existingMarker.setIcon(icon);
        existingMarker.setZIndexOffset(zOffset);
        markerByStopIdSig.set(stop.id, iconSig);
        if (reopenStopId && stop.id === reopenStopId) markerToReopen = existingMarker;
        return;
      }

      const marker = L.marker([plotLat, plotLng], {
        icon,
        zIndexOffset: zOffset
      });
      marker.bindPopup(() => buildPopupElement(stop), {
        autoPanPaddingTopLeft: [12, 12],
        autoPanPaddingBottomRight: [12, 12]
      });
      marker.on('popupopen', (e) => {
    const ppRoot = e?.popup?.getElement?.() || e?.target?.getPopup?.()?.getElement?.();
    if (ppRoot) ppRoot.style.setProperty('--iv-color', state.intervalColors[stop.primaryInterval] || '#0891b2');
        state.openPopupStopId = stop.id;
      });
      marker.on('popupclose', () => {
        if (state.openPopupStopId === stop.id) {
          state.openPopupStopId = null;
        }
      });
      marker.addTo(markersLayer);
      markerByStopId.set(stop.id, marker);
      markerByStopIdSig.set(stop.id, iconSig);

      if (reopenStopId && stop.id === reopenStopId) {
        markerToReopen = marker;
      }
    });
  }

  if (markerToReopen) {
    markerToReopen.openPopup();
  }

  renderPvzLayer();
}


// ---------- v1.043: локальный детектор риска подмен (база Перми) ----------
const SWAP_RISK_DB = [
  { label: 'г. Пермь', street: 'Декабристов', house: '22', apt: '35', names: [], note: 'Попытка подмены' },
  { label: 'г. Пермь', street: 'Декабристов', house: '21', apt: '110', names: [], note: 'Подмена' },
  { label: 'г. Пермь', street: 'Мира', house: '11', apt: '42', names: ['Роман Мелентьев', 'Евгений Эберт'], note: 'Роман Мелентьев (он же Евгений Эберт) — может подменить' },
  { label: 'г. Пермь', street: 'Ново-Гайвинская', house: '10', apt: '', names: ['Александр Одинцов'], note: 'Александр Одинцов — подозрение на попытку подмены' },
  { label: 'г. Пермь', street: 'Толбухина', house: '12', apt: '180', names: ['Елена М'], note: 'Елена М — подмена' },
  { label: 'г. Пермь', street: 'Энгельса', house: '27', apt: '584', names: ['Анна Габова'], note: 'Анна Габова — подмена' },
  { label: 'г. Пермь', street: 'Студенческая', house: '30', apt: '11', names: [], note: 'Попытка подмены' },
  { label: 'г. Пермь', street: 'Вильвенская', house: '6', apt: '48', names: ['Аликина'], note: 'Аликина — подмена' },
  { label: 'г. Пермь', street: 'Серебристая', house: '14', apt: '74', names: ['Алеся Андреева'], note: 'Алеся Андреева — подмена' },
  { label: 'г. Пермь / д. Кондратово', street: 'Садовое кольцо', house: '3', apt: '70', names: [], note: 'разные имена, подмена' }
];

function normSwapText(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/энегельс/g, 'энгельс')
    .replace(/(^|[^а-яёa-z0-9])г\.?\s*пермь(?=[^а-яёa-z0-9]|$)/g, '$1')
    .replace(/(^|[^а-яёa-z0-9])(ул|улица|д|дом|корп|кв|к)(?=[.\s])/g, '$1 ')
    .replace(/\s+/g, ' ')
    .trim();
}

function swapDigitsOnly(s) {
  return String(s || '').replace(/\D/g, '');
}

function swapNumbersIn(text) {
  const set = new Set();
  const cleaned = String(text || '').replace(
    /(^|[^а-яёa-z0-9])(подъ[а-яё]*|этаж|эт[а-яё]*|подъезд)\s+\d+/g,
    '$1'
  );
  let m;
  const re = /\d+/g;
  while ((m = re.exec(cleaned))) set.add(m[0]);
  return set;
}

function swapEsc(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Явно указанный другой город в адресе/маршруте — база пермская, не срабатываем
function swapCityGuard(rawAddr, stop, order) {
  const clean = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е');
  const all = (clean(rawAddr) + ' ' + clean(order?.city) + ' ' + clean(stop?.city)).replace(/\s+/g, ' ');
  if (/перм|кондратово/.test(all)) return false;
  const cityMatch = all.match(/(?:^|[^а-яёa-z0-9])(?:г\.|город|гор)\s+([а-яё\-]+)/);
  if (cityMatch && cityMatch[1] && !/^(пермь|перм)$/.test(cityMatch[1])) return true;
  const KNOWN = ['москва','москвы','москве','спб','санкт-петербург','санкт петербург','питер','екатеринбург','екб','казань','челябинск','тюмень','уфа','нижний новгород','новосибирск','самара','ростов-на-дону','ростов','краснодар','воронеж','саратов','иркутск','омск','красноярск','владивосток','сочи','тула','брянск','орел','туапсе'];
  for (const city of KNOWN) {
    if (new RegExp('(^|[^а-яёa-z0-9])' + city + '(?=[^а-яёa-z0-9]|$)').test(all)) return true;
  }
  return false;
}

// Возвращает { level: 'high'|'warn', note } или null
function checkSwapRisk(stop, order) {
  if (!state || !state.swapDetector) return null;
  if (swapCityGuard(stop?.rawAddress || '', stop, order)) return null;
  const addr = normSwapText(stop?.rawAddress || '');
  if (!addr) return null;
  const comment = normSwapText(order?.comment || '');
  const client = normSwapText(order?.client || '');
  const clientTokens = client.split(/\s+/).filter(Boolean);

  for (const rec of SWAP_RISK_DB) {
    const street = normSwapText(rec.street);
    if (!street) continue;
    const stRe = new RegExp('(^|[^а-яёa-z0-9])' + swapEsc(street) + '(?=[^а-яёa-z0-9]|$)', 'i');
    if (!stRe.test(addr)) continue;
    const houseNum = swapDigitsOnly(rec.house);
    const houseRe = new RegExp('(^|[^а-яёa-z0-9])' + swapEsc(street) + '[^а-яёa-z0-9]{0,8}0*' + houseNum + '(?![0-9])', 'i');
    if (!houseRe.test(addr)) continue;

    let aptHit = false;
    if (rec.apt) {
      const apt = swapDigitsOnly(rec.apt);
      if (apt && apt !== houseNum) {
        aptHit = swapNumbersIn(addr).has(apt) || swapNumbersIn(comment).has(apt);
      }
    }
    let nameHit = false;
    for (const nm of rec.names || []) {
      const nmNorm = normSwapText(nm);
      if (!nmNorm) continue;
      const nmTokens = nmNorm.split(/\s+/);
      if (nmTokens.length >= 2) {
        if (client.includes(nmNorm)) { nameHit = true; break; }
      } else if (clientTokens.includes(nmNorm)) { nameHit = true; break; }
    }
    if (aptHit || nameHit) return { level: 'high', note: rec.note, rec };
    return { level: 'warn', note: rec.note, rec };
  }
  // Полное имя+фамилия (2 слова) на другом адресе — внимание
  if (clientTokens.length >= 2) {
    for (const rec of SWAP_RISK_DB) {
      for (const nm of rec.names || []) {
        const nmNorm = normSwapText(nm);
        if (nmNorm && nmNorm.split(/\s+/).length >= 2 && client.includes(nmNorm)) {
          return { level: 'warn', note: rec.note, rec };
        }
      }
    }
  }
  return null;
}

// Лучший риск по точке: high приоритетнее warn
// v 1.51.89: кэш результата по сигнатуре точки (адрес + контакты заказов + флаг детектора),
// чтобы не гонять регулярки по базе подмен при каждом рендере карточки/попапа
const swapRiskCache = new Map();
function bestSwapRisk(stop) {
  if (!state || !state.swapDetector || !stop) return null;
  const sigParts = [state.swapDetector ? '1' : '0', stop.rawAddress || ''];
  for (const o of stop.orders || []) sigParts.push(o.comment || '', o.client || '');
  const sig = sigParts.join('\u0001');
  const cached = swapRiskCache.get(stop.id);
  if (cached && cached.sig === sig) return cached.value;
  let best = null;
  for (const o of stop.orders || []) {
    const r = checkSwapRisk(stop, o);
    if (r) {
      if (r.level === 'high') { best = r; break; }
      if (!best) best = r;
    }
  }
  swapRiskCache.set(stop.id, { sig, value: best });
  return best;
}

// ---------- v1.044: анонимная статистика (Яндекс Метрика 115047766) ----------
function trackGoal(goalName) {
  try {
    if (typeof window.ym === 'function') {
      window.ym(115047766, 'reachGoal', goalName);
    }
  } catch {
    // офлайн или блокировщик — тихо игнорируем
  }
}

function buildPopupElement(stop) {
  const div = document.createElement('div');
  div.className = 'popup-card';

  const navUrl = `https://yandex.ru/maps/?pt=${stop.lng},${stop.lat}&z=16&l=map`;

  const badges = [];
  const stopPacks = stop.orders.reduce((s, o) => s + Math.max(1, o.packs?.length || 1), 0);
  const stopDone = isStopDone(stop);
  const stopCancelled = isStopCancelled(stop);
  if (stopDone) {
    badges.push(`<span class="badge badge-success">${ic('check')} Доставлен</span>`);
  } else if (stopCancelled) {
    badges.push(`<span class="badge badge-danger">${ic('x')} Отменён</span>`);
  } else {
    badges.push(`<span class="badge badge-neutral">№${stop.recommendedIndex} по маршруту</span>`);
  }
  badges.push(`<span class="badge badge-neutral">${ic('box')} ${stopPacks} пак.</span>`);
  if (stop.etaMinutes != null) {
    const tStr = formatMinutesAsTime(stop.etaMinutes);
    if (stop.etaStatus === 'late') {
      badges.push(`<span class="badge badge-eta badge-danger">${ic('alert')} ~${tStr} (+${stop.latenessMin}м)</span>`);
    } else if (stop.etaStatus === 'tight') {
      badges.push(`<span class="badge badge-eta badge-warning">${ic('clock')} ~${tStr} (впритык)</span>`);
    } else {
      badges.push(`<span class="badge badge-eta badge-success">${ic('clock')} ~${tStr}</span>`);
    }
  }
  if (stop.isOutlier) {
    badges.push(
      `<span class="badge badge-danger">${ic('warn')} Вне района (${stop.distFromCenterKm.toFixed(1)} км)</span>`
    );
  }
  const popRisk = bestSwapRisk(stop);
  if (popRisk) {
    badges.push(`<span class="badge ${popRisk.level === 'high' ? 'badge-danger' : 'badge-warning'}">${ic('warn')} Риск подмены</span>`);
  }
  if (stop.hasReschedulePhone) {
    badges.push(`<span class="badge badge-reschedule">${ic('repeat')} Часто переносит</span>`);
  }
  if (stop.hasMixedIntervals) {
    badges.push(`<span class="badge badge-warning">Разные интервалы</span>`);
  }
  if (stop.pvzPoint) {
    badges.push(
      `<span class="badge badge-warning">${ic('warn')} Адрес ПВЗ (проверить: клиент мог ошибиться с доставкой)</span>`
    );
  }
  if (stop.geocodeStatus === 'approx') {
    if (stop.approx === 'nearest_house') {
      badges.push(`<span class="badge badge-warning">~ Ближайший дом (№${escapeHtml(stop.approxHouse || '')})</span>`);
    } else if (stop.approx === 'settlement_center') {
      badges.push(`<span class="badge badge-warning">~ Центр н.п.</span>`);
    } else {
      badges.push(`<span class="badge badge-warning">~ Центр улицы</span>`);
    }
  }

  const ordersHtml = stop.orders
    .map((o) => {
      const done = state.doneOrders.has(o.orderId);
      const cancelled = state.cancelledOrders.has(o.orderId);
      const col = state.intervalColors[o.interval] || (state.intervalColors[stop.primaryInterval] || '#0891b2');
      const oResched = matchOrderReschedulePhone(o, state.reschedulePhoneHashes) || (state.isDemoRoute && o.demoReschedule);
      return `
        <div class="popup-order-item" style="${done || cancelled ? 'opacity:0.5;' : ''}">
          <div><strong>${escapeHtml(o.client)}</strong>${
        oResched ? ' ' + ic('repeat') : ''
      } · <span style="color:${col};font-weight:700;">${escapeHtml(
        o.interval
      )}</span></div>
          <div style="font-size:13px;color:#475569;margin-top:2px;">Заказ ${escapeHtml(o.orderId)} · ${
        o.packs?.length || 1
      } пак. · ${o.totalQty} шт · ${formatMoney(o.totalPrice)}${
        o.daysOnWarehouse > 0 ? ` · на складе ${o.daysOnWarehouse} дн.` : ''
      }</div>
          ${
            o.comment
              ? `<div style="font-size:12.5px;color:#334155;margin-top:3px;">${ic('chat')} ${escapeHtml(o.comment)}</div>`
              : ''
          }
          ${
            o.phone
              ? `<div style="margin-top:4px;"><a href="${cleanPhoneHref(
                  o.phone
                )}" class="popup-tel-pill">${ic('phone')} ${escapeHtml(
                  o.phone
                )}</a></div>`
              : ''
          }
        </div>
      `;
    })
    .join('');

  const decisionBarHtml =
    stopDone || stopCancelled
      ? `<button type="button" class="btn-stop-restore" data-restore-stop="${stop.id}">${ic('undo')} Вернуть в маршрут</button>`
      : state.workMode === 'planning'
        ? `<div class="popup-decision-row">
          <button type="button" class="btn-stop-cancel" data-remove-stop="${stop.id}">${ic('trash')} Удалить</button>
          <button type="button" class="btn-stop-deliver${stop.orders.length > 1 ? ' btn-deliver-all' : ''}" data-mark-all-stop="${stop.id}">${ic('check')} Доставить${
          stop.orders.length > 1 ? ` (${stop.orders.length})` : ''
        }</button>
        </div>`
        : `<div class="popup-decision-row">
          <button type="button" class="btn-stop-cancel" data-cancel-stop="${stop.id}">${ic('x')} Отменить</button>
          <button type="button" class="btn-stop-deliver${stop.orders.length > 1 ? ' btn-deliver-all' : ''}" data-mark-all-stop="${stop.id}">${ic('check')} Доставить${
          stop.orders.length > 1 ? ` (${stop.orders.length})` : ''
        }</button>
        </div>`;
  const smsOrder = stop.orders.find((o) => o.phone);
  const cancelSvg =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
  const searchSvg =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';

  const smsActionHtml = smsOrder
    ? `<a href="${buildSmsHref(
        smsOrder.phone,
        stop,
        smsOrder
      )}" class="popup-sms-btn" title="Отправить СМС с ориентировочным временем">СМС</a>`
    : '';

  const renderMoveSlotHtml = (picking) =>
    picking
      ? `<div class="popup-pick-split" data-pick-slot>
          <button type="button" class="popup-split-cancel" data-cancel-pick-stop="${stop.id}" title="Отменить перенос"><span class="pa-ico">${cancelSvg}</span></button>
          <button type="button" class="popup-split-search" data-search-pick-stop="${stop.id}" title="Найти адрес на карте"><span class="pa-ico">${searchSvg}</span></button>
        </div>`
      : `<button type="button" data-pick-slot data-pick-stop="${stop.id}" class="popup-move-btn">Переместить</button>`;

  const isPickingThis = state.pickingStopId === stop.id;
  div.innerHTML = `
    <div class="popup-address">${escapeHtml(stop.rawAddress)}</div>
    ${popRisk ? `<div class="popup-swap-note ${popRisk.level}">${ic('warn')} Риск подмены: ${escapeHtml(popRisk.note)}</div>` : ''}
    <div class="popup-meta">${badges.join('')}</div>
    <div class="popup-orders">${ordersHtml}</div>
    ${decisionBarHtml}
    <div class="popup-actions">
      <a href="${navUrl}" target="_blank" rel="noopener">Навигатор</a>
      ${smsActionHtml}
      ${renderMoveSlotHtml(isPickingThis)}
    </div>
  `;

  const markAllBtn = div.querySelector('[data-mark-all-stop]');
  if (markAllBtn) {
    markAllBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.openPopupStopId = null;
      markAllStopOrdersDone(markAllBtn.dataset.markAllStop);
      map.closePopup();
    });
  }

  const cancelStopBtn = div.querySelector('[data-cancel-stop]');
  if (cancelStopBtn) {
    cancelStopBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.openPopupStopId = null;
      cancelAllStopOrders(cancelStopBtn.dataset.cancelStop);
      map.closePopup();
    });
  }

  const removeStopBtn = div.querySelector('[data-remove-stop]');
  if (removeStopBtn) {
    removeStopBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const stopId = removeStopBtn.dataset.removeStop;
      const target = state.stops.find((s) => s.id === stopId);
      const n = target?.orders?.length || 0;
      const ok =
        n <= 1 ||
        confirm(`Удалить заказы этой точки (${n} шт.) из маршрута?\nЗаказ исчезнет с карты и не будет учитываться в расчётах.`);
      if (!ok) return;
      state.openPopupStopId = null;
      removeStopOrders(stopId);
      map.closePopup();
    });
  }

  const restoreStopBtn = div.querySelector('[data-restore-stop]');
  if (restoreStopBtn) {
    restoreStopBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.openPopupStopId = null;
      restoreStopToRoute(restoreStopBtn.dataset.restoreStop);
      map.closePopup();
    });
  }

  const bindMoveSlotHandlers = () => {
    const pickBtn = div.querySelector('[data-pick-stop]');
    if (pickBtn) {
      pickBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        startPickOnMap(pickBtn.dataset.pickStop, true);
        const slot = div.querySelector('[data-pick-slot]');
        if (slot) {
          slot.outerHTML = renderMoveSlotHtml(true);
          bindMoveSlotHandlers();
        }
      });
    }
    const cancelPickBtn = div.querySelector('[data-cancel-pick-stop]');
    if (cancelPickBtn) {
      cancelPickBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        cancelPickOnMap();
        const slot = div.querySelector('[data-pick-slot]');
        if (slot) {
          slot.outerHTML = renderMoveSlotHtml(false);
          bindMoveSlotHandlers();
        }
      });
    }
    const searchPickBtn = div.querySelector('[data-search-pick-stop]');
    if (searchPickBtn) {
      searchPickBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (map) map.closePopup();
        if (els.mapSearchBox) {
          els.mapSearchBox.classList.remove('hidden');
          if (els.mapSearchInput) {
            els.mapSearchInput.value = '';
            els.mapSearchInput.focus();
          }
        }
      });
    }
  };
  bindMoveSlotHandlers();

  return div;
}

function fitMapToStops() {
  if (!map) return;
  map.invalidateSize(false);
  const stopCoords = state.stops
    .filter((s) => s.lat != null && s.lng != null)
    .map((s) => [s.lat, s.lng]);
  if (stopCoords.length > 0) {
    map.fitBounds(stopCoords, { padding: [32, 32], maxZoom: 14 });
    return;
  }
  if (state.warehouse?.lat != null && state.warehouse?.lng != null) {
    map.setView([state.warehouse.lat, state.warehouse.lng], 12);
  }
}

function renderList() {
  let filtered = getFilteredStops();

  const isLoadingMode = state.sortBy === 'loading';

  filtered = [...filtered].sort((a, b) => {
    if (state.sortBy === 'recommended') {
      const da = isStopDone(a) ? 1 : 0;
      const db = isStopDone(b) ? 1 : 0;
      return da - db || (a.recommendedIndex || 9999) - (b.recommendedIndex || 9999);
    }
    if (isLoadingMode) return (b.recommendedIndex || 0) - (a.recommendedIndex || 0);
    if (state.sortBy === 'priority') return b.priorityScore - a.priorityScore;
    if (state.sortBy === 'interval') {
      return (
        parseIntervalMinutes(a.primaryInterval).end - parseIntervalMinutes(b.primaryInterval).end
      );
    }
    if (state.sortBy === 'distance') return (b.distFromCenterKm || 0) - (a.distFromCenterKm || 0);
    return a.minOrderNum - b.minOrderNum;
  });

  // v1.041-fix: магнитная точка всегда первая в списке (сразу под баннерами)
  if (state.magneticFocus && state.magneticTarget && state.magneticTarget.id != null) {
    const mi = filtered.findIndex(
      (s) => s.id === state.magneticTarget.id && !isStopClosed(s)
    );
    if (mi > 0) filtered.unshift(filtered.splice(mi, 1)[0]);
  }

  if (filtered.length === 0) {
    els.stopsList.innerHTML =
      '<div class="panel-card" style="text-align:center;color:#64748b;">Нет заказов по выбранному фильтру</div>';
    return;
  }

  const loadingBannerHtml = isLoadingMode
    ? `<div class="loading-banner">${ic('box')} <strong>Порядок погрузки в кузов (от глубины к двери):</strong> первыми грузите дальние точки маршрута, а первые точки доставки оставляйте ближе к выходу.</div>`
    : '';

  // Предупреждение: заказы, оформленные на адрес ПВЗ вместо самовывоза
  const pvzStops = state.stops.filter((s) => s.pvzPoint && !isStopCancelled(s));
  const pvzBannerHtml =
    pvzStops.length > 0
      ? `<div class="pvz-banner">${ic('warn')} <strong>Заказов на адрес ПВЗ: ${pvzStops.length}</strong> — клиент мог ошибиться с доставкой. ${pvzStops
          .map((s) => `<button class="pvz-jump" data-jump-pvz="${s.id}" type="button">№${s.minOrderNum ?? s.recommendedIndex ?? '?'}</button>`)
          .join('')}</div>`
      : '';

  els.stopsList.innerHTML =
    pvzBannerHtml +
    loadingBannerHtml +
    filtered
      .map((stop, idx) => {
      const done = isStopDone(stop);
      const cancelled = isStopCancelled(stop);
      const closed = done || cancelled;
      const color = state.intervalColors[stop.primaryInterval] || '#2563eb';
      const navUrl =
        stop.lat != null
          ? `https://yandex.ru/maps/?pt=${stop.lng},${stop.lat}&z=16&l=map`
          : `https://yandex.ru/maps/?text=${encodeURIComponent(stop.normAddress)}`;
      const stopRisk = bestSwapRisk(stop);
      const stopRiskHtml = stopRisk
        ? `<div class="swap-risk-banner ${stopRisk.level === 'high' ? 'high' : 'warn'}">${ic('warn')} Риск подмены: ${escapeHtml(stopRisk.note)}</div>`
        : '';

      const badges = [];
      stop.intervals.forEach((iv) => {
        const c = state.intervalColors[iv] || '#2563eb';
        badges.push(
          `<button type="button" class="badge interval-chip-badge" data-iv-stop="${stop.id}" style="background:${c}18;color:${c};"> ${escapeHtml(shortInterval(iv))}</button>`
        );
      });
      if (stop.etaMinutes != null) {
        const tStr = formatMinutesAsTime(stop.etaMinutes);
        if (stop.etaStatus === 'late') {
          badges.push(`<span class="badge badge-eta badge-danger">${ic('alert')} ~${tStr} (+${stop.latenessMin}м)</span>`);
        } else if (stop.etaStatus === 'tight') {
          badges.push(`<span class="badge badge-eta badge-warning">${ic('clock')} ~${tStr} (впритык)</span>`);
        } else {
          badges.push(`<span class="badge badge-eta badge-success">${ic('clock')} ~${tStr}</span>`);
        }
      }
      if (stop.isOutlier) {
        badges.push(
          `<span class="badge badge-danger">${ic('warn')} Вне района (${stop.distFromCenterKm?.toFixed(1)} км)</span>`
        );
      }
      if (stop.priorityReasons.length > 0) {
        badges.push(
          `<span class="badge badge-warning">🔥 ${escapeHtml(stop.priorityReasons.join(' · '))}</span>`
        );
      }
  if (stop.geocodeStatus === 'approx') {
        if (stop.approx === 'nearest_house') {
          badges.push(`<span class="badge badge-warning">~ Ближайший дом (№${escapeHtml(stop.approxHouse || '')})</span>`);
        } else if (stop.approx === 'settlement_center') {
          badges.push(`<span class="badge badge-warning">~ Центр н.п.</span>`);
        } else {
          badges.push(`<span class="badge badge-warning">~ Центр улицы</span>`);
        }
      }
      if (stop.geocodeStatus === 'failed') {
        badges.push(`<span class="badge badge-danger">${ic('question')} Адрес не найден на карте</span>`);
      }
      if (stop.hasReschedulePhone) {
        badges.push(`<span class="badge badge-reschedule">${ic('repeat')} Часто переносит</span>`);
      }
      if (stop.pvzPoint) {
        badges.push(
          `<span class="badge badge-warning">${ic('warn')} Адрес ПВЗ (проверить: клиент мог ошибиться с доставкой)</span>`
        );
      }

      const smsOrder = stop.orders.find((o) => o.phone);
      const footCount = 1 + (smsOrder ? 1 : 0) + (stop.lat != null ? 1 : 0);
      const footColsCls = footCount >= 3 ? '' : footCount === 2 ? ' cols-2' : ' cols-1';

      const ordersHtml = stop.orders
        .map((o) => {
          const oDone = state.doneOrders.has(o.orderId);
          const oResched = matchOrderReschedulePhone(o, state.reschedulePhoneHashes) || (state.isDemoRoute && o.demoReschedule);
          return `
            <div class="order-subcard" style="${oDone ? 'opacity:0.55;' : ''}">
              <div class="order-row-top">
                <span class="order-client">№${o.num} · ${escapeHtml(o.client)}${
              oResched ? ' ' + ic('repeat') : ''
            }</span>
                <span class="order-price">${formatMoney(o.totalPrice)} (${
            o.totalQty
          } шт)</span>
              </div>
              <div style="font-size:13px;font-weight:400;color:#475569;margin-top:2px;">
                ${escapeHtml(o.orderId)} · ${o.packs?.length || 1} пак. · ${escapeHtml(shortInterval(o.interval))}
                ${o.daysOnWarehouse > 0 ? ` · на складе ${o.daysOnWarehouse} дн.` : ''}
                ${o.deliveryAttempts > 0 ? ` · попыток: ${o.deliveryAttempts}` : ''}
              </div>
              ${o.comment ? `<div class="order-comment">${ic('chat')} ${escapeHtml(o.comment)}</div>` : ''}
              <div class="stop-actions" style="margin-top:6px;">
                ${
                  o.phone
                    ? `<a class="btn-sm" href="${cleanPhoneHref(o.phone)}">${ic('phone')} ${escapeHtml(
                        o.phone
                      )}</a>`
                    : ''
                }
                ${
                  stop.orders.length > 1
                    ? `<button class="btn-sm btn-mark-done ${oDone ? 'done-active' : ''}" data-done-order="${escapeHtml(
            o.orderId
          )}" type="button" style="margin-left:auto;">
                  ${oDone ? ' ' + ic('check') + ' Доставлен' : 'Доставить'}
                </button>`
                    : ''
                }
              </div>
            </div>
          `;
        })
        .join('');

      return `
        <article class="stop-card ${stopRisk ? ('swap-' + stopRisk.level + ' ') : ''}${stop.isOutlier ? 'is-outlier' : ''} ${closed ? 'is-done' : ''} ${
            state.magneticTarget && state.magneticTarget.id === stop.id ? 'is-magnetic' : ''
          }" data-stop-id="${stop.id}" style="--iv-color: ${color};">
          <div class="stop-header">
            <div class="stop-title-wrap">
              <span class="stop-num" style="background:${done ? '#16a34a' : cancelled ? '#94a3b8' : color};">${
        done ? ic('check') : cancelled ? ic('x') : isLoadingMode ? idx + 1 : stop.recommendedIndex
      }</span>
              <div>
                <div class="stop-address">${escapeHtml(stop.rawAddress)}</div>
                ${stopRiskHtml}
                <div class="stop-badges">${
        isLoadingMode && !done
          ? `<span class="badge badge-neutral">Погрузка №${idx + 1} · Доставка №${stop.recommendedIndex}</span>`
          : ''
      }${
        state.magneticTarget && state.magneticTarget.id === stop.id
          ? `<span class="badge" style="background:#2563eb18;color:#2563eb;">📍 Вы здесь · ~${state.magneticTarget.distanceM} м</span>`
          : ''
      }${badges.join('')}</div>
              </div>
            </div>
          </div>
          ${ordersHtml}
          <div class="card-footer">
            <div class="card-footer-main">
              ${
                stop.orders.length > 1
                  ? done
                    ? `<span class="btn-sm card-done-label">${ic('check')} Доставлено</span>`
                    : `<button class="btn-sm btn-deliver-all" data-mark-all-list="${stop.id}" type="button">${ic('check')} Доставить все (${
                        stop.orders.filter((o) => !state.doneOrders.has(o.orderId)).length
                      })</button>`
                  : `<button class="btn-sm btn-mark-done ${done ? 'done-active' : ''}" data-done-order="${escapeHtml(stop.orders[0].orderId)}" type="button">${
                      done ? ' ' + ic('check') + ' Доставлен' : ' ' + ic('check') + ' Доставить'
                    }</button>`
              }
            </div>
            <div class="card-footer-row${footColsCls}">
              <a class="btn-sm" href="${navUrl}" target="_blank" rel="noopener">${ic('compass')} Навигатор</a>
              ${
                smsOrder
                  ? `<a class="btn-sm btn-sms" href="${buildSmsHref(smsOrder.phone, stop, smsOrder)}" title="Отправить СМС с ориентировочным временем">${ic('chat')} СМС</a>`
                  : ''
              }
              ${
                stop.lat != null
                  ? `<button class="btn-sm" data-focus-stop="${stop.id}" type="button">${ic('pin')} На карте</button>`
                  : ''
              }
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  els.stopsList.querySelectorAll('[data-done-order]').forEach((btn) => {
    btn.addEventListener('click', () => toggleOrderDone(btn.dataset.doneOrder));
  });

  els.stopsList.querySelectorAll('[data-iv-stop]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openIntervalSheet(btn.dataset.ivStop, null);
    });
  });

  els.stopsList.querySelectorAll('[data-focus-stop]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const stop = state.stops.find((s) => s.id === btn.dataset.focusStop);
      if (stop && stop.lat != null) {
        switchTab('map');
        setTimeout(() => {
          map.setView([stop.lat, stop.lng], 16);
        }, 80);
      }
    });
  });

  els.stopsList.querySelectorAll('[data-pick-stop]').forEach((btn) => {
    btn.addEventListener('click', () => startPickOnMap(btn.dataset.pickStop));
  });

  els.stopsList.querySelectorAll('[data-jump-pvz]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const card = els.stopsList.querySelector(`[data-stop-id="${btn.dataset.jumpPvz}"]`);
      if (card) {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        card.classList.add('pvz-flash');
        setTimeout(() => card.classList.remove('pvz-flash'), 2400);
      }
    });
  });

  els.stopsList.querySelectorAll('[data-mark-all-list]').forEach((btn) => {
    btn.addEventListener('click', () => markAllStopOrdersDone(btn.dataset.markAllList));
  });
}

// v1.044: лёгкая перерисовка списка выбившихся адресов без пересоздания ползунка
function buildOutliersListHtml() {
  const outliers = state.stops
    .filter((s) => s.isOutlier)
    .slice()
    .sort((a, b) => (b.distFromCenterKm || 0) - (a.distFromCenterKm || 0));
  if (outliers.length === 0) {
    return '<p style="font-size:13px;color:#16a34a;">' + ic('check') + ' Все заказы компактно расположены в одном районе (в пределах порога).</p>';
  }
  return outliers
    .map(
      (s) => `
          <div class="warn-row warn-row-outlier">
            <div style="font-weight:700;color:#dc2626;">${ic('warn')} ${escapeHtml(s.rawAddress)}</div>
            <div style="font-size:12px;color:#64748b;margin-top:2px;">
              От центра района: <strong>${s.distFromCenterKm?.toFixed(1)} км</strong> · До ближайшего заказа: <strong>${s.nearestNeighborKm?.toFixed(1)} км</strong> · Заказов: ${s.orders.length} (${escapeHtml(s.intervals.join(', '))})
            </div>
          </div>
        `
    )
    .join('');
}

function renderAnalytics() {
  // v1.044: страховка — ошибка в аналитике не должна прерывать renderMap/renderList/renderSettings
  try {
    renderAnalyticsInner();
  } catch (err) {
    console.error('renderAnalytics failed:', err);
    return;
  }
}

function renderAnalyticsInner() {
  const totalOrders = state.orders.length;
  const totalPrice = state.orders.reduce((s, o) => s + (o.totalPrice || 0), 0);
  const totalQty = state.orders.reduce((s, o) => s + (o.totalQty || 0), 0);
  const outliers = state.stops.filter((s) => s.isOutlier);
  const pvzStops = state.stops.filter((s) => s.pvzPoint && !isStopCancelled(s));
  const failed = state.stops.filter((s) => s.geocodeStatus === 'failed');

  const intervalRows = Object.entries(state.intervalColors)
    .map(([iv, color]) => {
      const ivOrders = state.orders.filter((o) => o.interval === iv);
      const count = ivOrders.length;
      const sum = ivOrders.reduce((s, o) => s + (o.totalPrice || 0), 0);
      return `
        <div class="interval-stat-row">
          <span class="interval-stat-left"><span class="dot" style="background:${color};margin-right:6px;"></span><strong>${escapeHtml(
        iv
      )}</strong></span>
          <span class="interval-stat-mid">${count} зак. · ${ivOrders.reduce((s, o) => s + Math.max(1, o.packs?.length || 1), 0)} пак. · ${ivOrders.reduce((s, o) => s + (o.totalQty || 0), 0)} шт.</span>
          <span class="interval-stat-sum">${formatMoney(sum)}</span>
        </div>
      `;
    })
    .join('');

  const outliersHtml =
    outliers.length === 0
      ? '<p style="font-size:13px;color:#16a34a;">' + ic('check') + ' Все заказы компактно расположены в одном районе (в пределах порога).</p>'
      : outliers
          .sort((a, b) => (b.distFromCenterKm || 0) - (a.distFromCenterKm || 0))
          .map(
            (s) => `
          <div class="warn-row warn-row-outlier">
            <div style="font-weight:700;color:#dc2626;">${ic('warn')} ${escapeHtml(s.rawAddress)}</div>
            <div style="font-size:12px;color:#64748b;margin-top:2px;">
              От центра района: <strong>${s.distFromCenterKm?.toFixed(1)} км</strong> · До ближайшего заказа: <strong>${s.nearestNeighborKm?.toFixed(
              1
            )} км</strong> · Заказов: ${s.orders.length} (${escapeHtml(s.intervals.join(', '))})
            </div>
          </div>
        `
          )
          .join('');

  const pvzHtml =
    pvzStops.length === 0
      ? '<p style="font-size:13px;color:#16a34a;">' + ic('check') + ' Заказов, оформленных на адрес ПВЗ, не найдено.</p>'
      : pvzStops
          .slice()
          .sort((a, b) => (a.minOrderNum ?? 0) - (b.minOrderNum ?? 0))
          .map(
            (s) => `
          <div class="warn-row warn-row-pvz">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
              <div style="font-weight:700;color:#c2410c;">${ic('box')} №${s.minOrderNum ?? s.recommendedIndex ?? '?'} — ${escapeHtml(s.rawAddress)}</div>
              <button class="btn-sm" data-copy-pvz-stop="${s.id}" type="button">${ic('copy')} Копировать</button>
            </div>
            <div style="font-size:12px;color:#64748b;margin-top:2px;">
              ПВЗ: <strong>${escapeHtml(s.pvzPoint.address)}</strong> · Заказов: ${s.orders.length} (${escapeHtml(s.intervals.join(', '))})
            </div>
          </div>
        `
          )
          .join('');

  const failedHtml =
    failed.length === 0
      ? ''
      : `
      <div class="panel-card">
        <h3>
          <span>${ic('question')} Не найдены на карте (${failed.length})</span>
          <button id="btnRetryFailed" class="btn-sm" type="button">${ic('refresh')} Повторить поиск</button>
        </h3>
        <p style="font-size:12px;color:#64748b;margin-bottom:8px;">
          Эти адреса OpenStreetMap не смог определить автоматически (можно повторить или указать вручную):
        </p>
        ${failed
          .map(
            (s) =>
              `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:13px;padding:6px 0;border-bottom:1px solid #f1f5f9;">
                <span>• ${escapeHtml(s.rawAddress)}</span>
                <button class="btn-sm" data-pick-stop="${s.id}" type="button">${ic('pin')} Указать</button>
              </div>`
          )
          .join('')}
      </div>
    `;

  const tipsHtml = (state.analysis.logisticsTips || [])
    .map((t) => `<li class="logistics-tip-item">${escapeHtml(t)}</li>`)
    .join('');

  els.analyticsContent.innerHTML = `
    <div class="panel-card">
      <h3><span>${ic('compass')} Рекомендации по маршруту и логистике</span></h3>
      <ul class="logistics-tips-list">${tipsHtml}</ul>
    </div>

    <div class="panel-card">
      <h3><span>${ic('chart')} Фронт работы на день</span></h3>
      <div class="grid-cards">
        <div class="kpi-box">
          <div class="kpi-label">Всего адресов / заказов</div>
          <div class="kpi-value">${state.stops.length} / ${totalOrders}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">Всего товаров</div>
          <div class="kpi-value">${totalQty} шт</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">Общая стоимость</div>
          <div class="kpi-value">${formatMoney(totalPrice)}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">${
            state.osrmRoute ? 'По дорогам (OSRM)' : `По прямой${state.warehouse ? ' (от склада)' : ''}`
          }</div>
          <div class="kpi-value">${
            state.osrmRoute
              ? `${state.osrmRoute.distanceKm.toFixed(1)} км · ~${state.osrmRoute.durationMin}м`
              : `~${state.analysis.totalRouteKm.toFixed(1)} км`
          }</div>
        </div>
      </div>
      <div style="margin-top:12px;">${intervalRows}</div>
    </div>

    <div class="panel-card">
      <h3>
        <span>${ic('warn')} Случайные заказы (вне основного района)</span>
        ${
          outliers.length > 0
            ? `<button id="btnCopyOutliers" class="btn-sm btn-sm-dark" type="button">${ic('clipboard')} Скопировать логисту</button>`
            : ''
        }
      </h3>
      <div class="slider-row" style="margin-bottom:10px;">
        <label for="outlierSlider">Порог отклонения:</label>
        <span class="threshold-badge" id="outlierSliderBadge">${state.outlierThresholdKm.toFixed(
          1
        )} км</span>
        <input id="outlierSlider" type="range" min="1.5" max="15" step="0.5" value="${
          state.outlierThresholdKm
        }" />
      </div>
      <div id="outlierResults">${outliersHtml}</div>
    </div>

    <div class="panel-card">
      <h3>
        <span>${ic('box')} Заказы на адрес ПВЗ <span class="badge badge-warning">Оформлены на адрес ПВЗ</span></span>
        ${
          pvzStops.length > 0 || outliers.length > 0
            ? `<button id="btnCopyPvz" class="btn-sm btn-sm-dark" type="button">${ic('clipboard')} Скопировать логисту</button>`
            : ''
        }
      </h3>
      <p style="font-size:12px;color:#64748b;margin-bottom:8px;">
        Заказы на адрес пункта выдачи без квартиры — клиент мог ошибиться с доставкой. Если в адресе есть квартира, это жилец дома, а не ошибка.
      </p>
      ${pvzHtml}
    </div>

    ${failedHtml}

    <div class="support-footer" style="margin-top:4px;border-top:none;padding-top:4px;">
      <a href="https://pay.cloudtips.ru/p/71862a12" target="_blank" rel="noopener" class="support-link">${ic('heart')} Поддержать проект</a>
    </div>
  `;

  const pvzMeta = () =>
    [state.meta?.route, state.meta?.date, state.meta?.courier].filter(Boolean).join(' · ') || 'Маршрут';
  const pvzOrdersOf = (s) => s.orders.filter((o) => !state.cancelledOrders.has(o.orderId));
  const pvzLine = (s, o) => `• №${o.num} (${o.orderId}) — ${s.pvzPoint.address}`;
  const buildOutliersBlock = () =>
    [
      `⚠️ Заказы вне основного района (${pvzMeta()}):`,
      ...outliers
        .slice()
        .sort((a, b) => (b.distFromCenterKm || 0) - (a.distFromCenterKm || 0))
        .flatMap((s) =>
          s.orders.map(
            (o) =>
              `• №${o.num} (${o.orderId}) | ${s.rawAddress} | ${o.interval} | ${s.distFromCenterKm?.toFixed(
                1
              )} км от центра района`
          )
        )
    ].join('\n');
  const buildPvzBlock = () =>
    [
      `⚠️ Заказ оформлен курьером на адрес ПВЗ (возможно, клиент ошибся при выборе способа доставки) (${pvzMeta()}):`,
      ...pvzStops.flatMap((s) => pvzOrdersOf(s).map((o) => pvzLine(s, o)))
    ].join('\n');

  const btnCopyOutliers = document.getElementById('btnCopyOutliers');
  if (btnCopyOutliers) {
    btnCopyOutliers.addEventListener('click', async () => {
      const text = buildOutliersBlock();
      try {
        await navigator.clipboard.writeText(text);
        btnCopyOutliers.innerHTML = ic('check') + ' Скопировано!';
        setTimeout(() => {
          btnCopyOutliers.innerHTML = ic('clipboard') + ' Скопировать логисту';
        }, 2000);
      } catch {
        alert(text);
      }
    });
  }

  const btnCopyPvz = document.getElementById('btnCopyPvz');
  if (btnCopyPvz) {
    btnCopyPvz.addEventListener('click', async () => {
      const blocks = [];
      if (outliers.length > 0) blocks.push(buildOutliersBlock());
      if (pvzStops.length > 0) blocks.push(buildPvzBlock());
      const text = blocks.join('\n\n');
      try {
        await navigator.clipboard.writeText(text);
        btnCopyPvz.innerHTML = ic('check') + ' Скопировано!';
        setTimeout(() => {
          btnCopyPvz.innerHTML = ic('clipboard') + ' Скопировать логисту';
        }, 2000);
      } catch {
        alert(text);
      }
    });
  }

  els.analyticsContent.querySelectorAll('[data-copy-pvz-stop]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const s = state.stops.find((x) => x.id === btn.dataset.copyPvzStop);
      if (!s || !s.pvzPoint) return;
      const orders = pvzOrdersOf(s);
      const text =
        orders.length === 1
          ? `⚠️ Заказ оформлен курьером на адрес ПВЗ (возможно, клиент ошибся при выборе способа доставки): №${orders[0].num} (${orders[0].orderId}) — ${s.pvzPoint.address}`
          : [
              `⚠️ Заказы оформлены курьером на адрес ПВЗ (возможно, клиент ошибся при выборе способа доставки):`,
              ...orders.map((o) => pvzLine(s, o))
            ].join('\n');
      try {
        await navigator.clipboard.writeText(text);
        btn.innerHTML = ic('check') + ' Скопировано!';
        setTimeout(() => {
          btn.innerHTML = ic('copy') + ' Копировать';
        }, 2000);
      } catch {
        alert(text);
      }
    });
  });

  els.analyticsContent.querySelectorAll('[data-pick-stop]').forEach((btn) => {
    btn.addEventListener('click', () => startPickOnMap(btn.dataset.pickStop));
  });

  const btnRetryFailed = document.getElementById('btnRetryFailed');
  if (btnRetryFailed) {
    btnRetryFailed.addEventListener('click', async () => {
      const toRetry = state.stops.filter((s) => s.geocodeStatus === 'failed');
      if (!toRetry.length) return;
      toRetry.forEach((s) => {
        s.geocodeStatus = 'pending';
      });
      if (state.geocodeAbort) state.geocodeAbort.abort();
      const abortCtrl = new AbortController();
      state.geocodeAbort = abortCtrl;
      els.progressBanner.classList.remove('hidden');
      await geocodeStops(toRetry, {
        signal: abortCtrl.signal,
        onProgress: (done, total, msg) => {
          if (state.geocodeAbort !== abortCtrl) return;
          const pct = total > 0 ? Math.round((done / total) * 100) : 100;
          els.progressText.textContent = msg;
          els.progressBar.style.transform = 'scaleX(' + (pct / 100).toFixed(4) + ')';
        },
        onStopGeocoded: () => {
          if (state.geocodeAbort !== abortCtrl) return;
          recalculateAnalysis();
          renderAll();
        }
      });
      els.progressBanner.classList.add('hidden');
      applyCityWarehouse(state.stops);
      recalculateAnalysis();
      renderAll();
      fitMapToStops();
    });
  }

  const slider = document.getElementById('outlierSlider');
  if (slider) {
    slider.addEventListener('input', (e) => {
      // v1.044: во время жеста не перерисовываем DOM целиком — только цифры и дочерний контейнер,
      // чтобы палец не терял бегунок после первого шага 0.5 км
      state.outlierThresholdKm = parseFloat(e.target.value);
      recalculateAnalysis();
      const sliderVal = `${state.outlierThresholdKm.toFixed(1)} км`;
      const sliderBadge = document.getElementById('outlierSliderBadge');
      if (sliderBadge) sliderBadge.textContent = sliderVal;
      const outlierResults = document.getElementById('outlierResults');
      if (outlierResults) outlierResults.innerHTML = buildOutliersListHtml();
    });
    slider.addEventListener('change', () => {
      // при отпускании пальца: сохранение порога и полная перерисовка (бейдж «Районы» и всё остальное)
      saveDailySession();
      renderAll();
    });
  }
}

// v 1.53.104: сохранённый ключ DaData (пусто — используется встроенный в geocoder.js)
function dadataTokenSavedValue() {
  try {
    return localStorage.getItem('laroute_dadata_token_v1') || '';
  } catch {
    return '';
  }
}

function renderSettings() {
  if (!els.settingsContent) return;
  const isDelivery = state.workMode === 'delivery';
  const modePill = isDelivery
    ? `<span class="mode-pill is-delivery">${ic('truck')} Доставка</span>`
    : `<span class="mode-pill is-planning">${ic('clipboard')} Планирование</span>`;

  els.settingsContent.innerHTML = `
    <div class="panel-card">
      <h3>
        <span>⚡ Режим работы и СМС</span>
        ${modePill}
      </h3>
      <p style="font-size:12px;color:#475569;margin-bottom:10px;">
        ${
          isDelivery
            ? 'Сейчас активен режим доставки: в СМС подставляется расчётное время прибытия (коридор 20 мин).'
            : 'Сейчас активен режим планирования: в СМС отправляется уточнение актуальности заказа на завтра. После первой кнопки «Доставить» режим включится автоматически.'
        }
      </p>
      <button id="btnToggleWorkMode" class="btn-sm" type="button">
        ${isDelivery ? 'Переключить на «Планирование»' : 'Переключить на «Доставка»'}
      </button>
    </div>

    <div class="panel-card">
      <h3><span>${ic('warehouse')} Основной склад, выезд и примерка</span></h3>
      <div class="warehouse-form">
        <input
          id="warehouseInput"
          class="search-input"
          type="text"
          placeholder="Например: Пермь, ул. Героев Хасана, 105"
          value="${escapeHtml(state.warehouse?.address || '')}"
        />
        <button id="btnSaveWarehouse" class="btn btn-primary" type="button">Сохранить</button>
        ${
          state.warehouse
            ? `<button id="btnClearWarehouse" class="btn-sm" type="button">Сбросить</button>`
            : ''
        }
      </div>
      <label class="checkbox-row setting-row" for="chkReturnWarehouse"><span class="setting-row-text"><span>Учитывать возврат на склад в конце смены</span></span><input class="toggle-input" id="chkReturnWarehouse" type="checkbox" ${state.returnToWarehouse ? 'checked' : ''} /><span class="toggle-switch"><span class="toggle-slider"></span></span></label>
      <div class="slider-row" style="margin-bottom:8px;">
        <label style="font-size:12px;">
          Выезд:
          <input id="shiftStartInput" type="time" value="${formatMinutesAsTime(
            state.shiftStartMin
          )}" style="padding:3px 6px;border:1px solid #cbd5e1;border-radius:6px;font-size:12px;" />
        </label>
        <label style="font-size:12px;">
          На примерку/заказ:
          <input id="serviceMinInput" type="number" min="1" max="60" value="${
            state.serviceMinPerOrder
          }" style="width:54px;padding:3px 6px;border:1px solid #cbd5e1;border-radius:6px;font-size:12px;" /> мин
        </label>
      </div>
      <div id="warehouseStatus" class="warehouse-status">
        ${
          state.warehouse
            ? `${ic('check')} Склад сохранён: <strong>${escapeHtml(state.warehouse.address)}</strong> (${state.warehouse.lat.toFixed(
                4
              )}, ${state.warehouse.lng.toFixed(4)})${
                state.warehouseAutoSet
                  ? ' · <span style="color:#2563eb;">установлен автоматически по маршрутнику</span>'
                  : ''
              }`
            : 'Склад не задан. Укажите адрес, чтобы строить маршрут от утреннего выезда.'
        }
      </div>
    </div>

    <div class="panel-card">
      <h3><span>${ic('eye')} Слои карты</span></h3>
      <label class="checkbox-row setting-row" for="chkShowPvz"><span class="setting-row-text"><span>Показывать ПВЗ на карте</span></span><input class="toggle-input" id="chkShowPvz" type="checkbox" ${state.showPvz ? 'checked' : ''} /><span class="toggle-switch"><span class="toggle-slider"></span></span></label>
      <p style="font-size:11.5px;color:#64748b;margin-top:6px;">
        17 точек самовывоза Lamoda по Перми + авто-детектор заказов, оформленных на адрес ПВЗ.
      </p>
    </div>

    <div class="panel-card">
      <h3><span>${ic('map')} Геокодер DaData</span></h3>
      <label style="font-size:12px;display:block;margin-bottom:4px;" for="dadataTokenInput">API-ключ DaData (опционально)</label>
      <input id="dadataTokenInput" class="search-input" type="text" autocomplete="off" spellcheck="false"
        placeholder="Встроенный ключ из кода" value="${escapeHtml(dadataTokenSavedValue())}" style="font-size:12px;" />
      <p style="font-size:11.5px;color:#64748b;margin-top:6px;">
        Подсказки адресов для городов вне офлайн-баз. Пусто — встроенный ключ (10 000 запросов/сутки на ключ). Ключ хранится только в этом браузере.
      </p>
    </div>

    <div class="panel-card contacts-card">
      <h3><span>${ic('phone')} Справочные номера</span></h3>
      <div class="contact-row">
        <span class="contact-name">КЦ Ламода</span>
        <a class="contact-tel" href="tel:+78007006446">8 (800) 700-64-46</a>
        <button class="btn-copy-contact" data-copy-contact="+78007006446" type="button">${ic('copy')} Копировать</button>
      </div>
      <div class="contact-row">
        <span class="contact-name">Долями</span>
        <a class="contact-tel" href="tel:+78005554224">8 (800) 555-42-24</a>
        <button class="btn-copy-contact" data-copy-contact="+78005554224" type="button">${ic('copy')} Копировать</button>
      </div>
      <div class="contact-row">
        <span class="contact-name">iBox support</span>
        <a class="contact-tel" href="tel:+78003334526">8 (800) 333-45-26</a>
        <button class="btn-copy-contact" data-copy-contact="+78003334526" type="button">${ic('copy')} Копировать</button>
      </div>
    </div>

    <div class="panel-card">
      <h3><span>${ic('warn')} Контроль подмен (Пермь · 10 записей)</span></h3>
      <label class="checkbox-row setting-row" for="chkSwapDetector"><span class="setting-row-text"><span>Подсвечивать риск подмены в карточках и на карте</span></span><input class="toggle-input" id="chkSwapDetector" type="checkbox" ${state.swapDetector ? 'checked' : ''} /><span class="toggle-switch"><span class="toggle-slider"></span></span></label>
      <details class="swap-details">
        <summary>Показать записи базы (10)</summary>
        ${SWAP_RISK_DB.map((r) => `<div class="swap-record"><strong>${escapeHtml(r.label)}, ${escapeHtml(r.street)}, ${escapeHtml(r.house)}${r.apt ? ' — кв. ' + escapeHtml(r.apt) : ''}</strong> — ${escapeHtml(r.note)}</div>`).join('')}
      </details>
    </div>

    <div class="panel-card">
      <h3><span>${ic('pin')} Умные подсказки</span></h3>
      <label class="checkbox-row setting-row" for="chkSmartGps"><span class="setting-row-text"><span>Умная подсказка доставки по GPS <span class="beta-badge">BETA</span></span></span><input class="toggle-input" id="chkSmartGps" type="checkbox" ${state.smartGps ? 'checked' : ''} /><span class="toggle-switch"><span class="toggle-slider"></span></span></label>
      <p style="font-size:11.5px;color:#64748b;margin-top:6px;">
        Подсказывает закрытие точки при подъезде к адресу или при возврате в приложение. Пока выключено — геолокация не запрашивается и подсказки не показываются.
      </p>
      <label class="checkbox-row setting-row" for="chkMagneticFocus">
        <span class="setting-row-text"><span>Магнитный фокус у подъезда <span class="beta-badge">BETA</span></span></span><input class="toggle-input" id="chkMagneticFocus" type="checkbox" ${state.magneticFocus ? 'checked' : ''} /><span class="toggle-switch"><span class="toggle-slider"></span></span></label>
      <p style="font-size:11.5px;color:#64748b;margin-top:6px;">
        Тихий режим вместо всплывающего окна: в радиусе 50 м от точки подсвечивает заказ в списке и на карте.
      </p>
    </div>

    <div class="panel-card">
      <h3><span>${ic('video')} Каналы команды и новости</span></h3>
      <a href="${TELEMOST_URL}" target="_blank" rel="noopener" class="btn-telemost">
        ${ic('video')} Перейти в Яндекс Телемост
      </a>
      <a href="https://max.ru/channel_laRoute" target="_blank" rel="noopener noreferrer" class="btn-telemost btn-max">
        ${ic('chat')} Перейти в мессенджер MAX
      </a>
    </div>

    <div class="panel-card team-card">
      <h3><span>${ic('users')} Команда</span></h3>
      <p class="team-credits">
        Миша Айрумов · Рома Россомагин<br>
        <span class="team-mental">ментальная поддержка — Лёша Усов 🙂</span>
      </p>
    </div>

    <div class="support-footer" style="margin-top:4px;border-top:none;padding-top:4px;">
      <a href="https://pay.cloudtips.ru/p/71862a12" target="_blank" rel="noopener" class="support-link">${ic('heart')} Поддержать проект</a>
    </div>
  `;

  const btnToggleMode = document.getElementById('btnToggleWorkMode');
  if (btnToggleMode) {
    btnToggleMode.addEventListener('click', () => {
      state.workMode = state.workMode === 'delivery' ? 'planning' : 'delivery';
      renderAll();
      saveDailySession();
    });
  }

  const btnSaveWh = document.getElementById('btnSaveWarehouse');
  const whInput = document.getElementById('warehouseInput');
  const whStatus = document.getElementById('warehouseStatus');
  if (btnSaveWh && whInput) {
    btnSaveWh.addEventListener('click', async () => {
      const addr = whInput.value.trim();
      if (!addr) return;
      btnSaveWh.disabled = true;
      btnSaveWh.textContent = 'Поиск...';
      const coords = await geocodeSingleAddress(addr);
      btnSaveWh.disabled = false;
      btnSaveWh.textContent = 'Сохранить';
      if (coords) {
        state.warehouse = { address: addr, lat: coords.lat, lng: coords.lng };
        state.warehouseAutoSet = false;
        saveWarehouse(state.warehouse);
        recalculateAnalysis();
        renderAll();
        fitMapToStops();
      } else if (whStatus) {
        whStatus.innerHTML = `<span style="color:#dc2626;">Не удалось найти этот адрес на карте. Попробуйте уточнить город и улицу.</span>`;
      }
    });
  }

  const btnClearWh = document.getElementById('btnClearWarehouse');
  if (btnClearWh) {
    btnClearWh.addEventListener('click', () => {
      state.warehouse = null;
      saveWarehouse(null);
      recalculateAnalysis();
      renderAll();
    });
  }

  const chkReturn = document.getElementById('chkReturnWarehouse');
  if (chkReturn) {
    chkReturn.addEventListener('change', (e) => {
      state.returnToWarehouse = e.target.checked;
      recalculateAnalysis();
      // v1.041-fix: настройки не перерисовываем — иначе DOM тумблера пересоздаётся
      // и CSS-анимация кружка обрывается (рывок вместо transition 0.2s)
      renderStatsAndFilters();
      renderMap();
      renderList();
      maybeMagneticAutoScroll();
      renderAnalytics();
      saveDailySession();
    });
  }

  els.settingsContent?.addEventListener('click', async (e) => {
    const copyBtn = e.target.closest('[data-copy-contact]');
    if (!copyBtn) return;
    const value = copyBtn.dataset.copyContact || '';
    try {
      await navigator.clipboard.writeText(value);
      copyBtn.innerHTML = ic('check') + ' Скопировано';
      setTimeout(() => {
        copyBtn.innerHTML = ic('copy') + ' Копировать';
      }, 1800);
    } catch {
      copyBtn.textContent = value;
    }
  });

  const chkPvz = document.getElementById('chkShowPvz');
  if (chkPvz) {
    chkPvz.addEventListener('change', (e) => {
      state.showPvz = e.target.checked;
      try {
        localStorage.setItem(PVZ_STORAGE_KEY, state.showPvz ? '1' : '0');
      } catch {
        // ignore
      }
      renderPvzLayer();
    });
  }

  const ddTokenInput = document.getElementById('dadataTokenInput');
  if (ddTokenInput) {
    ddTokenInput.addEventListener('change', () => {
      const val = ddTokenInput.value.trim();
      try {
        if (val) localStorage.setItem('laroute_dadata_token_v1', val);
        else localStorage.removeItem('laroute_dadata_token_v1');
      } catch {
        // ignore quota
      }
    });
  }

  const chkSwap = document.getElementById('chkSwapDetector');
  if (chkSwap) {
    chkSwap.addEventListener('change', (e) => {
      state.swapDetector = e.target.checked;
      try {
        localStorage.setItem(SWAP_STORAGE_KEY, state.swapDetector ? '1' : '0');
      } catch {
        // ignore
      }
      renderList();
      renderMap();
    });
  }

  const chkSmartGps = document.getElementById('chkSmartGps');
  if (chkSmartGps) {
    chkSmartGps.addEventListener('change', (e) => {
      state.smartGps = e.target.checked;
      try {
        localStorage.setItem(SMART_GPS_STORAGE_KEY, state.smartGps ? '1' : '0');
      } catch {
        // ignore
      }
      if (state.smartGps) {
        // v1.041-fix: опции взаимоисключающие — глушим магнитный фокус
        state.magneticFocus = false;
        try {
          localStorage.setItem(MAGNETIC_STORAGE_KEY, '0');
        } catch {
          // ignore
        }
        const mf = document.getElementById('chkMagneticFocus');
        if (mf) mf.checked = false;
        setMagneticTarget(null);
        scheduleSmartGpsCheck(true);
      } else {
        smartGpsHide();
      }
    });
  }

  const chkMagneticFocus = document.getElementById('chkMagneticFocus');
  if (chkMagneticFocus) {
    chkMagneticFocus.addEventListener('change', (e) => {
      state.magneticFocus = e.target.checked;
      try {
        localStorage.setItem(MAGNETIC_STORAGE_KEY, state.magneticFocus ? '1' : '0');
      } catch {
        // ignore
      }
      if (state.magneticFocus) {
        // v1.041-fix: опции взаимоисключающие — глушим всплывающую подсказку GPS
        state.smartGps = false;
        try {
          localStorage.setItem(SMART_GPS_STORAGE_KEY, '0');
        } catch {
          // ignore
        }
        const sg = document.getElementById('chkSmartGps');
        if (sg) sg.checked = false;
        smartGpsHide();
        scheduleMagneticCheck(true);
      } else {
        setMagneticTarget(null);
      }
    });
  }

  const shiftInput = document.getElementById('shiftStartInput');
  if (shiftInput) {
    shiftInput.addEventListener('change', (e) => {
      const [h, m] = (e.target.value || '09:00').split(':').map(Number);
      if (Number.isFinite(h) && Number.isFinite(m)) {
        state.shiftStartMin = h * 60 + m;
        recalculateAnalysis();
        renderAll();
        saveDailySession();
      }
    });
  }

  const serviceInput = document.getElementById('serviceMinInput');
  if (serviceInput) {
    serviceInput.addEventListener('change', (e) => {
      const val = parseInt(e.target.value, 10);
      if (Number.isFinite(val) && val >= 1 && val <= 60) {
        state.serviceMinPerOrder = val;
        recalculateAnalysis();
        renderAll();
        saveDailySession();
      }
    });
  }
}

// Статус-бар и светофор — только на вкладке «Карта»: на остальных бар плавно уезжает под шапку,
// капсулы (дети бара) следуют за ним и остаются наверху
function setBarAway(away) {
  const bar = els.controlsBar;
  if (!bar || bar.classList.contains('hidden')) return;
  const strip = document.getElementById('summaryStrip');
  if (away) {
    if (bar.classList.contains('tab-away')) return;
    bar.classList.remove('open');
    bar.style.marginTop = `${-(strip.offsetHeight + 8)}px`;
    bar.classList.add('tab-away');
  } else {
    if (!bar.classList.contains('tab-away')) return;
    bar.classList.remove('tab-away');
    bar.style.marginTop = '';
  }
}

function switchTab(tab) {
  if (tab !== 'map' && window.hideSummaryHint) window.hideSummaryHint();
  state.activeTab = tab;
  scheduleMagneticCheck(false);
  if (tab === 'list') {
    armMagneticAutoScroll();
    if (state.magneticFocus && state.magneticTarget) {
      renderList();
      requestAnimationFrame(() => {
        if (els.viewList && !els.viewList.classList.contains('hidden')) {
          els.viewList.scrollTo({ top: 0, behavior: 'smooth' });
        }
      });
    }
  }
  navSyncView(`route:${tab}`);
  els.viewMap.classList.toggle('hidden', tab !== 'map');
  els.viewList.classList.toggle('hidden', tab !== 'list');
  els.viewAnalytics.classList.toggle('hidden', tab !== 'analytics');
  els.viewSettings?.classList.toggle('hidden', tab !== 'settings');

  // v1.033: шторку светофора при смене вкладки сворачиваем мгновенно (без 0.34s анимации) —
  // при возврате на «Карту» высота бара не меняется, скачка карты нет
  const cbar = els.controlsBar;
  if (cbar && cbar.classList.contains('open')) {
    cbar.classList.add('no-anim');
    cbar.classList.remove('open');
    requestAnimationFrame(() => requestAnimationFrame(() => cbar.classList.remove('no-anim')));
  }
  // v1.033: бар остаётся на «Карте» и «Маршруте» — единый слот шапки (Сводка ↔ Поиск),
  // геометрия шапки и капсул не меняется ни на один пиксель
  setBarAway(tab !== 'map' && tab !== 'list');
  cbar?.classList.toggle('slot-search-on', tab === 'list');

  // капсулы интервалов — только на «Карта» и «Маршрут»; на «Районах» и «Настройках»
  // плавно уезжают под шапку, --filter-h обнуляется и контент поднимается без скачка
  const filtersVisible = tab === 'map' || tab === 'list';
  els.filterRow?.classList.toggle('filter-away', !filtersVisible);
  syncOverlayPad();

  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });

  if (tab === 'map' && map) {
    setTimeout(() => map.invalidateSize(), 50);
    setTimeout(() => map.invalidateSize(), 380);
  }

  // Рекомендации всегда считаются от актуального маршрута при открытии вкладки — без кэша
  if (tab === 'analytics') {
    recalculateAnalysis();
    renderAnalytics();
  }
}

// v1.033-fix: кнопка очистки поиска в слоте шапки
const slotSearchClear = document.getElementById('slotSearchClear');
slotSearchClear?.addEventListener('click', () => {
  const input = document.getElementById('searchInput');
  if (!input) return;
  input.value = '';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.focus();
});

// ---------- v1.040: смена интервала доставки по клику ----------
const IV_OVERRIDES_KEY = 'routemap_interval_overrides_v1';
let ivSheetTarget = null; // { stopId, orderId }

function loadIntervalOverrides() {
  try {
    return JSON.parse(localStorage.getItem(IV_OVERRIDES_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

function saveIntervalOverrides() {
  if (state.isDemoRoute || !state.orders.length) return;
  const routeKey = getRouteProgressKey(state.meta);
  const all = loadIntervalOverrides();
  const map = {};
  for (const o of state.orders) map[o.orderId] = o.interval;
  all[routeKey] = map;
  try {
    localStorage.setItem(IV_OVERRIDES_KEY, JSON.stringify(all));
  } catch {
    // ignore storage errors
  }
}

function applyIntervalOverrides(orders) {
  const routeKey = getRouteProgressKey(state.meta);
  const map = loadIntervalOverrides()[routeKey];
  if (!map) return false;
  let changed = false;
  for (const o of orders) {
    const iv = map[o.orderId];
    if (iv && iv !== o.interval) {
      o.interval = iv;
      changed = true;
    }
  }
  return changed;
}

// Уникальные интервалы текущей смены без часовых (duration <= 60)
function eligibleIntervalsOfShift() {
  const set = new Set();
  for (const o of state.orders) {
    if (o.interval) set.add(o.interval);
  }
  return [...set]
    .filter((iv) => parseIntervalMinutes(iv).duration > 60)
    .sort((a, b) => {
      const pa = parseIntervalMinutes(a);
      const pb = parseIntervalMinutes(b);
      return pa.start - pb.start || pa.end - pb.end;
    });
}

function ensureIntervalSheet() {
  let wrap = document.getElementById('intervalSheetWrap');
  if (wrap) return wrap;
  wrap = document.createElement('div');
  wrap.id = 'intervalSheetWrap';
  wrap.className = 'interval-sheet-wrap hidden';
  wrap.innerHTML = `
    <div class="interval-sheet-backdrop"></div>
    <div class="interval-sheet" role="dialog" aria-label="Выбор интервала доставки">
      <div class="interval-sheet-title">Выберите интервал доставки</div>
      <div class="interval-sheet-list"></div>
      <button type="button" class="interval-sheet-cancel">Отмена</button>
    </div>
  `;
  wrap.querySelector('.interval-sheet-backdrop').addEventListener('click', closeIntervalSheet);
  wrap.querySelector('.interval-sheet-cancel').addEventListener('click', closeIntervalSheet);
  document.body.appendChild(wrap);
  return wrap;
}

function openIntervalSheet(stopId, orderId) {
  const options = eligibleIntervalsOfShift();
  const stop = stopId ? state.stops.find((s) => s.id === stopId) : null;
  const order = orderId ? state.orders.find((o) => o.orderId === orderId) : null;
  if ((!stop && !order) || options.length === 0) return;
  // Если выбирать не из чего (доступен только текущий) — не открываем
  const currentSet = new Set(order ? [order.interval] : stop ? stop.intervals : []);
  if (options.length === 1 && currentSet.has(options[0])) return;
  ivSheetTarget = { stopId: stop ? stop.id : null, orderId: order ? order.orderId : null };
  const wrap = ensureIntervalSheet();
  const list = wrap.querySelector('.interval-sheet-list');
  list.innerHTML = options
    .map((iv) => {
      const isCurrent = currentSet.has(iv);
      const col = state.intervalColors[iv] || '#2563eb';
      return `<button type="button" class="interval-sheet-option ${isCurrent ? 'current' : ''}" data-iv-pick="${escapeHtml(iv)}" style="border-left-color:${col};">${ic(isCurrent ? 'check' : 'clock')} ${escapeHtml(iv)}${isCurrent ? ' · текущий' : ''}</button>`;
    })
    .join('');
  list.querySelectorAll('[data-iv-pick]').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyIntervalChoice(btn.dataset.ivPick);
    });
  });
  wrap.classList.remove('hidden');
}

function applyIntervalChoice(newInterval) {
  if (!ivSheetTarget) return;
  const stop = ivSheetTarget.stopId ? state.stops.find((s) => s.id === ivSheetTarget.stopId) : null;
  const order = ivSheetTarget.orderId
    ? state.orders.find((o) => o.orderId === ivSheetTarget.orderId)
    : null;
  closeIntervalSheet();
  const targets = order
    ? state.orders.filter((o) => o.orderId === order.orderId)
    : stop
    ? stop.orders.slice()
    : [];
  if (!targets.length) return;
  const targetStop = stop || state.stops.find((s) => s.orders.some((x) => x.orderId === order.orderId));
  for (const o of targets) o.interval = newInterval;
  if (targetStop) recomputeStopMetrics(targetStop);
  state.intervalColors = buildIntervalColorMap(state.orders);
  saveIntervalOverrides();
  recalculateAnalysis();
  renderAll();
}

function closeIntervalSheet() {
  const wrap = document.getElementById('intervalSheetWrap');
  if (wrap) wrap.classList.add('hidden');
  ivSheetTarget = null;
}

// Event Listeners
els.pdfInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    els.progressBanner.classList.remove('hidden');
    els.progressText.textContent = `Чтение PDF: ${file.name}...`;
    els.progressBar.style.transform = 'scaleX(0.15)';
    showCenterLoader('Загружаем маршрутный лист...', `Чтение PDF: ${file.name}`, 12);
    const data = await parseRoutePdf(file);
    if (!data.orders.length) {
      throw new Error('В файле не найдено ни одного заказа.');
    }
    trackGoal('pdf_loaded');
    await loadRouteData(data, true);
  } catch (err) {
    els.progressBanner.classList.add('hidden');
    hideCenterLoader();
    alert('Ошибка разбора PDF: ' + (err.message || err));
  } finally {
    e.target.value = '';
  }
});

function goToHomeScreen() {
  if (els.emptyState && !els.emptyState.classList.contains('hidden')) {
    navSyncView('start');
    return;
  }
  if (state.geocodeAbort) {
    state.geocodeAbort.abort();
    state.geocodeAbort = null;
  }
  cancelPickOnMap();
  saveDailySession();
  smartGpsHide();
  els.progressBanner?.classList.add('hidden');
  hideCenterLoader();
  els.topbarActions?.classList.add('hidden');
  els.controlsBar?.classList.add('hidden');
  els.bottomNav?.classList.add('hidden');
  els.viewMap?.classList.add('hidden');
  els.viewList?.classList.add('hidden');
  els.viewAnalytics?.classList.add('hidden');
  els.viewSettings?.classList.add('hidden');
  els.routeMeta.textContent = 'Загрузите PDF маршрутного листа';
  updateResumeButton();
  els.emptyState?.classList.remove('hidden');
}

if (els.brandHomeBtn) {
  els.brandHomeBtn.addEventListener('click', goToHomeScreen);
  els.brandHomeBtn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      goToHomeScreen();
    }
  });
}

const startDemo = () => { trackGoal('demo_loaded'); loadRouteData(DEMO_ROUTE_DATA, true, { isDemo: true }); };
els.btnDemoEmpty.addEventListener('click', startDemo);
if (els.btnResumeRoute) {
  els.btnResumeRoute.addEventListener('click', resumeDailyRoute);
}
updateResumeButton();

if (els.btnLearnerStatus) {
  els.btnLearnerStatus.addEventListener('click', openLearnerModal);
}

// «Пробег и топливо»: настройки и сохранение (делегирование — не привязываемся к моменту создания)
document.addEventListener('click', (e) => {
  const t = e.target && e.target.closest ? e.target.closest('#btnMileageSettings, #btnMileageSave') : null;
  if (!t) return;
  if (t.id === 'btnMileageSettings') {
    const panel = document.getElementById('mileageSettings');
    if (panel) {
      panel.classList.toggle('hidden');
      t.setAttribute('aria-expanded', panel.classList.contains('hidden') ? 'false' : 'true');
    }
    return;
  }
  if (t.id === 'btnMileageSave') {
    const cIn = document.getElementById('mileageConsumption');
    const pIn = document.getElementById('mileagePrice');
    const c = parseFloat(String((cIn && cIn.value) || '').replace(',', '.'));
    const p = parseFloat(String((pIn && pIn.value) || '').replace(',', '.'));
    mileageSaveCfg({
      consumption: Number.isFinite(c) && c >= 1 && c <= 40 ? c : 10,
      price: Number.isFinite(p) && p >= 1 && p <= 500 ? p : 70
    });
    renderMileageCard();
  }
});

// ---------- v1.050: скрытая выгрузка среза для анализа (5 тапов или удержание версии) ----------
const DONE_AT_KEY = 'laroute_done_at_v1';

let doneAtCache = null;
function loadDoneAtMap() {
  if (doneAtCache) return doneAtCache;
  try {
    const m = JSON.parse(localStorage.getItem(DONE_AT_KEY) || '{}');
    doneAtCache = m && typeof m === 'object' ? m : {};
    return doneAtCache;
  } catch (e) { return {}; }
}

function saveDoneAtMap(map) {
  doneAtCache = map;
  try { localStorage.setItem(DONE_AT_KEY, JSON.stringify(map)); } catch (e) { /* ignore */ }
}

function markDoneAt(orderId) {
  const map = loadDoneAtMap();
  map[orderId] = Date.now();
  saveDoneAtMap(map);
}

function clearDoneAt(orderId) {
  const map = loadDoneAtMap();
  if (Object.prototype.hasOwnProperty.call(map, orderId)) {
    delete map[orderId];
    saveDoneAtMap(map);
  }
}

function dumpPad2(n) {
  return String(n).padStart(2, '0');
}

function dumpToast(msg) {
  try {
    const t = document.createElement('div');
    t.className = 'dump-toast';
    t.textContent = msg;
    document.body.appendChild(t);
    requestAnimationFrame(() => t.classList.add('show'));
    setTimeout(() => {
      t.classList.remove('show');
      setTimeout(() => t.remove(), 350);
    }, 3200);
  } catch (e) { /* ignore */ }
}

function buildDumpSlice() {
  const cfg = mileageLoadCfg();
  const now = new Date();
  const lines = [];
  lines.push('laRoute dump ' + APP_RELEASE.version);
  lines.push('Срез: ' + now.getFullYear() + '-' + dumpPad2(now.getMonth() + 1) + '-' + dumpPad2(now.getDate()) + ' ' + dumpPad2(now.getHours()) + ':' + dumpPad2(now.getMinutes()));
  lines.push('Режим: ' + (state.workMode || '?') + (state.isDemoRoute ? ' (демо)' : ''));
  lines.push('');

  // Секция 1 — пробег и топливо
  const planKm = mileagePlanKm();
  const factKm = mileageFactKm();
  const planRub = (planKm / 100) * cfg.consumption * cfg.price;
  const factRub = (factKm / 100) * cfg.consumption * cfg.price;
  const doneCount = state.orders.filter((o) => state.doneOrders.has(o.orderId)).length;
  const doneStopsCount = state.stops.filter((s) => isStopDone(s) && !isStopCancelled(s)).length;
  const totalStopsCount = state.stops.filter((s) => !isStopCancelled(s)).length;
  const fore = mileageForecastKm();
  const foreKm = fore ? fore.totalKm : 0;
  const foreRub = Math.round((foreKm / 100) * cfg.consumption * cfg.price);
  const dKm = foreKm - planKm;
  const dRub = foreRub - Math.round(planRub);
  const deltaLabel = dKm <= -0.2 ? 'экономия' : dKm >= 0.2 ? 'перепробег' : 'по плану';
  const signKm = (dKm > 0 ? '+' : dKm < 0 ? '−' : '') + Math.abs(dKm).toFixed(1).replace('.', ',');
  const signRub = (dRub > 0 ? '+' : dRub < 0 ? '−' : '') + Math.abs(dRub).toLocaleString('ru-RU');
  lines.push('=== 1. Пробег и топливо (план / пройдено / итог дня) ===');
  lines.push('Параметры авто: расход ' + cfg.consumption + ' л/100 км, цена ' + cfg.price + ' ₽/л');
  lines.push('План: ' + planKm.toFixed(1).replace('.', ',') + ' км · ' + Math.round(planRub).toLocaleString('ru-RU') + ' ₽');
  const factDoneMap = loadDoneAtMap();
  const factClosedStops = state.stops.filter((s) => !isStopCancelled(s) && isStopDone(s) && s.lat != null);
  const factWithTs = factClosedStops.filter((s) => (s.orders || []).some((o) => Number.isFinite(factDoneMap[o.orderId]))).length;
  lines.push('Пройдено: ' + factKm.toFixed(1).replace('.', ',') + ' км · ' + Math.round(factRub).toLocaleString('ru-RU') + ' ₽ · с меткой времени: ' + factWithTs + ' из ' + factClosedStops.length);
  lines.push('Итог дня: ' + foreKm.toFixed(1).replace('.', ',') + ' км · ' + foreRub.toLocaleString('ru-RU') + ' ₽');
  lines.push('Разница: ' + signKm + ' км · ' + signRub + ' ₽ (' + deltaLabel + ')');
  lines.push('Заказы: выполнено ' + doneCount + ' из ' + state.orders.length);
  lines.push('Точки: закрыто ' + doneStopsCount + ' из ' + totalStopsCount);
  lines.push('');

  // Секция 2 — фактический порядок объезда
  lines.push('=== 2. Фактический порядок объезда точек ===');
  const doneAtMap = loadDoneAtMap();
  const doneRows = [];
  const unlabeledRows = [];
  const plannedRows = [];
  const cancelledRows = [];
  for (const s of state.stops) {
    const meta = 'план#' + (s.recommendedIndex != null ? s.recommendedIndex : '—') + ' · ' + (s.normAddress || s.address || '(адрес не определён)') + ' · ' + (s.primaryInterval || '—') + ' (' + s.orders.length + ' зак.)';
    if (isStopCancelled(s)) {
      cancelledRows.push(meta);
    } else if (isStopDone(s)) {
      let t = Infinity;
      for (const o of s.orders) {
        const v = doneAtMap[o.orderId];
        if (typeof v === 'number' && v < t) t = v;
      }
      if (Number.isFinite(t)) {
        const d = new Date(t);
        doneRows.push({ meta, t: dumpPad2(d.getHours()) + ':' + dumpPad2(d.getMinutes()) });
      } else {
        unlabeledRows.push(meta);
      }
    } else {
      plannedRows.push(meta);
    }
  }
  doneRows.sort((a, b) => a.t.localeCompare(b.t));
  let n = 0;
  for (const r of doneRows) {
    n++;
    lines.push('[' + dumpPad2(n) + '] ' + r.t + ' · ' + r.meta + ' · выполнено');
  }
  for (const meta of unlabeledRows) {
    n++;
    lines.push('[' + dumpPad2(n) + '] —:— · ' + meta + ' · выполнено ранее (без метки закрытия)');
  }
  for (const meta of plannedRows) {
    n++;
    lines.push('[' + dumpPad2(n) + '] —:— · ' + meta + ' · в плане');
  }
  for (const meta of cancelledRows) {
    n++;
    lines.push('[' + dumpPad2(n) + '] —:— · ' + meta + ' · отменено/удалено');
  }
  lines.push('');

  // Секция 3 — состояние «мозга»
  lines.push('=== 3. Состояние «мозга» (routeLearner) ===');
  try {
    const stats = getLearnerStats();
    lines.push('Сводка: ' + JSON.stringify(stats));
  } catch (e) {
    lines.push('Сводка: недоступна');
  }
  const learnerKeys = Object.keys(localStorage).filter((k) => /learner/i.test(k) && !/geo/i.test(k));
  if (!learnerKeys.length) lines.push('Ключи routeLearner: не найдены');
  for (const k of learnerKeys) {
    const raw = localStorage.getItem(k) || '';
    lines.push('');
    lines.push('Ключ: ' + k + ' (длина ' + raw.length + ' симв.)');
    try {
      lines.push(JSON.stringify(JSON.parse(raw), null, 2));
    } catch (e) {
      lines.push(raw);
    }
  }
  // Секция 4 — геокодирование и выбросы по радиусу
  const an = state.analysis || {};
  const cityCenters = (() => {
    try {
      const cc = JSON.parse(localStorage.getItem('routemap_city_bounds_v3') || '{}');
      return Object.keys(cc).map((k) => ({ name: k, lat: cc[k].lat, lng: cc[k].lng })).filter((c) => c.lat != null);
    } catch (e) { return []; }
  })();
  const geoSummary = { ungeo: 0, outlier: 0, atWarehouse: 0, atCityCenter: 0, dupCoord: 0, outsideZone: 0 };
  const evalStop = (s) => {
    const idx = s.recommendedIndex != null ? s.recommendedIndex : '—';
    const addr = String(s.normAddress || s.address || '(адрес не определён)');
    if (s.lat == null || s.lng == null) {
      geoSummary.ungeo++;
      return { susp: true, line: '[' + idx + '] lat=? lng=? · src=' + (s.geoSrc || 'unknown') + ' · ' + addr + ' · НЕ ГЕОКОДИРОВАН' };
    }
    const src = s.geoSrc || 'unknown';
    const dw = s.distFromWarehouseKm != null ? Number(s.distFromWarehouseKm).toFixed(1) : '—';
    const dc = s.distFromCenterKm != null ? Number(s.distFromCenterKm).toFixed(1) : '—';
    const dn = s.nearestNeighborKm != null ? Number(s.nearestNeighborKm).toFixed(2) : '—';
    const notes = [];
    if (s.isOutlier) { notes.push('выброс (порог ' + state.outlierThresholdKm + ' км)'); geoSummary.outlier++; }
    if (s.distFromWarehouseKm != null && s.distFromWarehouseKm <= 0.08) { notes.push('совпала со складом'); geoSummary.atWarehouse++; }
    let z = null;
    try { z = isPointInDeliveryZone(Number(s.lat), Number(s.lng)); } catch (e) { z = null; }
    if (z === false) { notes.push('вне зоны доставки'); geoSummary.outsideZone++; }
    for (const c of cityCenters) {
      if (mileageHaversineKm(Number(s.lat), Number(s.lng), c.lat, c.lng) <= 0.3) { notes.push('совпал с центром города ' + c.name); geoSummary.atCityCenter++; break; }
    }
    if (s.nearestNeighborKm === 0) { notes.push('дубликат координат (сосед 0 км)'); geoSummary.dupCoord++; }
    const shortAddr = addr.length > 70 ? addr.slice(0, 70) + '…' : addr;
    return { susp: notes.length > 0, line: '[' + idx + '] lat=' + Number(s.lat).toFixed(5) + ' lng=' + Number(s.lng).toFixed(5) + ' · src=' + src + ' · до склада ' + dw + ' км · от центра ' + dc + ' км · сосед ' + dn + ' км · ' + (notes.length ? notes.join(' · ') : 'ок') + ' · ' + shortAddr };
  };
  const suspLines = [];
  const okLines = [];
  for (const s of state.stops) {
    const r = evalStop(s);
    if (r.susp) suspLines.push(r.line);
    else if (okLines.length < 40) okLines.push(r.line);
  }
  lines.push('=== 4. Геокодирование и выбросы по радиусу ===');
  lines.push('Порог выбросов: ' + state.outlierThresholdKm + ' км · склад: ' + (state.warehouse ? (Number(state.warehouse.lat).toFixed(5) + ',' + Number(state.warehouse.lng).toFixed(5)) : 'не задан') + (state.warehouseAutoSet ? ' (авто)' : ''));
  lines.push('Геокодировано: ' + (an.geocodedCount != null ? an.geocodedCount : '—') + ' · выбросов: ' + (an.outliersCount != null ? an.outliersCount : '—') + ' · маршрут: ' + Number(an.totalRouteKm || 0).toFixed(1) + ' км · первая точка: ' + Number(an.firstStopKm || 0).toFixed(1) + ' км · возврат: ' + Number(an.returnKm || 0).toFixed(1) + ' км');
  lines.push('Центры городов в кэше: ' + (cityCenters.length ? cityCenters.map((c) => c.name).join(', ') : '—'));
  lines.push('Итог: точек ' + state.stops.length + ' · не геокодировано ' + geoSummary.ungeo + ' · выбросов ' + geoSummary.outlier + ' · совпадений со складом ' + geoSummary.atWarehouse + ' · с центром города ' + geoSummary.atCityCenter + ' · дубликатов координат ' + geoSummary.dupCoord + ' · вне зоны доставки ' + geoSummary.outsideZone);
  if (suspLines.length) {
    lines.push('Подозрительные точки:');
    for (const l of suspLines) lines.push('  ' + l);
  }
  if (okLines.length) {
    lines.push('Нормальные точки (до 40):');
    for (const l of okLines) lines.push('  ' + l);
    const hidden = state.stops.length - suspLines.length - okLines.length;
    if (hidden > 0) lines.push('  ... и ещё ' + hidden + ' нормальных точек без подробностей');
  }
  lines.push('');

  // Секция 5 — парсинг, интервалы и OSRM
  lines.push('=== 5. Парсинг, интервалы и OSRM ===');
  const meta = state.meta;
  if (meta) {
    lines.push('meta: ' + JSON.stringify(meta, (k, v) => (Array.isArray(v) ? '[ ' + v.length + ' эл. ]' : v)).slice(0, 400));
    lines.push('Заказов загружено: ' + state.orders.length + ' · нераспознанных строк парсером: ' + (meta.unparsedCount != null ? meta.unparsedCount : '—'));
    if (Array.isArray(meta.warnings) && meta.warnings.length) {
      lines.push('Предупреждения парсера:');
      for (const w of meta.warnings.slice(0, 20)) lines.push('  - ' + String(w).slice(0, 120));
    }
  } else {
    lines.push('meta: — (маршрут не загружен)');
  }
  const ivCount = {};
  const ivBad = [];
  const ivLong = [];
  for (const s of state.stops) {
    const raw = s.primaryInterval || (s.orders[0] && s.orders[0].interval) || 'Не указан';
    ivCount[raw] = (ivCount[raw] || 0) + 1;
    if (raw === 'Не указан') continue;
    const looksParsed = /\d{1,2}:\d{2}\s*[-–—]\s*\d{1,2}:\d{2}/.test(raw);
    const parsed = parseIntervalMinutes(raw);
    const idx = s.recommendedIndex != null ? s.recommendedIndex : '—';
    const addr = String(s.normAddress || '').slice(0, 70);
    if (!looksParsed) ivBad.push('  [' + idx + '] "' + raw + '" → применён дефолт 09:00–21:00 · ' + addr);
    if (parsed.duration > 480) ivLong.push('  [' + idx + '] "' + raw + '" — длительность ' + parsed.duration + ' мин (больше 480 мин) · ' + addr);
  }
  lines.push('Интервалы (точек в каждом): ' + (Object.keys(ivCount).length ? Object.keys(ivCount).sort().map((k) => '"' + k + '": ' + ivCount[k]).join(', ') : '—'));
  for (const l of ivBad) lines.push(l);
  for (const l of ivLong) lines.push(l);
  let ivOverrides = 0;
  try { ivOverrides = Object.keys(JSON.parse(localStorage.getItem('routemap_interval_overrides_v1') || '{}')).length; } catch (e) { /* ignore */ }
  lines.push('Ручных правок интервалов: ' + ivOverrides);
  lines.push('Тайминг: опозданий ' + (an.lateStopsCount != null ? an.lateStopsCount : '—') + ' · мин. запас ' + (an.minSlackMin != null ? an.minSlackMin : '—') + ' мин · окончание ~' + (an.estimatedFinishMinutes != null ? formatMinutesAsTime(an.estimatedFinishMinutes) : '—') + ' · сервис: ' + state.serviceMinPerOrder + ' мин/заказ · смена с ' + formatMinutesAsTime(state.shiftStartMin));
  const citySpeed = an.citySpeedKmh != null ? an.citySpeedKmh : 25;
  lines.push('Скорость города: ' + citySpeed + ' км/ч (по умолчанию 25, если расчёт не задал иную)');
  if (state.osrmRoute && state.osrmRoute.distanceKm != null) {
    const ratio = an.totalRouteKm ? state.osrmRoute.distanceKm / an.totalRouteKm : null;
    lines.push('OSRM: ' + Number(state.osrmRoute.distanceKm).toFixed(1) + ' км · ' + state.osrmRoute.durationMin + ' мин' + (ratio ? ' · дорожный коэффициент ' + ratio.toFixed(2) + ' к прямой' : ''));
  } else {
    lines.push('OSRM: недоступен — фолбэк по прямой (haversine)');
  }
  lines.push('');

  // Секция 6 — система и состояние кэша
  lines.push('=== 6. Система и состояние кэша ===');
  lines.push('Версия: ' + APP_RELEASE.version + ' · день: ' + getLocalDayKey() + ' · режим: ' + state.workMode + (state.isDemoRoute ? ' (демо-маршрут)' : '') + ' · склад авто: ' + (state.warehouseAutoSet ? 'да' : 'нет') + ' · геокод прерван: ' + (state.geocodeAbort ? 'есть' : '—'));
  lines.push('Устройство: ' + String(navigator.userAgent || '').slice(0, 120));
  let tz = '—';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '—'; } catch (e) { /* ignore */ }
  lines.push('Язык: ' + (navigator.language || '—') + ' · пояс: ' + tz + ' · online: ' + (navigator.onLine ? 'да' : 'нет') + ' · вьюпорт: ' + window.innerWidth + '×' + window.innerHeight);
  lines.push('Ключи localStorage laRoute (имя · размер):');
  const geoKeyNames = { routemap_geo_cache_v17: true, routemap_manual_geo_v1: true, routemap_city_bounds_v3: true };
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    // v 1.51.89: только ключи проекта — посторонние (аналитика и другие приложения) не выводим
    if (!/^(laroute_|routemap_)/.test(k)) continue;
    const v = String(localStorage.getItem(k) || '');
    if (geoKeyNames[k]) {
      let cnt = '—';
      try { cnt = String(Object.keys(JSON.parse(v)).length); } catch (e) { /* ignore */ }
      lines.push('  ' + k + ' · записей ' + cnt + ' · ' + Math.max(1, Math.round(v.length / 1024)) + ' КБ');
    } else if (/learner/i.test(k) && !/geo/i.test(k)) {
      lines.push('  ' + k + ' · ' + v.length + ' симв. (полный дамп — в секции 3)');
    } else {
      lines.push('  ' + k + ' · ' + v.length + ' симв.');
    }
  }
  lines.push('');

  lines.push('=== Конец среза ===');
  return lines.join('\n');
}

function dumpDownload() {
  const text = buildDumpSlice();
  const now = new Date();
  const fname = 'laroute_dump_' + now.getFullYear() + '-' + dumpPad2(now.getMonth() + 1) + '-' + dumpPad2(now.getDate()) + '_' + dumpPad2(now.getHours()) + '-' + dumpPad2(now.getMinutes()) + '.txt';
  try {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fname;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (e) { /* ignore */ }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => {
      dumpToast('Срез выгружен: ' + fname + ' · скопирован в буфер');
    }).catch(() => {
      dumpToast('Срез выгружен: ' + fname);
    });
  } else {
    dumpToast('Срез выгружен: ' + fname);
  }
}

(function initDumpTrigger() {
  const ver = document.getElementById('appVersion');
  const btn = document.getElementById('btnDumpSlice');
  if (!ver || !btn) return;
  let taps = 0;
  let tapTimer = null;
  let holdTimer = null;
  const reveal = () => {
    taps = 0;
    if (tapTimer) { clearTimeout(tapTimer); tapTimer = null; }
    if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
    btn.classList.remove('hidden');
  };
  ver.addEventListener('click', () => {
    taps++;
    if (taps >= 5) { reveal(); return; }
    if (tapTimer) clearTimeout(tapTimer);
    tapTimer = setTimeout(() => { taps = 0; }, 2500);
  });
  ver.addEventListener('pointerdown', () => {
    if (holdTimer) clearTimeout(holdTimer);
    holdTimer = setTimeout(reveal, 1200);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => ver.addEventListener(ev, () => {
    if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
  }));
  btn.addEventListener('click', dumpDownload);
})();


// ---------- v 1.050: карточка «Пробег и топливо» (вкладка «Районы») ----------
const MILEAGE_CFG_KEY = 'laroute_mileage_cfg_v1';

function mileageLoadCfg() {
  try {
    const c = JSON.parse(localStorage.getItem(MILEAGE_CFG_KEY) || '{}');
    return {
      consumption: Number.isFinite(c.consumption) && c.consumption > 0 ? c.consumption : 10,
      price: Number.isFinite(c.price) && c.price > 0 ? c.price : 70
    };
  } catch (e) { return { consumption: 10, price: 70 }; }
}

function mileageSaveCfg(cfg) {
  try { localStorage.setItem(MILEAGE_CFG_KEY, JSON.stringify(cfg)); } catch (e) { /* ignore */ }
}

function mileageHaversineKm(a, b) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const la1 = (a.lat * Math.PI) / 180;
  const la2 = (b.lat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// ---------- v 1.050.87: фиксация Плана на смену (laroute_mileage_plan_v1) ----------
const MILEAGE_PLAN_KEY = 'laroute_mileage_plan_v1';

// v 1.51.88: одноразовая очистка легаси-ключа геокодера (v14)
try { localStorage.removeItem('routemap_geo_cache_v14'); } catch (e) { /* ignore */ }
// v 1.51.95: очистка ключа геокодера v16 (устаревшие приближения «центр улицы»)
try { localStorage.removeItem('routemap_geo_cache_v16'); } catch (e) { /* ignore */ }

function mileagePlanLoad() {
  try {
    const p = JSON.parse(localStorage.getItem(MILEAGE_PLAN_KEY) || 'null');
    return p && typeof p === 'object' && Number.isFinite(p.planKm) ? p : null;
  } catch (e) { return null; }
}

function mileagePlanSave(plan) {
  try { localStorage.setItem(MILEAGE_PLAN_KEY, JSON.stringify(plan)); } catch (e) { /* ignore */ }
}

// v 1.51.98: аварийный расчёт прямых перегонов по ВСЕМ неотменённым точкам листа
// (включая уже закрытые). Нужен, когда план фиксируется посреди смены, а
// analysis.totalRouteKm уже считается только по остатку. Вызывается редко,
// на глубоких копиях точек, чтобы не задеть живые ETA и recommendedIndex.
let mileageFullSheetCache = { sig: null, n: -1, km: 0 };
function mileageFullSheetStraightKm() {
  const sig = state.meta ? getRouteProgressKey(state.meta) : null;
  const n = state.orders.length;
  if (sig && mileageFullSheetCache.sig === sig && mileageFullSheetCache.n === n) return mileageFullSheetCache.km;
  let km = 0;
  try {
    const stops = JSON.parse(JSON.stringify(state.stops.filter((s) => !isStopCancelled(s))));
    if (stops.length) {
      const full = analyzeOutliersAndRoute(
        stops,
        state.outlierThresholdKm,
        state.warehouse,
        state.returnToWarehouse,
        state.serviceMinPerOrder,
        state.shiftStartMin,
        null,
        (legKm) => getLearnedSpeedKmh(legKm),
        state.cancelledOrders
      );
      if (full && Number.isFinite(full.totalRouteKm)) km = full.totalRouteKm;
    }
  } catch {
    km = 0;
  }
  mileageFullSheetCache = { sig, n, km };
  return km;
}

// Фиксация плана один раз на сигнатуру маршрута (дата + смена/маршрут из шапки PDF).
// До первого OSRM пишется первичный план (прямые перегоны x 1.35, osrmLocked: false);
// нулевой план не пишется вовсе. Первый полный OSRM уточняет план (osrmLocked: true),
// дальше он не меняется до загрузки нового PDF. Если часть точек уже закрыта,
// эталонный план считается по всему листу (см. mileageFullSheetStraightKm).
function mileagePlanEnsure() {
  const sig = state.meta ? getRouteProgressKey(state.meta) : null;
  if (!sig) return;
  const p = mileagePlanLoad();
  if (p && p.sig === sig && p.planKm > 0) return;
  // v 1.51.99: не фиксируем план, пока часть точек ещё геокодируется — иначе план
  // застывает по неполной гео-карте (в демо это выглядело как «План: 3,8 км»)
  const geoPending = state.stops.some((s) => !isStopCancelled(s) && s.geocodeStatus === 'pending');
  if (geoPending) return;
  const closedNow = state.stops.filter((s) => !isStopCancelled(s) && isStopDone(s)).length;
  let km = (state.analysis && Number.isFinite(state.analysis.totalRouteKm)) ? state.analysis.totalRouteKm : 0;
  if (closedNow > 0) km = mileageFullSheetStraightKm();
  if (!(km > 0)) return;
  mileagePlanSave({ sig, planKm: +(km * 1.35).toFixed(1), roadFactor: 1.35, osrmLocked: false, lockedAt: Date.now(), ordersN: state.orders.length || null });
}

// v 1.51.97: одноразовая фиксация плана дорожным пробегом OSRM — при первом полном
// OSRM (закрытых точек ещё 0) и незафиксированном плане (osrmLocked: false, нулевом
// или легаси-плане без флага). После osrmLocked: true план не меняется ни при закрытии
// точек, ни при перезагрузке страницы — до загрузки другого маршрутника.
function mileagePlanOsrmUpdate(distanceKm) {
  const sig = state.meta ? getRouteProgressKey(state.meta) : null;
  if (!sig || !Number.isFinite(distanceKm) || !(distanceKm > 0)) return;
  const closedNow = state.stops.filter((s) => !isStopCancelled(s) && isStopDone(s)).length;
  if (closedNow > 0) return;
  const p = mileagePlanLoad();
  if (p && p.sig === sig && p.osrmLocked === true && Number.isFinite(p.planKm) && p.planKm > 0) return;
  const straight = (state.analysis && Number.isFinite(state.analysis.totalRouteKm) && state.analysis.totalRouteKm > 0)
    ? state.analysis.totalRouteKm : null;
  const factor = straight ? Math.min(2.2, Math.max(1.0, distanceKm / straight)) : null;
  mileagePlanSave({ sig, planKm: +distanceKm.toFixed(1), roadFactor: factor, osrmLocked: true, lockedAt: Date.now(), ordersN: state.orders.length || null });
  renderMileageCard();
  // v 1.51.98: сразу кладём зафиксированный план в дневную сессию, чтобы он
  // пережил переключение на другой маршрутник и возврат по кнопке «Продолжить»
  saveDailySession();
}

function mileagePlanLocked() {
  const sig = state.meta ? getRouteProgressKey(state.meta) : null;
  if (!sig) return null;
  const p = mileagePlanLoad();
  return p && p.sig === sig && Number.isFinite(p.planKm) ? p : null;
}

function mileagePlanKm() {
  const locked = mileagePlanLocked();
  if (locked) return locked.planKm;
  if (state.osrmRoute && Number.isFinite(state.osrmRoute.distanceKm)) return state.osrmRoute.distanceKm;
  if (state.analysis && Number.isFinite(state.analysis.totalRouteKm)) return state.analysis.totalRouteKm;
  return 0;
}

// Дорожный коэффициент OSRM: замороженный из плана, иначе отношение дорожного
// пробега к сумме прямых перегонов (фолбэк 1.35).
function mileageRoadFactor() {
  const lockedPlan = mileagePlanLocked();
  if (lockedPlan && Number.isFinite(lockedPlan.roadFactor)) return lockedPlan.roadFactor;
  const osrm = state.osrmRoute && Number.isFinite(state.osrmRoute.distanceKm) ? state.osrmRoute.distanceKm : null;
  const straight = (state.analysis && Number.isFinite(state.analysis.totalRouteKm) && state.analysis.totalRouteKm > 0)
    ? state.analysis.totalRouteKm : null;
  if (osrm == null || straight == null) return 1.35;
  return Math.min(2.2, Math.max(1.0, osrm / straight));
}

// Факт (v 1.050.87): реальная цепочка закрытых точек — склад -> 1-я закрытая ->
// -> 2-я закрытая и т.д. — в хронологическом порядке закрытия из laroute_done_at_v1
// (при отсутствии меток — в порядке recommendedIndex). Складываются межточечные
// перегоны (а не от склада до каждой точки), затем сумма умножается на дорожный
// коэффициент OSRM, чтобы факт и план были в одних единицах и сопоставимы.
// Откат статуса заказа пересчитывает цепочку корректно; при полном закрытии
// маршрута и включённом возврате добавляется перегон на склад.
function mileageFactKm() {
  if (!state.stops.length) return 0;
  const doneMap = loadDoneAtMap();
  const closed = state.stops
    .filter((s) => s.lat != null && s.lng != null && !isStopCancelled(s) && isStopDone(s))
    .map((s) => {
      const ts = (s.orders || []).map((o) => doneMap[o.orderId]).filter((t) => Number.isFinite(t));
      return { stop: s, at: ts.length ? Math.min(...ts) : null };
    });
  if (!closed.length) return 0;
  closed.sort((a, b) => {
    if (a.at != null && b.at != null) return a.at - b.at;
    if (a.at != null) return -1;
    if (b.at != null) return 1;
    const ra = a.stop.recommendedIndex != null ? a.stop.recommendedIndex : Infinity;
    const rb = b.stop.recommendedIndex != null ? b.stop.recommendedIndex : Infinity;
    return ra - rb;
  });
  let prev = (state.warehouse && state.warehouse.lat != null && state.warehouse.lng != null)
    ? { lat: state.warehouse.lat, lng: state.warehouse.lng }
    : null;
  let total = 0;
  for (const c of closed) {
    const p = { lat: c.stop.lat, lng: c.stop.lng };
    if (prev) total += mileageHaversineKm(prev, p);
    prev = p;
  }
  const openLeft = state.stops.filter((s) => !isStopCancelled(s)).length - closed.length;
  if (state.returnToWarehouse && prev && openLeft === 0 &&
      state.warehouse && state.warehouse.lat != null && state.warehouse.lng != null) {
    total += mileageHaversineKm(prev, { lat: state.warehouse.lat, lng: state.warehouse.lng });
  }
  return total * mileageRoadFactor();
}

// Сквозной прогноз дня (v 1.51.94): уже пройденная цепочка закрытых точек плюс
// оставшиеся перегоны от последней закрытой точки (или склада) через все активные
// точки в рекомендованном порядке, плюс возврат на склад, когда он включён.
// Полностью закрытый день учитывает дорогу обратно так же, как утренний План.
// Итог умножается на дорожный коэффициент плана — сравнение в одних единицах.
function mileageForecastKm() {
  if (!state.stops.length) return null;
  const wh = state.warehouse && state.warehouse.lat != null && state.warehouse.lng != null
    ? { lat: state.warehouse.lat, lng: state.warehouse.lng }
    : null;
  const doneMap = loadDoneAtMap();
  const closed = state.stops
    .filter((s) => s.lat != null && s.lng != null && !isStopCancelled(s) && isStopDone(s))
    .map((s) => {
      const ts = (s.orders || []).map((o) => doneMap[o.orderId]).filter((t) => Number.isFinite(t));
      return { stop: s, at: ts.length ? Math.min(...ts) : null };
    });
  closed.sort((a, b) => {
    if (a.at != null && b.at != null) return a.at - b.at;
    if (a.at != null) return -1;
    if (b.at != null) return 1;
    const ra = a.stop.recommendedIndex != null ? a.stop.recommendedIndex : Infinity;
    const rb = b.stop.recommendedIndex != null ? b.stop.recommendedIndex : Infinity;
    return ra - rb;
  });
  let doneLeg = 0;
  let prev = wh;
  for (const c of closed) {
    const p = { lat: c.stop.lat, lng: c.stop.lng };
    if (prev) doneLeg += mileageHaversineKm(prev, p);
    prev = p;
  }
  const active = state.stops
    .filter((s) => s.lat != null && s.lng != null && !isStopCancelled(s) && !isStopDone(s))
    .sort((x, y) => {
      const rx = x.recommendedIndex != null ? x.recommendedIndex : Infinity;
      const ry = y.recommendedIndex != null ? y.recommendedIndex : Infinity;
      return rx - ry;
    });
  let remainLeg = 0;
  if (active.length) {
    let cur = prev || wh;
    for (const s of active) {
      const p = { lat: s.lat, lng: s.lng };
      if (cur) remainLeg += mileageHaversineKm(cur, p);
      cur = p;
    }
    if (state.returnToWarehouse && cur && wh) remainLeg += mileageHaversineKm(cur, wh);
  } else if (prev && wh && state.returnToWarehouse) {
    remainLeg += mileageHaversineKm(prev, wh);
  }
  return { doneLegKm: doneLeg, remainLegKm: remainLeg, totalKm: (doneLeg + remainLeg) * mileageRoadFactor() };
}

function renderMileageCard() {
  const card = document.getElementById('mileageCard');
  if (!card) return;
  const cfg = mileageLoadCfg();
  mileagePlanEnsure();
  const noRoute = !state.meta;
  const planKmRaw = noRoute ? 0 : mileagePlanKm();
  const fore = noRoute ? null : mileageForecastKm();
  const foreTotalKm = fore ? fore.totalKm : 0;
  // v 1.51.97: страховка — «План: 0,0 км» при живом маршруте не отображается никогда
  const planKm = (planKmRaw <= 0 && foreTotalKm > 0) ? foreTotalKm : planKmRaw;
  const planRub = Math.round((planKm / 100) * cfg.consumption * cfg.price);
  const foreTotalRub = Math.round((foreTotalKm / 100) * cfg.consumption * cfg.price);
  const fmtKm = (v, unknown) => unknown ? '—' : `${v.toFixed(1).replace('.', ',')} км`;
  // v 1.51.99: нижняя строка плитки — литры и стоимость (X,X л · Y ₽)
  const fmtLitRub = (km) => `${((km / 100) * cfg.consumption).toFixed(1).replace('.', ',')} л · ${Math.round((km / 100) * cfg.consumption * cfg.price).toLocaleString('ru-RU')} ₽`;
  const elPlanKm = document.getElementById('mileagePlanKm');
  const elPlanRub = document.getElementById('mileagePlanRub');
  const elFactKm = document.getElementById('mileageFactKm');
  const elFactRub = document.getElementById('mileageFactRub');
  if (elPlanKm) elPlanKm.textContent = fmtKm(planKm, noRoute);
  if (elPlanRub) elPlanRub.textContent = fmtLitRub(planKm);
  if (elFactKm) elFactKm.textContent = fmtKm(foreTotalKm, noRoute);
  if (elFactRub) elFactRub.textContent = fmtLitRub(foreTotalKm);
  const elDelta = document.getElementById('mileageDelta');
  if (elDelta) {
    if (noRoute || !fore) {
      elDelta.textContent = '—';
      elDelta.className = 'mileage-delta is-flat';
    } else {
      const deltaKm = foreTotalKm - planKm;
      const deltaRub = foreTotalRub - planRub;
      if (deltaKm <= -0.2) {
        elDelta.textContent = '▼ −' + Math.abs(deltaKm).toFixed(1).replace('.', ',') + ' км · −' + Math.abs(deltaRub).toLocaleString('ru-RU') + ' ₽';
        elDelta.className = 'mileage-delta is-save';
      } else if (deltaKm >= 0.2) {
        elDelta.textContent = '▲ +' + deltaKm.toFixed(1).replace('.', ',') + ' км · +' + deltaRub.toLocaleString('ru-RU') + ' ₽';
        elDelta.className = 'mileage-delta is-over';
      } else {
        elDelta.textContent = '= по плану';
        elDelta.className = 'mileage-delta is-flat';
      }
    }
  }
  const cIn = document.getElementById('mileageConsumption');
  const pIn = document.getElementById('mileagePrice');
  if (cIn && document.activeElement !== cIn) cIn.value = cfg.consumption;
  if (pIn && document.activeElement !== pIn) pIn.value = cfg.price;
}


let __lrResetArmed = false;
let __lrResetTimer = null;

function learnerCalibrationPct(lr) {
  if (!lr || !lr.minSamples) return 0;
  return Math.min(100, Math.round((lr.samples / lr.minSamples) * 100));
}

function renderLearnerModal() {
  if (!els.learnerModal || !els.learnerModalBody) return;
  const lr = getLearnerStats();
  const pct = learnerCalibrationPct(lr);
  if (els.learnerStatusBadge) {
    els.learnerStatusBadge.textContent = lr.active ? 'Активен' : `Калибровка · ${pct}%`;
    els.learnerStatusBadge.classList.toggle('learner-badge-ok', !!lr.active);
    els.learnerStatusBadge.classList.toggle('learner-badge-calib', !lr.active);
  }
  const plural = (n, one, few, many) => {
    const m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
    return many;
  };
  const fmtKmh = (v) => (isFinite(v) ? `~${Math.round(v)} км/ч` : '—');
  const deliveredOrders = state.orders.filter((o) => state.doneOrders.has(o.orderId));
  const totalPacks = state.orders.reduce((s, o) => s + Math.max(1, o.packs?.length || 1), 0);
  const deliveredPacks = deliveredOrders.reduce((s, o) => s + Math.max(1, o.packs?.length || 1), 0);
  const totalQty = state.orders.reduce((s, o) => s + (o.totalQty || 0), 0);
  const deliveredQty = deliveredOrders.reduce((s, o) => s + (o.totalQty || 0), 0);
  const deliveredStops = state.stops.filter((s) => isStopDone(s)).length;
  const totalStops = state.stops.length;
  const doneCount = state.orders.filter((o) => state.doneOrders.has(o.orderId)).length;
  const totalOrders = state.orders.length;
  const totalSum = state.orders.reduce((s, o) => s + (o.totalPrice || 0), 0);
  const deliveredSum = deliveredOrders.reduce((s, o) => s + (o.totalPrice || 0), 0);
  const kpiShort = lr.shortSamples > 0
    ? { speed: fmtKmh(lr.shortSpeedKmh), samples: `${lr.shortSamples} ${plural(lr.shortSamples, 'замер', 'замера', 'замеров')}` }
    : { speed: '—', samples: 'нет замеров' };
  const kpiLong = lr.longSamples > 0
    ? { speed: fmtKmh(lr.longSpeedKmh), samples: `${lr.longSamples} ${plural(lr.longSamples, 'замер', 'замера', 'замеров')}` }
    : { speed: '—', samples: 'нет замеров' };
  els.learnerModalBody.innerHTML = `
    <div class="learner-progress-card">
      <div class="learner-progress-head">
        <span>Собрано замеров: <b>${lr.samples}</b> из <b>${lr.minSamples}</b></span>
        <span class="learner-progress-pct">${pct}%</span>
      </div>
      <div class="learner-progress-track"><div class="learner-progress-fill" style="transform: scaleX(${(pct / 100).toFixed(4)})"></div></div>
      <p class="learner-progress-note">Ассистент собирает замеры скорости на реальных переходах и уточняет время прибытия (ETA) под ваш темп: обеды и пробки отсеиваются и не портят расчёт.</p>
    </div>
    <div class="learner-kpis">
      <div class="learner-kpi">
        <div class="learner-kpi-title">Короткие перегоны</div>
        <div class="learner-kpi-value">${kpiShort.speed}</div>
        <div class="learner-kpi-sub">${kpiShort.samples}</div>
        <div class="learner-kpi-hint">дворы / внутри района</div>
      </div>
      <div class="learner-kpi">
        <div class="learner-kpi-title">Длинные перегоны</div>
        <div class="learner-kpi-value">${kpiLong.speed}</div>
        <div class="learner-kpi-sub">${kpiLong.samples}</div>
        <div class="learner-kpi-hint">между районами</div>
      </div>
    </div>
    <div class="learner-stats-card">
      <div class="learner-stats-title">Статистика текущей смены</div>
      <div class="learner-stats-row"><span>Доставлено точек</span><b>${deliveredStops} из ${totalStops}</b></div>
      <div class="learner-stats-row"><span>Заказов / паков / вещей</span><b>${doneCount}/${totalOrders} · ${deliveredPacks}/${totalPacks} · ${deliveredQty}/${totalQty}</b></div>
      <div class="learner-stats-row"><span>Доставлено на сумму</span><b>${formatMoney(deliveredSum)} из ${formatMoney(totalSum)}</b></div>
      <div class="learner-stats-row"><span>Отсеяно пауз и выбросов</span><b>${lr.rejectedCount}</b></div>
      <p class="learner-stats-note">Обеды и пробки отсеиваются автоматически — они не портят расчёт скорости.</p>
    </div>
  `;
}

function openLearnerModal() {
  renderLearnerModal();
  navOpenModal('learner');
}

function closeLearnerModal() {
  navCloseModal('learner');
  navConsumeIfModal('learner');
}

function resetLearnerModalBtn() {
  __lrResetArmed = false;
  if (__lrResetTimer) { clearTimeout(__lrResetTimer); __lrResetTimer = null; }
  if (els.btnResetLearner) {
    els.btnResetLearner.textContent = 'Сбросить обучение';
    els.btnResetLearner.classList.remove('learner-reset-armed');
  }
}

if (els.btnCloseLearner) els.btnCloseLearner.addEventListener('click', closeLearnerModal);
if (els.btnLearnerOk) els.btnLearnerOk.addEventListener('click', closeLearnerModal);
if (els.learnerModal) {
  els.learnerModal.addEventListener('click', (e) => {
    if (e.target === els.learnerModal) closeLearnerModal();
  });
}
if (els.btnResetLearner) {
  els.btnResetLearner.addEventListener('click', () => {
    if (!__lrResetArmed) {
      __lrResetArmed = true;
      els.btnResetLearner.textContent = 'Точно сбросить?';
      els.btnResetLearner.classList.add('learner-reset-armed');
      if (__lrResetTimer) clearTimeout(__lrResetTimer);
      __lrResetTimer = setTimeout(resetLearnerModalBtn, 4000);
      return;
    }
    resetLearnerModalBtn();
    resetLearnerStats();
    recalculateAnalysis();
    renderAll();
    renderLearnerModal();
  });
}

const cancelGeocode = () => {
  if (state.geocodeAbort) state.geocodeAbort.abort();
  els.progressBanner.classList.add('hidden');
  hideCenterLoader();
};
els.btnCancelGeocode.addEventListener('click', cancelGeocode);
if (els.btnCancelLoading) {
  els.btnCancelLoading.addEventListener('click', cancelGeocode);
}

// Шторка: клик по строке-сводке раскрывает/скрывает светофор и живой статус
const summaryStripEl = document.getElementById('summaryStrip');
if (summaryStripEl) {
  summaryStripEl.addEventListener('click', (e) => {
    if (e.target.closest('button, a, input, select, label')) return;
    els.controlsBar.classList.toggle('open');
  });
}

els.filterRow.addEventListener('click', (e) => {
  const pill = e.target.closest('.filter-pill');
  if (!pill) return;
  const filterVal = pill.dataset.filter;
  if (filterVal === 'all') {
    state.activeFilter = 'all';
    state.selectedIntervals.clear();
  } else if (['outlier', 'priority', 'undone'].includes(filterVal)) {
    state.selectedIntervals.clear();
    state.activeFilter = state.activeFilter === filterVal ? 'all' : filterVal;
  } else {
    state.activeFilter = 'all';
    if (state.selectedIntervals.has(filterVal)) {
      state.selectedIntervals.delete(filterVal);
    } else {
      state.selectedIntervals.add(filterVal);
    }
  }
  renderAll();
});

els.btnToggleRoute.addEventListener('click', () => {
  state.showRouteLine = !state.showRouteLine;
  els.btnToggleRoute.classList.toggle('active', state.showRouteLine);
  updateRouteButtonLabel();
  if (state.showRouteLine) {
    updateRoadRoute();
  } else {
    state.osrmRoute = null;
    renderMap();
    renderAnalytics();
  }
});

els.btnCancelPick.addEventListener('click', cancelPickOnMap);

// v 1.51.88: дебаунс поиска — рендер не чаще раза в 180 мс; очистка крестиком мгновенно
let searchRenderTimer = null;
els.searchInput.addEventListener('input', (e) => {
  state.searchQuery = e.target.value;
  if (searchRenderTimer) { clearTimeout(searchRenderTimer); searchRenderTimer = null; }
  if (!state.searchQuery) {
    renderList();
    renderMap();
    return;
  }
  searchRenderTimer = setTimeout(() => {
    searchRenderTimer = null;
    renderList();
    renderMap();
  }, 180);
});

els.sortSelect.addEventListener('change', (e) => {
  state.sortBy = e.target.value;
  renderList();
});

document.querySelectorAll('.nav-tab').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

// Rotate through the 5 start-screen background patterns on each load/refresh
(function applyStartPattern() {
  const KEY = 'routemap_bg_pattern_idx';
  let idx = 0;
  try {
    idx = (parseInt(localStorage.getItem(KEY) || '0', 10) || 0) % 5;
    localStorage.setItem(KEY, String((idx + 1) % 5));
  } catch {
    idx = Math.floor(Math.random() * 5);
  }
  els.emptyState?.classList.add(`pattern-${idx + 1}`);
})();

// v1.031: класс standalone-режима для iOS Safari (fallback, если @media display-mode не поддерживается)
if (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true) {
  document.body.classList.add('pwa-standalone');
}
const SEEN_VERSION_KEY = 'laroute_seen_version_v1';
const APP_RELEASE = {
  version: 'v 1.53.113',
  changes: [
    { v: 'v 1.053', icon: '🌍', title: 'Геокодер DaData, автосклад и адаптация под ПК', text: 'Подключён каскадный геокодер DaData с проверкой точности домов для всех городов России поверх локальных офлайн-баз, добавлен автоперенос склада при смене города маршрута, улучшен вид на экранах ПК и увеличена новогодняя метка на таймлайне.' },
    { v: 'v 1.052', icon: '🎄', title: 'Таймлайн смены', text: 'Вертикальная шкала дня (9–21) на карте с прогнозом вашего положения по времени, точкой финиша.' },
    { v: 'v 1.051', icon: '🚀', title: 'Батл с алгоритмом и плавная карта', text: 'Сквозной прогноз пробега и топлива на день с индикатором экономии/перепробега против плана, ускоренная карта без лагов (Canvas-маршрут и оптимизация FPS) и точный поиск ближайшего дома для новых корпусов и пригородов.' },
    { v: 'v 1.050', icon: '⛽', title: 'Пробег и топливо', text: 'На вкладке «Районы» — карточка с планом и фактом: прогноз пробега и затрат на топливо по текущему маршруту, фактический пробег по мере закрытия точек (пересчёт при откате статуса), редактируемые расход и цена топлива с сохранением между сессиями.' },
    { v: 'v 1.049', icon: '🧠', title: 'Статистика темпа и прогресс смены', text: 'По нажатию на индикатор 🧠 в шапке открывается окно статистики: прогресс калибровки, средние скорости коротких и длинных перегонов, итоги смены и двухшаговый сброс обучения без системных диалогов.' },
    { v: 'v 1.048', icon: '🧭', title: 'Пошаговый онбординг-гид', text: 'Добавлен интерактивный гид «Как пользоваться» из 9 слайдов с визуальными примерами — открывается со стартового экрана и по кнопке «i» в шапке.' },
    { v: 'v 1.047', icon: '💡', title: 'Подсказка про светофоры', text: 'Мягкая одноразовая подсказка: нажмите на сводку, чтобы открыть светофоры интервалов на карте' },
    { v: 'v 1.046', icon: '🌥️', title: 'Контрастный фон экранов', text: 'подложка вкладок «Маршрута», «Районов» и «Настроек» и верхняя шапка стали на пару тонов темнее — светло-пастельные карточки маршрута чётко выделяются и не сливаются; парящие капсулы интервалов и плавное растворение карточек на границах сверху и снизу сохранены' },
    { v: 'v 1.045', icon: '🗺️', title: 'Карточка точки на карте', text: 'единый стиль с карточками маршрута: шрифт Manrope, чистый белый фон, аккуратный круглый крестик закрытия, телефон-пилюля и компактный ряд кнопок без иконок — окно стало заметно ниже' },
    { v: 'v 1.044', icon: '📊', title: 'Аналитика «Районов»', text: 'ползунок «Порог отклонения» с мгновенным пересчётом; «Фронт работы на день»: заказы · пакеты · штуки · сумма; часовые интервалы — единым цветом; поиск по заказам понимает номера без дефисов и пробелов' },
  ]
};

const APP_RELEASE_BADGE = (() => {
  const parts = APP_RELEASE.version.replace('v ', '').split('.');
  const release = parts[1] || '';
  return 'v 1.' + (release.length >= 3 ? release : '0' + release);
})();

function fillWhatsNew() {
  if (els.whatsNewBadge) {
    els.whatsNewBadge.textContent = `Обновление ${APP_RELEASE_BADGE}`;
  }
  const rel = APP_RELEASE.changes.slice(0, 10);
  els.whatsNewList.innerHTML = rel.map((item, idx) =>
    `<li class="changelog-card${idx === 0 ? ' changelog-latest' : ''}">` +
    `<span class="changelog-badge">${item.v}${idx === 0 ? '<em>Актуальная</em>' : ''}</span>` +
    `<div class="changelog-text"><strong>${item.icon} ${item.title}</strong> — ${item.text}</div></li>`
  ).join('');
}

function openWhatsNew() {
  if (!els.whatsNewModal || !els.whatsNewList) return;
  fillWhatsNew();
  els.whatsNewModal.classList.remove('hidden');
  navOpenModal('whatsnew');
}

function initWhatsNewModal() {
  if (!els.whatsNewModal || !els.whatsNewList) return false;
  if (els.whatsNewBadgePill) els.whatsNewBadgePill.textContent = APP_RELEASE_BADGE;
  // Закрытие вешаем всегда — окно можно открыть кнопкой в шапке и после «Понятно»
  const dismiss = () => {
    els.whatsNewModal.classList.add('hidden');
    navConsumeIfModal('whatsnew');
    try {
      localStorage.setItem(SEEN_VERSION_KEY, APP_RELEASE_BADGE);
    } catch {
      // ignore storage errors
    }
  };
  if (!els.whatsNewModal.dataset.whatsNewBound) {
    els.whatsNewModal.dataset.whatsNewBound = '1';
    if (els.btnCloseWhatsNew) els.btnCloseWhatsNew.addEventListener('click', dismiss);
    if (els.btnWhatsNewOk) els.btnWhatsNewOk.addEventListener('click', dismiss);
    els.whatsNewModal.addEventListener('click', (e) => {
      if (e.target === els.whatsNewModal) dismiss();
    });
  }
  let seen = '';
  try {
    seen = localStorage.getItem(SEEN_VERSION_KEY) || '';
  } catch {
    // ignore storage errors
  }
  if (seen === APP_RELEASE_BADGE) return false;
  openWhatsNew();
  return true;
}

// ---------- v 1.031: системная кнопка «Назад» на Android (History API) ----------
// Модель: pushState для модалок и загрузки маршрута; вкладки пишутся replaceState,
// поэтому «Назад» со любой второстепенной вкладки сразу ведёт на «Карту».
let navConsumingPop = false;

function navViewOfState() {
  return history.state && typeof history.state.view === 'string' ? history.state.view : 'start';
}

function navPush(view) {
  if (navViewOfState() === view) return;
  try {
    history.pushState({ view }, '');
  } catch (e) {
    // история недоступна — навигация «Назад» просто не запомнится
  }
}

function navSyncView(view) {
  if (navViewOfState() === view) return;
  try {
    history.replaceState({ view }, '');
  } catch (e) {
    // ignore
  }
}

function navIsModalOpen(key) {
  const el = key === 'guide' ? els.guideModal : key === 'whatsnew' ? els.whatsNewModal : key === 'learner' ? els.learnerModal : null;
  return !!el && !el.classList.contains('hidden');
}

function navCloseModal(key) {
  const el = key === 'guide' ? els.guideModal : key === 'whatsnew' ? els.whatsNewModal : key === 'learner' ? els.learnerModal : null;
  if (el) el.classList.add('hidden');
}

function navOpenModal(key) {
  const el = key === 'guide' ? els.guideModal : key === 'whatsnew' ? els.whatsNewModal : key === 'learner' ? els.learnerModal : null;
  if (!el) return;
  el.classList.remove('hidden');
  navPush(`modal:${key}`);
}

// Закрытие модалки кнопкой/фоном: потребить её шаг истории, чтобы следующий «Назад» не пропускал
function navConsumeIfModal(key) {
  if (navViewOfState() !== `modal:${key}`) return;
  navConsumingPop = true;
  try {
    history.back();
  } catch (e) {
    navConsumingPop = false;
  }
}

function handleAppBack() {
  const consuming = navConsumingPop;
  navConsumingPop = false;
  if (consuming) return;

  const view = navViewOfState();
  // Шаг 1: открыта модалка/шторка — закрыть её
  if (navIsModalOpen('learner')) {
    navCloseModal('learner');
    navSyncView(view.startsWith('route:') ? view : `route:${state.activeTab || 'map'}`);
    return;
  }
  if (navIsModalOpen('guide')) {
    navCloseModal('guide');
    navSyncView(view.startsWith('route:') ? view : `route:${state.activeTab || 'map'}`);
    return;
  }
  if (navIsModalOpen('whatsnew')) {
    navCloseModal('whatsnew');
    navSyncView(view.startsWith('route:') ? view : `route:${state.activeTab || 'map'}`);
    return;
  }
  // Нет загруженного маршрута — мы на стартовом экране: шаг 4, не мешаем свернуть PWA
  if (els.emptyState && !els.emptyState.classList.contains('hidden')) {
    navSyncView('start');
    return;
  }
  // Шаг 2: второстепенная вкладка — сразу на «Карту»
  if (state.activeTab && state.activeTab !== 'map') {
    switchTab('map');
    navPush('route:map');
    return;
  }
  // Шаг 3: «Карта» — на стартовый экран (маршрут остаётся в памяти, «Продолжить» вернёт)
  if (view === 'start' || view.startsWith('route:')) {
    goToHomeScreen();
    navSyncView('start');
    return;
  }
  // Шаг 4: стартовый экран — Android штатно сворачивает PWA
}

try {
  history.replaceState({ view: 'start' }, '');
} catch (e) {
  // ignore
}
window.addEventListener('popstate', handleAppBack);

// Startup release notes & support toast
const showedWhatsNew = initWhatsNewModal();
if (!showedWhatsNew) {
  initSupportToast();
}

// Visual guide modal
const openGuide = () => {
  if (els.guideModal) els.guideModal.classList.remove('hidden');
  navOpenModal('guide');
  if (window.gcarReset) window.gcarReset();
};
const closeGuide = () => {
  if (els.guideModal) els.guideModal.classList.add('hidden');
  navConsumeIfModal('guide');
};
if (els.btnGuideTop) els.btnGuideTop.addEventListener('click', openGuide);
if (els.btnWhatsNewEmpty) els.btnWhatsNewEmpty.addEventListener('click', openWhatsNew);
if (els.btnGuideEmpty) els.btnGuideEmpty.addEventListener('click', openGuide);
if (els.btnCloseGuide) els.btnCloseGuide.addEventListener('click', closeGuide);
if (els.btnGuideOk) els.btnGuideOk.addEventListener('click', closeGuide);
if (els.btnGuideTryDemo) {
  els.btnGuideTryDemo.addEventListener('click', () => {
    closeGuide();
    startDemo();
  });
}
if (els.guideModal) {
  els.guideModal.addEventListener('click', (e) => {
    if (e.target === els.guideModal) closeGuide();
  });
}

// Floating map address search
function clearMapSearchMarker() {
  if (mapSearchMarker && map) {
    map.removeLayer(mapSearchMarker);
    mapSearchMarker = null;
  }
}

async function runMapAddressSearch() {
  const query = (els.mapSearchInput?.value || '').trim();
  if (!query || !map) return;

  if (els.btnMapSearchGo) {
    els.btnMapSearchGo.disabled = true;
    els.btnMapSearchGo.textContent = '...';
  }
  try {
    const routeCity = state.stops.length ? detectMainCity(state.stops) : '';
    const res = await geocodeSingleAddress(query, routeCity || 'Пермь');
    if (!res || res.lat == null || res.lng == null) {
      alert('Адрес не найден. Попробуйте указать город, улицу и дом (например: Уфа, Пушкина, 45/1).');
      return;
    }
    clearMapSearchMarker();
    const icon = L.divIcon({
      className: '',
      html: `<div class="custom-pin" style="width:30px;height:30px;background:#ef4444;border-color:#ffffff;">${ic('search')}</div>`,
      iconSize: [30, 30],
      iconAnchor: [15, 15]
    });
    mapSearchMarker = L.marker([res.lat, res.lng], { icon, zIndexOffset: 2500 }).addTo(map);
    mapSearchMarker.bindPopup(() => {
      const wrap = document.createElement('div');
      wrap.className = 'popup-card';
      const pickingStop = state.pickingStopId
        ? state.stops.find((s) => s.id === state.pickingStopId)
        : null;
      wrap.innerHTML = `
        <div class="popup-address">${ic('search')} ${escapeHtml(query)}</div>
        <div style="font-size:12px;color:#475569;margin:4px 0 8px;">
          ${pickingStop ? `Перенести сюда: <strong>${escapeHtml(pickingStop.normAddress)}</strong>` : 'Найденная точка на карте. Нажмите «Переместить» у нужной доставки, чтобы поставить её сюда.'}
        </div>
        <div class="popup-actions">
          ${pickingStop ? '<button type="button" data-apply-search-move style="background:#16a34a;color:#fff;border-color:#16a34a;">' + ic('check') + ' Поставить сюда</button>' : ''}
          <button type="button" data-clear-search-pin>Убрать метку</button>
        </div>
      `;
      const applyBtn = wrap.querySelector('[data-apply-search-move]');
      if (applyBtn && pickingStop) {
        applyBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          pickingStop.lat = res.lat;
          pickingStop.lng = res.lng;
          pickingStop.geocodeStatus = 'manual';
          setManualCoords(pickingStop.normAddress, res.lat, res.lng);
          cancelPickOnMap();
          clearMapSearchMarker();
          recalculateAnalysis();
          renderAll();
          saveDailySession();
          if (state.showRouteLine) updateRoadRoute();
        });
      }
      const clearBtn = wrap.querySelector('[data-clear-search-pin]');
      if (clearBtn) {
        clearBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          clearMapSearchMarker();
        });
      }
      return wrap;
    });
    map.setView([res.lat, res.lng], 17);
    mapSearchMarker.openPopup();
  } finally {
    if (els.btnMapSearchGo) {
      els.btnMapSearchGo.disabled = false;
      els.btnMapSearchGo.textContent = 'Найти';
    }
  }
}

if (els.btnMapSearchClose && els.mapSearchBox) {
  els.btnMapSearchClose.addEventListener('click', () => {
    els.mapSearchBox.classList.add('hidden');
    clearMapSearchMarker();
  });
}
if (els.btnMapSearchGo) {
  els.btnMapSearchGo.addEventListener('click', runMapAddressSearch);
}
if (els.mapSearchInput) {
  els.mapSearchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runMapAddressSearch();
    }
  });
}

// ---------- v1.020: справочный слой ПВЗ (Пермь) ----------

function renderPvzLayer() {
  if (!pvzLayer) return;
  // v 1.51.91: инкрементальные маркеры ПВЗ — диф по видимой области и зуму,
  // без clearLayers: попап открытого ПВЗ не гаснет, пока маркер в кадре
  let desired = [];
  if (state.showPvz && state.pvzPoints.length && map) {
    const notPerm = state.stops.length > 0 && detectMainCity(state.stops).toLowerCase() !== 'пермь';
    if (!notPerm && map.getZoom() >= 12) {
      const bounds = map.getBounds().pad(0.25);
      desired = state.pvzPoints.filter((p) => bounds.contains([p.lat, p.lon]));
    }
  }
  const desiredIds = new Set(desired.map((p) => p.id));
  for (const [pid, m] of pvzMarkersById) {
    if (!desiredIds.has(pid)) {
      pvzLayer.removeLayer(m);
      pvzMarkersById.delete(pid);
    }
  }
  for (const p of desired) {
    if (pvzMarkersById.has(p.id)) continue;
    const icon = L.divIcon({
      className: '',
      html: `<div class="pvz-pin" title="ПВЗ">${ic('box')}</div>`,
      iconSize: [22, 22],
      iconAnchor: [11, 11]
    });
    const marker = L.marker([p.lat, p.lon], { icon, zIndexOffset: -100 });
    marker.bindPopup(
      `<div class="popup-card pvz-popup">
        <div class="popup-address">${ic('box')} ПВЗ${p.approx ? ' <span class="badge badge-neutral">~прибл.</span>' : ''}</div>
        <div>${escapeHtml(p.address)}</div>
        <div class="stop-actions" style="margin-top:8px;">
          <button class="btn-sm" data-pvz-copy="${p.id}" type="button">${ic('copy')} Скопировать адрес</button>
        </div>
      </div>`
    );
    marker.addTo(pvzLayer);
    pvzMarkersById.set(p.id, marker);
  }
}

function loadPvzPoints() {
  fetch('./data/pvz_points.json')
    .then((r) => (r.ok ? r.json() : []))
    .then((list) => {
      state.pvzPoints = Array.isArray(list) ? list : [];
      renderPvzLayer();
      // Если маршрут уже загружен — досчитать детектор ПВЗ и перерисовать
      if (state.stops.length > 0) {
        recalculateAnalysis();
        renderAll();
      }
    })
    .catch(() => {
      state.pvzPoints = [];
    });
}

// Копирование адреса ПВЗ из попапа (делегированный слушатель — попапы пересоздаются)
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-pvz-copy]');
  if (!btn) return;
  const p = state.pvzPoints.find((x) => x.id === btn.dataset.pvzCopy);
  if (!p) return;
  const done = () => {
    btn.innerHTML = `${ic('check')} Скопировано`;
    setTimeout(() => {
      btn.innerHTML = `${ic('copy')} Скопировать адрес`;
    }, 1800);
  };
  const fallbackCopy = () => {
    const ta = document.createElement('textarea');
    ta.value = p.address;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      done();
    } catch {
      // ignore
    }
    ta.remove();
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(p.address).then(done).catch(fallbackCopy);
  } else {
    fallbackCopy();
  }
});

// ---------- v1.032: умная подсказка доставки по GPS (BETA) ----------
// Сценарий «второго телефона»: приложение само подсказывает закрыть точку,
// когда курьер физически у адреса. Только при включённом тумблере в Настройках.
const SMART_GPS_RADIUS_M = 55;
const SMART_GPS_THROTTLE_MS = 17000;
let smartGpsLastCheckAt = 0;
let smartGpsChecking = false;

function saveGpsHiddenStops() {
  try {
    sessionStorage.setItem(SMART_GPS_HIDDEN_KEY, JSON.stringify([...state.gpsHiddenStops]));
  } catch {
    // ignore
  }
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

function smartGpsHide() {
  const el = document.getElementById('smartGpsHint');
  if (el) el.classList.remove('visible');
}

function shortStopAddress(stop) {
  const raw = stop.rawAddress || stop.normAddress || '';
  return raw
    .replace(/,?\s*(?:кв|квартира|офис)\s*\.?\s*№?\s*[0-9]+[а-яa-z]*/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/,+$/, '')
    .trim();
}

function scheduleSmartGpsCheck(force = false) {
  if (!state.smartGps) {
    smartGpsHide();
    return;
  }
  if (!state.stops.length) {
    smartGpsHide();
    return;
  }
  const now = Date.now();
  if (!force && now - smartGpsLastCheckAt < SMART_GPS_THROTTLE_MS) return;
  smartGpsLastCheckAt = now;
  if (!navigator.geolocation || smartGpsChecking) return;
  smartGpsChecking = true;
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      smartGpsChecking = false;
      if (pos && pos.coords) handleSmartGpsPosition(pos.coords.latitude, pos.coords.longitude);
    },
    () => {
      smartGpsChecking = false;
    },
    { enableHighAccuracy: true, timeout: 6000, maximumAge: 15000 }
  );
}

function handleSmartGpsPosition(lat, lng) {
  if (!state.smartGps) return;
  const active = state.stops.filter(
    (s) => s.lat != null && s.lng != null && !isStopDone(s) && !isStopCancelled(s)
  );
  if (!active.length) {
    smartGpsHide();
    return;
  }
  const near = active
    .filter((s) => haversineMeters(lat, lng, s.lat, s.lng) <= SMART_GPS_RADIUS_M)
    .sort(
      (a, b) =>
        (a.recommendedIndex ?? 99999) - (b.recommendedIndex ?? 99999) ||
        (a.minOrderNum ?? 99999) - (b.minOrderNum ?? 99999)
    );
  const target = near[0];
  if (!target || state.gpsHiddenStops.has(target.id)) {
    smartGpsHide();
    return;
  }
  const k = target.recommendedIndex ?? 99999;
  const prev = active
    .filter((s) => s.id !== target.id && (s.recommendedIndex ?? 99999) < k)
    .sort((a, b) => (a.recommendedIndex ?? 99999) - (b.recommendedIndex ?? 99999));
  const prevGroup = prev.length >= 1 && prev.length <= 4 ? prev : null;
  if (prevGroup && prevGroup.some((s) => state.gpsHiddenStops.has(s.id))) {
    smartGpsHide();
    return;
  }
  renderSmartGpsHint(target, prevGroup);
}

function renderSmartGpsHint(target, prevGroup) {
  const el = document.getElementById('smartGpsHint');
  if (!el) return;
  const num = target.recommendedIndex ?? target.minOrderNum ?? '?';
  const multi = target.orders.length > 1;
  const remaining = target.orders.filter((o) => !state.doneOrders.has(o.orderId)).length;
  if (remaining === 0) {
    smartGpsHide();
    return;
  }
  const addr = shortStopAddress(target);
  const head = `<div class="smart-gps-title">${ic('pin')} Вы рядом: №${num} · ${escapeHtml(addr)}${
    multi ? ` · ${target.orders.length} зак.` : ''
  }</div>`;
  const hideIds = [target.id, ...(prevGroup ? prevGroup.map((s) => s.id) : [])];
  let actions = '';
  let sub = '';
  if (prevGroup) {
    const nums = prevGroup.map((s) => `№${s.recommendedIndex ?? s.minOrderNum ?? '?'}`).join(', ');
    sub = `<div class="smart-gps-sub">Похоже, ${
      prevGroup.length === 1 ? 'предыдущая точка' : 'предыдущие точки'
    } (${nums}) ${prevGroup.length === 1 ? 'уже пройдена' : 'уже пройдены'}</div>`;
    actions = `<div class="smart-gps-actions sgp-stack">
      <button type="button" class="btn-sm sgp-main" data-sgp-close-prev>${ic('check')} Закрыть предыдущие и №${num}</button>
      <div class="sgp-row">
        <button type="button" class="btn-sm sgp-soft" data-sgp-only>${ic('check')} Только №${num}</button>
        <button type="button" class="btn-sm" data-sgp-hide>Скрыть</button>
      </div>
    </div>`;
  } else {
    actions = `<div class="smart-gps-actions">
      <button type="button" class="btn-sm sgp-main" data-sgp-main>${
        multi ? `${ic('check')} Доставить все (${remaining})` : `${ic('check')} Доставить`
      }</button>
      <button type="button" class="btn-sm" data-sgp-hide>Скрыть</button>
    </div>`;
  }
  el.innerHTML = head + sub + actions;
  const btnHide = el.querySelector('[data-sgp-hide]');
  if (btnHide) {
    btnHide.addEventListener('click', () => {
      hideIds.forEach((id) => state.gpsHiddenStops.add(id));
      saveGpsHiddenStops();
      smartGpsHide();
    });
  }
  const btnMain = el.querySelector('[data-sgp-main]');
  if (btnMain) {
    btnMain.addEventListener('click', () => {
      markAllStopOrdersDone(target.id);
      smartGpsHide();
    });
  }
  const btnPrev = el.querySelector('[data-sgp-close-prev]');
  if (btnPrev) {
    btnPrev.addEventListener('click', () => {
      prevGroup.forEach((s) => markAllStopOrdersDone(s.id));
      markAllStopOrdersDone(target.id);
      smartGpsHide();
    });
  }
  const btnOnly = el.querySelector('[data-sgp-only]');
  if (btnOnly) {
    btnOnly.addEventListener('click', () => {
      markAllStopOrdersDone(target.id);
      smartGpsHide();
    });
  }
  el.classList.add('visible');
}

// ---------- v1.041: магнитный фокус у подъезда (без уведомлений) ----------
const MAGNETIC_RADIUS_M = 50;
const MAGNETIC_ACCURACY_MAX_M = 60;
const MAGNETIC_THROTTLE_MS = 10000;
let magneticLastCheckAt = 0;
let magneticChecking = false;
let magneticAutoScrollArmed = false;

function scheduleMagneticCheck(force = false) {
  if (!state.magneticFocus) {
    setMagneticTarget(null);
    return;
  }
  if (!state.stops.length) {
    setMagneticTarget(null);
    return;
  }
  const now = Date.now();
  if (!force && now - magneticLastCheckAt < MAGNETIC_THROTTLE_MS) return;
  magneticLastCheckAt = now;
  if (!navigator.geolocation || magneticChecking) return;
  magneticChecking = true;
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      magneticChecking = false;
      if (pos && pos.coords) updateMagneticTarget(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
    },
    () => {
      magneticChecking = false;
    },
    { enableHighAccuracy: true, timeout: 6000, maximumAge: 15000 }
  );
}

function updateMagneticTarget(lat, lng, accuracy) {
  if (!state.magneticFocus) return;
  if (accuracy != null && accuracy > MAGNETIC_ACCURACY_MAX_M) return;
  const active = state.stops.filter(
    (s) => s.lat != null && s.lng != null && !isStopDone(s) && !isStopCancelled(s)
  );
  let best = null;
  for (const s of active) {
    const d = haversineMeters(lat, lng, s.lat, s.lng);
    if (d <= MAGNETIC_RADIUS_M && (!best || d < best.d)) best = { id: s.id, d };
  }
  setMagneticTarget(best ? { id: best.id, distanceM: Math.round(best.d) } : null);
}

function setMagneticTarget(target) {
  const prevId = state.magneticTarget ? state.magneticTarget.id : null;
  const nextId = target ? target.id : null;
  state.magneticTarget = target;
  if (prevId === nextId) return;
  const listEl = els.viewList || els.stopsList;
  // при сбросе цели (отошёл дальше 50 м) сохраняем позицию прокрутки,
  // при появлении цели — армируем плавный подъём к закреплённой карточке
  const keepScroll = !nextId && state.activeTab === 'list' && listEl ? listEl.scrollTop : null;
  if (nextId && state.activeTab === 'list') armMagneticAutoScroll();
  renderAll();
  if (keepScroll != null) listEl.scrollTop = keepScroll;
  if (nextId && state.activeTab === 'map') maybeMagneticFlyTo();
}

function armMagneticAutoScroll() {
  magneticAutoScrollArmed = true;
}

function maybeMagneticAutoScroll() {
  if (!magneticAutoScrollArmed || !state.magneticTarget || state.activeTab !== 'list') return;
  const card = els.stopsList.querySelector(`[data-stop-id="${state.magneticTarget.id}"]`);
  if (!card) return;
  magneticAutoScrollArmed = false;
  requestAnimationFrame(() => {
    if (els.viewList && !els.viewList.classList.contains('hidden')) {
      // карточка закреплена первой — прокручиваем контейнер к началу
      els.viewList.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });
}

function maybeMagneticFlyTo() {
  if (!state.magneticFocus || !state.magneticTarget || !map) return;
  const stop = state.stops.find((s) => s.id === state.magneticTarget.id);
  if (!stop || stop.lat == null || stop.lng == null) return;
  // мягкое приближение: максимум +1.5 шага и не выше 15.5; если уже близко — меняем только центр
  const curZoom = map.getZoom() || 14;
  const targetZoom = curZoom >= 15.5 ? curZoom : Math.min(15.5, curZoom + 1.5);
  map.flyTo([stop.lat, stop.lng], targetZoom, { animate: true, duration: 1.35, easeLinearity: 0.25 });
}

function onMagneticEntryFocus() {
  armMagneticAutoScroll();
  scheduleMagneticCheck(false);
  if (state.activeTab === 'map' && state.magneticTarget) maybeMagneticFlyTo();
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    scheduleSmartGpsCheck();
    onMagneticEntryFocus();
  }
});

window.addEventListener('focus', () => {
  onMagneticEntryFocus();
});

loadPvzPoints();

// Register Service Worker for PWA with auto-reload when a new version activates
if ('serviceWorker' in navigator) {
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  navigator.serviceWorker
    .register('./sw.js')
    .then((reg) => reg.update().catch(() => {}))
    .catch(() => {});
}

// v1.047: одноразовая подсказка «Сводка → светофоры» на карте
(function initSummaryHint() {
  const KEY = 'laroute_summary_hint_seen_v1';
  let armTimer = null;
  let hideTimer = null;
  let tip = null;
  let summaryHintActive = false;

  function seen() {
    try { return localStorage.getItem(KEY) === '1'; } catch (e) { return true; }
  }
  function markSeen() {
    try { localStorage.setItem(KEY, '1'); } catch (e) {}
  }
  function clearTimers() {
    if (armTimer) { clearTimeout(armTimer); armTimer = null; }
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
  }
  function teardown() {
        summaryHintActive = false;clearTimers();
    const strip = document.querySelector('.summary-strip');
    if (strip) strip.classList.remove('summary-hint-pulse');
    if (tip) {
      tip.classList.remove('summary-tip-visible');
      const el = tip;
      setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 250);
      tip = null;
    }
  }
  function progressModalOpen() {
    const sel = '.route-loading, .route-loading-overlay, .center-loader, .progress-modal, .progress-overlay, .loading-overlay, #progressModal, .modal-overlay, .progress-panel, .load-overlay, .route-progress, .loader-overlay, .app-loader, .modal-backdrop';
    for (const el of document.querySelectorAll(sel)) {
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity || '1') < 0.05) continue;
      if (el.classList.contains('hidden') || el.classList.contains('is-hidden')) continue;
      if ((el.textContent || '').indexOf('Формируем маршрут') !== -1) return true;
    }
    return false;
  }
  function mapTabActive() {
    const panel = document.getElementById('viewMap');
    if (!panel) return false;
    return getComputedStyle(panel).display !== 'none';
  }
  function routeLoaded() {
    return !!document.querySelector('.stop-num, .popup-order-item');
  }
  function summaryCollapsed() {
    const strip = document.querySelector('.summary-strip');
    if (!strip) return false;
    if (strip.classList.contains('expanded') || strip.classList.contains('open') || strip.classList.contains('is-open')) return false;
    const lights = document.querySelector('.traffic-strip, .traffic-panel, .lights-panel, .summary-lights, .interval-lights');
    if (lights && lights.offsetParent) return false;
    return true;
  }
  function showTip(strip) {
    const old = document.querySelector('.summary-onboarding-tip');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
    const rect = strip.getBoundingClientRect();
    tip = document.createElement('div');
    tip.className = 'summary-onboarding-tip';
    tip.setAttribute('role', 'note');
    tip.textContent = 'Нажмите на сводку, чтобы открыть светофоры';
    tip.style.top = (rect.bottom + 8) + 'px';
    tip.style.right = Math.max(12, window.innerWidth - rect.right) + 'px';
    document.body.appendChild(tip);
    summaryHintActive = true;
    disconnectHintObserver();
    requestAnimationFrame(() => requestAnimationFrame(() => { if (tip) { tip.classList.add('summary-tip-visible'); markSeen(); } }));
  }
  function maybeShowSummaryHint(immediate) {
    if (summaryHintActive) return;
    if (seen()) { disconnectHintObserver(); return; }
    if (progressModalOpen()) { clearTimers(); return; }
    if (state && state.isRouteLoading) { clearTimers(); return; }
    const strip = document.querySelector('.summary-strip');
    if (!strip) { clearTimers(); return; }
    if (!mapTabActive()) { clearTimers(); return; }
    if (!routeLoaded()) return;
    if (!summaryCollapsed()) { clearTimers(); return; }
    if (armTimer || hideTimer || tip) return;
    armTimer = setTimeout(() => {
      armTimer = null;
      if (seen()) return;
      if (!mapTabActive() || !summaryCollapsed() || progressModalOpen() || (state && state.isRouteLoading)) return;
      showTip(strip);
      strip.classList.add('summary-hint-pulse');
      if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
      hideTimer = setTimeout(() => {
        hideTimer = null;
        teardown();
      }, 7000);
    }, immediate ? 0 : 1200);
  }
  document.addEventListener('click', (e) => {
    if (seen()) return;
    if (e.target.closest('.summary-strip')) {
      clearTimers();
      const strip = document.querySelector('.summary-strip');
      if (strip) strip.classList.remove('summary-hint-pulse');
      if (tip) { tip.classList.remove('summary-tip-visible'); const el = tip; setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 200); tip = null; }
      markSeen();
      return;
    }
    if (e.target.closest('.bottom-nav, .topbar, [data-view], .nav-btn, .view-switch, .tab-btn')) {
      setTimeout(maybeShowSummaryHint, 60);
    }
  }, true);
  let moTimer = null;
  let hintObserver = null;
  function disconnectHintObserver() {
    if (hintObserver) { hintObserver.disconnect(); hintObserver = null; }
  }
  if (window.MutationObserver) {
    const mo = new MutationObserver(() => {
      if (moTimer) return;
      moTimer = setTimeout(() => { moTimer = null; maybeShowSummaryHint(); }, 80);
    });
    mo.observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ['class', 'style', 'hidden'] });
    hintObserver = mo;
  }
  window.maybeShowSummaryHint = maybeShowSummaryHint;
  window.hideSummaryHint = teardown;
})();

/* ================= Онбординг-гид «Как пользоваться» (v 1.048) ================= */
(function initGuideCarousel() {
  const SLIDES = [
    { t: 'Загрузка маршрута из PDF',
      x: 'Выберите PDF маршрутного листа — приложение само разберёт адреса, квартиры, пакеты, суммы и комментарии. Хотите проверить функции без файла — жмите «Посмотреть на демо-данных».',
      ill: '<div class="gi-card gi-pdf"><span class="gi-ico">📄</span><span>МЛ 12.12.pdf</span></div><div class="gi-arrow">↓</div><div class="gi-card gi-rows"><div class="gi-row"><span>ул. Ленина, 14–22</span><b>2 пак</b></div><div class="gi-row"><span>Комсомольский пр., 7к2</span><b>3 пак</b></div><div class="gi-row dim"><span>ул. Садовая, 3</span><b>1 пак</b></div></div>' },
    { t: 'Карта и светофоры интервалов',
      x: 'Каждая волна доставки имеет свой цвет на карте. Нажмите на верхнюю плашку «Сводка» — раскроются светофоры интервалов, где можно отфильтровать нужные окна доставки.',
      ill: '<div class="gi-sum-chip">Сводка · 9–13 · 5 точек</div><div class="gi-lights"><i style="background:#2563eb"></i><i style="background:#9333ea"></i><i style="background:#e11d48"></i><i style="background:#0d9488"></i><i style="background:#d97706"></i></div><div class="gi-map-hint">Каждая волна — свой цвет на карте</div>' },
    { t: 'Виды маркеров на карте',
      x: 'На карте форма и размер точки сразу подсказывают тип доставки: обычный кружок — один заказ на адрес, увеличенный кружок с цифрой — несколько заказов в один дом, а квадратный маркер выделяет доставку в точный час.',
      ill: '<div class="gi-pair"><div class="gi-tile"><span style="display:inline-block;width:16px;height:16px;border-radius:50%;background:#2563eb"></span><b>1 заказ</b></div><div class="gi-tile"><span style="display:inline-block;width:28px;height:28px;border-radius:50%;background:#2563eb;color:#fff;font-size:13px;font-weight:800;line-height:28px;text-align:center">3</span><b>Несколько заказов</b></div><div class="gi-tile"><span style="display:inline-block;width:14px;height:14px;border-radius:4px;background:#e11d48"></span><b>Точный час</b></div></div><div class="gi-map-hint">Форма и размер точки — тип доставки</div>' },
    { t: 'Режимы: Планирование и Доставка',
      x: 'Режимы переключаются автоматически. После загрузки PDF включается „Планирование“: доступна кнопка „Удалить“ лишнюю точку и шаблон СМС с уточнением актуальности заказа на завтра. Как только вы нажимаете первую кнопку „Доставить“, режим переходит в „Доставку“ — появляется кнопка „Отменить“ заказ и шаблон СМС со временем прибытия.',
      ill: '<div class="gi-pair"><div class="gi-tile"><span>📋</span><b>Планирование<br><span style="font-weight:500;font-size:10.5px;color:#475569">Удалить точку<br>СМС на завтра</span></b></div><div class="gi-tile"><span>🚚</span><b>Доставка<br><span style="font-weight:500;font-size:10.5px;color:#475569">Отменить заказ<br>СМС о прибытии</span></b></div></div><div class="gi-map-hint">Планирование — до выезда, Доставка — на линии</div>' },
    { t: 'Умная очередность объезда',
      x: 'Планировщик выстраивает оптимальный порядок точек и перехватывает срочные часовые интервалы (например, 11–12) — порядок формируется в том числе для расчёта примерного времени прибытия (ETA) к каждому клиенту.',
      ill: '<div class="gi-route"><span class="gi-pt">1</span><span class="gi-ln"></span><span class="gi-pt">2</span><span class="gi-ln"></span><span class="gi-pt">3</span><span class="gi-ln"></span><span class="gi-pt">4</span></div><div class="gi-badges"><span class="gi-badge" style="background:#e11d48">11–12</span><span class="gi-badge" style="background:#0d9488">9–13</span></div><div class="gi-map-hint">Срочные интервалы — первыми</div>' },
    { t: 'Всё под рукой в карточке заказа',
      x: 'В один тап — навигатор, готовое СМС клиенту или просмотр точки на карте. Нажатие на цветной бейдж интервала (кроме часовых) позволяет сменить окно доставки, а поиск находит «12-34» даже по запросу «1234».',
      ill: '<div class="gi-order"><div class="gi-ord-top"><span class="gi-badge" style="background:#ffe4e6;color:#be123c">11–12</span><span class="gi-ord-addr">ул. Садовая, 3 · кв. 34</span></div><div class="gi-ord-btns"><span class="gi-mini">Нав.</span><span class="gi-mini">SMS</span><span class="gi-mini">На карте</span></div></div><div class="gi-map-hint">Бейдж интервала — смена окна доставки</div>' },
    { t: 'Районы, ПВЗ и далёкие точки',
      x: 'Вкладка «Районы» показывает фронт работы на день: подсвечивает заказы на адрес ПВЗ и находит случайные заказы в стороне — радиус подбирается плавным ползунком.',
      ill: '<div class="gi-pills"><span class="gi-pill">ПВЗ · 3 заказа</span><span class="gi-pill warn">В стороне · 1</span></div><div class="gi-slider"><span class="gi-track"><i class="gi-knob"></i></span><span class="gi-slide-lbl">радиус</span></div><div class="gi-map-hint">Плавный ползунок радиуса поиска</div>' },
    { t: 'Безопасность и магнитный фокус',
      x: 'Детектор подскажет, если по адресу или клиенту были случаи подмены вещей. При возврате в приложение у подъезда (в радиусе 50 м) нужный заказ сам поднимется наверх — включается в Настройках. Телефоны КЦ Ламода, Долями и iBox всегда под рукой.',
      ill: '<div class="gi-pair"><div class="gi-tile"><span>🛡️</span><b>Безопасность</b></div><div class="gi-tile"><span>🧲</span><b>Магнитный фокус</b></div></div><div class="gi-map-hint">Радиус 50 м — заказ сам наверх</div>' },
    { t: 'Работает как приложение даже без сети',
      x: 'В меню браузера выберите «Установить приложение» или «Добавить на гл. экран» — laRoute запустится без адресной строки, маршрут сохранится в телефоне и будет работать даже в лифте без связи.',
      ill: '<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:24px 18px 18px 18px;width:100%;gap:10px"><div class="empty-brand-logo" aria-label="laRoute"> <span class="la-wordmark la-wordmark-hero"><span class="la-prefix">la</span><span class="la-rest">Route</span></span> </div> <h2>Твой <span class="slogan-accent">support</span> на маршруте</h2><div class="gi-map-hint" style="margin-top:2px">Хорошей смены!</div></div>' }
  ];
  const modal = document.getElementById('guideModal');
  if (!modal) return;
  const card = modal.querySelector('.guide-card');
  if (!card) return;
  card.classList.add('gcar-card');
  card.innerHTML = '<button class="gcar-x" id="gcarClose" type="button" aria-label="Закрыть">✕</button>'
    + '<div class="gcar-ill"><div class="gi-col gi-in" id="gcarIll"></div></div>'
    + '<div class="gcar-body">'
    + '<div class="gcar-dots" id="gcarDots"></div>'
    + '<h2 class="gcar-title" id="guideModalTitle"></h2>'
    + '<p class="gcar-text" id="gcarText"></p>'
    + '</div>'
    + '<div class="gcar-nav">'
    + '<button class="gcar-btn gcar-btn-back" id="gcarPrev" type="button">Назад</button>'
    + '<button class="gcar-btn gcar-btn-next" id="gcarNext" type="button">Далее</button>'
    + '</div>';
  let gIdx = 0;
  // v1.050-fix: точки строим один раз; при смене слайда меняем только классы,
  // иначе CSS transition не срабатывает (узел рождается сразу с финальными стилями)
  const dotsHost = document.getElementById('gcarDots');
  dotsHost.innerHTML = SLIDES.map((_, i) => '<button class="gcar-dot" type="button" aria-label="Слайд ' + (i + 1) + ' из 9"></button>').join('');
  dotsHost.querySelectorAll('.gcar-dot').forEach((d, i) => d.addEventListener('click', () => { gIdx = i; render(); }));
  let tX = 0;
  let tY = 0;
  function render() {
    const s = SLIDES[gIdx];
    const iEl = document.getElementById('gcarIll');
    iEl.innerHTML = s.ill;
    document.getElementById('guideModalTitle').textContent = s.t;
    document.getElementById('gcarText').textContent = s.x;
    const dotsWrap = document.getElementById('gcarDots');
    dotsWrap.querySelectorAll('.gcar-dot').forEach((d, i) => d.classList.toggle('active', i === gIdx));
    const prevBtn = document.getElementById('gcarPrev');
    prevBtn.disabled = gIdx === 0;
    prevBtn.style.display = gIdx === 0 ? 'none' : '';
    document.getElementById('gcarNext').textContent = gIdx === SLIDES.length - 1 ? 'Понятно, в работу!' : 'Далее';
  }
  function nextSlide() {
    if (gIdx < SLIDES.length - 1) { gIdx++; render(); } else { closeGuide(); }
  }
  function prevSlide() {
    if (gIdx > 0) { gIdx--; render(); }
  }
  card.addEventListener('touchstart', (e) => {
    tX = e.touches[0].clientX;
    tY = e.touches[0].clientY;
  }, { passive: true });
  card.addEventListener('touchend', (e) => {
    const dx = e.changedTouches[0].clientX - tX;
    const dy = e.changedTouches[0].clientY - tY;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) nextSlide();
      else prevSlide();
    }
  });
  document.getElementById('gcarClose').addEventListener('click', closeGuide);
  document.getElementById('gcarPrev').addEventListener('click', prevSlide);
  document.getElementById('gcarNext').addEventListener('click', nextSlide);
  window.gcarReset = () => {gIdx = 0; render(); };
  render();
})();

// ---------- v 1.51.99: вертикальный таймлайн смены (09:00-21:00) ----------
const TL_START = 540;
const TL_END = 1260;
const tlState = {
  open: false,
  panel: null, track: null, knob: null, grad: null, dim: null, rest: null,
  root: null,
  now: null, finish: null, finishTime: null,
  bubble: null, bubbleTime: null, bubbleText: null, btn: null,
  layer: null, marker: null,
  segs: null,
  curMin: TL_START,
  pendingLL: null,
  raf: 0,
  nowTimer: 0,
  targetStopId: null
};

function tlTimeStr(min) { return formatMinutesAsTime(Math.round(min)); }

function tlShortAddr(a) {
  let s = String(a || '').replace(/\s+/g, ' ').trim();
  s = s.replace(/,\s*г\.?\s*Пермь[^,]*/gi, '').replace(/^г\.?\s*Пермь,\s*/gi, '');
  const parts = s.split(',').map((x) => x.trim()).filter(Boolean);
  if (parts.length >= 2) return parts[0].slice(0, 30) + ', ' + parts[1].slice(0, 10);
  return s.slice(0, 44);
}

function tlStopNum(stop) {
  if (Number.isFinite(stop.recommendedIndex)) return stop.recommendedIndex;
  const o = (stop.orders && stop.orders[0]) || null;
  return o && Number.isFinite(o.num) ? o.num : '?';
}

function tlColorOf(stop) {
  return (state.intervalColors && state.intervalColors[stop.primaryInterval]) || '#2563eb';
}

function tlBuild() {
  const segs = [];
  const ticks = [];
  const svc = Math.max(5, Math.min(20, Number(state.serviceMinPerOrder) || 10));
  const doneMap = loadDoneAtMap();
  const today = getLocalDayKey();
  const sameDay = (ms) => {
    try {
      const d = new Date(ms);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` === today;
    } catch (e) { return false; }
  };
  const closed = [];
  const active = [];
  for (const s of state.stops) {
    if (isStopCancelled(s)) continue;
    if (isStopDone(s)) {
      const ts = (s.orders || []).map((o) => doneMap[o.orderId]).find(Number.isFinite);
      if (ts && sameDay(ts)) closed.push({ stop: s, min: new Date(ts).getHours() * 60 + new Date(ts).getMinutes() });
    } else if (Number.isFinite(s.recommendedIndex)) {
      active.push(s);
    }
  }
  closed.sort((a, b) => a.min - b.min);
  active.sort((a, b) => (a.recommendedIndex || 9999) - (b.recommendedIndex || 9999));
  const wh = state.warehouse && Number.isFinite(state.warehouse.lat) ? state.warehouse : null;
  const llOf = (s) => (Number.isFinite(s.lat) && Number.isFinite(s.lng) ? [s.lat, s.lng] : null);
  let cur = TL_START;
  let lastLL = wh ? [wh.lat, wh.lng] : null;
  const startMin = Number.isFinite(state.shiftStartMin) ? state.shiftStartMin : 540;
  if (startMin > TL_START) {
    const to = Math.min(startMin, TL_END);
    segs.push({ type: 'prep', from: TL_START, to, fromLL: lastLL, toLL: lastLL, label: 'Старт со склада' });
    cur = to;
  }
  for (const d of closed) {
    const at = Math.max(cur, d.min);
    const ll = llOf(d.stop);
    if (ll) ticks.push({ min: at, color: tlColorOf(d.stop), done: true, stop: d.stop });
    if (!ll) continue;
    if (cur < at && lastLL) segs.push({ type: 'drive', from: cur, to: at, stop: d.stop, fromLL: lastLL, toLL: ll, label: 'Еду к #' + tlStopNum(d.stop) + ' · ' + tlShortAddr(d.stop.rawAddress || d.stop.address) });
    const to = at + svc;
    segs.push({ type: 'service', from: at, to, stop: d.stop, fromLL: ll, toLL: ll, label: 'На точке #' + tlStopNum(d.stop) + ' (' + tlTimeStr(at) + '\u2013' + tlTimeStr(to) + ')' });
    lastLL = ll;
    cur = to;
  }
  for (const s of active) {
    const ll = llOf(s);
    const eta = Number.isFinite(s.etaMinutes) ? s.etaMinutes : null;
    ticks.push({ min: eta != null ? eta : Math.min(cur, TL_END), color: tlColorOf(s), done: false, stop: s });
    if (!ll || eta == null) continue;
    if (cur < eta) segs.push({ type: 'drive', from: cur, to: eta, stop: s, fromLL: lastLL, toLL: ll, label: 'Еду к #' + tlStopNum(s) + ' · ' + tlShortAddr(s.rawAddress || s.address) });
    const eta2 = Math.max(cur, eta);
    const dep = Math.max(eta2 + 1, Number.isFinite(s.departureMinutes) && s.departureMinutes > eta2 ? s.departureMinutes : eta2 + svc);
    segs.push({ type: 'service', from: eta2, to: dep, stop: s, fromLL: ll, toLL: ll, label: 'На точке #' + tlStopNum(s) + ' (' + tlTimeStr(eta2) + '\u2013' + tlTimeStr(dep) + ')' });
    lastLL = ll;
    cur = dep;
  }
  const a = state.analysis;
  let finish = a && Number.isFinite(a.warehouseReturnTimeMin) && a.warehouseReturnTimeMin > 0 ? a.warehouseReturnTimeMin : null;
  if (finish == null || finish < cur) finish = cur;
  if (wh && Number.isFinite(wh.lat) && Number.isFinite(wh.lng) && state.returnToWarehouse && lastLL && finish > cur) {
    segs.push({ type: 'return', from: cur, to: Math.max(finish, cur + 1), fromLL: lastLL, toLL: [wh.lat, wh.lng], label: 'Финиш на складе · ' + tlTimeStr(finish) });
  }
  ticks.sort((x, y) => x.min - y.min);
  return { segs, ticks, finish };
}

function tlFindSeg(min) {
  const b = tlState.segs;
  if (!b) return null;
  for (const s of b.segs) if (min >= s.from && min < s.to) return s;
  return null;
}

function buildIntervalGradient() {
  const S = tlState;
  if (!S.grad) return;
  const b = S.segs;
  const fp = b && Number.isFinite(b.finish) && b.finish > 0
    ? Math.max(0, Math.min(1, (b.finish - TL_START) / (TL_END - TL_START))) : 0;
  if (fp <= 0) { S.grad.style.background = 'none'; return; }
  const pts = [];
  for (const seg of b.segs) {
    if (seg.type !== 'service' || !seg.stop) continue;
    const color = tlColorOf(seg.stop);
    if (!color) continue;
    pts.push([seg.from, color]);
  }
  if (!pts.length) { S.grad.style.background = 'var(--primary)'; return; }
  pts.sort((a, c) => a[0] - c[0]);
  const stops = [];
  let prevPct = 0;
  for (const [min, color] of pts) {
    const pct = Math.max(0, Math.min(100, ((min - TL_START) / (TL_END - TL_START)) * 100));
    if (pct < prevPct) pct = prevPct;
    stops.push(color + ' ' + pct.toFixed(2) + '%');
    prevPct = pct;
  }
  if (prevPct < 100) stops.push(stops[stops.length - 1].split(' ')[0] + ' 100%');
  S.grad.style.background = 'linear-gradient(to bottom, ' + stops.join(', ') + ')';
}

function tlLabelAt(min) {
  const b = tlState.segs;
  if (!b) return state.meta ? 'Загрузка данных\u2026' : 'Нет маршрута';
  if (min >= b.finish) return (state.returnToWarehouse && state.warehouse && Number.isFinite(state.warehouse.lat) ? 'Финиш на складе' : 'Финиш маршрута');
  const seg = tlFindSeg(min);
  return seg ? seg.label : 'Свободное время';
}

function tlLatLngAt(min) {
  const seg = tlFindSeg(min);
  if (!seg || !seg.fromLL) return null;
  if (seg.type === 'service' || seg.type === 'prep') return seg.toLL || seg.fromLL;
  const span = seg.to - seg.from;
  const f = span > 0 ? Math.max(0, Math.min(1, (min - seg.from) / span)) : 0;
  if (!seg.toLL) return seg.fromLL;
  return [seg.fromLL[0] + (seg.toLL[0] - seg.fromLL[0]) * f, seg.fromLL[1] + (seg.toLL[1] - seg.fromLL[1]) * f];
}

function tlHighlightSet(stopId) {
  const m = markerByStopId.get(stopId);
  const el = m && m.getElement ? m.getElement() : null;
  if (!el) return;
  const pin = el.querySelector('.custom-pin');
  if (pin) pin.classList.add('is-timeline-target');
}

function tlHighlightClear() {
  const S = tlState;
  if (!S.targetStopId) return;
  const m = markerByStopId.get(S.targetStopId);
  const el = m && m.getElement ? m.getElement() : null;
  if (el) {
    const pin = el.querySelector('.custom-pin');
    if (pin) pin.classList.remove('is-timeline-target');
  }
  S.targetStopId = null;
}

function tlApply() {
  const S = tlState;
  if (!S.open || !S.track) return;
  S.curMin = Math.max(TL_START, Math.min(TL_END, S.curMin));
  const r = (S.curMin - TL_START) / (TL_END - TL_START);
  S.knob.style.top = (r * 100) + '%';
  const fp = S.segs && Number.isFinite(S.segs.finish) && S.segs.finish > 0
    ? Math.max(0, Math.min(1, (S.segs.finish - TL_START) / (TL_END - TL_START))) : r;
  S.grad.style.height = (fp * 100) + '%';
  const dimTop = Math.min(r, fp);
  S.dim.style.top = (dimTop * 100) + '%';
  S.dim.style.height = (Math.max(0, fp - dimTop) * 100) + '%';
  S.rest.style.top = (fp * 100) + '%';
  const rect = S.track.getBoundingClientRect();
  const rrect = S.root.getBoundingClientRect();
  S.bubble.style.top = (rect.top - rrect.top + r * rect.height) + 'px';
  S.bubbleTime.textContent = tlTimeStr(S.curMin);
  S.bubbleText.textContent = tlLabelAt(S.curMin);
  const b = S.segs;
  if (b && Number.isFinite(b.finish) && b.finish > 0) {
    const over = b.finish > TL_END + 0.5;
    const fr = Math.max(0, Math.min(1, (b.finish - TL_START) / (TL_END - TL_START)));
    S.finish.hidden = false;
    S.finish.style.top = (fr * 100) + '%';
    S.finish.classList.toggle('is-over', over);
    S.finishTime.textContent = tlTimeStr(b.finish);
  } else S.finish.hidden = true;
  S.pendingLL = tlLatLngAt(S.curMin);
  if (!S.raf) S.raf = requestAnimationFrame(tlFrame);
  const seg = tlFindSeg(S.curMin);
  const tid = seg && seg.stop && seg.type !== 'return' && seg.type !== 'prep' ? seg.stop.id : null;
  if (tid !== S.targetStopId) {
    tlHighlightClear();
    S.targetStopId = tid;
    if (tid) tlHighlightSet(tid);
  }
}

function tlFrame() {
  const S = tlState;
  S.raf = 0;
  if (!S.open || S.pendingLL == null) return;
  if (!S.layer) S.layer = L.layerGroup().addTo(map);
  if (!map.hasLayer(S.layer)) S.layer.addTo(map);
  if (!S.marker) {
    S.marker = L.marker(S.pendingLL, {
      icon: L.divIcon({ className: '', html: '<div class="timeline-cursor"></div>', iconSize: [14, 14], iconAnchor: [7, 7] }),
      interactive: false,
      keyboard: false,
      zIndexOffset: 3000
    });
    S.layer.addLayer(S.marker);
  } else S.marker.setLatLng(S.pendingLL);
  S.pendingLL = null;
}

function tlRenderTicks() {
  const S = tlState;
  if (!S.ticks) return;
  S.ticks.innerHTML = '';
  const b = S.segs;
  if (!b) return;
  const frag = document.createDocumentFragment();
  for (const tk of b.ticks) {
    const r = Math.max(0, Math.min(1, (tk.min - TL_START) / (TL_END - TL_START)));
    const el = document.createElement('div');
    el.className = 'tl-tick' + (tk.done ? ' is-done' : '');
    el.style.top = (r * 100) + '%';
    el.style.background = tk.color;
    el.title = 'Точка #' + tlStopNum(tk.stop) + ' · ' + tlTimeStr(tk.min) + (tk.done ? ' (закрыта)' : '');
    frag.appendChild(el);
  }
  S.ticks.appendChild(frag);
}

function tlNowRender() {
  const el = tlState.now;
  if (!el) return;
  const n = new Date();
  const min = n.getHours() * 60 + n.getMinutes();
  if (min < TL_START || min > TL_END) { el.style.display = 'none'; return; }
  el.style.display = '';
  el.style.top = (((min - TL_START) / (TL_END - TL_START)) * 100) + '%';
  el.title = 'Сейчас · ' + tlTimeStr(min);
}

function tlOpenPanel() {
  const S = tlState;
  S.open = true;
  S.panel.classList.add('is-open');
  S.btn.classList.add('is-active');
  S.btn.setAttribute('aria-expanded', 'true');
  S.segs = tlBuild();
  buildIntervalGradient();
  const n = new Date();
  const nm = n.getHours() * 60 + n.getMinutes();
  S.curMin = Math.max(TL_START, Math.min(TL_END, Math.round(nm / 10) * 10));
  tlApply();
  tlNowRender();
  clearInterval(S.nowTimer);
  S.nowTimer = setInterval(tlNowRender, 30000);
}

function tlClosePanel() {
  const S = tlState;
  S.open = false;
  S.panel.classList.remove('is-open');
  S.btn.classList.remove('is-active');
  S.btn.setAttribute('aria-expanded', 'false');
  tlHighlightClear();
  if (S.layer && map && map.hasLayer(S.layer)) map.removeLayer(S.layer);
  if (S.raf) { cancelAnimationFrame(S.raf); S.raf = 0; }
  clearInterval(S.nowTimer);
  S.nowTimer = 0;
}

function tlToggle() { tlState.open ? tlClosePanel() : tlOpenPanel(); }

function tlPointerToMin(e) {
  const rect = tlState.track.getBoundingClientRect();
  const r = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
  return TL_START + r * (TL_END - TL_START);
}

function initTimeline() {
  if (!window.L || !map || tlState.btn) return;
  const root = L.DomUtil.create('div', 'timeline-root');
  root.innerHTML = '<button id="tlBtn" class="timeline-toggle" type="button" title="Таймлайн смены" aria-label="Таймлайн смены" aria-expanded="false"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg></button>'
    + '<div class="timeline-panel" id="tlPanel">'
    + '<span class="tl-edge tl-edge-top">9</span>'
    + '<span class="tl-edge tl-edge-bottom">21</span>'
    + '<div class="tl-track" id="tlTrack">'
    + '<div class="tl-grad" id="tlGrad"></div>'
    + '<div class="tl-dim" id="tlDim"></div>'
    + '<div class="tl-rest" id="tlRest"></div>'
    + '<div class="tl-now" id="tlNow" style="display:none"></div>'
    + '<div class="tl-finish" id="tlFinish" hidden><i class="tl-fin-dot"></i><b id="tlFinishTime"></b></div>'
    + '<div class="tl-knob" id="tlKnob"></div>'
    + '</div>'
    + '</div>'
    + '<div class="tl-bubble" id="tlBubble"><b id="tlBubbleTime"></b><span id="tlBubbleText"></span></div>';
  L.DomEvent.disableClickPropagation(root);
  L.DomEvent.disableScrollPropagation(root);
  const S = tlState;
  S.btn = root.querySelector('#tlBtn');
  S.panel = root.querySelector('#tlPanel');
  S.root = root;
  S.track = root.querySelector('#tlTrack');
  S.knob = root.querySelector('#tlKnob');
  S.grad = root.querySelector('#tlGrad');
  S.dim = root.querySelector('#tlDim');
  S.rest = root.querySelector('#tlRest');
  S.now = root.querySelector('#tlNow');
  S.finish = root.querySelector('#tlFinish');
  S.finishTime = root.querySelector('#tlFinishTime');
  S.bubble = root.querySelector('#tlBubble');
  S.bubbleTime = root.querySelector('#tlBubbleTime');
  S.bubbleText = root.querySelector('#tlBubbleText');
  S.btn.addEventListener('click', (e) => { e.preventDefault(); tlToggle(); });
  S.track.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const move = (ev) => { tlState.curMin = Math.max(TL_START, Math.min(TL_END, Math.round(tlPointerToMin(ev) / 10) * 10)); tlApply(); };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    move(e);
  });
  const TlControl = L.Control.extend({
    options: { position: 'topleft' },
    onAdd() { return root; }
  });
  map.addControl(new TlControl());
}

(function tlWaitMap() {
  if (window.L && map) { initTimeline(); return; }
  setTimeout(tlWaitMap, 150);
})();
