import { haversineKm, roadFactorKm } from './routeAnalyzer.js';
import { fetchRoadRoute } from './osrmRouter.js';

// «Мозг» калибровки скорости, v3:
// — раздельные медианы для коротких (<= 1.5 км) и длинных (>= 4 км) перегонов,
//   с линейной интерполяцией между ними: на коротких объездах эффективная скорость
//   ниже (парковка, вход, светофоры), на длинных — выше;
// — плавное подмешивание к заводским 25 км/ч: каждый замер сдвигает прогноз,
//   полный вес — с 5 замеров (раньше после 5-го замера прогноз перескакивал мгновенно);
// — зажим расширен до 12–38 км/ч (зимняя и пробочная реальность, раньше был пол 18);
// — дистанция замера — реальная дорожная (OSRM), офлайн — адаптивный дорожный
//   коэффициент roadFactorKm вместо фиксированного ×1.35.
// Данные предыдущей версии (v2) не мигрируют: там не сохранялась длина перегона.

const LEARNER_STORAGE_KEY = 'laroute_field_learner_v3';
const MAX_SAMPLES_PER_BUCKET = 30;
const MIN_SAMPLES_TO_APPLY = 5;
const DEFAULT_SPEED_KMH = 25;
const SPEED_MIN_KMH = 12;
const SPEED_MAX_KMH = 38;
const SHORT_LEG_KM = 1.5; // до этой длины перегон считается «коротким»
const LONG_LEG_KM = 4.0;  // с этой длины перегон считается «длинным»
const OSRM_TIMEOUT_MS = 3000;

function loadLearnerState() {
  try {
    const raw = localStorage.getItem(LEARNER_STORAGE_KEY);
    if (!raw) return { short: [], long: [], rejectedCount: 0 };
    const parsed = JSON.parse(raw);
    const speeds = (v) => (Array.isArray(v) ? v.filter((n) => Number.isFinite(n) && n > 0) : []);
    return {
      short: speeds(parsed.short),
      long: speeds(parsed.long),
      rejectedCount: Number(parsed.rejectedCount) || 0
    };
  } catch {
    return { short: [], long: [], rejectedCount: 0 };
  }
}

function saveLearnerState(st) {
  try {
    localStorage.setItem(LEARNER_STORAGE_KEY, JSON.stringify(st));
  } catch {
    // ignore storage errors
  }
}

function medianOf(arr) {
  if (!arr.length) return null;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Целевая скорость для перегона длиной km по накопленным замерам
function targetSpeedFor(st, km) {
  const sMed = medianOf(st.short);
  const lMed = medianOf(st.long);
  let t;
  if (km <= SHORT_LEG_KM) {
    t = sMed != null ? sMed : lMed;
  } else if (km >= LONG_LEG_KM) {
    t = lMed != null ? lMed : sMed;
  } else {
    const f = (km - SHORT_LEG_KM) / (LONG_LEG_KM - SHORT_LEG_KM);
    if (sMed != null && lMed != null) t = sMed + (lMed - sMed) * f;
    else t = sMed != null ? sMed : lMed;
  }
  return t;
}

/**
 * Скорость (км/ч) для перегона длиной segmentKm с учётом накопленных замеров.
 * До 5 замеров прогноз плавно смешивается с заводскими 25 км/ч.
 */
export function getLearnedSpeedKmh(segmentKm) {
  const st = loadLearnerState();
  const total = st.short.length + st.long.length;
  if (total === 0) return DEFAULT_SPEED_KMH;
  const km = Number.isFinite(segmentKm) && segmentKm > 0 ? segmentKm : 2.5;
  const target = targetSpeedFor(st, km);
  if (target == null) return DEFAULT_SPEED_KMH;
  const confidence = Math.min(1, total / MIN_SAMPLES_TO_APPLY);
  const blended = DEFAULT_SPEED_KMH + (target - DEFAULT_SPEED_KMH) * confidence;
  return Math.round(Math.max(SPEED_MIN_KMH, Math.min(SPEED_MAX_KMH, blended)) * 10) / 10;
}

export function getLearnerStats() {
  const st = loadLearnerState();
  const total = st.short.length + st.long.length;
  return {
    samples: total,
    minSamples: MIN_SAMPLES_TO_APPLY,
    active: total >= MIN_SAMPLES_TO_APPLY,
    speedKmh: getLearnedSpeedKmh(2.5),
    shortSamples: st.short.length,
    longSamples: st.long.length,
    shortSpeedKmh: medianOf(st.short),
    longSpeedKmh: medianOf(st.long),
    rejectedCount: st.rejectedCount
  };
}

export function resetLearnerStats() {
  saveLearnerState({ short: [], long: [], rejectedCount: 0 });
}

function tryGetSilentPosition() {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: false, timeout: 2200, maximumAge: 60000 }
    );
  });
}

