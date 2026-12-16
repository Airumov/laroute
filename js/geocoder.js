// Address normalization and hybrid geocoding:
// 1) Instant local offline database for Perm & Kondratovo (44,995 houses)
// 2) Online fallback (ArcGIS -> Nominatim) for rare/new buildings

const CACHE_KEY = 'routemap_geo_cache_v17'; // v17: сброс приближений «центр улицы», закэшированных до findNearestHouseInMap
const MANUAL_CACHE_KEY = 'routemap_manual_geo_v1';
const CITY_CACHE_KEY = 'routemap_city_bounds_v3';

// v 1.53.104: DaData suggest/address — приоритетный онлайн-слой каскада (Шаг 3).
// Гейт качества по qc_geo: 0 = точный дом, 1 = ближайший дом, 2 = центр улицы,
// 3 = центр н.п.; 4/5 и пустые координаты — не принимаем, отдаём Шаг 4 (ArcGIS/Nominatim).
const DADATA_URL = 'https://suggestions.dadata.ru/suggestions/api/4_1/rs/suggest/address';
const DADATA_DEFAULT_TOKEN = 'ffe98367fce9498bcb290ae3ade27b3ca3ddc1f4';
const DADATA_TOKEN_KEY = 'laroute_dadata_token_v1';
// v 1.53.105: хвостовой запрос для строк с подгородним пунктом перед улицей
// («Дубровка, КП Западная Ореховка, улица Дуслык, Дом 6»): parts[0] не город,
// поэтому city/streetPart смещены и обычные запросы не находят. Собираем
// запрос от первой части с уличным словом, подставляя город маршрута.
function buildTailQuery(parts, mainCityNorm) {
  const words = ['улица', 'ул', 'проспект', 'пр-кт', 'пр.', 'переулок', 'пер.', 'шоссе', 'ш.',
    'бульвар', 'бул.', 'проезд', 'набережная', 'наб.', 'дорога', 'тракт', 'площадь', 'пл.',
    'квартал', 'жилой комплекс'];
  for (let i = 1; i < parts.length; i++) {
    const w = ' ' + String(parts[i] || '').toLowerCase().replace(/[^а-яёa-z0-9]+/gi, ' ').trim() + ' ';
    if (words.some((t) => w.includes(' ' + t + ' '))) {
      return mainCityNorm + ', ' + parts.slice(i).join(', ');
    }
  }
  return null;
}

function getDadataToken() {
  try {
    const t = (localStorage.getItem(DADATA_TOKEN_KEY) || '').trim();
    return t || DADATA_DEFAULT_TOKEN;
  } catch {
    return DADATA_DEFAULT_TOKEN;
  }
}

async function fetchDadata(query, signal = null) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    if (signal) signal.addEventListener('abort', () => controller.abort(), { once: true });
    let resp;
    try {
      resp = await fetch(DADATA_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: 'Token ' + getDadataToken()
        },
        body: JSON.stringify({ query, count: 1 }),
        signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
    }
    if (!resp.ok) return null; // 403/429 и прочее — тихо на Шаг 4
    const json = await resp.json();
    const data = json && json.suggestions && json.suggestions[0] && json.suggestions[0].data;
    if (!data) return null;
    const lat = parseFloat(data.geo_lat);
    const lng = parseFloat(data.geo_lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const qc = String(data.qc_geo);
    if (qc === '0') return { lat, lng, isExact: true, approx: null, approxHouse: null, geoFrom: 'dadata_exact' };
    if (qc === '1') return { lat, lng, isExact: false, approx: 'nearest_house', approxHouse: String(data.house || ''), geoFrom: 'dadata_nearest' };
    if (qc === '2') return { lat, lng, isExact: false, approx: 'street_center', approxHouse: null, geoFrom: 'dadata_approx' };
    if (qc === '3') return { lat, lng, isExact: false, approx: 'settlement_center', approxHouse: null, geoFrom: 'dadata_approx' };
    return null;
  } catch {
    return null;
  }
}

// User-defined delivery zone polygon (Perm + Kondratovo + Gayva + Lyovshino + Zakamsk)
const DELIVERY_ZONE_POLYGON = [
  [58.148, 56.375],
  [58.142, 56.425],
  [58.080, 56.440],
  [58.020, 56.435],
  [57.965, 56.410],
  [57.940, 56.380],
  [57.938, 56.280],
  [57.942, 56.185],
  [57.962, 56.135],
  [57.972, 56.085],
  [57.993, 55.898],
  [58.012, 55.886],
  [58.005, 55.885],
  [58.030, 55.895],
  [58.058, 55.990],
  [58.062, 56.120],
  [58.075, 56.245],
  [58.130, 56.285]
];

