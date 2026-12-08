'use strict';

const express = require('express');
const Config = require('../models/Config');
const { getDealStopConfig, getDealStopStateUpdatedAt, getDealStopStateField, clearAppConfigCache } = require('../services/configService');
// Moi shop 1 bang Dong deal rieng (shop chinh / shop do nam role qashop)
const { getShopScopeFromReq } = require('../services/posShopService');

const router = express.Router();
const DEAL_STOP_ROW_TEXT_LIMIT = 500;
const DEAL_STOP_ORDER_SIZE_FIELDS = ['orderSizeS', 'orderSizeM', 'orderSizeL', 'orderSizeXL', 'orderSizeFZ'];
const DEAL_STOP_FAST_SAVE_FIELDS = [...DEAL_STOP_ORDER_SIZE_FIELDS, 'ghiChu'];
const DEAL_STOP_ROWS_LIMIT = 5000;
const DEAL_STOP_DIRECT_INPUT_CODE_LIMIT = 30000;
const DEAL_STOP_RETURN_RATE_DAYS_DEFAULT = 45;

// PATCH /state/row (luu nhanh 1 dong) va PUT /state (luu toan bo bang) deu doc-sua-ghi
// ca document Config, khong atomic. Neu 2 request chay xen ke (vd server dang tai
// nang), request nao ghi sau se de-doc-de-ghi lai gia tri cu, xoa mat thay doi cua
// request truoc (vd: ghi chu vua luu bi PUT ghi de ve rong). Xep hang de tuan tu hoa
// tat ca doc-sua-ghi tren document nay, tranh 2 request chong lan.
let dealStopWriteQueue = Promise.resolve();

function enqueueDealStopWrite(task) {
  const result = dealStopWriteQueue.then(task, task);
  dealStopWriteQueue = result.catch(() => {});
  return result;
}

function toPlainObject(value, fallback = {}) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : fallback;
}

function normalizeDealStopCode(value = '') {
  return String(value || '').trim().toUpperCase().replace(/\s+/g, '');
}

function toBoundedText(value = '', limit = DEAL_STOP_ROW_TEXT_LIMIT) {
  return String(value ?? '').slice(0, limit);
}

function normalizeDealStopStateRowsByTab(value = {}) {
  const rowsByTab = toPlainObject(value);
  return Object.fromEntries(
    Object.entries(rowsByTab).map(([tabId, rows]) => [
      String(tabId || '').slice(0, 100),
      Array.isArray(rows) ? rows.slice(0, DEAL_STOP_ROWS_LIMIT) : []
    ]).filter(([tabId]) => Boolean(tabId))
  );
}

// Ghi chu + order size luu rieng theo ma SP: { [tabId]: { [ma]: { ghiChu, orderSizeS, ... } } }.
// rowsByTab bi cat o DEAL_STOP_ROWS_LIMIT dong (~540 byte/dong, document Config toi da
// 16MB) - ma moi nam ngoai 5000 dong dau bi cat khi PUT ca bang, lam mat ghi chu vua
// PATCH. Map nay nho (chi ma co du lieu) nen khong bi cat theo so dong.
function pickDirectInputFields(row = {}, { keepEmpty = false } = {}) {
  const source = toPlainObject(row);
  const entry = {};
  DEAL_STOP_FAST_SAVE_FIELDS.forEach(field => {
    const limit = field === 'ghiChu' ? DEAL_STOP_ROW_TEXT_LIMIT : 100;
    const value = toBoundedText(source[field] ?? '', limit);
    if (keepEmpty || value.trim()) entry[field] = value;
  });
  return entry;
}

function normalizeDealStopDirectInputByTab(value = {}) {
  const byTab = toPlainObject(value);
  return Object.fromEntries(
    Object.entries(byTab).map(([tabId, byCode]) => [
      String(tabId || '').slice(0, 100),
      Object.fromEntries(
        Object.entries(toPlainObject(byCode))
          .map(([code, entry]) => [normalizeDealStopCode(code), pickDirectInputFields(entry)])
          .filter(([code, entry]) => Boolean(code) && Object.keys(entry).length > 0)
          .slice(0, DEAL_STOP_DIRECT_INPUT_CODE_LIMIT)
      )
    ]).filter(([tabId]) => Boolean(tabId))
  );
}

