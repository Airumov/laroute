// База номеров, часто переносящих заказы в день доставки.
// Хранится локально на устройстве (localStorage), никуда не отправляется.
const STORAGE_KEY = 'laroute_reschedule_phones_v1';
const LEGACY_KEY = 'laroute_reschedule_clients_v1';

// Первичное наполнение базы
const SEED_PHONES = ['+7 (922) 360-62-13', '+7 (912) 981-34-29', '+7 (965) 575-58-91'];

function loadPhonesRaw() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return null; // ключа нет — база ещё не инициализирована
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizePhone).filter(Boolean);
  } catch {
    return [];
  }
}

function savePhones(phones) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(phones));
  } catch {
    // ignore storage errors
  }
}

/** Приводит любой формат номера к виду +7XXXXXXXXXX. */
export function normalizePhone(raw) {
  let digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 11 && (digits[0] === '7' || digits[0] === '8')) {
    digits = '7' + digits.slice(1);
  } else if (digits.length === 10) {
    digits = '7' + digits;
  }
  return digits.length === 11 ? `+${digits}` : '';
}

/** Возвращает список номеров; при первом запуске создаёт базу со стартовым набором. */
export function getReschedulePhones() {
  const stored = loadPhonesRaw();
  if (stored === null) {
    savePhones(SEED_PHONES.map(normalizePhone).filter(Boolean));
    // чистим базу прошлой версии (по ФИО и адресу), если она была
    try {
      localStorage.removeItem(LEGACY_KEY);
    } catch {
      // ignore
    }
    return [...SEED_PHONES.map(normalizePhone).filter(Boolean)];
  }
  return stored;
}

/** Есть ли телефон заказа в базе частых переносов. */
export function matchOrderReschedulePhone(order, phones) {
  if (!order || !Array.isArray(phones) || !phones.length) return false;
  const normalized = normalizePhone(order.phone);
  return Boolean(normalized) && phones.includes(normalized);
}

/**
 * Совпадает ли хоть один заказ стопа с базой частых переносов.
 * Возвращает true, если хотя бы один телефон заказа есть в базе.
 */
export function matchStopRescheduleClient(stop, phones) {
  if (!stop || !Array.isArray(phones) || !phones.length) return false;
  return (stop.orders || []).some((o) => matchOrderReschedulePhone(o, phones));
}
