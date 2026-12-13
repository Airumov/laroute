import { normalizeAddressForGrouping } from './geocoder.js';

// v1.042: максимальный контраст соседних широких интервалов
// (синий -> красный -> изумрудный -> янтарный -> малиновый -> фиолетовый -> бирюзовый -> терракотовый)
const INTERVAL_PALETTE = [
  '#0891b2', // насыщенный бирюзово-голубой (9-14) — не сливается с синими часовыми окнами
  '#ef4444', // насыщенный кораллово-красный (9-15)
  '#10b981', // изумрудно-зелёный (9-21)
  '#f59e0b', // янтарно-оранжевый (13-18)
  '#db2777', // насыщенный малиновый (15-21)
  '#7c3aed', // глубокий фиолетовый (17-21)
  '#0891b2', // насыщенный бирюзовый/циан
  '#ea580c'  // тёплый терракотовый
];

// ---------- v1.020: детектор заказов, оформленных на адрес ПВЗ ----------
// Сверка заказа со списком ПВЗ города: сначала по нормализованной паре
// «улица + дом», затем страховочная проверка по координатам (радиус ~35 м).

function pvzNormalizeStreetKey(s) {
  return (s || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(
      /(^|[\s,])(улица|ул\.?|переулок|пер\.?|проспект|пр-кт\.?|просп\.?|пр\.?|бульвар|б-р\.?|шоссе|ш\.?|проезд)(?=[\s,]|$)/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function pvzNormalizeHouseKey(h) {
  return (h || '')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/корп\.?|корпус/g, 'к')
    .replace(/стр\.?|строение/g, 'с');
}

// Квартира в исходном адресе клиента = жилец дома: даже при совпадении улицы
// и дома с адресом ПВЗ это не ошибочный заказ на самовывоз (правило v1.021).
// «офис/вход» без квартиры, наоборот, согласуется с ПВЗ — не исключаем.
function pvzAddressHasApartment(rawAddress) {
  return /(?:кв\s*\.?\s*\d|квартира(?![а-яa-zё]))/i.test(rawAddress || '');
}

export function matchPvzPoint(rawAddress, lat, lng, pvzPoints) {
  if (!Array.isArray(pvzPoints) || pvzPoints.length === 0) return null;
  // Правило квартиры: есть квартира в адресе — доставка в жильё дома, не ПВЗ.
  if (pvzAddressHasApartment(rawAddress)) return null;
  const clean = normalizeAddressForGrouping(rawAddress);
  const segs = clean
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  const hIdx = segs.findIndex((x) => /\d/.test(x));
  if (hIdx !== -1) {
    let house = segs[hIdx];
    let street = '';
    // «улица ленина 86» — дом прилип к улицному сегменту без запятой
    const glued = house.match(/^(.*?\S)\s+(\d+[а-яa-z0-9/-]*)$/i);
    if (glued && /[а-яa-z]/i.test(glued[1])) {
      street = glued[1];
      house = glued[2];
    } else if (hIdx > 0) {
      street = segs[hIdx - 1];
    }
    const streetNorm = pvzNormalizeStreetKey(street);
    const houseNorm = pvzNormalizeHouseKey(house);
    if (streetNorm && houseNorm) {
      for (const p of pvzPoints) {
        if (p.streetNorm === streetNorm && p.houseNorm === houseNorm) return p;
      }
    }
  }
  // Страховка: если координаты заказа уже известны — близость к ПВЗ
  if (lat != null && lng != null) {
    for (const p of pvzPoints) {
      if (haversineKm(lat, lng, p.lat, p.lon) <= 0.035) return p;
    }
  }
  return null;
}

export function haversineKm(lat1, lon1, lat2, lon2) {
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

// Реальный дорожный фактор: отношение дорожного пути к прямой.
// Короткие перегоны — много поворотов, дворов и заездов во двор, длинные —
// маршрут почти прямой. Раньше был фиксированный ×1.35 для всех дистанций.
export function roadFactorKm(legKm) {
  const k = Number.isFinite(legKm) ? Math.max(0, legKm) : 0;
  const anchors = [
    [0, 1.55],
    [1, 1.4],
    [2.5, 1.3],
    [5, 1.22],
    [10, 1.15]
  ];
  const last = anchors[anchors.length - 1];
  if (k >= last[0]) return last[1];
  for (let i = 1; i < anchors.length; i++) {
    const [x1, y1] = anchors[i - 1];
    const [x2, y2] = anchors[i];
    if (k <= x2) {
      return y1 + ((y2 - y1) * (k - x1)) / (x2 - x1);
    }
  }
  return 1.35;
}

export function parseIntervalMinutes(intervalStr) {
  const match = (intervalStr || '').match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
  if (!match) return { start: 9 * 60, end: 21 * 60, duration: 12 * 60 };
  const start = parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
  const end = parseInt(match[3], 10) * 60 + parseInt(match[4], 10);
  return { start, end, duration: Math.max(30, end - start) };
}

const HOUR_WINDOW_MAX = 2 * 60; // часовые окна: длительность не более 2 часов

const HOUR_PALETTE = ['#2563eb', '#9333ea', '#e11d48', '#0d9488', '#d97706', '#4f46e5', '#059669'];

export function buildIntervalColorMap(orders) {
  let hourIdx = 0;
  const unique = [...new Set(orders.map((o) => o.interval || 'Не указан'))];
  unique.sort((a, b) => {
    const pa = parseIntervalMinutes(a);
    const pb = parseIntervalMinutes(b);
    return pa.start - pb.start || pa.end - pb.end;
  });

  const map = {};
  let broadIdx = 0;
  unique.forEach((interval) => {
    const info = parseIntervalMinutes(interval);
    if (info.duration <= HOUR_WINDOW_MAX) {
      // v1.044: часовые окна — единый кобальтово-синий, чтобы срочные окна сразу выделялись
      map[interval] = HOUR_PALETTE[hourIdx++ % HOUR_PALETTE.length];
    } else {
      // широкие интервалы — палитра широких волн (первый цвет — циан для утренней волны)
      map[interval] = INTERVAL_PALETTE[broadIdx % INTERVAL_PALETTE.length];
      broadIdx += 1;
    }
  });
  return map;
}

function extractApartmentKey(rawAddress) {
  const m = (rawAddress || '').match(/(?:кв\.?|квартира|оф\.?|офис)\s*([0-9а-яa-z/-]+)/i);
  if (!m) return '';
  const val = m[1].toLowerCase().trim();
  return val === 'дом' ? '' : val;
}

export function groupOrdersIntoStops(orders) {
  const byAddr = new Map();

  for (const order of orders) {
    const normAddress = normalizeAddressForGrouping(order.address);
    const aptKey = extractApartmentKey(order.address);
    const baseKey = normAddress
      .toLowerCase()
      .replace(/(^|[\s,])г\.?\s+/g, '$1')
      .replace(/(^|,)\s*([^,]+?)\s+(улица|шоссе|переулок|проспект|бульвар)\s*(?=,|$)/g, '$1 $3 $2')
      .replace(/\s+/g, ' ')
      .trim();
    const key = aptKey ? `${baseKey}|apt:${aptKey}` : baseKey;
    if (!byAddr.has(key)) {
      byAddr.set(key, {
        id: `stop_${byAddr.size + 1}`,
        normAddress: aptKey ? `${normAddress}, кв. ${aptKey}` : normAddress || order.address,
        rawAddress: order.address,
        lat: order.lat ?? null,
        lng: order.lng ?? null,
        geocodeStatus: order.lat != null ? 'preset' : 'pending',
        orders: []
      });
    }
    const stop = byAddr.get(key);
    stop.orders.push(order);
  }

  const stops = [...byAddr.values()];
  for (const stop of stops) {
    recomputeStopMetrics(stop);
  }
  return stops;
}

export function recomputeStopMetrics(stop) {
  const intervals = [...new Set(stop.orders.map((o) => o.interval))];
  intervals.sort((a, b) => {
    const pa = parseIntervalMinutes(a);
    const pb = parseIntervalMinutes(b);
    // Earliest deadline (end) MUST come first on mixed-interval stops so morning deadlines aren't missed
    return pa.end - pb.end || pa.start - pb.start || pa.duration - pb.duration;
  });

  stop.intervals = intervals;
  stop.primaryInterval = intervals[0] || 'Не указан';
  stop.hasMixedIntervals = intervals.length > 1;
  stop.totalPrice = stop.orders.reduce((s, o) => s + (o.totalPrice || 0), 0);
  stop.totalQty = stop.orders.reduce((s, o) => s + (o.totalQty || 0), 0);
  stop.totalPacks = stop.orders.reduce((s, o) => s + Math.max(1, o.packs?.length || 1), 0);
  stop.maxDays = Math.max(...stop.orders.map((o) => o.daysOnWarehouse || 0));
  stop.maxAttempts = Math.max(...stop.orders.map((o) => o.deliveryAttempts || 0));
  stop.minOrderNum = Math.min(...stop.orders.map((o) => o.num || 9999));

  const timeInfo = parseIntervalMinutes(stop.primaryInterval);
  let score = 0;
  const reasons = [];

  // На порядок объезда влияют только короткие (часовые) окна.
  // Остальное — информационные метки для вкладки «Маршрут», планирование не меняют.
  if (timeInfo.duration <= 4 * 60) {
    score += 20;
    reasons.push(`Короткое окно (${Math.round(timeInfo.duration / 60)} ч)`);
  } else if (timeInfo.duration <= 6 * 60) {
    score += 12;
  }
  if (stop.maxAttempts > 0) {
    reasons.push(`Повторная доставка (${stop.maxAttempts})`);
  }
  if (stop.totalPrice >= 15000) {
    reasons.push('Высокая стоимость');
  }

  stop.priorityScore = score;
  stop.priorityReasons = reasons;
  stop.isHighPriority = score >= 20;
}

function median(arr) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function formatMinutesAsTime(totalMin) {
  if (totalMin == null || !Number.isFinite(totalMin)) return '';
  const clamped = Math.max(0, Math.round(totalMin));
  const h = Math.floor(clamped / 60) % 24;
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function analyzeOutliersAndRoute(
  stops,
  outlierThresholdKm = 7.0,
  warehouse = null,
  returnToWarehouse = false,
  serviceMinPerOrder = 10,
  shiftStartMin = 9 * 60,
  liveState = null,
  citySpeedKmh = 25,
  cancelledOrderIds = null
) {
  const geocoded = stops.filter((s) => s.lat != null && s.lng != null);
  if (geocoded.length === 0) {
    stops.forEach((s, idx) => {
      s.distFromCenterKm = null;
      s.distFromWarehouseKm = null;
      s.nearestNeighborKm = null;
      s.isOutlier = false;
      s.recommendedIndex = idx + 1;
      s.etaMinutes = null;
      s.etaStatus = 'ok';
      s.latenessMin = 0;
    });
    return {
      center: null,
      totalRouteKm: 0,
      firstStopKm: 0,
      returnKm: 0,
      outliersCount: 0,
      geocodedCount: 0,
      lateStopsCount: 0,
      minSlackMin: null,
      currentIntervalInfo: null,
      intervalForecast: [],
      estimatedFinishMinutes: shiftStartMin,
      warehouseReturnTimeMin: shiftStartMin,
      logisticsTips: []
    };
  }

  const centerLat = median(geocoded.map((s) => s.lat));
  const centerLng = median(geocoded.map((s) => s.lng));

  for (const s of stops) {
    if (s.lat == null || s.lng == null) {
      s.distFromCenterKm = null;
      s.distFromWarehouseKm = null;
      s.nearestNeighborKm = null;
      s.isOutlier = false;
      continue;
    }
    s.distFromCenterKm = haversineKm(centerLat, centerLng, s.lat, s.lng);
    s.distFromWarehouseKm =
      warehouse?.lat != null ? haversineKm(warehouse.lat, warehouse.lng, s.lat, s.lng) : null;

    let minNeighbor = Infinity;
    for (const other of geocoded) {
      if (other.id === s.id) continue;
      const d = haversineKm(s.lat, s.lng, other.lat, other.lng);
      if (d < minNeighbor) minNeighbor = d;
    }
    s.nearestNeighborKm = minNeighbor === Infinity ? 0 : minNeighbor;
    s.isOutlier =
      s.distFromCenterKm > outlierThresholdKm ||
      (geocoded.length >= 4 && s.nearestNeighborKm > Math.max(2.2, outlierThresholdKm * 0.75));
  }

  const wh = warehouse?.lat != null && warehouse?.lng != null ? warehouse : null;
  const isLive = Boolean(liveState?.anchorStop?.lat != null && liveState?.doneStopIds);
  const startAnchor = isLive ? liveState.anchorStop : wh;
  const activeStops = isLive ? stops.filter((s) => !liveState.doneStopIds.has(s.id)) : stops;

  if (isLive) {
    for (const s of stops) {
      if (liveState.doneStopIds.has(s.id)) {
        s.recommendedIndex = null;
        s.etaMinutes = null;
        s.etaStatus = 'done';
        s.latenessMin = 0;
      }
    }
  }

  // Time-window aware route recommendation starting from startAnchor (warehouse or last delivered stop) and ending toward warehouse
  const startClockMin = isLive ? liveState.startTimeMin : shiftStartMin;
  const ordered = computeRecommendedOrder(activeStops, startAnchor, wh, startClockMin, serviceMinPerOrder, citySpeedKmh);
  let totalRouteKm = 0;
  let firstStopKm = 0;
  let returnKm = 0;
  let prev = startAnchor;
  let lastGeo = null;

  // ETA & fitting-time simulation (learned or default 25 km/h city average + serviceMinPerOrder per order, max 20m/stop)
  // Скорость может быть числом или функцией от длины перегона (км) — так «мозг»
  // калибровки задаёт разную скорость для коротких и длинных переездов
  const speedFor = (km) => {
    if (typeof citySpeedKmh === 'function') {
      const v = citySpeedKmh(km);
      return Number.isFinite(v) && v >= 12 ? v : 25;
    }
    return Number.isFinite(citySpeedKmh) && citySpeedKmh >= 12 ? citySpeedKmh : 25;
  };
  let currentTime = isLive ? liveState.startTimeMin : shiftStartMin;
  let lateStopsCount = 0;
  let minSlackMin = Infinity;

  ordered.forEach((stop, idx) => {
    stop.recommendedIndex = idx + 1;
    if (stop.lat != null && stop.lng != null) {
      let leg = 0;
      if (prev && prev.lat != null && prev.lng != null) {
        leg = haversineKm(prev.lat, prev.lng, stop.lat, stop.lng);
        if (!lastGeo && startAnchor) {
          firstStopKm = leg;
        }
        totalRouteKm += leg;
      }
      // Дорожная дистанция — адаптивный фактор вместо фиксированного ×1.35:
      // короткие перегоны извилистее, длинные — почти прямые
      const travelMin = (leg * roadFactorKm(leg) / speedFor(leg)) * 60;
      const arrival = currentTime + travelMin;
      const win = parseIntervalMinutes(stop.primaryInterval);
      const serviceStart = Math.max(arrival, win.start);
      // Cap total fitting/delivery time per stop at 20 minutes (or 2x base time) even for 3-10 orders
      const maxStopServiceMin = Math.max(20, serviceMinPerOrder);
      const serviceDur = Math.min(maxStopServiceMin, Math.max(1, stop.orders.length) * serviceMinPerOrder);

      stop.etaMinutes = Math.round(serviceStart);
      stop.departureMinutes = Math.round(serviceStart + serviceDur);
      stop.latenessMin = Math.round(serviceStart - win.end);

      const slack = Math.round(win.end - (serviceStart + serviceDur));
      if (slack < minSlackMin) minSlackMin = slack;

      if (stop.latenessMin > 0) {
        stop.etaStatus = 'late';
        lateStopsCount++;
      } else if (win.end - serviceStart <= 30) {
        stop.etaStatus = 'tight';
      } else {
        stop.etaStatus = 'ok';
      }

      currentTime = serviceStart + serviceDur;
      prev = stop;
      lastGeo = stop;
    } else {
      stop.etaMinutes = null;
      stop.etaStatus = 'ok';
      stop.latenessMin = 0;
    }
  });

  let warehouseReturnTimeMin = Math.round(currentTime);
  if (lastGeo && warehouse?.lat != null) {
    returnKm = haversineKm(lastGeo.lat, lastGeo.lng, warehouse.lat, warehouse.lng);
    const returnTravelMin = (returnKm * roadFactorKm(returnKm) / speedFor(returnKm)) * 60;
    warehouseReturnTimeMin = Math.round(currentTime + returnTravelMin);
    if (returnToWarehouse) {
      totalRouteKm += returnKm;
      currentTime += returnTravelMin;
    }
  } else if (isLive && ordered.filter((s) => s.lat != null).length === 0 && startAnchor && warehouse?.lat != null) {
    returnKm = haversineKm(startAnchor.lat, startAnchor.lng, warehouse.lat, warehouse.lng);
    warehouseReturnTimeMin = Math.round(currentTime + (returnKm * roadFactorKm(returnKm) / speedFor(returnKm)) * 60);
  }

  const estimatedFinishMinutes = Math.round(currentTime);

  // Compute slack specifically for the current (earliest active) delivery interval
  let currentIntervalInfo = null;
  let intervalForecast = [];
  const remainingGeo = ordered.filter((s) => s.lat != null && s.lng != null);
  if (remainingGeo.length > 0) {
    // Короткие интервалы приоритетнее широких: 9–21 не должен перебивать 9–14.
    // Группируем оставшиеся точки по интервалам и выбираем ближайший по дедлайну,
    // при равном дедлайне — более короткий интервал, затем более ранний по началу.
    const intervalGroups = new Map();
    for (const s of remainingGeo) {
      const iv = s.primaryInterval;
      if (!intervalGroups.has(iv)) {
        const w = parseIntervalMinutes(iv);
        intervalGroups.set(iv, {
          interval: iv,
          stops: [],
          widthMin: w.end - w.start,
          deadlineMin: w.end,
          startMin: w.start
        });
      }
      intervalGroups.get(iv).stops.push(s);
    }
    const chosen = [...intervalGroups.values()].sort(
      (a, b) => a.deadlineMin - b.deadlineMin || a.widthMin - b.widthMin || a.startMin - b.startMin
    )[0];
    const intervalStops = chosen.stops;
    const lastStopInInterval = intervalStops[intervalStops.length - 1];
    const win = parseIntervalMinutes(chosen.interval);
    const finishMin = lastStopInInterval.departureMinutes ?? lastStopInInterval.etaMinutes;
    currentIntervalInfo = {
      interval: chosen.interval,
      remainingCount: intervalStops.length,
      finishMinutes: finishMin,
      deadlineMinutes: win.end,
      slackMin: Math.round(win.end - finishMin)
    };

    // Прогноз по всем интервалам смены: по каждому окну — ближайший финиш в этом
    // интервале и запас до его дедлайна. Первая запись совпадает с currentIntervalInfo
    // (та же сортировка: дедлайн → короче → раньше старт)
    const forecastGroups = new Map();
    for (const s of remainingGeo) {
      const iv = s.primaryInterval;
      if (!forecastGroups.has(iv)) {
        const w = parseIntervalMinutes(iv);
        forecastGroups.set(iv, {
          interval: iv,
          stops: [],
          widthMin: w.end - w.start,
          startMin: w.start,
          deadlineMin: w.end
        });
      }
      forecastGroups.get(iv).stops.push(s);
    }
    intervalForecast = [...forecastGroups.values()]
      .map((g) => {
        const finishMin2 = Math.max(
          ...g.stops.map((s) => s.departureMinutes ?? s.etaMinutes ?? 0)
        );
        return {
          interval: g.interval,
          widthMin: g.widthMin,
          startMin: g.startMin,
          deadlineMinutes: g.deadlineMin,
          remainingCount: g.stops.length,
          finishMinutes: Math.round(finishMin2),
          slackMin: Math.round(g.deadlineMin - finishMin2)
        };
      })
      .sort(
        (a, b) =>
          a.deadlineMinutes - b.deadlineMinutes ||
          a.widthMin - b.widthMin ||
          a.startMin - b.startMin
      );
  }

  const logisticsTips = buildLogisticsTips(
    ordered,
    warehouse,
    firstStopKm,
    returnKm,
    centerLat,
    centerLng,
    lateStopsCount,
    estimatedFinishMinutes,
    serviceMinPerOrder,
    stops,
    cancelledOrderIds
  );

  return {
    center: { lat: centerLat, lng: centerLng },
    totalRouteKm,
    firstStopKm,
    returnKm,
    outliersCount: stops.filter((s) => s.isOutlier).length,
    geocodedCount: geocoded.length,
    lateStopsCount,
    minSlackMin: minSlackMin === Infinity ? null : minSlackMin,
    currentIntervalInfo,
    intervalForecast,
    estimatedFinishMinutes,
    warehouseReturnTimeMin,
    logisticsTips
  };
}

function buildLogisticsTips(
  ordered,
  warehouse,
  firstStopKm,
  returnKm,
  centerLat,
  centerLng,
  lateStopsCount,
  estimatedFinishMinutes,
  serviceMinPerOrder,
  stops = null,
  cancelledOrderIds = null
) {
  const tips = [];
  // Весь лист (без отменённых заказов) — для статистик вне геометрии маршрута
  const activeOrdersOf = (s) =>
    cancelledOrderIds ? s.orders.filter((o) => !cancelledOrderIds.has(o.orderId)) : s.orders;
  const geoOrdered = ordered.filter((s) => s.lat != null && s.lng != null);
  if (geoOrdered.length === 0) return tips;

  if (lateStopsCount > 0) {
    tips.push(
      `⏱ Риск опоздания (${serviceMinPerOrder} мин/заказ): ${lateStopsCount} точ. могут не успеть в свой интервал! Ориентировочный финиш ~${formatMinutesAsTime(
        estimatedFinishMinutes
      )}.`
    );
  } else {
    tips.push(
      `✓ По таймингу (${serviceMinPerOrder} мин/заказ): все точки укладываются в свои интервалы, финиш ~${formatMinutesAsTime(
        estimatedFinishMinutes
      )}.`
    );
  }

  const pvzStops = (stops || []).filter((s) => s.pvzPoint && activeOrdersOf(s).length > 0);
  if (pvzStops.length > 0) {
    const pvzOrderCount = pvzStops.reduce((n, s) => n + activeOrdersOf(s).length, 0);
    const nums = pvzStops.map((s) => `№${s.minOrderNum ?? s.recommendedIndex ?? '?'}`).join(', ');
    tips.push(
      `⚠️ Заказы на адрес ПВЗ: ${pvzOrderCount} зак. в ${pvzStops.length} точ. → ${nums}. Возможно, клиент ошибся со способом доставки — проверьте их или скопируйте логисту во вкладке «Районы».`
    );
  }

  const first = geoOrdered[0];
  if (warehouse?.lat != null) {
    const whToCenter = haversineKm(warehouse.lat, warehouse.lng, centerLat, centerLng);
    tips.push(
      `Старт со склада: до основного района ~${whToCenter.toFixed(1)} км, до 1-й точки (${first.normAddress}) — ${firstStopKm.toFixed(1)} км.`
    );
  } else {
    tips.push(
      `Укажите адрес склада во вкладке «Районы», чтобы маршрут строился от утренней точки выезда.`
    );
  }

  // Утренняя точка — если ЛЮБОЙ её интервал заканчивается до 15:00 (а не только основное окно)
  const stopIntervalsOf = (s) =>
    s.intervals && s.intervals.length ? s.intervals : [s.primaryInterval];
  const morningStops = geoOrdered.filter((s) =>
    stopIntervalsOf(s).some((iv) => parseIntervalMinutes(iv).end <= 15 * 60)
  );
  if (morningStops.length > 0) {
    // Граница блока — только по фактическим заказам листа:
    // один конец (840/900) → «до ХХ:ХХ», концы 14:00 и 15:00 → перечисление уникальных окон
    const morningIvs = [];
    for (const s of morningStops) {
      for (const iv of stopIntervalsOf(s)) {
        if (parseIntervalMinutes(iv).end <= 15 * 60) morningIvs.push(iv);
      }
    }
    const maxEnd = Math.max(...morningIvs.map((iv) => parseIntervalMinutes(iv).end));
    const windows = [
      ...new Map(
        morningIvs
          .map((iv) => {
            const m = /(?:(\d{1,2}):(\d{2}))\s*-\s*(?:(\d{1,2}):(\d{2}))/.exec(iv);
            if (!m) return null;
            const st = `${m[1].padStart(2, '0')}:${m[2]}`;
            const en = `${m[3].padStart(2, '0')}:${m[4]}`;
            return st === en ? null : { st, en };
          })
          .filter(Boolean)
          .map((w) => [`${w.st}|${w.en}`, w])
      ).values()
    ]
      .sort((a, b) => a.st.localeCompare(b.st) || a.en.localeCompare(b.en))
      .map((w) => `${w.st}–${w.en}`);
    const ends = new Set(windows.map((w) => w.split('–')[1]));
    const label =
      ends.size <= 1
        ? `до ${formatMinutesAsTime(maxEnd)}`
        : windows.length <= 2
        ? windows.join(' / ')
        : `до ${formatMinutesAsTime(maxEnd)}`;
    tips.push(
      `Утренний блок (${label}): ${morningStops.length} точ. — выстроены в начале маршрута по ближайшему пути.`
    );
  }

  const highPrio = geoOrdered.filter((s) => s.isHighPriority);
  if (highPrio.length > 0) {
    tips.push(
      `Приоритетные точки (${highPrio.length}): короткие (часовые) окна — учтены в порядке объезда.`
    );
  }

  const outliers = geoOrdered.filter((s) => s.isOutlier);
  if (outliers.length > 0) {
    const names = outliers.slice(0, 2).map((o) => o.normAddress).join('; ');
    const maxDevKm = Math.max(...outliers.map((o) => o.distFromCenterKm || 0));
    tips.push(
      `⚠️ Выбросы вне района: ${outliers.length} точ. (${names}${outliers.length > 2 ? ' и др.' : ''}) → отклонение до ${maxDevKm.toFixed(1)} км от центра. Согласуйте перенос/корректировку с логистом.`
    );
  }

  // Многозаказные дома: 3+ активных заказа на один адрес (дом — без учёта квартиры)
  const byHouse = new Map();
  for (const s of stops || []) {
    const house = (s.normAddress || '').replace(/,\s*кв\.\s*[^,]+$/i, '');
    if (!house) continue;
    byHouse.set(house, (byHouse.get(house) || 0) + activeOrdersOf(s).length);
  }
  const multiHomes = [...byHouse.values()].filter((n) => n >= 3).length;
  if (multiHomes > 0) {
    tips.push(
      `Многозаказные дома: ${multiHomes} адресов (по 3+ заказа) → заложите дополнительное время на ожидание и обход подъездов.`
    );
  }

  if (warehouse?.lat != null && returnKm > 0) {
    tips.push(`Обратная дорога от последней точки до склада: ~${returnKm.toFixed(1)} км.`);
  }

  return tips;
}

function optimizeWave2Opt(startPoint, waveRoute, endPoint = null) {
  if (waveRoute.length < 2) return waveRoute;
  const pts = [...waveRoute];
  const dist = (a, b) => haversineKm(a.lat, a.lng, b.lat, b.lng);

  let improved = true;
  let guard = 0;
  while (improved && guard < 60) {
    improved = false;
    guard++;
    for (let i = 0; i < pts.length - 1; i++) {
      const prev = i === 0 ? startPoint : pts[i - 1];
      for (let j = i + 1; j < pts.length; j++) {
        const next = j + 1 < pts.length ? pts[j + 1] : endPoint;
        if (!prev && !next) continue;

        const before =
          (prev ? dist(prev, pts[i]) : 0) + (next ? dist(pts[j], next) : 0);
        const after =
          (prev ? dist(prev, pts[j]) : 0) + (next ? dist(pts[i], next) : 0);

        if (after + 1e-6 < before) {
          let l = i;
          let r = j;
          while (l < r) {
            const tmp = pts[l];
            pts[l] = pts[r];
            pts[r] = tmp;
            l++;
            r--;
          }
          improved = true;
        }
      }
    }
  }
  return pts;
}

function pathTotalKm(startPoint, chain, endPoint = null) {
  let total = 0;
  let prev = startPoint;
  for (const s of chain) {
    if (prev) total += haversineKm(prev.lat, prev.lng, s.lat, s.lng);
    prev = s;
  }
  if (endPoint && prev) {
    total += haversineKm(prev.lat, prev.lng, endPoint.lat, endPoint.lng);
  }
  return total;
}

function greedyChainFrom(pool, anchor, reverse = false) {
  const remaining = [...pool];
  const chain = [];
  let cur = anchor;

  // «Маятник»: отдалённые (не помостированные) точки уходят в конец своей волны.
  // Штраф 3 км — если точка реально на пути, она всё равно встанет раньше.
  const OUTLIER_TAIL_PENALTY_KM = 3;

  // Умный тай-брейк: при почти равном расстоянии предпочитаем точку с более ранним дедлайном.
  // Внутри одной волны дедлайны одинаковы — там порядок чисто географический.
  const stopEnd = (s) => parseIntervalMinutes(s.primaryInterval).end;
  const minEnd = remaining.length ? Math.min(...remaining.map(stopEnd)) : 0;
  const maxEnd = remaining.length ? Math.max(...remaining.map(stopEnd)) : 0;

  while (remaining.length > 0) {
    if (!cur) {
      remaining.sort(
        (a, b) =>
          b.priorityScore - a.priorityScore || stopEnd(a) - stopEnd(b)
      );
      cur = remaining.shift();
      chain.push(cur);
      continue;
    }
    let bestIdx = 0;
    let bestEffective = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const s = remaining[i];
      const d = haversineKm(cur.lat, cur.lng, s.lat, s.lng);
      // v1.034: штраф маятника — только для по-настоящему изолированных точек.
      // Если у точки есть сосед по маршруту ближе 1.8 км — это локальный микрорайон,
      // она едет в общем географическом порядке и не выкидывается в хвост волны
      const outlierPenalty =
        s.isOutlier && !s._coLocated && (s.nearestNeighborKm == null || s.nearestNeighborKm > 1.8)
          ? OUTLIER_TAIL_PENALTY_KM
          : 0;
      const priorityNudge = Math.min(0.08, s.priorityScore * 0.001);
      // Чем раньше дедлайн точки относительно самого позднего в пуле,
      // тем больше мысленная скидка на расстояние (максимум 250 м)
      const deadlineNudge =
        maxEnd > minEnd ? Math.min(0.25, (maxEnd - stopEnd(s)) * 0.0015) : 0;
      const eff = d + outlierPenalty - priorityNudge - deadlineNudge;
      if (eff < bestEffective) {
        bestEffective = eff;
        bestIdx = i;
      }
    }
    cur = remaining.splice(bestIdx, 1)[0];
    chain.push(cur);
  }

  return reverse ? chain.reverse() : chain;
}

function buildNearestChain(pool, startPoint, endPoint = null) {
  if (pool.length <= 1) return [...pool];

  const candidates = [
    optimizeWave2Opt(startPoint, greedyChainFrom(pool, startPoint, false), endPoint)
  ];

  if (endPoint) {
    // Candidate 2: build backwards from endPoint (warehouse) so final stops naturally approach it
    candidates.push(
      optimizeWave2Opt(startPoint, greedyChainFrom(pool, endPoint, true), endPoint)
    );
    // Candidate 3: farthest from endPoint first -> closest to endPoint last
    const farthestFirst = [...pool].sort(
      (a, b) =>
        haversineKm(b.lat, b.lng, endPoint.lat, endPoint.lng) -
        haversineKm(a.lat, a.lng, endPoint.lat, endPoint.lng)
    );
    candidates.push(optimizeWave2Opt(startPoint, farthestFirst, endPoint));
  }

  let best = candidates[0];
  let bestKm = pathTotalKm(startPoint, best, endPoint);
  for (let i = 1; i < candidates.length; i++) {
    const km = pathTotalKm(startPoint, candidates[i], endPoint);
    if (km < bestKm) {
      bestKm = km;
      best = candidates[i];
    }
  }
  // «Маятник»: отдалённые точки закрепляем в конце цепочки независимо от 2-opt:
  // район объезжается одним заходом в конце интервала, без зигзагов в середине дня.
  // Точки, встроенные «в тот же дом», уже на месте соседа — их не сдвигаем
  // v1.034: в хвост уезжают только изолированные точки (без соседа ближе 1.8 км).
  // Точка рядом с соседом из того же интервала — часть локального микрорайона:
  // едет в общем географическом порядке сразу после соседа, а не в самом конце
  const isTailOutlier = (s) =>
    s.isOutlier && !s._coLocated && (s.nearestNeighborKm == null || s.nearestNeighborKm > 1.8);
  if (best.some(isTailOutlier)) {
    best = [...best.filter((s) => !isTailOutlier(s)), ...best.filter(isTailOutlier)];
  }
  return best;
}

function computeRecommendedOrder(
  stops,
  startAnchor = null,
  endWarehouse = null,
  startClockMin = 9 * 60,
  serviceMinPerOrder = 10,
  citySpeedKmh = 25
) {
  const withCoords = stops.filter((s) => s.lat != null && s.lng != null);
  const withoutCoords = stops.filter((s) => s.lat == null || s.lng == null);

  // Separate narrow/time-bounded intervals (<= 8h) from wide full-day intervals (> 8h, e.g. 09:00-21:00).
  const narrowGroups = new Map();
  const waveWide = [];

  for (const s of withCoords) {
    const t = parseIntervalMinutes(s.primaryInterval);
    if (t.duration > 8 * 60) {
      waveWide.push(s);
    } else {
      const key = `${t.start}-${t.end}`;
      if (!narrowGroups.has(key)) {
        narrowGroups.set(key, { t, stops: [] });
      }
      narrowGroups.get(key).stops.push(s);
    }
  }

  const orderedNarrowWaves = [...narrowGroups.values()].sort((a, b) => {
    return a.t.end - b.t.end || a.t.start - b.t.start || a.t.duration - b.t.duration;
  });

  // Compute overall route centroid so we can tell whether an outlying stop is
  // on the warehouse entrance side (closer to WH than route centroid -> deliver first)
  // vs beyond the route centroid (like Kondratovo -> bridge to next interval).
  const routeCenterLat =
    withCoords.reduce((sum, s) => sum + s.lat, 0) / Math.max(1, withCoords.length);
  const routeCenterLng =
    withCoords.reduce((sum, s) => sum + s.lng, 0) / Math.max(1, withCoords.length);
  const startToCenterKm =
    startAnchor?.lat != null
      ? haversineKm(startAnchor.lat, startAnchor.lng, routeCenterLat, routeCenterLng)
      : Infinity;

  // Boundary Bridge for outlying districts (>= 3.5 km from center or flagged outlier),
  // but never defer stops that lie on the warehouse entrance side (closer to WH than route centroid).
  const deferredToWaveIdx = new Map();
  for (let wIdx = 0; wIdx < orderedNarrowWaves.length; wIdx++) {
    const earlyWave = orderedNarrowWaves[wIdx];
    for (let sIdx = earlyWave.stops.length - 1; sIdx >= 0; sIdx--) {
      const s = earlyWave.stops[sIdx];
      if (!s.isOutlier && (s.distFromCenterKm || 0) < 3.5) continue;
      if (
        startAnchor?.lat != null &&
        haversineKm(startAnchor.lat, startAnchor.lng, s.lat, s.lng) < startToCenterKm - 1.0
      ) {
        continue;
      }

      // v1.038: предохранитель дедлайна — перенос разрешён, только если от начала
      // новой волны до дедлайна переносимой точки остаётся минимум 75 минут:
      // утренние точки 9:00–14:00 больше не уезжают в волну 13:00–18:00
      const targetWaveIdx = orderedNarrowWaves.findIndex(
        (lw, idx) =>
          idx > wIdx &&
          lw.t.start <= earlyWave.t.end &&
          lw.t.start >= earlyWave.t.end - 120 &&
          lw.t.start < earlyWave.t.end - 75 &&
          lw.stops.some((ls) => haversineKm(s.lat, s.lng, ls.lat, ls.lng) <= 3.5)
      );
      if (targetWaveIdx === -1) continue;

      let intermediateStops = 0;
      for (let k = wIdx + 1; k < targetWaveIdx; k++) {
        intermediateStops += orderedNarrowWaves[k].stops.length;
      }
      if (intermediateStops > 5) continue;

      earlyWave.stops.splice(sIdx, 1);
      if (!deferredToWaveIdx.has(targetWaveIdx)) {
        deferredToWaveIdx.set(targetWaveIdx, []);
      }
      deferredToWaveIdx.get(targetWaveIdx).push(s);
    }
  }

  // «Тот же дом»: заказ «весь день» с тем же адресом дома, что у узкой точки,
  // встраиваем в волну этой точки — один выезд вместо отдельного возврата вечером.
  // Сравниваем по тексту адреса (без подъезда/этажа), а не по координатам:
  // геокодер может развести один и тот же дом в разные точки
  const buildingKeyOf = (stop) => {
    const clean = (normalizeAddressForGrouping(stop.rawAddress || stop.address || '') || '')
      .toLowerCase()
      .replace(/ё/g, 'е');
    if (!clean) return null;
    const segs = clean.split(',').map((p) => p.trim()).filter(Boolean);
    if (segs.length < 2) return null;
    // хвост из чистых чисел после дома (подъезд, этаж) на адрес дома не влияет
    let keep = segs.length;
    while (keep > 3 && /^\d+$/.test(segs[keep - 1])) keep--;
    // Ключ строим по «улица + дом» (последние два сегмента) — лишние сегменты в начале
    // (город, край, район) не должны ломать совпадение одного дома
    const house = (segs[keep - 1] || '')
      .replace(/\s+/g, '')
      .replace(/корп\.?|корпус/g, 'к')
      .replace(/стр\.?|строение/g, 'с');
    const street = segs[keep - 2] || '';
    if (!house || !street) return null;
    return `${street}|${house}`;
  };

  const sameHouseWave = new Map(); // buildingKey -> { waveIdx, stop }
  for (let wi = 0; wi < orderedNarrowWaves.length; wi++) {
    for (const s of orderedNarrowWaves[wi].stops) {
      const bk = buildingKeyOf(s);
      if (!bk) continue;
      const prev = sameHouseWave.get(bk);
      if (!prev || orderedNarrowWaves[wi].t.end < orderedNarrowWaves[prev.waveIdx].t.end) {
        sameHouseWave.set(bk, { waveIdx: wi, stop: s });
      }
    }
  }
  for (let i = waveWide.length - 1; i >= 0; i--) {
    const w = waveWide[i];
    const bk = buildingKeyOf(w);
    if (!bk) continue;
    const target = sameHouseWave.get(bk);
    if (!target) continue;
    const anchor = target.stop;
    if (
      w.lat != null &&
      anchor.lat != null &&
      haversineKm(w.lat, w.lng, anchor.lat, anchor.lng) > 5
    ) {
      continue;
    }
    w._coLocated = true;
    orderedNarrowWaves[target.waveIdx].stops.push(w);
    waveWide.splice(i, 1);
  }

  // Attach any bridged stops to their target wave and mark partner stops
  const waveQueues = orderedNarrowWaves.map((w, idx) => ({
    t: w.t,
    stops: [...w.stops],
    bridged: deferredToWaveIdx.get(idx) || [],
    isLastNarrow: idx === orderedNarrowWaves.length - 1
  }));

  const route = [];
  const startPt = startAnchor?.lat != null && startAnchor?.lng != null ? startAnchor : null;
  const wh = endWarehouse?.lat != null && endWarehouse?.lng != null ? endWarehouse : null;
  let currentPoint = startPt;
  let simTime = startClockMin;
  // Скорость — число или функция от длины перегона (см. analyzeOutliersAndRoute)
  const speedFor = (km) => {
    if (typeof citySpeedKmh === 'function') {
      const v = citySpeedKmh(km);
      return Number.isFinite(v) && v >= 12 ? v : 25;
    }
    return Number.isFinite(citySpeedKmh) && citySpeedKmh >= 12 ? citySpeedKmh : 25;
  };

  // v1.039: время в пути (по прямой с roadFactor) до ближайшей точки волны q;
  // 0, если текущей позиции нет (старт маршрута)
  const travelTimeToWaveMin = (q) => {
    if (!currentPoint) return 0;
    let minD = Infinity;
    for (const s of q.stops) {
      const d = haversineKm(currentPoint.lat, currentPoint.lng, s.lat, s.lng);
      if (d < minD) minD = d;
    }
    for (const s of q.bridged) {
      const d = haversineKm(currentPoint.lat, currentPoint.lng, s.lat, s.lng);
      if (d < minD) minD = d;
    }
    return minD === Infinity ? 0 : (minD * roadFactorKm(minD) / speedFor(minD)) * 60;
  };
  // v1.039: краткое окно (длительность <= 120 мин), пора которого уже подошла:
  // с учётом дороги мы приедем к его началу (или оно уже открыто) ЛИБО его дедлайн горит (<= 75 мин)
  const imminentShortWave = () => waveQueues.find((q) =>
    q.t.duration <= 120 &&
    (q.stops.length > 0 || q.bridged.length > 0) &&
    (simTime + travelTimeToWaveMin(q) >= q.t.start - 10 || q.t.end - simTime <= 75)
  );

  // v1.039: плотность маршрута — медианный разброс точек от центра и медианный
  // ближайший сосед. Плотный маршрут: сосед <= 0.9 км И разброс <= 3 км —
  // радиус подхвата 9–21 рядом с точкой строго 0.7 км. Средний/сильный разброс:
  // радиус до 1.5 км с усиленной защитой тайминга
  const medianOf = (arr) => {
    const a = [...arr].sort((x, y) => x - y);
    if (a.length === 0) return 0;
    const mid = Math.floor(a.length / 2);
    return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
  };
  const medianSpreadKm = medianOf(withCoords.map((s) => s.distFromCenterKm).filter((v) => v != null));
  const medianNeighborKm = medianOf(withCoords.map((s) => s.nearestNeighborKm).filter((v) => v != null));
  const denseRoute = medianNeighborKm <= 0.9 && medianSpreadKm <= 3.0;

  const advanceClockAndAbsorb = (stop, upcomingStops = []) => {
    const win = parseIntervalMinutes(stop.primaryInterval);
    const maxStopServiceMin = Math.max(20, serviceMinPerOrder);
    const stopServiceDur = Math.min(maxStopServiceMin, Math.max(1, stop.orders.length) * serviceMinPerOrder);

    // Подхват «весь день» по пути: работает и на первом перегоне от склада,
    // и на переходах между волнами. На длинных перегонах бюджет отклонения больше:
    // за 9–21 можно заехать, если это по пути. Бюджет ниже, чем казалось бы нужным,
    // нарочно: при 3+ км детур уже ощутимо двигает очередь узких точек, а отдельный
    // вечерний рейс дешевле подхвата вдали от пути. Запас по окну следующей точки
    // для подхвата не отступаем (−15 мин): дешевле чуть сдвинуть узкую точку, чем
    // возвращаться к «весь день» отдельным рейсом в конце дня
    while (currentPoint && waveWide.length > 0) {
      const directKm = haversineKm(currentPoint.lat, currentPoint.lng, stop.lat, stop.lng);
      const maxDetourKm = Math.max(1.5, Math.min(2.5, directKm * 0.35));
      let bestWideIdx = -1;
      let bestWideDist = Infinity;

      for (let i = 0; i < waveWide.length; i++) {
        const w = waveWide[i];
        const wWin = parseIntervalMinutes(w.primaryInterval);
        if (wWin.start > simTime + 15) continue;

        const dToW = haversineKm(currentPoint.lat, currentPoint.lng, w.lat, w.lng);
        const dWToStop = haversineKm(w.lat, w.lng, stop.lat, stop.lng);
        const detourKm = dToW + dWToStop - directKm;

        // ETA до узкой точки считаем ДО проверки бюджета отклонения
        const wLegMin = (dToW * roadFactorKm(dToW) / speedFor(dToW)) * 60;
        const wService = Math.min(maxStopServiceMin, Math.max(1, w.orders.length) * serviceMinPerOrder);
        const wFinish = Math.max(simTime + wLegMin, wWin.start) + wService;
        const stopLegAfterW = (dWToStop * roadFactorKm(dWToStop) / speedFor(dWToStop)) * 60;
        const stopFinishEst = Math.max(wFinish + stopLegAfterW, win.start) + stopServiceDur;

        // v1.036: жёсткий предохранитель зелёной зоны — оцениваем финиш ВСЕЙ текущей
        // волны после гипотетического заезда на w, а не только следующей точки:
        // extraDetourAndServiceMin = проезд до w + ожидание окна + обслуживание w;
        // remainingWaveWorkMin = проезд w -> stop -> остаток цепочки + обслуживание
        const extraDetourAndServiceMin = wFinish - simTime;
        let waveDeadline = win.end;
        let remainingWaveWorkMin = 0;
        let prevPt = w;
        const chainAfterW = [stop, ...upcomingStops];
        for (const rs of chainAfterW) {
          const rWin = parseIntervalMinutes(rs.primaryInterval);
          if (rWin.end < waveDeadline) waveDeadline = rWin.end;
          remainingWaveWorkMin += Math.min(maxStopServiceMin, Math.max(1, rs.orders.length) * serviceMinPerOrder);
          const dd = haversineKm(prevPt.lat, prevPt.lng, rs.lat, rs.lng);
          remainingWaveWorkMin += (dd * roadFactorKm(dd) / speedFor(dd)) * 60;
          prevPt = rs;
        }
        const projectedWaveSlack = waveDeadline - (simTime + extraDetourAndServiceMin + remainingWaveWorkMin);

        // v1.037: классический бюджет отклонения 1.5..2.5 км (расширение 3.2 км убрано);
        // подхват разрешён, только если после заезда на w вся волна укладывается
        // в дедлайн с запасом >= 25 мин — лишние заезды 9–21 не сдвигают тайминг
        if (detourKm > maxDetourKm) continue;
        if (projectedWaveSlack < 25) continue;

        if (stopFinishEst <= win.end - 25 && dToW < bestWideDist) {
          bestWideDist = dToW;
          bestWideIdx = i;
        }
      }

      if (bestWideIdx === -1) break;
      const onWay = waveWide.splice(bestWideIdx, 1)[0];
      const onWayWin = parseIntervalMinutes(onWay.primaryInterval);
      const onWayLegMin = (bestWideDist * roadFactorKm(bestWideDist) / speedFor(bestWideDist)) * 60;
      const onWayService = Math.min(maxStopServiceMin, Math.max(1, onWay.orders.length) * serviceMinPerOrder);
      simTime = Math.max(simTime + onWayLegMin, onWayWin.start) + onWayService;
      route.push(onWay);
      currentPoint = onWay;
    }

    let leg = 0;
    if (currentPoint) {
      leg = haversineKm(currentPoint.lat, currentPoint.lng, stop.lat, stop.lng);
    }
    const travelMin = (leg * roadFactorKm(leg) / speedFor(leg)) * 60;
    const serviceStart = Math.max(simTime + travelMin, win.start);
    simTime = serviceStart + stopServiceDur;
    route.push(stop);
    currentPoint = stop;

    // Подхват «весь день» рядом с только что посещённой точкой (в одном дворе / соседнем доме).
    // Время наездки и обслуживание добавляем честно — иначе последующие ETA занижаются.
    // v1.037: классический радиус 0.7 км; заезд разрешён, только если после него
    // вся текущая волна укладывается в свой дедлайн с запасом >= 25 мин
    // v1.039: адаптивный радиус по плотности маршрута — плотный: строго 0.7;
    // средний/сильный разброс: до 1.5 км, но только при открытом окне w, без горящего
    // краткого окна впереди и с запасом волны после заезда >= 45 мин
    const nearRadius = denseRoute ? 0.7 : 1.5;
    if (waveWide.length > 0) {
      for (let i = waveWide.length - 1; i >= 0; i--) {
        const w = waveWide[i];
        if (w === stop) continue;
        const dNear = haversineKm(currentPoint.lat, currentPoint.lng, w.lat, w.lng);
        const wWin = parseIntervalMinutes(w.primaryInterval);
        if (dNear > nearRadius) continue;
        if (!denseRoute) {
          if (wWin.start > simTime + 15) continue;
          if (imminentShortWave()) continue;
        }

        const wService = Math.min(maxStopServiceMin, Math.max(1, w.orders.length) * serviceMinPerOrder);
        const simAfterW = Math.max(simTime + (dNear * roadFactorKm(dNear) / speedFor(dNear)) * 60, wWin.start) + wService;

        const extraDetourAndServiceMin = simAfterW - simTime;
        let waveDeadline = win.end;
        let remainingWaveWorkMin = 0;
        let remCount = 0;
        let prevPt = w;
        for (const rs of upcomingStops) {
          const rWin = parseIntervalMinutes(rs.primaryInterval);
          if (rWin.end < waveDeadline) waveDeadline = rWin.end;
          remainingWaveWorkMin += Math.min(maxStopServiceMin, Math.max(1, rs.orders.length) * serviceMinPerOrder);
          const dd = haversineKm(prevPt.lat, prevPt.lng, rs.lat, rs.lng);
          remainingWaveWorkMin += (dd * roadFactorKm(dd) / speedFor(dd)) * 60;
          prevPt = rs;
          remCount += 1;
        }
        const projectedWaveSlack = waveDeadline - (simTime + extraDetourAndServiceMin + remainingWaveWorkMin);

        // Если остаток волны пуст — заезд ни на что не влияет, проверка не блокирует.
        // v1.039: при расширенном радиусе запас строже — 45 мин вместо 25
        if (remCount > 0 && projectedWaveSlack < (denseRoute ? 25 : 45)) continue;

        simTime = simAfterW;
        route.push(w);
        currentPoint = w;
        waveWide.splice(i, 1);
      }
    }
  };

  const appendPoolOptimized = (pool, endAnchor = null, srcWave = null) => {
    if (pool.length === 0) return;
    const optimized = buildNearestChain(pool, currentPoint, endAnchor);
    for (let oi = 0; oi < optimized.length; oi++) {
      // v1.039: в длинной волне (duration > 120) перед каждым шагом проверяем,
      // не пора ли короткое (часовое) окно: с учётом дороги приедем к его началу
      // (или оно открыто), либо его дедлайн горит (<= 75 мин). Прерываем длинную
      // волну, отрабатываем короткую и продолжаем остаток с новой позиции
      if (srcWave && srcWave.t.duration > 120) {
        const urgentShort = waveQueues.find((q) =>
          q !== srcWave &&
          q.t.duration <= 120 &&
          (q.stops.length > 0 || q.bridged.length > 0) &&
          (simTime + travelTimeToWaveMin(q) >= q.t.start - 10 || q.t.end - simTime <= 75)
        );
        if (urgentShort) {
          // остаток длинной волны (включая текущую точку) — обратно в очередь
          srcWave.stops.push(...optimized.slice(oi));
          // сразу отрабатываем короткое окно целиком
          appendPoolOptimized(
            [...urgentShort.bridged.splice(0), ...urgentShort.stops.splice(0)],
            null,
            urgentShort
          );
          // продолжаем оставшиеся точки длинной волны: цепочка перестроится
          // от фактической текущей позиции
          appendPoolOptimized(srcWave.stops.splice(0), endAnchor, srcWave);
          return;
        }
      }
      // v1.035: передаём остаток цепочки — подхваты «весь день» проверяют зелёную
      // зону по всем ещё не обслуженным точкам текущей волны
      advanceClockAndAbsorb(optimized[oi], optimized.slice(oi + 1));
    }
  };

  // Dynamic wave scheduler:
  // 1) Never wait idle for a future wave if an open wave has stops.
  // 2) Even for short upcoming/current windows (e.g. 12:00-13:00), we don't need to arrive at the very start (12:00);
  //    if we can pick up a nearby open stop along the way and still finish the short window >= 15 min before its deadline, do it!
  while (waveQueues.some((q) => q.stops.length > 0 || q.bridged.length > 0)) {
    // v1.034: среди непустых волн сначала берём те, что уже открыты к текущему времени
    // моделирования (q.t.start <= simTime + 15), по самому раннему дедлайну (волны и так
    // отсортированы по t.end, поэтому первый подходящий — и есть самый ранний дедлайн).
    // Волна из будущего — только когда во всех уже открытых волнах не осталось ни одной
    // точки: соседние открытые заказы не бросаем ради будущих вечерних слотов
    const waveHasWork = (q) => q.stops.length > 0 || q.bridged.length > 0;
    let activeIdx = waveQueues.findIndex((q) => waveHasWork(q) && q.t.start <= simTime + 15);
    if (activeIdx === -1) activeIdx = waveQueues.findIndex(waveHasWork);
    const nextWave = waveQueues[activeIdx];

    // Estimate total service + drive time needed to complete nextWave
    const nextWaveAllStops = [...nextWave.bridged, ...nextWave.stops];
    const nextWaveServiceMin = nextWaveAllStops.reduce((sum, s) => {
      const maxStopServiceMin = Math.max(20, serviceMinPerOrder);
      return sum + Math.min(maxStopServiceMin, Math.max(1, s.orders.length) * serviceMinPerOrder);
    }, 0);

    // Find an already-open later-deadline wave (e.g. 09:00-14:00)
    const openWave = waveQueues.find(
      (q, idx) => idx > activeIdx && q.stops.length > 0 && q.t.start <= simTime + 15
    );

    if (openWave && nextWaveAllStops.length > 0) {
      // Pick the nearest stop in openWave; при почти равном расстоянии — с более ранним дедлайном
      let bestIdx = 0;
      let bestDist = Infinity;
      let bestEnd = Infinity;
      for (let i = 0; i < openWave.stops.length; i++) {
        const s = openWave.stops[i];
        const d = currentPoint ? haversineKm(currentPoint.lat, currentPoint.lng, s.lat, s.lng) : 0;
        const sEnd = parseIntervalMinutes(s.primaryInterval).end;
        if (d < bestDist - 0.15 || (d <= bestDist + 0.15 && sEnd < bestEnd)) {
          bestDist = d;
          bestIdx = i;
          bestEnd = sEnd;
        }
      }
      const cand = openWave.stops[bestIdx];
      const candLegMin = (bestDist * roadFactorKm(bestDist) / speedFor(bestDist)) * 60;
      const candService = Math.min(Math.max(20, serviceMinPerOrder), Math.max(1, cand.orders.length) * serviceMinPerOrder);
      const afterCandTime = Math.max(simTime + candLegMin, openWave.t.start) + candService;

      // Estimate time from cand to nearest stop in nextWave
      let minDistToNext = Infinity;
      for (const ns of nextWaveAllStops) {
        const d = haversineKm(cand.lat, cand.lng, ns.lat, ns.lng);
        if (d < minDistToNext) minDistToNext = d;
      }
      const toNextMin = (minDistToNext * roadFactorKm(minDistToNext) / speedFor(minDistToNext)) * 60;
      const nextStart = Math.max(afterCandTime + toNextMin, nextWave.t.start);
      // Add ~4 min per extra stop inside nextWave for internal hops
      const nextFinishEst = nextStart + nextWaveServiceMin + Math.max(0, nextWaveAllStops.length - 1) * 4;

      // Estimate distance from currentPoint to nextWave so we only grab openWave stops that are actually on the way
      let minDistCurrentToNext = Infinity;
      for (const ns of nextWaveAllStops) {
        const d = currentPoint ? haversineKm(currentPoint.lat, currentPoint.lng, ns.lat, ns.lng) : 0;
        if (d < minDistCurrentToNext) minDistCurrentToNext = d;
      }

      // Take the stop if nextWave hasn't opened yet, OR if cand is closer (on the way) and still leaves >= 15 min buffer before nextWave.t.end
      // v1.034: жёсткий запрет срыва дедлайна при досрочном подхвате: после заезда на cand
      // все оставшиеся точки текущей волны должны закрыться до её дедлайна без опозданий.
      // Дедлайн учитывает и собственные окна мостовых точек — они могут быть раньше волны
      const nextWaveDeadline = nextWaveAllStops.length
        ? Math.min(
            nextWave.t.end,
            ...nextWaveAllStops.map((s) => parseIntervalMinutes(s.primaryInterval).end)
          )
        : nextWave.t.end;
      const deadlineSafe = nextFinishEst <= nextWaveDeadline - 15;
      if (
        (nextWave.t.start > simTime + 20 && deadlineSafe) ||
        (bestDist <= minDistCurrentToNext && deadlineSafe)
      ) {
        openWave.stops.splice(bestIdx, 1);
        advanceClockAndAbsorb(cand, [...nextWave.bridged, ...nextWave.stops]);
        continue;
      }
    } else if (nextWave.t.start > simTime + 20) {
      // Nothing is open right now, and nextWave (e.g. 19:00-20:00) opens later than another wave (e.g. 17:00-21:00):
      // advance to the earliest-opening wave so we work during 17:00-19:00 instead of waiting idle until 19:00!
      const earlierStartWaves = waveQueues
        .filter((q, idx) => idx > activeIdx && q.stops.length > 0 && q.t.start < nextWave.t.start)
        .sort((a, b) => a.t.start - b.t.start);
      if (earlierStartWaves.length > 0) {
        const ew = earlierStartWaves[0];
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < ew.stops.length; i++) {
          const d = currentPoint ? haversineKm(currentPoint.lat, currentPoint.lng, ew.stops[i].lat, ew.stops[i].lng) : 0;
          if (d < bestDist) {
            bestDist = d;
            bestIdx = i;
          }
        }
        const chosen = ew.stops.splice(bestIdx, 1)[0];
        advanceClockAndAbsorb(chosen, [...ew.stops]);
        continue;
      }
    }

    // Process nextWave normally (including any boundary-bridged outlier stops)
    const remainingActive = waveQueues.filter((q) => q.stops.length > 0 || q.bridged.length > 0).length;
    const isFinalWave = remainingActive === 1;

    if (nextWave.bridged.length > 0) {
      const bridged = nextWave.bridged.splice(0);
      appendPoolOptimized(bridged, null, nextWave);
      const partnerPool = [];
      const restPool = [];
      for (const ws of nextWave.stops) {
        if (bridged.some((b) => haversineKm(b.lat, b.lng, ws.lat, ws.lng) <= 3.5)) {
          partnerPool.push(ws);
        } else {
          restPool.push(ws);
        }
      }
      nextWave.stops = [];
      appendPoolOptimized(partnerPool, restPool.length === 0 && isFinalWave ? wh : null, nextWave);
      appendPoolOptimized(restPool, isFinalWave ? wh : null, nextWave);
    } else {
      const pool = nextWave.stops.splice(0);
      appendPoolOptimized(pool, isFinalWave ? wh : null, nextWave);
    }
  }

  // Remaining wide-interval stops also head back toward warehouse
  appendPoolOptimized(waveWide.splice(0), wh);

  return [...route, ...withoutCoords];
}
