// База номеров, часто переносящих заказы в день доставки.
// В КОДЕ (и на GitHub) хранятся только SHA-256 хеши нормализованных номеров —
// сами номера в публичный репозиторий не попадают. Приложение не читает номер,
// а сравнивает хеш телефона заказа с хешами из базы. Полный список открытых
// номеров держите отдельно у себя (личные заметки) — в код его добавлять нельзя.
// На устройстве база хешируется в localStorage, сырые номера на устройстве не хранятся.
const STORAGE_KEY = 'laroute_reschedule_hashes_v1';
const LEGACY_RAW_KEY = 'laroute_reschedule_phones_v1'; // база старой версии (сырые номера)
const LEGACY_KEY = 'laroute_reschedule_clients_v1';

// Хеши SHA-256 от номеров в формате +7XXXXXXXXXX (см. normalizePhone)
const SEED_HASHES = [
  '14f0e745d94c15257f01501b3b172fd501685ef41aada058cf5816a2230fc7c7',
  '1bec55be2046be5f28545f7f80977d82136f7020d3c82da6dad7090793548c13',
  '482cc70cc9bc8491b08ad5ecd3d8988a3c1b1b1cfe33973a308768266a42b18c',
  'bd26a79017073ea7c26dd100e0a7cbfb15444e0e7a77a6452928356e9a4eb2be',
  '9bcee3c2d724e9e7299ba09247aff3a5c2c83458492d5ef3ec08e3ab7030df8f'
];

const hashMemo = new Map();

// ── Компактный SHA-256 (синхронный, чтобы не ломать обработку заказов промисами) ──
const SHA_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

function sha256Hex(message) {
  const bytes = [];
  for (let i = 0; i < message.length; i++) {
    const c = message.charCodeAt(i);
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  bytes.push(
    (hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255,
    (lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255
  );
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ]);
  const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < bytes.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4;
      w[i] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  return Array.from(H).map((x) => x.toString(16).padStart(8, '0')).join('');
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

/** SHA-256 хеш нормализованного номера (с кешем — вызывается часто). */
export function phoneHash(normalized) {
  if (!normalized) return '';
  if (!hashMemo.has(normalized)) hashMemo.set(normalized, sha256Hex(normalized));
  return hashMemo.get(normalized);
}

function loadHashesRaw() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return null; // ключа нет — база хешей ещё не инициализирована
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((h) => typeof h === 'string' && /^[0-9a-f]{64}$/i.test(h));
  } catch {
    return [];
  }
}

function saveHashes(hashes) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(hashes));
  } catch {
    // ignore storage errors
  }
}

/**
 * Список хешей базы: seed-хеши из кода + хеши номеров, добавленных на устройстве.
 * При первом запуске мигрирует старую сырую базу (v1) в хеши и удаляет её.
 */
export function getReschedulePhoneHashes() {
  const stored = loadHashesRaw();
  if (stored === null) {
    const merged = [...SEED_HASHES];
    // миграция: старая база хранила сырые номера — превращаем их в хеши
    try {
      const legacyRaw = localStorage.getItem(LEGACY_RAW_KEY);
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw);
        if (Array.isArray(parsed)) {
          for (const p of parsed) {
            const h = phoneHash(normalizePhone(p));
            if (h && !merged.includes(h)) merged.push(h);
          }
        }
      }
    } catch {
      // ignore
    }
    saveHashes(merged);
    // чистим сырые ключи прошлых версий
    try {
      localStorage.removeItem(LEGACY_RAW_KEY);
      localStorage.removeItem(LEGACY_KEY);
    } catch {
      // ignore
    }
    return [...merged];
  }
  // объединяем сохранённое с seed-хешами (новые номера из кода подхватываются сами)
  const merged = [...stored];
  for (const h of SEED_HASHES) if (!merged.includes(h)) merged.push(h);
  return merged;
}

/** Есть ли телефон заказа в базе частых переносов (сравнение по хешам). */
export function matchOrderReschedulePhone(order, hashes) {
  if (!order || !Array.isArray(hashes) || !hashes.length) return false;
  const normalized = normalizePhone(order.phone);
  if (!normalized) return false;
  return hashes.includes(phoneHash(normalized));
}

/**
 * Совпадает ли хоть один заказ стопа с базой частых переносов.
 * Возвращает true, если хотя бы один телефон заказа есть в базе.
 */
export function matchStopRescheduleClient(stop, hashes) {
  if (!stop || !Array.isArray(hashes) || !hashes.length) return false;
  return (stop.orders || []).some((o) => matchOrderReschedulePhone(o, hashes));
}