// Map day du = gia tri tu cac dong cu (du lieu truoc khi co map rieng) + map rieng
// de len tren (map rieng luon la ban moi nhat).
function buildDirectInputByTab(state = {}) {
  const rowsByTab = toPlainObject(state.rowsByTab);
  const directByTab = normalizeDealStopDirectInputByTab(state.directInputByTab);
  const tabIds = new Set([...Object.keys(rowsByTab), ...Object.keys(directByTab)]);
  const result = {};
  tabIds.forEach(tabId => {
    const fromRows = {};
    (Array.isArray(rowsByTab[tabId]) ? rowsByTab[tabId] : []).forEach(row => {
      const code = normalizeDealStopCode(row?.ma);
      const entry = pickDirectInputFields(row);
      if (code && Object.keys(entry).length) fromRows[code] = entry;
    });
    result[tabId] = { ...fromRows, ...(directByTab[tabId] || {}) };
  });
  return normalizeDealStopDirectInputByTab(result);
}

function normalizeDealStopOrderState(value = {}) {
  const state = toPlainObject(value);
  const actualQtyByCode = toPlainObject(state.actualQtyByCode);
  const cleanActualQtyByCode = Object.fromEntries(
    Object.entries(actualQtyByCode)
      .map(([code, qty]) => [String(code || '').trim().toUpperCase().replace(/\s+/g, ''), Number(qty || 0)])
      .filter(([code, qty]) => Boolean(code) && Number.isFinite(qty) && qty >= 0)
      .slice(0, 10000)
  );

  return {
    dataVersion: Number(state.dataVersion || 0) || 0,
    config: toPlainObject(state.config),
    columnVisibility: toPlainObject(state.columnVisibility),
    staffList: Array.isArray(state.staffList) ? state.staffList.slice(0, 200) : [],
    hiddenCodes: Array.isArray(state.hiddenCodes)
      ? [...new Set(state.hiddenCodes.map(code => String(code || '').trim().toUpperCase().replace(/\s+/g, '')).filter(Boolean))].slice(0, 10000)
      : [],
    actualQtyByCode: cleanActualQtyByCode,
    // So ngay cua cot "TL hoan N ngay" (dung chung cho ca nhom). 0 = chua dat -> client dung mac dinh.
    returnRateDays: Math.min(3650, Math.max(0, Math.floor(Number(state.returnRateDays) || 0))),
    rowsByTab: normalizeDealStopStateRowsByTab(state.rowsByTab),
    directInputByTab: normalizeDealStopDirectInputByTab(state.directInputByTab),
    updatedAt: state.updatedAt || '',
    updatedBy: state.updatedBy || ''
  };
}

function normalizeDealStopRowPatch(row = {}, existingRow = {}, code = '') {
  const rowPatch = toPlainObject(row);
  const currentRow = toPlainObject(existingRow);
  const nextRow = {
    ...currentRow,
    ...rowPatch,
    ma: code || normalizeDealStopCode(rowPatch.ma || currentRow.ma),
    id: toBoundedText(rowPatch.id || currentRow.id || `source-${code}`, 150)
  };

  DEAL_STOP_ORDER_SIZE_FIELDS.forEach(field => {
    nextRow[field] = toBoundedText(
      Object.prototype.hasOwnProperty.call(rowPatch, field)
        ? rowPatch[field]
        : currentRow[field],
      100
    );
  });

  if (Object.prototype.hasOwnProperty.call(rowPatch, 'ghiChu') || Object.prototype.hasOwnProperty.call(currentRow, 'ghiChu')) {
    nextRow.ghiChu = toBoundedText(
      Object.prototype.hasOwnProperty.call(rowPatch, 'ghiChu') ? rowPatch.ghiChu : currentRow.ghiChu
    );
  }

  if (!Number.isFinite(Number(nextRow.slKhachDat)) || Number(nextRow.slKhachDat) < 2) {
    nextRow.slKhachDat = 2;
  }

  return nextRow;
}