export function isPointInDeliveryZone(lat, lng) {
  let inside = false;
  for (let i = 0, j = DELIVERY_ZONE_POLYGON.length - 1; i < DELIVERY_ZONE_POLYGON.length; j = i++) {
    const [yi, xi] = DELIVERY_ZONE_POLYGON[i];
    const [yj, xj] = DELIVERY_ZONE_POLYGON[j];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

let localDbPromise = null;

function normalizeStreetKey(s) {
  return (s || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/(^|[\s,])(улица|ул\.?|переулок|пер\.?|проспект|пр-кт\.?|пр\.?|бульвар|б-р\.?|шоссе|ш\.?|проезд|пр-д\.?)(?=[\s,]|$)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function getLocalDb() {
  if (!localDbPromise) {
    localDbPromise = fetch('./data/perm_addresses.json')
      .then((res) => (res.ok ? res.json() : null))
      .then((raw) => {
        if (!raw) return null;
        // Build fast lookup with ё->е normalized keys
        const byKey = new Map();
        for (const [k, houses] of Object.entries(raw)) {
          const normK = k.toLowerCase().replace(/ё/g, 'е');
          byKey.set(normK, houses);
        }
        return byKey;
      })
      .catch(() => null)
      // Дозагрузка точечного патча домов (улицы/дома, которых не хватает в основной базе)
      .then(async (byKey) => {
        if (!byKey) return byKey;
        try {
          const res = await fetch('./data/perm_addon.json');
          if (res.ok) {
            const addon = await res.json();
            for (const [street, houses] of Object.entries(addon)) {
              const key = street.toLowerCase().replace(/ё/g, 'е');
              const target = byKey.get(key);
              if (target) {
                for (const [h, pt] of Object.entries(houses)) {
                  const normH = h.toLowerCase().replace(/\s+/g, '');
                  if (!(normH in target)) target[normH] = pt;
                }
              } else {
                const normalized = {};
                for (const [h, pt] of Object.entries(houses)) {
                  normalized[h.toLowerCase().replace(/\s+/g, '')] = pt;
                }
                byKey.set(key, normalized);
              }
            }
          }
        } catch {
          // Патч необязателен — основная база продолжает работать
        }
        return byKey;
      });
  }
  return localDbPromise;
}

// Офлайн-базы других городов: файлы data/<city>_addresses.json.
// Грузятся лениво при первом обращении к адресу из соответствующего города
// и сливаются в общий Map с ключами «город|улица» (то же соглашение, что
// уже использовалось для Кондратово/Фролов).
const EXTRA_CITY_FILES = {
  'уфа': './data/ufa_addresses.json',
  'челябинск': './data/chelyabinsk_addresses.json',
  'екатеринбург': './data/ekaterinburg_addresses.json',
  'казань': './data/kazan_addresses.json',
  'самара': './data/samara_addresses.json',
  'нижний новгород': './data/nnovgorod_addresses.json',
  'н. новгород': './data/nnovgorod_addresses.json'
};
const extraCityPromises = {};

export function cleanCityName(cityRaw) {
  return (cityRaw || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/^(городской округ|город|гор|г)\s+/, '')
    .replace(/\s+(городской округ|город|гор|г)\.?$/, '')
    .trim();
}

async function ensureCityDb(cityRaw, db) {
  if (!db) return db;
  const cityKey = cleanCityName(cityRaw);
  const file = EXTRA_CITY_FILES[cityKey];
  if (!file) return db;
  if (!extraCityPromises[cityKey]) {
    extraCityPromises[cityKey] = fetch(file)
      .then((res) => (res.ok ? res.json() : null))
      .then((raw) => {
        if (raw) {
          for (const [street, houses] of Object.entries(raw)) {
            const normStreet = street.toLowerCase().replace(/ё/g, 'е');
            const target = db.get(`${cityKey}|${normStreet}`) || {};
            for (const [h, pt] of Object.entries(houses)) {
              const normH = h.toLowerCase().replace(/\s+/g, '');
              if (!(normH in target)) target[normH] = pt;
            }
            db.set(`${cityKey}|${normStreet}`, target);
          }
        }
        return db;
      })
      .catch(() => db);
  }
  return extraCityPromises[cityKey];
}

function findHouseInMap(houses, targetHouse) {
  if (!houses || !targetHouse) return null;
  const h = normalizeHouse(targetHouse);
  if (houses[h]) return { lat: houses[h][0], lng: houses[h][1], isExact: true };

  // Try slash/korpus variants: 12/4 <-> 12к4, 3к2 <-> 3/2
  const variants = [
    h.replace(/\//g, 'к'),
    h.replace(/к/g, '/'),
    h.replace(/^(\d+).*$/, '$1') // base number as last resort on exact street
  ];
  for (let i = 0; i < variants.length; i++) {
    const v = variants[i];
    if (v && houses[v]) {
      return { lat: houses[v][0], lng: houses[v][1], isExact: i < 2, matchedHouse: i === 2 ? v : '' };
    }
  }
  return null;
}

// Ближайший известный дом по числовому номеру на этой же улице: новый дом/корпус
// ставится рядом с реальной улицей, а не улетает в центр одноимённой улицы города
// v 1.53.106: детектор «улиц-хамелеонов» — одноимённые улицы из разных н.п.
// (Изумрудная: Налимиха + Мартьяново + Кондратово) попадают в один ключ базы.
// Для таких улиц приближённый подбор (ближайший дом, центр улицы) даёт точки
// в десятках километров — приближения не отдаём, дом ищут онлайн-геокодеры.
const multiClusterMemo = new WeakMap();
function isMultiClusterStreet(houses, maxGapKm = 2) {
  if (!houses) return false;
  if (multiClusterMemo.has(houses)) return multiClusterMemo.get(houses);
  const pts = Object.values(houses).filter((p) => Array.isArray(p) && p.length === 2);
  let res = false;
  for (let i = 0; i < pts.length && !res; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      if (haversineKm(pts[i][0], pts[i][1], pts[j][0], pts[j][1]) > maxGapKm) {
        res = true;
        break;
      }
    }
  }
  multiClusterMemo.set(houses, res);
  return res;
}

function findNearestHouseInMap(houses, targetHouse) {
  if (!houses || !targetHouse) return null;
  const m = normalizeHouse(targetHouse).match(/^(\d+)/);
  if (!m) return null;
  const targetNum = parseInt(m[1], 10);
  let bestKey = '';
  let bestPt = null;
  let bestDiff = Infinity;
  for (const key of Object.keys(houses)) {
    const km = key.match(/^(\d+)(?!\d)/);
    if (!km) continue;
    const num = parseInt(km[1], 10);
    if (num === targetNum) continue; // базовый номер уже проверен в findHouseInMap
    const diff = Math.abs(num - targetNum);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestKey = key;
      bestPt = houses[key];
    }
  }
  if (!bestPt) return null;
  return {
    lat: bestPt[0],
    lng: bestPt[1],
    isExact: false,
    approx: 'nearest_house',
    approxHouse: bestKey,
    geoFrom: 'local_db_nearest'
  };
}

// Пометка локального попадания: ближайший дом вместо точного — это приближение
function markLocalHit(hit) {
  if (hit && !hit.isExact && hit.matchedHouse) {
    hit.approx = 'nearest_house';
    hit.approxHouse = hit.matchedHouse;
    hit.geoFrom = 'local_db_nearest';
  }
  return hit;
}

function getStreetCenterFromMap(houses) {
  const pts = Object.values(houses || {});
  if (!pts.length) return null;
  const mid = pts[Math.floor(pts.length / 2)];
  return { lat: mid[0], lng: mid[1], isExact: false };
}

export async function lookupLocalDb(rawAddress, mainCity) {
  const clean = normalizeAddressForGrouping(rawAddress);
  const parts = clean.split(',').map((p) => p.trim()).filter(Boolean);
  const cityRaw = (parts[0] || mainCity || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    // «д. Кондратово» / «деревня Кондратово» -> «кондратово» — тот же ключ базы
    .replace(/^(?:деревня|село|поселок|пос|пгт|дер)\s+/i, '')
    .replace(/^(?:д|с|п|пгт)\.\s*/i, '')
    .trim();
  const db = await ensureCityDb(cityRaw, await getLocalDb());
  if (!db) return null;
  const streetPart = parts[1] || '';
  const housePart = parts[2] || '';
  const streetKey = normalizeStreetKey(streetPart);
  if (!streetKey) return null;

  const cityKey0 = cleanCityName(cityRaw);
  const candidateKeys = [];
  const isPermContext = !cityKey0 || cityKey0 === 'пермь';
  if (!isPermContext) {
    candidateKeys.push(`${cityKey0}|${streetKey}`);
  }
  // Голые ключи — это только Пермь и Кондратово: «ул. Заводская» есть и в Уфе,
  // поэтому адрес другого города не должен проваливаться в пермскую базу
  if (isPermContext) {
    candidateKeys.push(streetKey);
  }

  let fallbackStreet = null;

  // 1. Direct key lookup: точный дом ищем во ВСЕХ ключах-кандидатах
  const matchedMaps = [];
  for (const k of candidateKeys) {
    const houses = db.get(k);
    if (houses) {
      matchedMaps.push(houses);
      const hit = findHouseInMap(houses, housePart);
      if (hit) return markLocalHit(hit);
      if (!fallbackStreet) fallbackStreet = getStreetCenterFromMap(houses);
    }
  }

  // 1б. Точного дома нет — ближайший известный дом по числовому номеру на этой
  // же улице в этом же н.п., до обращения к онлайн-геокодерам
  if (housePart) {
    for (const houses of matchedMaps) {
      const near = findNearestHouseInMap(houses, housePart);
      if (near) return near;
    }
  }
  // 1в. v 1.53.106: улица-хамелеон. Точного дома нет, а приближения
  // (ближайший дом, центр улицы) здесь бывают в десятках километров
  // (Изумрудная 19 -> дом 18 в Мартьяново). Отдаём null, чтобы каскад
  // дошёл до онлайн-геокодеров.
  if (housePart && matchedMaps.some((h) => isMultiClusterStreet(h))) {
    return null;
  }

  // 2. Token-based street lookup ONLY if Step 1 didn't find the exact street key
  // (prevents "улица Революции" from falling into "Борцов Революции")
  if (!fallbackStreet) {
    const tokens = extractStreetTokens(streetPart).map((t) => t.replace(/ё/g, 'е'));
    if (tokens.length > 0) {
      const tokenMaps = [];
      for (const [k, houses] of db.entries()) {
        if (k.includes('|')) {
          if (!cityKey0 || !k.startsWith(`${cityKey0}|`)) continue;
        } else if (!isPermContext) {
          // голые ключи (пермская база) — только для пермского контекста
          continue;
        }
        const bareStreet = k.includes('|') ? k.split('|')[1] : k;
        const bareWords = bareStreet.split(/\s+/);
        if (tokens.every((t) => bareWords.some((w) => w === t))) {
          tokenMaps.push(houses);
        }
      }
      for (const houses of tokenMaps) {
        const hit = findHouseInMap(houses, housePart);
        if (hit) return markLocalHit(hit);
      }
      if (housePart) {
        for (const houses of tokenMaps) {
          const near = findNearestHouseInMap(houses, housePart);
          if (near) return near;
        }
      }
      if (tokenMaps.length && !fallbackStreet) fallbackStreet = getStreetCenterFromMap(tokenMaps[0]);
    }
  }

  if (fallbackStreet) return { streetFallback: fallbackStreet };
  return null;
}

function loadJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || '{}');
  } catch {
    return {};
  }
}

function saveJson(key, obj) {
  try {
    localStorage.setItem(key, JSON.stringify(obj));
  } catch {
    // Ignore storage quota errors
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function normalizeAddressForGrouping(rawAddress) {
  if (!rawAddress) return '';
  const out = rawAddress
    // Strip apartment number and any trailing comment digits after "Кв. 123"
    .replace(/,?\s*кв\.?\s*\d+.*$/i, '')
    .replace(/(^|[\s,])г\.\s*/gi, '$1')
    .replace(/(^|[\s,])ул\.\s*/gi, '$1улица ')
    .replace(/(^|[\s,])ш\.\s*/gi, '$1шоссе ')
    .replace(/(^|[\s,])пер\.\s*/gi, '$1переулок ')
    .replace(/(^|[\s,])пр-кт\.?\s*/gi, '$1проспект ')
    .replace(/(^|[\s,])б-р\.?\s*/gi, '$1бульвар ')
    .replace(/(^|[\s,])пр-д\.?\s*/gi, '$1проезд ')
    .replace(/(^|[\s,])дом\s+/gi, '$1')
    // Унифицируем порядок «Название улица» → «улица Название» — иначе один и тот же дом
    // с разными написаниями получает разные ключи группировки и разные точки на карте
    .replace(/(^|,)\s*([^,]+?)\s+(улица|шоссе|переулок|проспект|бульвар|проезд)\s*(?=[,]|$)/gi, '$1 $3 $2')
    // Fix split house numbers like "1 29к2" -> "129к2"
    .replace(/(^|[\s,])(\d)\s+(\d+[а-яa-z0-9/-]*)(?=[\s,]|$)/gi, '$1$2$3')
    .replace(/\s+/g, ' ')
    .replace(/,\s*,/g, ',')
    .trim();
  // Хвост из чистых чисел после дома — подъезд/этаж, на адрес дома не влияет: «37А, 2, 4» → «37А».
  // Если сегментов 3 и меньше, последнее число — сам дом, не трогаем
  const segs = out.split(',').map((s) => s.trim()).filter(Boolean);
  let keep = segs.length;
  while (keep > 3 && /^\d+$/.test(segs[keep - 1])) keep--;
  return segs.slice(0, keep).join(', ');
}

export function detectMainCity(stops) {
  const counts = new Map();
  for (const s of stops) {
    const norm = normalizeAddressForGrouping(s.rawAddress);
    const firstPart = cleanCityName(norm.split(',')[0]?.trim());
    if (firstPart && firstPart.length >= 3 && !/\d/.test(firstPart)) {
      counts.set(firstPart, (counts.get(firstPart) || 0) + 1);
    }
  }
  let bestCity = '';
  let bestCount = 0;
  for (const [city, count] of counts.entries()) {
    if (count > bestCount) {
      bestCity = city;
      bestCount = count;
    }
  }
  return bestCity;
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const externalSignal = options.signal;
  if (externalSignal?.aborted) {
    controller.abort();
  } else if (externalSignal) {
    externalSignal.addEventListener('abort', () => controller.abort(), { once: true });
  }
  const timer = setTimeout(() => controller.abort(new Error('Timeout')), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function extractStreetTokens(street) {
  const stopWords = new Set([
    'улица', 'ул', 'переулок', 'пер', 'проспект', 'пр', 'пр-кт', 'пр-д', 'бульвар', 'б-р', 'шоссе', 'проезд', 'имени', 'им'
  ]);
  const tokens = (street || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stopWords.has(w) && !/^\d+(-?[яй])?$/.test(w));

  return tokens.sort((a, b) => b.length - a.length);
}

export function matchesCityToken(text, cityToken) {
  if (!cityToken) return true;
  const lower = (text || '').toLowerCase().replace(/ё/g, 'е');
  const esc = cityToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(^|[^а-яёa-z])${esc}([^а-яёa-z]|$)`, 'i');
  return re.test(lower);
}

function matchesStreetText(haystack, streetTokens) {
  if (!streetTokens || streetTokens.length === 0) return true;
  const lower = (haystack || '').toLowerCase().replace(/ё/g, 'е');
  const primary = streetTokens[0].replace(/ё/g, 'е');
  if (!lower.includes(primary)) return false;
  // Prevent "улица Революции" from matching "улица Борцов Революции"
  if (primary === 'революции' && !streetTokens.includes('борцов') && lower.includes('борцов революции')) {
    return false;
  }
  return true;
}

async function getCityCenter(city, signal) {
  if (!city) return null;
  const cityCache = loadJson(CITY_CACHE_KEY);
  if (cityCache[city]) return cityCache[city];

  try {
    const url = `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?SingleLine=${encodeURIComponent(
      city
    )}&countryCode=RUS&f=json&maxLocations=1`;
    const res = await fetchWithTimeout(url, { signal }, 10000);
    if (res.ok) {
      const data = await res.json();
      const cand = data.candidates?.[0];
      if (cand?.location) {
        const info = { lat: cand.location.y, lng: cand.location.x };
        cityCache[city] = info;
        saveJson(CITY_CACHE_KEY, cityCache);
        return info;
      }
    }
  } catch {
    // fallback to Nominatim
  }

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=ru&q=${encodeURIComponent(
      city
    )}`;
    const res = await fetchWithTimeout(url, { signal, headers: { Accept: 'application/json' } }, 8000);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) {
        const info = { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) };
        cityCache[city] = info;
        saveJson(CITY_CACHE_KEY, cityCache);
        return info;
      }
    }
  } catch {
    // ignore
  }

  return null;
}

function normalizeHouse(h) {
  return (h || '')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/корп\.?|корпус/g, 'к')
    .replace(/стр\.?|строение/g, 'с');
}

