// Coordinate-based PDF route sheet parser using PDF.js

const PDFJS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.min.mjs';
const PDFJS_WORKER_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.worker.min.mjs';

let pdfjsLibPromise = null;

async function getPdfJs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import(PDFJS_URL).then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
      return lib;
    });
  }
  return pdfjsLibPromise;
}

const COLUMN_ALIASES = [
  { key: 'num', match: (s) => s === '№' || s === 'no' },
  { key: 'order', match: (s) => s.includes('заказ') },
  { key: 'pack', match: (s) => s === 'пак' },
  { key: 'client', match: (s) => s.includes('клиент') },
  { key: 'phone', match: (s) => s.includes('телефон') },
  { key: 'price', match: (s) => s.includes('стоимость') },
  { key: 'qty', match: (s) => s === 'шт' },
  { key: 'days', match: (s) => s.includes('дней') || s.includes('складе') },
  { key: 'attempts', match: (s) => s.includes('попыток') || s.includes('доставки') },
  { key: 'interval', match: (s) => s.includes('интервал') },
  { key: 'address', match: (s) => s.includes('адрес') },
  { key: 'comment', match: (s) => s.includes('комментар') }
];

function groupItemsByY(items, tolerance = 4) {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const item of sorted) {
    if (!item.str || !item.str.trim()) continue;
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - item.y) <= tolerance) {
      last.items.push(item);
    } else {
      lines.push({ y: item.y, items: [item] });
    }
  }
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
  }
  return lines;
}

function detectColumns(lines) {
  for (let i = 0; i < Math.min(lines.length, 25); i++) {
    const lineText = lines[i].items.map((it) => it.str.toLowerCase()).join(' ');
    if (lineText.includes('заказ') && lineText.includes('клиент') && lineText.includes('адрес')) {
      // Combine this line and immediately adjacent lines within 18px (for 2-line headers like "дней на / складе")
      const headerY = lines[i].y;
      const headerItems = [];
      let minHeaderY = headerY;
      for (let j = Math.max(0, i - 1); j < Math.min(lines.length, i + 3); j++) {
        if (Math.abs(lines[j].y - headerY) <= 18) {
          headerItems.push(...lines[j].items);
          minHeaderY = Math.min(minHeaderY, lines[j].y);
        }
      }

      const found = [];
      for (const col of COLUMN_ALIASES) {
        const matches = headerItems.filter((it) => col.match(it.str.trim().toLowerCase()));
        if (matches.length > 0) {
          const avgX = matches.reduce((sum, m) => sum + m.x + (m.w || 0) / 2, 0) / matches.length;
          found.push({ key: col.key, x: avgX });
        }
      }

      found.sort((a, b) => a.x - b.x);
      if (found.length >= 6) {
        const bounds = found.map((col, idx) => {
          const left = idx === 0 ? -Infinity : (found[idx - 1].x + col.x) / 2;
          const right = idx === found.length - 1 ? Infinity : (col.x + found[idx + 1].x) / 2;
          return { key: col.key, left, right, headerX: col.x };
        });
        return { bounds, headerBottomY: minHeaderY - 6 };
      }
    }
  }
  return null;
}

// Уточнение границы «адрес | комментарии» по фактическим данным.
// Заголовок «комментарии» отцентрован в ячейке, а содержимое прижато к левому
// краю ячейки — центральная граница между центрами заголовков пропускала
// короткие значения («1», «3, 1» — подъезд/этаж) в колонку «адрес»: адрес
// читался как «Дом 1 38» вместо «Дом 38», и маркер вставал не туда.
// Содержимое колонки комментариев всегда начинается с одного и того же x
// (левый край ячейки) — берём самый левый такой токен и сдвигаем границу.
function refineCommentBoundary(columnConfig, allLines) {
  const addrB = columnConfig.bounds.find((b) => b.key === 'address');
  if (!addrB || !Number.isFinite(addrB.right)) return;
  const b0 = addrB.right;
  const starts = [];
  for (const line of allLines) {
    // пропускаем шапку и метаданные (они ВЫШЕ таблицы, т.е. y >= headerBottomY)
    if (line.y >= columnConfig.headerBottomY) continue;
    for (const it of line.items) {
      const t = (it.str || '').trim();
      if (!t) continue;
      const centerX = it.x + (it.w || 0) / 2;
      // Кандидаты: токены, начинающиеся правее центра заголовка «адрес»,
      // но с центром левее границы — это и есть «заблудшие» комменты
      if (centerX >= addrB.headerX && centerX < b0 && it.x > addrB.headerX) starts.push(it.x);
    }
  }
  if (!starts.length) return;
  const minX = Math.min(...starts);
  // Предохранитель: сдвигаем границу только если большинство кандидатов прижаты
  // к одному левому краю (текст колонки прижат влево). При отцентрованном тексте
  // края разъезжаются — тогда остаётся прежнее поведение
  const atEdge = starts.filter((x) => x - minX <= 3).length;
  if (atEdge < Math.max(2, Math.ceil(starts.length / 2))) return;
  const candidate = minX - 4;
  if (candidate > addrB.headerX && candidate < addrB.right) {
    addrB.right = candidate;
    // левую границу комментария тоже сдвигаем — иначе токены между старой
    // и новой границей выпадут из обеих колонок
    const comB = columnConfig.bounds.find((b) => b.key === 'comment');
    if (comB) comB.left = candidate;
  }
}