// Реальная дорожная дистанция пары точек (OSRM); офлайн/таймаут — адаптивный коэффициент
async function fetchRoadDistanceKm(prevStop, currentStop, straightKm) {
  const fallback = straightKm * roadFactorKm(straightKm);
  try {
    const route = await Promise.race([
      fetchRoadRoute([
        { lat: prevStop.lat, lng: prevStop.lng },
        { lat: currentStop.lat, lng: currentStop.lng }
      ]),
      new Promise((resolve) => setTimeout(() => resolve(null), OSRM_TIMEOUT_MS))
    ]);
    const d = route?.distanceKm;
    // Чудес не бывает: если «дорога» втрое длиннее прямой — маршрут OSRM увёл не туда
    if (Number.isFinite(d) && d > 0.05 && d <= straightKm * 3) return d;
  } catch {
    // сеть недоступна — фолбэк
  }
  return fallback;
}

function rejectSample(st, reason) {
  st.rejectedCount += 1;
  saveLearnerState(st);
  return { accepted: false, reason };
}

/**
 * Records a delivery transition between prevStop and currentStop if it passes
 * anti-spam, physics, and optional GPS-proximity filters.
 */
export async function recordFieldDelivery(prevStop, currentStop, elapsedMin, serviceMin = 10) {
  if (!prevStop || !currentStop) return { accepted: false, reason: 'no_prev' };
  if (prevStop.id === currentStop.id) return { accepted: false, reason: 'same_stop' };
  if (prevStop.lat == null || currentStop.lat == null) {
    return { accepted: false, reason: 'no_coords' };
  }

  // 1. Anti-batch-click filter: ignore < 2 min or > 180 min
  if (!Number.isFinite(elapsedMin) || elapsedMin < 2 || elapsedMin > 180) {
    return rejectSample(loadLearnerState(), 'time_outlier');
  }

  // 2. Adaptive deduction of fitting/handover time so waiting at client isn't counted as slow driving
  const svc = Number.isFinite(serviceMin) && serviceMin > 0 ? serviceMin : 10;
  const deductMin = elapsedMin > svc + 2 ? svc : 2.5;
  const driveMin = elapsedMin - deductMin;
  if (driveMin < 1.5) {
    return { accepted: false, reason: 'too_fast_handover' };
  }

  // 3. Physics speed filter: realistic urban courier driving speed 10..65 km/h
  const straightKm = haversineKm(prevStop.lat, prevStop.lng, currentStop.lat, currentStop.lng);
  if (straightKm < 0.25) {
    return { accepted: false, reason: 'too_close' };
  }

  // 4. Road distance: real (OSRM) or adaptive factor
  const roadKm = await fetchRoadDistanceKm(prevStop, currentStop, straightKm);
  const speedKmh = roadKm / (driveMin / 60);
  if (speedKmh < 10 || speedKmh > 65) {
    return rejectSample(loadLearnerState(), 'speed_outlier');
  }

  // 5. Optional GPS proximity check (only if geolocation is available & permitted)
  const gps = await tryGetSilentPosition();
  if (gps) {
    const distToStopKm = haversineKm(gps.lat, gps.lng, currentStop.lat, currentStop.lng);
    if (distToStopKm > 0.45) {
      return rejectSample(loadLearnerState(), 'gps_far');
    }
  }

  // 6. Save valid sample (bounded rolling window per bucket)
  const st = loadLearnerState();
  const bucket = roadKm <= SHORT_LEG_KM ? st.short : st.long;
  bucket.push(Math.round(speedKmh * 10) / 10);
  if (bucket.length > MAX_SAMPLES_PER_BUCKET) {
    bucket.splice(0, bucket.length - MAX_SAMPLES_PER_BUCKET);
  }
  saveLearnerState(st);
  return { accepted: true, speedKmh: Math.round(speedKmh * 10) / 10, roadKm: Math.round(roadKm * 100) / 100 };
}