function addressMatchesHouse(foundAddr, targetHouse) {
  if (!targetHouse || !foundAddr) return false;
  const normTarget = normalizeHouse(targetHouse);
  const tokens = foundAddr
    .toLowerCase()
    .split(/[,\s]+/)
    .map((t) => normalizeHouse(t))
    .filter(Boolean);
  return tokens.includes(normTarget);
}

async function fetchArcGis(query, cityCenter, streetTokens, targetHouse = '', targetCity = '', signal = null) {
  let url = `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?SingleLine=${encodeURIComponent(
    query
  )}&countryCode=RUS&f=json&maxLocations=12`;
  if (cityCenter) {
    url += `&location=${cityCenter.lng.toFixed(4)},${cityCenter.lat.toFixed(4)}`;
  }

  const res = await fetchWithTimeout(url, { signal }, 10000);
  if (!res.ok) throw new Error(`ArcGIS HTTP ${res.status}`);
  const data = await res.json();
  const cityToken = cleanCityName(targetCity);

  const candidates = (data.candidates || []).filter((cand) => {
    if (!cand?.location) return false;
    const lat = cand.location.y;
    const lng = cand.location.x;
    if (cityCenter && haversineKm(cityCenter.lat, cityCenter.lng, lat, lng) > 45) return false;
    const addr = cand.address || '';
    if (!matchesStreetText(addr, streetTokens)) return false;
    // «Уфимский район» не должен проходить проверку города «Уфа» — только слово целиком
    if (cityToken && !matchesCityToken(addr, cityToken)) return false;
    return true;
  });

  if (candidates.length === 0) return null;

  // Prefer candidates inside the drawn delivery zone polygon
  const inZone = candidates.filter((c) => isPointInDeliveryZone(c.location.y, c.location.x));
  const pool = inZone.length > 0 ? inZone : candidates;

  const exactCand =
    (targetHouse && pool.find((c) => addressMatchesHouse(c.address, targetHouse))) || pool[0];
  const isExact = exactCand.score >= 90 && /\d/.test(exactCand.address || '');
  return { lat: exactCand.location.y, lng: exactCand.location.x, isExact };
}