function extractMeta(lines, headerTopY) {
  const topText = lines
    .filter((l) => l.y > headerTopY)
    .map((l) => l.items.map((i) => i.str).join(' '))
    .join('\n');

  const meta = {
    date: '',
    route: '',
    courier: '',
    vehicle: '',
    shift: '',
    shiftId: ''
  };

  const dateMatch = topText.match(/дата\s+(\d{4}-\d{2}-\d{2})/i);
  if (dateMatch) meta.date = dateMatch[1];

  const routeMatch = topText.match(/маршрут\s+([^\n]+?)(?:\s+автомобиль|\n|$)/i);
  if (routeMatch) meta.route = routeMatch[1].trim();

  const specMatch = topText.match(/специалист\s+([^\n]+?)(?:\s+Смена:|\n|$)/i);
  if (specMatch) meta.courier = specMatch[1].trim();

  const carMatch = topText.match(/автомобиль\s+([^\n]+?)(?:\s+Уникальный|\n|$)/i);
  if (carMatch) meta.vehicle = carMatch[1].trim();

  const shiftMatch = topText.match(/Смена:\s*([^\n]+)/i);
  if (shiftMatch) meta.shift = shiftMatch[1].trim();

  const shiftIdMatch = topText.match(/Уникальный номер смены:\s*([A-Z0-9-]+)/i);
  if (shiftIdMatch) meta.shiftId = shiftIdMatch[1].trim();

  return meta;
}

function cleanComment(raw) {
  if (!raw) return '';
  let text = raw.replace(/;+/g, '').replace(/\s+/g, ' ').trim();
  // Deduplicate repeated "г. Пермь, ул. X, 53: г. Пермь, ул. X, 53:" prefixes
  const parts = text.split(':').map((p) => p.trim()).filter(Boolean);
  if (parts.length > 2) {
    const unique = [];
    for (const p of parts) {
      if (!unique.includes(p)) unique.push(p);
    }
    text = unique.join(': ');
  }
  return text;
}

function parseDays(val) {
  if (!val) return 0;
  if (val.includes('<')) return 0.5;
  const n = parseInt(val.replace(/[^\d]/g, ''), 10);
  return Number.isFinite(n) ? n : 0;
}

function parseNum(val) {
  if (!val) return 0;
  const n = parseInt(val.replace(/[^\d]/g, ''), 10);
  return Number.isFinite(n) ? n : 0;
}