// So ngay cua cot "TL hoan N ngay" (dat o bang dong deal) - endpoint nhe cho Dashboard,
// khong phai tai ca state (rowsByTab rat nang) chi de lay 1 con so.
router.get('/return-rate-days', async (req, res) => {
  try {
    const config = await getDealStopConfig({ scope: getShopScopeFromReq(req) });
    const days = normalizeDealStopOrderState(config?.dealStopOrderState || {}).returnRateDays;
    res.json({ ok: true, returnRateDays: days > 0 ? days : DEAL_STOP_RETURN_RATE_DAYS_DEFAULT });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Luu rieng so ngay TL hoan (PUT /state bo qua truong nay - xem comment o do).
router.put('/return-rate-days', async (req, res) => {
  try {
    const days = Math.floor(Number(req.body?.returnRateDays));
    if (!Number.isFinite(days) || days < 1 || days > 3650) {
      return res.status(400).json({ error: 'So ngay khong hop le (1 - 3650)' });
    }

    const scope = getShopScopeFromReq(req);
    const stateField = getDealStopStateField(scope);
    const result = await enqueueDealStopWrite(async () => {
      const now = new Date();
      const config = await getDealStopConfig({ fresh: true, scope });
      const currentState = normalizeDealStopOrderState(config?.dealStopOrderState || {});
      const updatedAt = now.toISOString();
      // Chi $set 2 truong con, khong ghi lai ca state
      await Config.findOneAndUpdate(
        { key: 'app' },
        {
          $set: {
            [`${stateField}.returnRateDays`]: days,
            [`${stateField}.updatedAt`]: updatedAt,
            updatedAt: now
          }
        },
        { upsert: true }
      ).lean();
      clearAppConfigCache();
      return { previousUpdatedAt: currentState.updatedAt || '', updatedAt };
    });

    res.json({
      ok: true,
      returnRateDays: days,
      state: { updatedAt: result.updatedAt },
      previousUpdatedAt: result.previousUpdatedAt
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Client poll 30s chi de biet co ai vua luu khong -> tra moc updatedAt (vai byte) thay vi ca state ~3MB
router.get('/state/version', async (req, res) => {
  try {
    res.json({ ok: true, updatedAt: await getDealStopStateUpdatedAt(getShopScopeFromReq(req)) });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/state', async (req, res) => {
  try {
    const config = await getDealStopConfig({ scope: getShopScopeFromReq(req) });
    const rawState = config?.dealStopOrderState || {};
    const state = normalizeDealStopOrderState(rawState);
    state.directInputByTab = buildDirectInputByTab(rawState);
    res.json({ ok: true, state });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

async function saveDealStopRow(req, res) {
  try {
    const tabId = String(req.body?.tabId || '').slice(0, 100);
    const rowPatch = toPlainObject(req.body?.row);
    const code = normalizeDealStopCode(req.body?.ma || rowPatch.ma);

    if (!tabId || !code) {
      return res.status(400).json({ error: 'Thieu tab hoac ma san pham' });
    }

    const { state, nextRow, previousUpdatedAt } = await enqueueDealStopWrite(async () => {
      const now = new Date();
      // Bat buoc doc du lieu moi nhat (khong dung cache) vi day la thao tac
      // doc-sua-ghi: doc cache cu se lam mat thay doi cua request truoc do
      // (vd: ghi chu vua luu bi ghi de nguoc lai gia tri cu).
      const config = await getDealStopConfig({ fresh: true, scope: getShopScopeFromReq(req) });
      const currentState = normalizeDealStopOrderState(config?.dealStopOrderState || {});
      const rowsByTab = normalizeDealStopStateRowsByTab(currentState.rowsByTab);
      const currentRows = Array.isArray(rowsByTab[tabId]) ? rowsByTab[tabId] : [];
      const rowIndex = currentRows.findIndex(row => normalizeDealStopCode(row?.ma) === code);
      const directInputByTab = buildDirectInputByTab(currentState);
      const tabDirectInput = directInputByTab[tabId] || {};
      // Gia tri hien tai cua cac truong nhanh lay tu map rieng (ban moi nhat), ke ca
      // khi dong da bi cat khoi rowsByTab.
      const baseRow = {
        ...(rowIndex >= 0 ? currentRows[rowIndex] : {}),
        ...pickDirectInputFields(tabDirectInput[code] || {}, { keepEmpty: true })
      };
      const nextRow = normalizeDealStopRowPatch(rowPatch, baseRow, code);
      const nextRows = rowIndex >= 0
        ? currentRows.map((row, index) => (index === rowIndex ? nextRow : row))
        // Them vao CUOI (dung thu tu client dang hien: ma moi nam cuoi bang). Truoc day
        // chen len dau -> F5 xong dong nhay len dau nhom, tuong ghi chu bi mat. Neu da du
        // DEAL_STOP_ROWS_LIMIT dong thi dong nay khong vao rowsByTab, ghi chu van nam
        // trong directInputByTab va client tu ghep lai.
        : [...currentRows, nextRow].slice(0, DEAL_STOP_ROWS_LIMIT);

      const state = normalizeDealStopOrderState({
        ...currentState,
        rowsByTab: {
          ...rowsByTab,
          [tabId]: nextRows
        },
        directInputByTab: {
          ...directInputByTab,
          [tabId]: {
            ...tabDirectInput,
            [code]: pickDirectInputFields(nextRow)
          }
        },
        updatedAt: now.toISOString(),
        updatedBy: String(req.currentUser?.displayName || req.currentUser?.username || '').trim()
      });

      await Config.findOneAndUpdate(
        { key: 'app' },
        {
          $set: {
            [getDealStopStateField(getShopScopeFromReq(req))]: state,
            updatedAt: now
          }
        },
        { upsert: true, new: true }
      ).lean();
      clearAppConfigCache();

      return { state, nextRow, previousUpdatedAt: currentState.updatedAt || '' };
    });

    // previousUpdatedAt: moc updatedAt cua server ngay truoc lan ghi nay - client dung
    // de biet giua chung co nguoi khac ghi hay khong (neu co thi van phai keo ve).
    res.json({ ok: true, state, row: nextRow, previousUpdatedAt });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
}

router.patch('/state/row', saveDealStopRow);
// navigator.sendBeacon() luon gui bang POST (khong ho tro PATCH/header tuy chinh),
// dung de flush ghi chu/dong dang go do khi thoat trang (F5) mot cach dang tin cay
// hon fetch(keepalive:true) - xem sendDealStopRowKeepalive o client.
router.post('/state/row/beacon', saveDealStopRow);

function preserveFastSaveFields(incomingRowsByTab = {}, currentRowsByTab = {}, directInputByTab = {}) {
  return Object.fromEntries(
    Object.entries(incomingRowsByTab).map(([tabId, rows]) => {
      const currentRows = Array.isArray(currentRowsByTab[tabId]) ? currentRowsByTab[tabId] : [];
      const currentByCode = new Map(currentRows.map(row => [normalizeDealStopCode(row?.ma), row]));
      const tabDirectInput = directInputByTab[tabId] || {};

      const mergedRows = rows.map(row => {
        const code = normalizeDealStopCode(row?.ma);
        const directEntry = tabDirectInput[code];
        if (directEntry) {
          return { ...row, ...pickDirectInputFields(directEntry, { keepEmpty: true }) };
        }
        const currentRow = currentByCode.get(code);
        if (!currentRow) return row;

        const merged = { ...row };
        DEAL_STOP_FAST_SAVE_FIELDS.forEach(field => {
          merged[field] = currentRow[field] ?? '';
        });
        return merged;
      });

      return [tabId, mergedRows];
    })
  );
}

router.put('/state', async (req, res) => {
  try {
    const result = await enqueueDealStopWrite(async () => {
      const now = new Date();
      // Tuong tu PATCH /state/row: phai doc fresh, khong dung cache 30s, neu
      // khong preserveFastSaveFields ben duoi se lay nham gia tri ghiChu/orderSize
      // cu tu cache va ghi de len ban vua duoc PATCH luu ngay truoc do. Doc va ghi
      // deu nam trong enqueueDealStopWrite de khong chong lan voi PATCH /state/row
      // dang chay song song (xem comment tren dealStopWriteQueue).
      const config = await getDealStopConfig({ fresh: true, scope: getShopScopeFromReq(req) });
      const currentState = normalizeDealStopOrderState(config?.dealStopOrderState || {});
      const incomingState = normalizeDealStopOrderState(req.body?.state || {});
      const directInputByTab = buildDirectInputByTab(currentState);

      const state = normalizeDealStopOrderState({
        ...incomingState,
        // Cac truong orderSize* va ghiChu duoc luu rieng qua PATCH /state/row voi do tre thap hon,
        // nen gia tri tren server luon moi hon snapshot day du tu client. Giu nguyen
        // gia tri server de tranh bi ghi de boi snapshot cu (vd: tu dong refresh nguon).
        rowsByTab: preserveFastSaveFields(incomingState.rowsByTab, currentState.rowsByTab, directInputByTab),
        // Map ghi chu/order size chi duoc sua qua PATCH /state/row, khong lay tu client.
        directInputByTab,
        // So ngay TL hoan chi sua qua PUT /return-rate-days. Khong lay tu snapshot client:
        // tab nao dang mo ban cu (chua F5) cu 60s tu luu ca bang se ghi de ve mac dinh 45.
        returnRateDays: currentState.returnRateDays,
        updatedAt: now.toISOString(),
        updatedBy: String(req.currentUser?.displayName || req.currentUser?.username || '').trim()
      });

      await Config.findOneAndUpdate(
        { key: 'app' },
        {
          $set: {
            [getDealStopStateField(getShopScopeFromReq(req))]: state,
            updatedAt: now
          }
        },
        { upsert: true, new: true }
      ).lean();
      clearAppConfigCache();

      return { state, previousUpdatedAt: currentState.updatedAt || '' };
    });

    res.json({ ok: true, ...result });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
module.exports.normalizeDealStopOrderState = normalizeDealStopOrderState;