async function fetchNominatim(query, cityCenter, streetTokens, cityToken = '', signal = null) {
  let url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=ru&addressdetails=1&q=${encodeURIComponent(
    query
  )}`;
  if (cityCenter) {
    const padLon = 0.45;
    const padLat = 0.30;
    const viewbox = `${(cityCenter.lng - padLon).toFixed(4)},${(cityCenter.lat + padLat).toFixed(4)},${(
      cityCenter.lng + padLon
    ).toFixed(4)},${(cityCenter.lat - padLat).toFixed(4)}`;
    url += `&viewbox=${viewbox}&bounded=1`;
  }

  const res = await fetchWithTimeout(url, { signal, headers: { Accept: 'application/json' } }, 8000);
  if (!res.ok) throw new Error(`Nominatim HTTP ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data) || data.length === 0) return null;

  for (const item of data) {
    const lat = parseFloat(item.lat);
    const lng = parseFloat(item.lon);
    if (cityCenter && haversineKm(cityCenter.lat, cityCenter.lng, lat, lng) > 45) continue;
    const road = `${item.address?.road || ''} ${item.display_name || ''}`;
    if (!matchesStreetText(road, streetTokens)) continue;
    // Село в «Уфимском районе» не выдаётся за город: проверяем административные поля
    if (cityToken) {
      const admin = ['city', 'town', 'village', 'municipality', 'county', 'state_district']
        .map((k) => item.address?.[k] || '')
        .join(', ');
      if (!matchesCityToken(admin, cityToken)) continue;
    }
    return { lat, lng, isExact: Boolean(item.address?.house_number) };
  }
  return null;
}