export async function parseRoutePdf(file) {
  const pdfjs = await getPdfJs();
  const buffer = await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data: buffer }).promise;

  let columnConfig = null;
  let meta = { date: '', route: '', courier: '', vehicle: '', shift: '', shiftId: '' };
  const orders = [];
  let currentOrder = null;
  let pendingTop = { address: '', client: '', comment: '' };
  let unparsedCount = 0;
  const warnings = [];

  const pagesLines = [];
  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const items = content.items.map((it) => ({
      str: it.str,
      x: it.transform[4],
      y: it.transform[5],
      w: it.width || 0
    }));

    const lines = groupItemsByY(items, 5);
    pagesLines.push(lines);

    if (pageNum === 1) {
      columnConfig = detectColumns(lines);
      if (columnConfig) {
        meta = extractMeta(lines, columnConfig.headerBottomY + 20);
      }
    }
  }

  if (!columnConfig) {
    throw new Error(
      'Не удалось распознать таблицу маршрутного листа. Убедитесь, что PDF содержит колонки «заказ», «клиент», «адрес».'
    );
  }

  // Уточняем границу «адрес | комментарии» по данным со ВСЕХ страниц
  refineCommentBoundary(columnConfig, pagesLines.flat());

  for (let pageNum = 1; pageNum <= pagesLines.length; pageNum++) {
    const lines = pagesLines[pageNum - 1];
    for (const line of lines) {
      if (pageNum === 1 && line.y >= columnConfig.headerBottomY) continue;

      const joined = line.items.map((i) => i.str).join(' ').trim();
      if (
        !joined ||
        joined.startsWith('С маршрутом ознакомлен') ||
        joined.includes('количеством и составом ТМЦ') ||
        joined.includes('получение подтверждаю') ||
        joined.includes('(подпись/ФИО)') ||
        /^_{3,}/.test(joined)
      ) {
        continue;
      }

      // Map items to columns
      const cells = {};
      for (const item of line.items) {
        const centerX = item.x + (item.w || 0) / 2;
        const col = columnConfig.bounds.find((b) => centerX >= b.left && centerX < b.right);
        if (col) {
          cells[col.key] = (cells[col.key] ? cells[col.key] + ' ' : '') + item.str.trim();
        }
      }

      const numVal = (cells.num || '').trim();
      const orderVal = (cells.order || '').trim();
      const packVal = (cells.pack || '').trim();

      const isNewOrder = /^\d+$/.test(numVal) || /^[A-Z]{2}\d{4,}-\d+/i.test(orderVal);
      const isPackSubRow = !isNewOrder && /^[A-Z0-9]{8,}$/i.test(packVal);

      if (isNewOrder) {
        const initAddr = [pendingTop.address, (cells.address || '').trim()].filter(Boolean).join(' ');
        const initClient = [pendingTop.client, (cells.client || '').trim()].filter(Boolean).join(' ');
        const initComment = [pendingTop.comment, (cells.comment || '').trim()].filter(Boolean).join(' ');
        pendingTop = { address: '', client: '', comment: '' };

        currentOrder = {
          num: parseInt(numVal, 10) || orders.length + 1,
          orderId: orderVal,
          packs: packVal ? [{ code: packVal, price: parseNum(cells.price), qty: parseNum(cells.qty) || 1 }] : [],
          client: initClient,
          phone: (cells.phone || '').trim(),
          totalPrice: parseNum(cells.price),
          totalQty: parseNum(cells.qty) || 1,
          daysOnWarehouse: parseDays(cells.days),
          deliveryAttempts: parseNum(cells.attempts),
          interval: (cells.interval || '').trim() || 'Не указан',
          address: initAddr,
          comment: initComment
        };
        orders.push(currentOrder);
      } else if (isPackSubRow && currentOrder) {
        const price = parseNum(cells.price);
        const qty = parseNum(cells.qty) || 1;
        currentOrder.packs.push({ code: packVal, price, qty });
        currentOrder.totalPrice += price;
        currentOrder.totalQty += qty;
      } else if (currentOrder) {
        // Only treat a wrapped address line as belonging to the NEXT vertically-centered row
        // if currentOrder already has an address AND the line explicitly starts with a city/village prefix.
        const addrText = (cells.address || '').trim();
        const looksLikeNewCityStart = /^(?:г\.?\s+[А-ЯЁ][а-яё-]+|Пермь|деревня\s+[А-ЯЁ][а-яё-]+|Кондратово)\s*,/i.test(
          addrText
        );
        if (addrText && currentOrder.address && looksLikeNewCityStart) {
          pendingTop.address = [pendingTop.address, addrText].filter(Boolean).join(' ');
          if (cells.client) pendingTop.client = [pendingTop.client, cells.client.trim()].filter(Boolean).join(' ');
          if (cells.comment) pendingTop.comment = [pendingTop.comment, cells.comment.trim()].filter(Boolean).join(' ');
        } else {
          if (cells.client) currentOrder.client = `${currentOrder.client} ${cells.client}`.trim();
          if (addrText) currentOrder.address = `${currentOrder.address} ${addrText}`.trim();
          if (cells.comment) currentOrder.comment = `${currentOrder.comment} ${cells.comment}`.trim();
          if (cells.phone && !currentOrder.phone.includes(cells.phone)) {
            currentOrder.phone = `${currentOrder.phone} ${cells.phone}`.trim();
          }
          if (cells.interval && currentOrder.interval === 'Не указан') {
            currentOrder.interval = cells.interval.trim();
          }
        }
      } else {
        unparsedCount += 1;
        if (warnings.length < 20) warnings.push('строка без заказа: ' + joined.slice(0, 80));
      }
    }
  }

  // Final cleanup on all orders
  for (const order of orders) {
    order.comment = cleanComment(order.comment);
    order.address = order.address.replace(/\s+/g, ' ').trim();
    order.client = order.client.replace(/\s+/g, ' ').trim();
    order.interval = order.interval.replace(/\s*-\s*/, ' - ');
  }

  meta.unparsedCount = unparsedCount;
  meta.warnings = warnings;

  return { meta, orders };
}
