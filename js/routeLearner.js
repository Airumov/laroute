import { haversineKm } from './routeAnalyzer.js';

const LEARNER_STORAGE_KEY = 'laroute_field_learner_v2';
const MAX_SAMPLES = 30;
const MIN_SAMPLES_TO_APPLY = 5;
const DEFAULT_SPEED_KMH = 25;

function loadLearnerState() {
  try {
    const raw = localStorage.getItem(LEARNER_STORAGE_KEY);
    if (!raw) return { speeds: [], rejectedCount: 0 };
    const parsed = JSON.parse(raw);
    return {
      speeds: Array.isArray(parsed.speeds) ? parsed.speeds.filter((n) => Number.isFinite(n)) : [],
      rejectedCount: Number(parsed.rejectedCount) || 0
    };
  } catch {
    return { speeds: [], rejectedCount: 0 };
  }
}

function saveLearnerState(st) {
  try {
    localStorage.setItem(LEARNER_STORAGE_KEY, JSON.stringify(st));
  } catch {
    // ignore storage errors
  }
}

function median(arr) {
  if (!arr.length) return DEFAULT_SPEED_KMH;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function getLearnedSpeedKmh() {
  const st = loadLearnerState();
  if (st.speeds.length < MIN_SAMPLES_TO_APPLY) return DEFAULT_SPEED_KMH;
  const med = median(st.speeds);
  return Math.round(Math.max(18, Math.min(38, med)) * 10) / 10;
}

export function getLearnerStats() {
  const st = loadLearnerState();
  return {
    samples: st.speeds.length,
    minSamples: MIN_SAMPLES_TO_APPLY,
    active: st.speeds.length >= MIN_SAMPLES_TO_APPLY,
    speedKmh: getLearnedSpeedKmh(),
    rejectedCount: st.rejectedCount
  };
}

export function resetLearnerStats() {
  saveLearnerState({ speeds: [], rejectedCount: 0 });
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
    const st = loadLearnerState();
    st.rejectedCount += 1;
    saveLearnerState(st);
    return { accepted: false, reason: 'time_outlier' };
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
  const roadKm = straightKm * 1.35;
  const speedKmh = roadKm / (driveMin / 60);
  if (speedKmh < 10 || speedKmh > 65) {
    const st = loadLearnerState();
    st.rejectedCount += 1;
    saveLearnerState(st);
    return { accepted: false, reason: 'speed_outlier' };
  }

  // 3. Optional GPS proximity check (only if geolocation is available & permitted)
  const gps = await tryGetSilentPosition();
  if (gps) {
    const distToStopKm = haversineKm(gps.lat, gps.lng, currentStop.lat, currentStop.lng);
    if (distToStopKm > 0.45) {
      const st = loadLearnerState();
      st.rejectedCount += 1;
      saveLearnerState(st);
      return { accepted: false, reason: 'gps_far' };
    }
  }

  // 4. Save valid sample (bounded rolling window)
  const st = loadLearnerState();
  st.speeds.push(Math.round(speedKmh * 10) / 10);
  if (st.speeds.length > MAX_SAMPLES) {
    st.speeds = st.speeds.slice(st.speeds.length - MAX_SAMPLES);
  }
  saveLearnerState(st);
  return { accepted: true, speedKmh: Math.round(speedKmh * 10) / 10 };
}