// Пригороды и районы Перми: одноимённая улица в городе уводит точку с другого
// берега Камы — для адресов с явным н.п. проверяем дистанцию
const SUBURB_TOKENS = ['кондратово', 'фролы', 'левшино', 'закамск', 'гайва'];
const SUBURB_RADIUS_KM = 3.5;

function findSuburbToken(text) {
  if (!text) return '';
  const lower = text.toLowerCase().replace(/ё/g, 'е');
  for (const t of SUBURB_TOKENS) {
    const esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(^|[^а-яёa-z])${esc}([^а-яёa-z]|$)`, 'i');
    if (re.test(lower)) return t;
  }
  return '';
}

async function getSuburbCenter(token) {
  // 1) Офлайн: центроид домов из локальной базы (ключи «пригород|улица»)
  try {
    const db = await getLocalDb();
    if (db) {
      let sx = 0;
      let sy = 0;
      let n = 0;
      for (const [k, houses] of db.entries()) {
        if (!k.startsWith(`${token}|`)) continue;
        for (const pt of Object.values(houses)) {
          sx += pt[1];
          sy += pt[0];
          n++;
        }
      }
      if (n > 0) return { lat: sy / n, lng: sx / n };
    }
  } catch {
    // фолбэк ниже
  }
  // 2) Онлайн (с кэшем в CITY_CACHE_KEY): сёла вроде Лёвшино
  return await getCityCenter(token);
}

export async function geocodeStops(stops, { onProgress, onStopGeocoded, signal }) {
  const cache = loadJson(CACHE_KEY);
  const manualCache = loadJson(MANUAL_CACHE_KEY);
  const pending = [];

  for (const stop of stops) {
    if (stop.lat != null && stop.lng != null) continue;
    const manual = manualCache[stop.normAddress];
    if (manual && manual.lat != null && manual.lng != null) {
      stop.lat = manual.lat;
      stop.lng = manual.lng;
      stop.geocodeStatus = 'manual';
      stop.geoSrc = 'manual';
      if (onStopGeocoded) onStopGeocoded(stop);
      continue;
    }
    const cached = cache[stop.normAddress];
    if (cached && cached.lat != null && cached.lng != null) {
      // v 1.51.95: приближённые записи (центр улицы / центр н.п. без точного
      // дома) перепроверяем по локальной базе, чтобы новые дома и корпуса
      // притягивались к ближайшему дому, а не брали устаревший центр улицы
      if (cached.approx) {
        try {
          const rehit = await lookupLocalDb(stop.rawAddress, detectMainCity(stops));
          if (rehit && rehit.lat != null && (rehit.lat !== cached.lat || rehit.lng !== cached.lng)) {
            stop.lat = rehit.lat;
            stop.lng = rehit.lng;
            stop.geocodeStatus = rehit.isExact ? 'exact' : 'approx';
            stop.approx = rehit.approx || null;
            stop.approxHouse = rehit.approxHouse || null;
            stop.geoSrc = rehit.geoFrom || 'local_db';
            cache[stop.normAddress] = {
              lat: rehit.lat,
              lng: rehit.lng,
              approx: !rehit.isExact,
              approxType: rehit.approx || null,
              approxHouse: rehit.approxHouse || null
            };
            saveJson(CACHE_KEY, cache);
            if (onStopGeocoded) onStopGeocoded(stop);
            continue;
          }
          // v 1.53.106: локальная база не подтверждает приближённую запись —
          // точка может быть улицей-хамелеоном (Изумрудная 19 -> дом 18 в
          // Мартьяново). Выбрасываем запись из кэша и перегеокодируем точку.
          if (!rehit || rehit.lat == null) {
            delete cache[stop.normAddress];
            saveJson(CACHE_KEY, cache);
            pending.push(stop);
            continue;
          }
        } catch {
          // не удалось перепроверить — кэш остаётся как есть
        }
      }
      stop.lat = cached.lat;
      stop.lng = cached.lng;
      stop.geocodeStatus = cached.approx ? 'approx' : 'cached';
      stop.geoSrc = 'cache';
      if (cached.approxType) {
        stop.approx = cached.approxType;
        stop.approxHouse = cached.approxHouse || null;
      }
      if (onStopGeocoded) onStopGeocoded(stop);
    } else {
      pending.push(stop);
    }
  }

  const total = pending.length;
  if (total === 0) {
    if (onProgress) onProgress(1, 1, 'Все адреса найдены в кэше');
    return;
  }

  const mainCity = detectMainCity(stops);
  if (onProgress && mainCity) {
    const prettyCity = mainCity.charAt(0).toUpperCase() + mainCity.slice(1);
    onProgress(0, total, `Определение центра города: ${prettyCity}...`);
  }
  const cityCenter = await getCityCenter(mainCity, signal);

  for (let i = 0; i < total; i++) {
    if (signal?.aborted) break;
    const stop = pending[i];
    if (onProgress) {
      onProgress(i, total, `Поиск координат: ${i + 1} из ${total} (${stop.normAddress})`);
    }

    const clean = normalizeAddressForGrouping(stop.rawAddress);
    const parts = clean.split(',').map((p) => p.trim()).filter(Boolean);
    const city = cleanCityName(parts[0] || mainCity || '');
    const streetPart = parts[1] || '';
    const housePart = parts[2] || '';
    const streetTokens = extractStreetTokens(streetPart);

    const houseQuery = housePart ? `${city}, ${streetPart}, ${housePart}` : clean;
    const streetQuery = streetPart ? `${city}, ${streetPart}` : clean;
    let coords = null;
    let localStreetFallback = null;
    let usedLocalDirect = false;

    // 0. Офлайн-база: для Перми — приоритет (основная база); для остальных городов — только
    // фолбэк: в городских файлах есть смещённые дома (Энтузиастов 7, Аксакова 2, Ленина 75)
    const mainCityNorm = cleanCityName(mainCity);
    const permCityMode = !mainCityNorm || mainCityNorm === 'пермь';
    const localHit = await lookupLocalDb(stop.rawAddress, mainCity);
    if (localHit?.lat != null) {
      if (permCityMode) {
        coords = localHit;
        usedLocalDirect = true;
      } else {
        localStreetFallback = localHit;
      }
    } else if (localHit?.streetFallback) {
      localStreetFallback = localHit.streetFallback;
    }

    // 1а. v 1.53.104: Шаг 3 — DaData suggest/address до ArcGIS/Nominatim;
    // при qc 0–3 возвращает хит и общий кэш закэширует его, при 4/5 и ошибках — null
    if (!coords) {
      const dd = await fetchDadata(houseQuery, signal);
      if (dd) coords = dd;
      if (!dd && streetQuery !== houseQuery) {
        const ddStreet = await fetchDadata(streetQuery, signal);
        if (ddStreet) coords = ddStreet;
      }
    }
    // 1б. v 1.53.105: хвостовая попытка DaData — только если houseQuery и
    // streetQuery не нашлись и parts[0] не совпадает с городом маршрута
    if (!coords && mainCityNorm && city !== mainCityNorm && parts.length > 1) {
      const tailQuery = buildTailQuery(parts, mainCityNorm);
      if (tailQuery && tailQuery !== houseQuery && tailQuery !== streetQuery) {
        const ddTail = await fetchDadata(tailQuery, signal);
        if (ddTail) coords = ddTail;
      }
    }

    // 1. Online Primary: ArcGIS World Geocoder (only if not found in local DB)
    const stopCity = cleanCityName(parts[0] || mainCity);
    if (!coords) {
      try {
        coords = await fetchArcGis(houseQuery, cityCenter, streetTokens, housePart, stopCity, signal);
        if (coords) coords.geoFrom = 'arcgis';
        if (!coords && streetQuery !== houseQuery) {
          coords = await fetchArcGis(streetQuery, cityCenter, streetTokens, '', stopCity, signal);
          if (coords) { coords.isExact = false; coords.geoFrom = 'arcgis'; }
        }
      } catch {
        // fallback to Nominatim below
      }
    }

    // 2. Fallback: Nominatim or local street center
    if (!coords && !signal?.aborted) {
      try {
        coords = await fetchNominatim(houseQuery, cityCenter, streetTokens, stopCity, signal);
        if (coords) coords.geoFrom = 'nominatim';
        if (!coords && streetQuery !== houseQuery) {
          await sleep(1200);
          coords = await fetchNominatim(streetQuery, cityCenter, streetTokens, stopCity, signal);
          if (coords) { coords.isExact = false; coords.geoFrom = 'nominatim'; }
        }
      } catch {
        // fallback to local street center below
      }
      if (!coords && localStreetFallback) {
        coords = localStreetFallback;
      }
      if (!signal?.aborted && i < total - 1 && !usedLocalDirect) await sleep(1200);
    } else if (!coords && localStreetFallback) {
      coords = localStreetFallback;
    } else if (!signal?.aborted && i < total - 1 && !usedLocalDirect) {
      await sleep(150);
    }

    // 3. Защита от перескока в другой н.п.: онлайн-геокодер вернул приближение
    // (центр улицы) дальше 3,5 км от указанного пригорода — отбрасываем и ставим
    // центр его улицы из локальной базы или сам н.п. с предупреждением
    if (coords && !coords.isExact && (coords.geoFrom === 'arcgis' || coords.geoFrom === 'nominatim')) {
      const suburbToken = findSuburbToken(clean);
      if (suburbToken) {
        const suburbCenter = await getSuburbCenter(suburbToken);
        if (suburbCenter && haversineKm(suburbCenter.lat, suburbCenter.lng, coords.lat, coords.lng) > SUBURB_RADIUS_KM) {
          coords = localStreetFallback || {
            lat: suburbCenter.lat,
            lng: suburbCenter.lng,
            isExact: false,
            approx: 'settlement_center',
            geoFrom: 'settlement_center'
          };
        }
      }
    }

    if (coords) {
      stop.lat = coords.lat;
      stop.lng = coords.lng;
      stop.geocodeStatus = coords.isExact ? 'exact' : 'approx';
      stop.approx = coords.approx || null;
      stop.approxHouse = coords.approxHouse || null;
      stop.geoSrc = coords.geoFrom || (usedLocalDirect || coords === localStreetFallback ? 'local_db' : 'unknown');
      cache[stop.normAddress] = {
        lat: coords.lat,
        lng: coords.lng,
        approx: !coords.isExact,
        approxType: coords.approx || null,
        approxHouse: coords.approxHouse || null
      };
      saveJson(CACHE_KEY, cache);
    } else {
      stop.geocodeStatus = 'failed';
      stop.geoSrc = 'failed';
    }

    if (onStopGeocoded) onStopGeocoded(stop);
  }

  if (onProgress) {
    onProgress(total, total, 'Геокодирование завершено');
  }
}

export function setManualCoords(normAddress, lat, lng) {
  const manualCache = loadJson(MANUAL_CACHE_KEY);
  manualCache[normAddress] = { lat, lng };
  saveJson(MANUAL_CACHE_KEY, manualCache);
  const cache = loadJson(CACHE_KEY);
  cache[normAddress] = { lat, lng, approx: false };
  saveJson(CACHE_KEY, cache);
}

export async function geocodeSingleAddress(rawAddress, hintCity = '') {
  const clean = normalizeAddressForGrouping(rawAddress);
  if (!clean) return null;

  const parts = clean.split(',').map((p) => p.trim()).filter(Boolean);
  const firstCity = cleanCityName(parts[0] || '');
  const knownCity = firstCity === 'пермь' || Boolean(EXTRA_CITY_FILES[firstCity]);

  let localHit = null;
  if (knownCity) {
    localHit = await lookupLocalDb(rawAddress, firstCity);
    // Пермь: офлайн-база — основная и надёжная
    if (firstCity === 'пермь' && localHit?.lat != null) return localHit;
  }

  let city, streetPart, housePart;
  if (knownCity) {
    city = firstCity;
    streetPart = parts[1] || '';
    housePart = parts[2] || '';
  } else {
    // Запрос без города («Заводская, 15/3») привязывается к городу текущего маршрута
    city = cleanCityName(hintCity || '');
    streetPart = parts[0] || '';
    housePart = parts[1] || '';
  }
  const streetTokens = extractStreetTokens(streetPart);
  const cityCenter = city ? await getCityCenter(city) : null;
  const houseQuery = housePart ? `${city}, ${streetPart}, ${housePart}` : clean;

  // v 1.53.104: Шаг 3 — DaData до ArcGIS/Nominatim
  const ddSingle = await fetchDadata(houseQuery);
  if (ddSingle) return ddSingle;

  try {
    const coords = await fetchArcGis(houseQuery, cityCenter, streetTokens, housePart, city);
    if (coords) return coords;
  } catch {
    // fallback to Nominatim
  }

  try {
    const nom = await fetchNominatim(houseQuery, cityCenter, streetTokens, city);
    if (nom) return nom;
  } catch {
    // фолбэк ниже
  }

  // Прочие города: локальная база — только после онлайн-геокодера
  if (localHit?.lat != null) return localHit;
  return null;
}
