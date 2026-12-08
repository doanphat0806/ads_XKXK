import React from 'react';
import { toast } from 'react-toastify';
import ConfirmDialog from '../components/Common/ConfirmDialog';
import OrderTable from '../components/Table/OrderTable';
import ColumnToggle from '../components/Toolbar/ColumnToggle';
import ExportButton from '../components/Toolbar/ExportButton';
import SearchBar from '../components/Toolbar/SearchBar';
import StatsCards from '../components/Toolbar/StatsCards';
import { useChuaCoConfig } from '../hooks/useChuaCoConfig';
import { useColorRules } from '../hooks/useColorRules';
import { useOrderTable } from '../hooks/useOrderTable';
import { api, apiUrl, getAuthToken } from '../lib/api';
import {
  DEFAULT_COLUMN_VISIBILITY,
  DEFAULT_STAFF_LIST,
  EDITABLE_COLUMNS,
  NUMERIC_COLUMNS,
  ORDER_COLUMN_CONFIG,
  PERCENT_COLUMNS,
  TAB_OPTIONS,
  getReturnRateDaysHeader,
  normalizeReturnRateDays,
  parseStaffPrefixes
} from '../types/order.types';
import { DEFAULT_CONFIG } from '../types/chuaCoConfig.types';
import { parsePercentInput, recalculateRow, toSafeNumber } from '../utils/calculations';
import {
  loadChuaCoConfig,
  loadColumnVisibility,
  loadDealStopActualQtyByCode,
  loadDealStopDataVersion,
  loadHiddenCodes,
  loadRowsByTab,
  loadStaffList
} from '../utils/configStorage';
import { exportOrdersToExcel } from '../utils/excelExport';
import { loadXlsx } from '../utils/loadXlsx';

// Modal chi dung khi bam nut -> tai rieng, khong nam trong chunk trang
const AddOrderModal = React.lazy(() => import('../components/Settings/AddOrderModal'));
const ChuaCoSettings = React.lazy(() => import('../components/Settings/ChuaCoSettings'));
const StaffSettings = React.lazy(() => import('../components/Settings/StaffSettings'));

// true tu lan mo dau tien tro di: modal lazy chi mount khi can, sau do giu mount nhu cu (giu hieu ung dong)
function useOpenedOnce(open) {
  const [opened, setOpened] = React.useState(open);
  if (open && !opened) setOpened(true);
  return opened || open;
}

const DEAL_STOP_STATE_API = '/deal-stop/state';
const DEAL_STOP_DATA_VERSION = 4;
const DEAL_STOP_AUTO_REFRESH_MS = 60 * 1000;
const DEAL_STOP_STATE_POLL_MS = 30 * 1000;
const DEAL_STOP_ROW_SAVE_DEBOUNCE_MS = 250;
const SOURCE_OVERRIDE_COLUMNS = new Set(['slKhachDat', 'tiLeHoan', 'dangGuiHang', 'tongDaShip', 'slHuy']);
const DIRECT_INPUT_COLUMNS = new Set(['orderSizeS', 'orderSizeM', 'orderSizeL', 'orderSizeXL', 'orderSizeFZ']);

// Cache o cap module - song suot phien lam viec trong tab trinh duyet (mat khi F5),
// giup nhung lan sau vao lai trang nay (chuyen tab trong app) hien du lieu ngay
// thay vi phai cho goi lai Google Sheet (thuong mat vai giay). Du lieu van duoc
// lam moi ngam o nen ngay sau do qua loadSourceRows() nhu binh thuong.
let dealStopSourceRowsCache = null;

function getDefaultExpanded(staffList) {
  return staffList.reduce((acc, staff) => {
    acc[staff.prefix] = false;
    return acc;
  }, {});
}

function getNextEditableCell(visibleColumns, rows, currentRowId, currentColumnId) {
  const editableVisibleColumns = visibleColumns.filter(column => EDITABLE_COLUMNS.includes(column.id));
  const rowIndex = rows.findIndex(row => row.id === currentRowId);
  const columnIndex = editableVisibleColumns.findIndex(column => column.id === currentColumnId);
  if (rowIndex < 0 || columnIndex < 0) return null;

  if (columnIndex + 1 < editableVisibleColumns.length) {
    return { rowId: rows[rowIndex].id, columnId: editableVisibleColumns[columnIndex + 1].id };
  }
  if (rowIndex + 1 < rows.length) {
    return { rowId: rows[rowIndex + 1].id, columnId: editableVisibleColumns[0].id };
  }
  return null;
}

function normalizeCode(value) {
  return String(value || '').trim().toUpperCase().replace(/\s+/g, '');
}

const DIRECT_SAVE_FIELDS = ['orderSizeS', 'orderSizeM', 'orderSizeL', 'orderSizeXL', 'orderSizeFZ', 'ghiChu'];

// Chi gui dung cac truong vua sua. Truoc day moi lan luu 1 o (vd: size S) deu gui
// kem ca ghiChu + cac size khac dang co o may minh - neu may nay chua dong bo ghi
// chu nguoi khac vua nhap thi PATCH se ghi de ghi chu do ve rong (mat ghi chu).
function getDirectInputRowPayload(row = {}, fields = DIRECT_SAVE_FIELDS) {
  const payload = {
    id: row.id,
    ma: row.ma,
    slKhachDat: row.slKhachDat
  };
  fields.forEach(field => {
    payload[field] = row[field] ?? '';
  });
  return payload;
}

// Ap map ghi chu/order size rieng tu server (state.directInputByTab[tab]) vao cac dong.
// Map nay la ban chuan cho cac truong nhanh, ke ca voi ma nam ngoai 5000 dong ma
// server luu trong rowsByTab.
function applyDirectInputToRows(rows = [], tabDirectInput = {}, config, isLocked = () => false) {
  if (!tabDirectInput || !Object.keys(tabDirectInput).length) return rows;
  return rows.map(row => {
    const code = normalizeCode(row.ma);
    const entry = tabDirectInput[code];
    if (!entry || isLocked(row, code)) return row;
    let changed = false;
    const nextRow = { ...row };
    DIRECT_SAVE_FIELDS.forEach(field => {
      const value = entry[field] ?? '';
      if ((row[field] ?? '') !== value) {
        nextRow[field] = value;
        changed = true;
      }
    });
    return changed ? recalculateRow(nextRow, config) : row;
  });
}

function sendDealStopRowKeepalive(activeTab, entry = {}) {
  if (typeof window === 'undefined') return;
  const row = entry.row || {};
  const token = getAuthToken();
  const payload = {
    tabId: activeTab,
    ma: normalizeCode(row.ma),
    row: getDirectInputRowPayload(row, entry.fields || DIRECT_SAVE_FIELDS),
    // navigator.sendBeacon() khong cho dat header Authorization, nen kem token
    // vao body - server chap nhan token qua body lam fallback (xem getBearerToken).
    token
  };

  // sendBeacon duoc trinh duyet dam bao gui khi rung beforeunload/F5, khac voi
  // fetch(keepalive:true) chi la best-effort va co the bi huy khi trang dieu huong
  // ngay lap tuc - day la nguyen nhan ghi chu/dong moi hay bi mat khi F5 nhanh.
  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    try {
      const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
      const sent = navigator.sendBeacon(apiUrl('/deal-stop/state/row/beacon'), blob);
      if (sent) return;
    } catch {
      // Fall through to fetch keepalive below.
    }
  }

  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  try {
    window.fetch(apiUrl('/deal-stop/state/row'), {
      method: 'PATCH',
      headers,
      body: JSON.stringify(payload),
      keepalive: true
    }).catch(() => {});
  } catch {
    // Browsers can reject keepalive on shutdown; normal debounced saves still cover active tabs.
  }
}

function normalizeImportHeader(value = '') {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

function isActualQtyImportHeader(row = []) {
  const first = normalizeImportHeader(row[0]);
  const second = normalizeImportHeader(row[1]);
  return (
    (first.includes('ma') || first.includes('sku') || first.includes('code')) &&
    (second.includes('sl') || second.includes('so luong') || second.includes('thuc dat'))
  );
}

function parseActualQtyRows(rows = []) {
  const qtyByCode = {};

  rows.forEach((row, rowIndex) => {
    if (!Array.isArray(row) || row.length < 2) return;
    if (rowIndex === 0 && isActualQtyImportHeader(row)) return;

    const code = normalizeCode(row[0]);
    const rawQty = row[1];
    if (!code || rawQty === '' || rawQty === null || rawQty === undefined) return;

    const qty = toSafeNumber(rawQty);
    if (!Number.isFinite(qty) || qty < 0) return;

    qtyByCode[code] = Number(qtyByCode[code] || 0) + qty;
  });

  return qtyByCode;
}

async function readActualQtyImportFile(file) {
  const XLSX = await loadXlsx(file.name);
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) return {};

  const rows = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: '',
    blankrows: false
  });

  return parseActualQtyRows(rows);
}

function hasImportedActualQty(actualQtyByCode = {}, code = '') {
  return Object.prototype.hasOwnProperty.call(actualQtyByCode, normalizeCode(code));
}

function getRowActualQty(sourceRow = {}, actualQtyByCode = {}) {
  const code = normalizeCode(sourceRow.ma);
  const baseQty = Number(sourceRow.slThucDat || 0);
  return hasImportedActualQty(actualQtyByCode, code)
    ? baseQty + toSafeNumber(actualQtyByCode[code])
    : baseQty;
}

function getAllowedPrefixes(staffList) {
  return new Set(
    staffList.flatMap(staff => parseStaffPrefixes(staff.prefix))
  );
}

function pruneRowsByStaffList(rowsByTab, staffList) {
  const allowedPrefixes = getAllowedPrefixes(staffList);
  let removedCount = 0;
  let changed = false;

  const nextRowsByTab = Object.fromEntries(
    Object.entries(rowsByTab).map(([tabId, tabRows]) => {
      const filteredRows = tabRows.filter(row => {
        const code = normalizeCode(row.ma);
        const keep = Array.from(allowedPrefixes).some(prefix => code.startsWith(prefix));
        if (!keep) removedCount += 1;
        return keep;
      });

      if (filteredRows.length !== tabRows.length) {
        changed = true;
      }

      return [tabId, filteredRows];
    })
  );

  return { nextRowsByTab, removedCount, changed };
}

function getManualOverrides(row = {}) {
  return row._manualOverrides && typeof row._manualOverrides === 'object' && !Array.isArray(row._manualOverrides)
    ? row._manualOverrides
    : {};
}

function cleanManualOverrides(row = {}) {
  const manualOverrides = getManualOverrides(row);
  return Object.fromEntries(
    [...SOURCE_OVERRIDE_COLUMNS]
      .filter(field => manualOverrides[field] === true)
      .map(field => [field, true])
  );
}

function markManualOverride(row = {}, field = '') {
  if (!SOURCE_OVERRIDE_COLUMNS.has(field)) return row;

  return {
    ...row,
    _manualOverrides: {
      ...getManualOverrides(row),
      [field]: true
    }
  };
}

function mergeSourceRowsWithLocal(sourceRows, localRows, hiddenCodes, config, actualQtyByCode = {}, directInput = {}) {
  const hidden = new Set(hiddenCodes.map(normalizeCode));
  const localByCode = new Map(localRows.map(row => [normalizeCode(row.ma), row]));
  const sourceByCode = new Map(sourceRows.map(row => [normalizeCode(row.ma), row]));

  const buildMergedSourceRow = (sourceRow) => {
    const localRow = localByCode.get(normalizeCode(sourceRow.ma));
    const manualOverrides = cleanManualOverrides(localRow);
    // Ma chua co dong local (vd: nam ngoai 5000 dong server luu) thi lay ghi chu /
    // order size tu map rieng, khong de trong.
    const getLocalText = (field) => (
      localRow && Object.prototype.hasOwnProperty.call(localRow, field)
        ? localRow[field]
        : (directInput[normalizeCode(sourceRow.ma)]?.[field] ?? '')
    );
    const overrideNumber = (field, fallback) => (
      manualOverrides[field] === true && Object.prototype.hasOwnProperty.call(localRow || {}, field)
        ? toSafeNumber(localRow[field])
        : Number(fallback || 0)
    );

    return recalculateRow({
      ...sourceRow,
      ma: sourceRow.ma,
      ghiChu: getLocalText('ghiChu'),
      cpo: Number(sourceRow.cpo || 0),
      campaignAmount: Number(sourceRow.campaignAmount || 0),
      hasCampaign: Boolean(sourceRow.hasCampaign),
      slKhachDat: overrideNumber('slKhachDat', sourceRow.slKhachDat),
      slHuy: overrideNumber('slHuy', 0),
      slThucDat: getRowActualQty(sourceRow, actualQtyByCode),
      tiLeHoan: overrideNumber('tiLeHoan', sourceRow.tiLeHoan),
      daNhan: Number(sourceRow.daNhan || 0),
      dangHoan: Number(sourceRow.dangHoan || 0),
      daHoan: Number(sourceRow.daHoan || 0),
      giaoKhongThanh: Number(sourceRow.giaoKhongThanh || 0),
      dangGuiHang: overrideNumber('dangGuiHang', sourceRow.dangGuiHang),
      tongDaShip: overrideNumber('tongDaShip', sourceRow.tongDaShip),
      orderSizeS: getLocalText('orderSizeS'),
      orderSizeM: getLocalText('orderSizeM'),
      orderSizeL: getLocalText('orderSizeL'),
      orderSizeXL: getLocalText('orderSizeXL'),
      orderSizeFZ: getLocalText('orderSizeFZ'),
      _manualOverrides: manualOverrides
    }, config);
  };

  const buildLocalOnlyRow = (row) => recalculateRow(
    { ...row, slThucDat: getRowActualQty(row, actualQtyByCode) },
    config
  );

  // Giu nguyen thu tu dang hien thi tren man hinh (localRows) thay vi build
  // lai theo thu tu tu server moi lan merge - neu khong bang se tu "nhay"
  // lai vi tri moi khi co du lieu moi (auto-refresh 60s hoac an them ma).
  const seenCodes = new Set();
  const orderedRows = [];

  localRows.forEach(row => {
    const code = normalizeCode(row.ma);
    if (!code || hidden.has(code) || seenCodes.has(code)) return;
    seenCodes.add(code);
    const sourceRow = sourceByCode.get(code);
    orderedRows.push(sourceRow ? buildMergedSourceRow(sourceRow) : buildLocalOnlyRow(row));
  });

  // Ma moi hoan toan (chua tung xuat hien trong localRows) duoc them vao
  // cuoi bang, theo dung thu tu tra ve tu server.
  sourceRows.forEach(sourceRow => {
    const code = normalizeCode(sourceRow.ma);
    if (!code || hidden.has(code) || seenCodes.has(code)) return;
    seenCodes.add(code);
    orderedRows.push(buildMergedSourceRow(sourceRow));
  });

  return orderedRows;
}

function shallowRowsEqual(a = {}, b = {}) {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;

  return aKeys.every(key => {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    const av = a[key];
    const bv = b[key];
    if (av && bv && typeof av === 'object' && typeof bv === 'object') {
      return JSON.stringify(av) === JSON.stringify(bv);
    }
    return av === bv;
  });
}

// Merge dong tu server vao danh sach local theo ma SP, thay vi thay nguyen ca mang:
// - Dong dang duoc chinh sua / cho luu cuc bo thi giu nguyen ban local (khong bi ghi de giua chung).
// - Dong giong het thi giu nguyen tham chieu cu de React khong render lai (tranh "giat"/mat vi tri cuon).
// - Dong khac thi lay theo ban tu server, dong moi xuat hien tu server thi them vao.
function mergeRemoteRowsWithLocal(remoteRows = [], localRows = [], isRowLocked = () => false) {
  const remoteByCode = new Map(remoteRows.map(row => [normalizeCode(row.ma), row]));
  const seenCodes = new Set();
  const mergedRows = [];

  // Giu nguyen thu tu dang hien thi (localRows) thay vi xep lai theo thu tu
  // server tra ve - neu khong bang se "giat"/mat vi tri cuon moi lan dong bo 30s.
  localRows.forEach(localRow => {
    const code = normalizeCode(localRow.ma);
    if (seenCodes.has(code)) return;
    seenCodes.add(code);

    const remoteRow = remoteByCode.get(code);
    // Dong dang hien thi cuc bo ma server khong tra ve (bi loc do SL Khach Dat
    // < 2 tam thoi, hoac chua kip dong bo) van phai duoc giu lai - chi xoa dong
    // khi nguoi dung chu dong bam Xoa (luc do dong da bi loai khoi localRows tu
    // truoc, nen se khong con xuat hien o day nua).
    if (!remoteRow || isRowLocked(localRow, code)) {
      mergedRows.push(localRow);
      return;
    }

    mergedRows.push(shallowRowsEqual(localRow, remoteRow) ? localRow : remoteRow);
  });

  // Ma moi hoan toan tu server (chua tung co local) duoc them vao cuoi.
  remoteRows.forEach(remoteRow => {
    const code = normalizeCode(remoteRow.ma);
    if (seenCodes.has(code)) return;
    seenCodes.add(code);
    mergedRows.push(remoteRow);
  });

  return mergedRows;
}

function migrateDealStopRows(rows = [], currentVersion = 1) {
  if (currentVersion >= DEAL_STOP_DATA_VERSION) return rows;

  return rows.map(row => ({
    ...row,
    orderSizeS: '',
    orderSizeM: '',
    orderSizeL: '',
    orderSizeXL: '',
    orderSizeFZ: ''
  }));
}

function getLocalDealStopState(activeTab) {
  const storedDataVersion = loadDealStopDataVersion();
  return {
    dataVersion: DEAL_STOP_DATA_VERSION,
    config: loadChuaCoConfig(),
    columnVisibility: loadColumnVisibility(),
    staffList: loadStaffList(),
    hiddenCodes: loadHiddenCodes(),
    actualQtyByCode: loadDealStopActualQtyByCode(),
    returnRateDays: normalizeReturnRateDays(),
    rowsByTab: {
      [activeTab]: migrateDealStopRows(
        loadRowsByTab(activeTab, []).filter(row => Number(row.slKhachDat || 0) >= 2),
        storedDataVersion
      )
    }
  };
}

function normalizeRowsByTab(value, activeTab) {
  const rowsByTab = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const rows = Array.isArray(rowsByTab[activeTab]) ? rowsByTab[activeTab] : [];
  return {
    ...rowsByTab,
    [activeTab]: rows.filter(row => Number(row.slKhachDat || 0) >= 2)
  };
}

function normalizeDealStopState(state = {}, activeTab) {
  return {
    dataVersion: Number(state.dataVersion || DEAL_STOP_DATA_VERSION) || DEAL_STOP_DATA_VERSION,
    config: state.config && typeof state.config === 'object' ? state.config : DEFAULT_CONFIG,
    columnVisibility: { ...DEFAULT_COLUMN_VISIBILITY, ...(state.columnVisibility || {}) },
    staffList: Array.isArray(state.staffList) && state.staffList.length ? state.staffList : DEFAULT_STAFF_LIST,
    hiddenCodes: Array.isArray(state.hiddenCodes) ? state.hiddenCodes : [],
    actualQtyByCode: state.actualQtyByCode && typeof state.actualQtyByCode === 'object' && !Array.isArray(state.actualQtyByCode)
      ? state.actualQtyByCode
      : {},
    returnRateDays: normalizeReturnRateDays(state.returnRateDays),
    rowsByTab: normalizeRowsByTab(state.rowsByTab, activeTab)
  };
}

function hasPersistedDealStopState(state = {}, activeTab) {
  return Boolean(
    state?.config?.tiers ||
    Object.keys(state?.columnVisibility || {}).length ||
    (Array.isArray(state?.staffList) && state.staffList.length) ||
    (Array.isArray(state?.hiddenCodes) && state.hiddenCodes.length) ||
    Object.keys(state?.actualQtyByCode || {}).length ||
    (Array.isArray(state?.rowsByTab?.[activeTab]) && state.rowsByTab[activeTab].length)
  );
}

export default function DealStopOrders() {
  const { config, replaceConfig } = useChuaCoConfig();
  const colorRules = useColorRules();
  const activeTab = TAB_OPTIONS[0].id;
  const initialState = React.useMemo(() => getLocalDealStopState(activeTab), [activeTab]);

  const [staffList, setStaffList] = React.useState(() => initialState.staffList);
  const [actualQtyByCode, setActualQtyByCode] = React.useState(() => initialState.actualQtyByCode);
  const [rowsByTab, setRowsByTab] = React.useState(() => initialState.rowsByTab);
  const [hiddenCodes, setHiddenCodes] = React.useState(() => initialState.hiddenCodes);
  // So ngay cua cot "TL Hoan N Ngay" - luu chung trong state dong deal (ca nhom dung chung).
  const [returnRateDays, setReturnRateDays] = React.useState(() => initialState.returnRateDays);
  const [returnRateDaysInput, setReturnRateDaysInput] = React.useState(() => String(initialState.returnRateDays));
  const [searchInput, setSearchInput] = React.useState('');
  const [searchTerm, setSearchTerm] = React.useState('');
  const [sorting, setSorting] = React.useState([]);
  const [columnVisibility, setColumnVisibility] = React.useState(() => initialState.columnVisibility);
  const [groupExpanded, setGroupExpanded] = React.useState(() => getDefaultExpanded(staffList));
  const [editingCell, setEditingCell] = React.useState(null);
  const [editValue, setEditValue] = React.useState('');
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [staffOpen, setStaffOpen] = React.useState(false);
  const [addOrderOpen, setAddOrderOpen] = React.useState(false);
  const settingsMounted = useOpenedOnce(settingsOpen);
  const staffMounted = useOpenedOnce(staffOpen);
  const addOrderMounted = useOpenedOnce(addOrderOpen);
  const [deleteTargetRow, setDeleteTargetRow] = React.useState(null);
  const [exporting, setExporting] = React.useState(false);
  const [exportDone, setExportDone] = React.useState(false);
  const [importingActualQty, setImportingActualQty] = React.useState(false);
  const [sourceRows, setSourceRows] = React.useState(() => dealStopSourceRowsCache || []);
  const [stateReady, setStateReady] = React.useState(false);
  const [sourceLoaded, setSourceLoaded] = React.useState(() => Boolean(dealStopSourceRowsCache));
  // Chi dung 1 lan luc mount de merge cache cu vao rowsByTab ngay khi state san
  // sang - tranh man hinh "Dang tai..." moi lan quay lai trang trong cung phien.
  const initialSourceCacheRef = React.useRef(dealStopSourceRowsCache);
  const actualQtyInputRef = React.useRef(null);
  const latestStateRef = React.useRef(initialState);
  const saveTimerRef = React.useRef(null);
  const saveStateRequestRef = React.useRef(Promise.resolve());
  const remoteUpdatedAtRef = React.useRef('');
  const isSavingRef = React.useRef(false);
  const isReloadingRef = React.useRef(false);
  const pollTimerRef = React.useRef(null);
  const autoRefreshTimerRef = React.useRef(null);
  const rowSaveTimersRef = React.useRef(new Map());
  // code -> { row, fields: Set } : dong dang cho luu nhanh va cac truong can gui.
  const pendingDirectRowsRef = React.useRef(new Map());
  // Tang moi khi nguoi dung sua o tren bang - applyRemoteState dung de bo snapshot
  // GET da cu (lay truoc khi nguoi dung vua sua) thay vi ghi de len ban moi.
  const localEditSeqRef = React.useRef(0);
  // Map ghi chu/order size theo ma cua tab hien tai, lay tu server.
  const directInputRef = React.useRef({});

  // Ghi nhan updatedAt tu response cua chinh minh. Neu truoc lan ghi nay server da
  // co thay doi cua nguoi khac (previousUpdatedAt > moc dang biet) thi KHONG day
  // moc len, de nhip poll sau van keo thay doi do ve (truoc day moc bi day len nen
  // may nay khong bao gio thay ghi chu nguoi khac nhap -> roi ghi de no).
  const acknowledgeOwnWrite = React.useCallback((res) => {
    const nextUpdatedAt = res?.state?.updatedAt;
    if (!nextUpdatedAt) return;
    const previousUpdatedAt = res?.previousUpdatedAt || '';
    const knownUpdatedAt = remoteUpdatedAtRef.current;
    if (!knownUpdatedAt || !previousUpdatedAt || previousUpdatedAt <= knownUpdatedAt) {
      if (!knownUpdatedAt || nextUpdatedAt > knownUpdatedAt) {
        remoteUpdatedAtRef.current = nextUpdatedAt;
      }
    }
  }, []);

  const queuePendingDirectRow = React.useCallback((code, row, field) => {
    const previous = pendingDirectRowsRef.current.get(code);
    const fields = new Set(previous?.fields || []);
    if (field) fields.add(field);
    const entry = { row, fields };
    pendingDirectRowsRef.current.set(code, entry);
    localEditSeqRef.current += 1;
    return entry;
  }, []);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchTerm(searchInput.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  React.useEffect(() => {
    let cancelled = false;

    async function loadSharedState() {
      try {
        const data = await api('GET', DEAL_STOP_STATE_API, null, { timeoutMs: 60000 });
        const remoteState = data?.state || {};
        const nextState = normalizeDealStopState(
          hasPersistedDealStopState(remoteState, activeTab) ? remoteState : initialState,
          activeTab
        );
        if (cancelled) return;

        remoteUpdatedAtRef.current = remoteState.updatedAt || '';
        directInputRef.current = remoteState.directInputByTab?.[activeTab] || {};
        nextState.rowsByTab = {
          ...nextState.rowsByTab,
          [activeTab]: applyDirectInputToRows(nextState.rowsByTab[activeTab] || [], directInputRef.current, nextState.config)
        };
        replaceConfig(nextState.config);
        setStaffList(nextState.staffList);
        setActualQtyByCode(nextState.actualQtyByCode);
        setRowsByTab(nextState.rowsByTab);
        setHiddenCodes(nextState.hiddenCodes);
        setColumnVisibility(nextState.columnVisibility);
        setReturnRateDays(nextState.returnRateDays);
        setReturnRateDaysInput(String(nextState.returnRateDays));
        latestStateRef.current = nextState;
        setStateReady(true);

        if (!hasPersistedDealStopState(remoteState, activeTab) && hasPersistedDealStopState(initialState, activeTab)) {
          await api('PUT', DEAL_STOP_STATE_API, { state: nextState }, { timeoutMs: 60000 });
        }
      } catch (error) {
        if (!cancelled) {
          toast.error(`Không tải được dữ liệu Đóng deal dùng chung: ${error.message}`);
          setStateReady(false);
        }
      }
    }

    loadSharedState();
    return () => {
      cancelled = true;
    };
  }, [activeTab, initialState, replaceConfig]);

  React.useEffect(() => {
    latestStateRef.current = normalizeDealStopState({
      dataVersion: DEAL_STOP_DATA_VERSION,
      config,
      columnVisibility,
      staffList,
      hiddenCodes,
      actualQtyByCode,
      returnRateDays,
      rowsByTab
    }, activeTab);
  }, [activeTab, actualQtyByCode, columnVisibility, config, hiddenCodes, returnRateDays, rowsByTab, staffList]);

  const saveSharedState = React.useCallback((state, { silent = false } = {}) => {
    const nextState = normalizeDealStopState(state, activeTab);
    latestStateRef.current = nextState;
    isSavingRef.current = true;
    saveStateRequestRef.current = saveStateRequestRef.current
      .catch(() => {})
      .then(() => api('PUT', DEAL_STOP_STATE_API, { state: nextState }, { timeoutMs: 60000 }))
      .then(res => {
        acknowledgeOwnWrite(res);
      })
      .catch(error => {
        if (!silent) toast.error(`Lưu dữ liệu Đóng deal lỗi: ${error.message}`);
      })
      .finally(() => {
        isSavingRef.current = false;
      });
    return saveStateRequestRef.current;
  }, [acknowledgeOwnWrite, activeTab]);

  const scheduleSaveSharedState = React.useCallback(() => {
    if (!stateReady) return;
    // Danh dau "dang luu" ngay tu luc hen gio, khong doi den luc PUT that su chay:
    // trong 600ms debounce nay state cuc bo (vd: nhan vien vua them) da moi hon
    // server, neu poll 30s roi dung vao day thi applyRemoteState se lay ban cu tu
    // server va ghi de mat thay doi chua kip gui. Co flag thi poll bo qua nhip do.
    isSavingRef.current = true;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveSharedState(latestStateRef.current, { silent: true });
    }, 600);
  }, [saveSharedState, stateReady]);

  const saveDirectInputRow = React.useCallback((entry) => {
    const row = entry?.row;
    const code = normalizeCode(row?.ma);
    if (!code || !stateReady) return Promise.resolve();

    return api('PATCH', '/deal-stop/state/row', {
      tabId: activeTab,
      ma: code,
      row: getDirectInputRowPayload(row, [...entry.fields])
    }, { timeoutMs: 30000 })
      .then(res => {
        acknowledgeOwnWrite(res);
        if (res?.row) {
          const savedEntry = {};
          DIRECT_SAVE_FIELDS.forEach(field => {
            savedEntry[field] = res.row[field] ?? '';
          });
          directInputRef.current = { ...directInputRef.current, [code]: savedEntry };
        }
        // Chi xoa neu khong co ban moi hon duoc them vao trong luc request dang chay -
        // truoc day xoa luon ca ban moi hon, timer cua no thay rong nen bo qua -> mat chu.
        if (pendingDirectRowsRef.current.get(code) === entry) {
          pendingDirectRowsRef.current.delete(code);
        }
        return res;
      })
      .catch(error => {
        const current = pendingDirectRowsRef.current.get(code);
        if (!current) {
          pendingDirectRowsRef.current.set(code, entry);
        } else if (current !== entry) {
          entry.fields.forEach(field => current.fields.add(field));
        }
        throw error;
      });
  }, [acknowledgeOwnWrite, activeTab, stateReady]);

  const scheduleDirectInputRowSave = React.useCallback((row, field) => {
    const code = normalizeCode(row?.ma);
    if (!code) return;

    queuePendingDirectRow(code, row, field);
    const existingTimer = rowSaveTimersRef.current.get(code);
    if (existingTimer) window.clearTimeout(existingTimer);

    const timer = window.setTimeout(() => {
      rowSaveTimersRef.current.delete(code);
      const latestEntry = pendingDirectRowsRef.current.get(code);
      if (!latestEntry) return;
      saveDirectInputRow(latestEntry).catch(error => {
        toast.error(`Lưu ĐH ${latestEntry.row?.ma || code} lỗi: ${error.message}`);
      });
    }, DEAL_STOP_ROW_SAVE_DEBOUNCE_MS);

    rowSaveTimersRef.current.set(code, timer);
  }, [queuePendingDirectRow, saveDirectInputRow]);

  // Dong dang duoc nguoi dung chinh sua hoac dang cho luu thi khong cho dong bo tu xa ghi de.
  const isRowLocked = React.useCallback((row, code) => (
    Boolean(editingCell && editingCell.rowId === row.id) || pendingDirectRowsRef.current.has(code)
  ), [editingCell]);

  React.useEffect(() => () => {
    rowSaveTimersRef.current.forEach(timer => window.clearTimeout(timer));
    rowSaveTimersRef.current.clear();
  }, []);

  React.useEffect(() => {
    const flushPendingDirectRows = () => {
      rowSaveTimersRef.current.forEach(timer => window.clearTimeout(timer));
      rowSaveTimersRef.current.clear();

      // Neu dang go do ghi chu/orderSize* nhung chua blur/Enter de commit (vd:
      // go xong bam F5 ngay khi con dang focus trong o), gia tri nay chua duoc
      // dua vao pendingDirectRowsRef qua commitEdit - phai tu ghep vao day truoc
      // khi thoat trang, neu khong se mat trang (va mat ca dong neu la ma moi
      // chua tung duoc luu vao rowsByTab tren server).
      if (editingCell && (editingCell.columnId === 'ghiChu' || DIRECT_INPUT_COLUMNS.has(editingCell.columnId))) {
        const currentRows = latestStateRef.current?.rowsByTab?.[activeTab] || [];
        const baseRow = currentRows.find(row => row.id === editingCell.rowId);
        if (baseRow) {
          const liveRow = { ...baseRow, [editingCell.columnId]: editValue };
          queuePendingDirectRow(normalizeCode(liveRow.ma), liveRow, editingCell.columnId);
        }
      }

      pendingDirectRowsRef.current.forEach(entry => sendDealStopRowKeepalive(activeTab, entry));
    };

    window.addEventListener('beforeunload', flushPendingDirectRows);
    return () => {
      window.removeEventListener('beforeunload', flushPendingDirectRows);
    };
  }, [activeTab, editingCell, editValue, queuePendingDirectRow]);

  React.useEffect(() => {
    scheduleSaveSharedState();
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [actualQtyByCode, columnVisibility, config, hiddenCodes, rowsByTab, scheduleSaveSharedState, staffList]);

  React.useEffect(() => () => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveSharedState(latestStateRef.current, { silent: true });
    }
  }, [saveSharedState]);

  React.useEffect(() => {
    if (!stateReady) return;
    setRowsByTab(current => {
      const { nextRowsByTab, changed } = pruneRowsByStaffList(current, staffList);
      const filteredByQtyRows = Object.fromEntries(
        Object.entries(nextRowsByTab).map(([tabId, tabRows]) => [
          tabId,
          tabRows.filter(row => Number(row.slKhachDat || 0) >= 2)
        ])
      );
      const qtyChanged = Object.entries(filteredByQtyRows).some(([tabId, tabRows]) => (
        tabRows.length !== (nextRowsByTab[tabId] || []).length
      ));

      if (!changed && !qtyChanged) return current;

      return filteredByQtyRows;
    });
  }, [staffList, stateReady]);

  // Doc gia tri moi nhat qua ref: loadSourceRows khong bi tao lai moi khi luu cau hinh / an ma /
  // SL thuc dat (truoc day moi lan luu deu keo theo tai lai ~117k don tren server). Cac thay doi
  // do da duoc merge ngay tai cho; du lieu nguon van lam moi theo tab, nut lam moi va moi 60s.
  const mergeInputsRef = React.useRef({ activeTab, hiddenCodes, config, actualQtyByCode, returnRateDays });
  React.useEffect(() => {
    mergeInputsRef.current = { activeTab, hiddenCodes, config, actualQtyByCode, returnRateDays };
  }, [activeTab, hiddenCodes, config, actualQtyByCode, returnRateDays]);

  // Request truoc chua xong (co luc ~100s > chu ky tu lam moi 60s) thi dung chung, khong goi chong
  // len server - truoc day cac lan goi xep chong lam server cang cham.
  const sourceRowsInFlightRef = React.useRef(null);
  const loadSourceRows = React.useCallback(() => {
    if (!stateReady) return Promise.resolve();
    if (sourceRowsInFlightRef.current) return sourceRowsInFlightRef.current;
    const run = (async () => {
    try {
      const days = normalizeReturnRateDays(mergeInputsRef.current.returnRateDays);
      const result = await api('GET', `/orders/deal-stop-rows?returnDays=${days}`, null, { timeoutMs: 180000 });
      const sourceRows = Array.isArray(result.rows) ? result.rows : [];
      setSourceRows(sourceRows);
      dealStopSourceRowsCache = sourceRows;

      setRowsByTab(current => {
        const { activeTab: tab, hiddenCodes: hidden, config: currentConfig, actualQtyByCode: actualQty } = mergeInputsRef.current;
        const mergedRows = mergeSourceRowsWithLocal(sourceRows, current[tab] || [], hidden, currentConfig, actualQty, directInputRef.current);
        return { ...current, [tab]: mergedRows };
      });
      setSourceLoaded(true);
    } catch (error) {
      toast.error(`Không lấy được dữ liệu Đơn Hàng: ${error.message}`);
    }
    })().finally(() => { sourceRowsInFlightRef.current = null; });
    sourceRowsInFlightRef.current = run;
    return run;
  }, [stateReady]);

  // Neu da co cache tu lan truoc trong phien lam viec, merge ngay khi state (ghi
  // chu, orderSize...) vua tai xong - hien du lieu tuc thi, khong doi loadSourceRows()
  // that su hoan tat. loadSourceRows() ben duoi van chay ngam de lay du lieu moi nhat.
  React.useEffect(() => {
    if (!stateReady || !initialSourceCacheRef.current) return;
    const cachedSourceRows = initialSourceCacheRef.current;
    initialSourceCacheRef.current = null;
    setRowsByTab(current => {
      const mergedRows = mergeSourceRowsWithLocal(cachedSourceRows, current[activeTab] || [], hiddenCodes, config, actualQtyByCode, directInputRef.current);
      return { ...current, [activeTab]: mergedRows };
    });
  }, [stateReady, activeTab, hiddenCodes, config, actualQtyByCode]);

  // Tai lai khi doi tab (va khi state vua san sang)
  React.useEffect(() => {
    loadSourceRows();
  }, [loadSourceRows, activeTab]);

  // Doi so ngay TL hoan -> tai lai du lieu nguon ngay (bo qua lan dau, effect tren da tai).
  const loadedReturnRateDaysRef = React.useRef(null);
  React.useEffect(() => {
    if (!stateReady) return;
    if (loadedReturnRateDaysRef.current === null) {
      loadedReturnRateDaysRef.current = returnRateDays;
      return;
    }
    if (loadedReturnRateDaysRef.current === returnRateDays) return;
    loadedReturnRateDaysRef.current = returnRateDays;
    loadSourceRows();
  }, [stateReady, returnRateDays, loadSourceRows]);

  // Auto-refresh source rows every DEAL_STOP_AUTO_REFRESH_MS
  React.useEffect(() => {
    if (!stateReady) return;
    if (autoRefreshTimerRef.current) window.clearInterval(autoRefreshTimerRef.current);
    autoRefreshTimerRef.current = window.setInterval(() => {
      loadSourceRows();
    }, DEAL_STOP_AUTO_REFRESH_MS);
    return () => {
      if (autoRefreshTimerRef.current) window.clearInterval(autoRefreshTimerRef.current);
    };
  }, [stateReady, loadSourceRows]);

  // Poll server state — auto-reload when another user saves new data
  const applyRemoteState = React.useCallback(async () => {
    if (isSavingRef.current || isReloadingRef.current) return;
    isReloadingRef.current = true;
    const editSeqAtStart = localEditSeqRef.current;
    try {
      const data = await api('GET', DEAL_STOP_STATE_API, null, { timeoutMs: 60000 });
      // Nguoi dung co the vua sua gi do trong luc cho GET nay tra ve - ban snapshot
      // trong tay da cu, ap vao se ghi de thay doi do (vd: nhan vien vua luu bi mat
      // sau vai giay). Bo qua, nhip poll sau se dong bo lai. Chi kiem isSavingRef
      // la chua du: neu PATCH/PUT da xong truoc khi GET (cham) tra ve thi flag da
      // ve false, snapshot cu van bi ap -> ghi chu vua nhap bien mat.
      if (isSavingRef.current || localEditSeqRef.current !== editSeqAtStart) return;
      const remoteState = data?.state || {};
      if (remoteState.updatedAt && remoteUpdatedAtRef.current && remoteState.updatedAt < remoteUpdatedAtRef.current) return;
      const nextState = normalizeDealStopState(
        hasPersistedDealStopState(remoteState, activeTab) ? remoteState : latestStateRef.current,
        activeTab
      );

      // Tron du lieu theo tung dong thay vi thay nguyen ca mang: dong nao giong het thi giu
      // nguyen tham chieu cu (khong render lai / khong "giat" bang), dong dang sua dang thi
      // giu ban local, dong moi tu server thi duoc them vao — khong can "reload" ca bang.
      directInputRef.current = remoteState.directInputByTab?.[activeTab] || {};
      const mergedActiveRows = applyDirectInputToRows(
        mergeRemoteRowsWithLocal(
          nextState.rowsByTab[activeTab] || [],
          latestStateRef.current.rowsByTab[activeTab] || [],
          isRowLocked
        ),
        directInputRef.current,
        nextState.config,
        isRowLocked
      );
      const mergedState = {
        ...nextState,
        rowsByTab: { ...nextState.rowsByTab, [activeTab]: mergedActiveRows }
      };

      remoteUpdatedAtRef.current = remoteState.updatedAt || '';
      replaceConfig(mergedState.config);
      setStaffList(mergedState.staffList);
      setActualQtyByCode(mergedState.actualQtyByCode);
      setRowsByTab(mergedState.rowsByTab);
      setHiddenCodes(mergedState.hiddenCodes);
      setColumnVisibility(mergedState.columnVisibility);
      setReturnRateDays(mergedState.returnRateDays);
      setReturnRateDaysInput(String(mergedState.returnRateDays));
      mergeInputsRef.current = { ...mergeInputsRef.current, returnRateDays: mergedState.returnRateDays };
      latestStateRef.current = mergedState;
      await loadSourceRows();
      const updatedBy = remoteState.updatedBy ? ` từ ${remoteState.updatedBy}` : '';
      toast(`🔄 Đã đồng bộ dữ liệu mới${updatedBy}`, { autoClose: 3000 });
    } catch {
      // Silently ignore auto-reload errors
    } finally {
      isReloadingRef.current = false;
    }
  }, [activeTab, isRowLocked, loadSourceRows, replaceConfig]);

  React.useEffect(() => {
    if (!stateReady) return;
    if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);

    pollTimerRef.current = window.setInterval(async () => {
      if (isSavingRef.current || isReloadingRef.current) return;
      try {
        // Chi lay moc updatedAt (truoc day tai ca state ~3MB moi 30s/tab chi de so moc nay)
        const data = await api('GET', `${DEAL_STOP_STATE_API}/version`, null, { timeoutMs: 15000 });
        const serverUpdatedAt = data?.updatedAt || '';
        const knownUpdatedAt = remoteUpdatedAtRef.current;
        if (serverUpdatedAt && knownUpdatedAt && serverUpdatedAt > knownUpdatedAt) {
          applyRemoteState();
        }
      } catch {
        // Silently ignore poll errors
      }
    }, DEAL_STOP_STATE_POLL_MS);

    return () => {
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
    };
  }, [stateReady, applyRemoteState]);

  const rows = React.useMemo(
    () => rowsByTab[activeTab] || [],
    [rowsByTab, activeTab]
  );
  const orderLookupByCode = React.useMemo(
    () => Object.fromEntries(sourceRows.map(row => [
      normalizeCode(row.ma),
      {
        ...row,
        slThucDat: getRowActualQty(row, actualQtyByCode)
      }
    ])),
    [actualQtyByCode, sourceRows]
  );
  const actualQtyImportCount = React.useMemo(
    () => Object.keys(actualQtyByCode || {}).length,
    [actualQtyByCode]
  );

  const columnConfig = React.useMemo(
    () => ORDER_COLUMN_CONFIG.map(column => (
      column.id === 'tiLeHoanGanDay'
        ? { ...column, header: getReturnRateDaysHeader(returnRateDays) }
        : column
    )),
    [returnRateDays]
  );

  const {
    table,
    sortedRows,
    groupedRows,
    visibleColumns,
    filteredSummary,
    stats
  } = useOrderTable({
    rows,
    columnConfig,
    staffList,
    searchTerm,
    sorting,
    onSortingChange: setSorting,
    columnVisibility,
    onColumnVisibilityChange: setColumnVisibility
  });

  React.useEffect(() => {
    setGroupExpanded(current => {
      const next = {};
      staffList.forEach(staff => {
        next[staff.prefix] = typeof current[staff.prefix] === 'undefined' ? false : current[staff.prefix];
      });
      return next;
    });
  }, [staffList]);

  const updateRows = React.useCallback((updater) => {
    setRowsByTab(current => {
      const nextRows = typeof updater === 'function' ? updater(current[activeTab] || []) : updater;
      return { ...current, [activeTab]: nextRows };
    });
  }, [activeTab]);

  const applyActualQtyByCode = React.useCallback((nextActualQtyByCode) => {
    setActualQtyByCode(nextActualQtyByCode);

    setRowsByTab(current => {
      const currentRows = current[activeTab] || [];
      const nextRows = sourceRows.length
        ? mergeSourceRowsWithLocal(sourceRows, currentRows, hiddenCodes, config, nextActualQtyByCode, directInputRef.current)
        : currentRows.map(row => {
            const code = normalizeCode(row.ma);
            if (!hasImportedActualQty(nextActualQtyByCode, code)) {
              return recalculateRow(row, config);
            }

            return recalculateRow({
              ...row,
              slThucDat: toSafeNumber(nextActualQtyByCode[code])
            }, config);
          });

      return { ...current, [activeTab]: nextRows };
    });
  }, [activeTab, config, hiddenCodes, sourceRows]);

  const importActualQtyFile = React.useCallback(async (file) => {
    if (!file || importingActualQty) return;
    setImportingActualQty(true);

    try {
      const parsedQtyByCode = await readActualQtyImportFile(file);
      const importedCount = Object.keys(parsedQtyByCode).length;
      if (!importedCount) {
        toast.error('File không có dòng hợp lệ. Cần 2 cột: mã SP và số lượng thực đặt.');
        return;
      }

      const nextActualQtyByCode = { ...actualQtyByCode };
      for (const [code, qty] of Object.entries(parsedQtyByCode)) {
        nextActualQtyByCode[code] = qty;
      }

      applyActualQtyByCode(nextActualQtyByCode);
      toast.success(`Đã import SL Thực Đặt cho ${importedCount.toLocaleString('vi-VN')} mã SP`);
    } catch (error) {
      toast.error(`Import SL Thực Đặt lỗi: ${error.message}`);
    } finally {
      setImportingActualQty(false);
    }
  }, [actualQtyByCode, applyActualQtyByCode, importingActualQty]);

  const clearActualQtyImport = React.useCallback(() => {
    applyActualQtyByCode({});
    toast.success('Đã xóa dữ liệu import SL Thực Đặt');
  }, [applyActualQtyByCode]);

  const handleDirectInputChange = React.useCallback((rowId, columnId, nextValue, { commitNow = false } = {}) => {
    updateRows(currentRows => currentRows.map(row => {
      if (row.id !== rowId) return row;

      const nextRow = recalculateRow({
        ...row,
        [columnId]: String(nextValue ?? '')
      }, config);

      if (commitNow) {
        // Nguoi dung bam Enter: huy debounce va luu ngay, khong cho doi 250ms.
        const code = normalizeCode(nextRow.ma);
        const existingTimer = rowSaveTimersRef.current.get(code);
        if (existingTimer) {
          window.clearTimeout(existingTimer);
          rowSaveTimersRef.current.delete(code);
        }
        const entry = queuePendingDirectRow(code, nextRow, columnId);
        saveDirectInputRow(entry).catch(error => {
          toast.error(`Lưu ĐH ${nextRow.ma || code} lỗi: ${error.message}`);
        });
      } else {
        scheduleDirectInputRowSave(nextRow, columnId);
      }

      return nextRow;
    }));
  }, [config, queuePendingDirectRow, saveDirectInputRow, scheduleDirectInputRowSave, updateRows]);

  const startEdit = (rowId, columnId, currentValue) => {
    setEditingCell({ rowId, columnId });
    if (PERCENT_COLUMNS.includes(columnId)) {
      setEditValue(String(Math.round(Number(currentValue || 0) * 100)));
      return;
    }
    setEditValue(String(currentValue ?? ''));
  };

  const commitEdit = React.useCallback((targetCell = null) => {
    if (!editingCell) return;

    updateRows(currentRows => currentRows.map(row => {
      if (row.id !== editingCell.rowId) return row;

      let nextValue = editValue;
      if (DIRECT_INPUT_COLUMNS.has(editingCell.columnId)) {
        nextValue = String(editValue ?? '');
      } else if (NUMERIC_COLUMNS.includes(editingCell.columnId)) {
        nextValue = toSafeNumber(editValue);
      } else if (editingCell.columnId === 'tiLeHoan') {
        nextValue = parsePercentInput(editValue);
      }

      const nextRow = markManualOverride(recalculateRow({
        ...row,
        [editingCell.columnId]: nextValue
      }, config), editingCell.columnId);

      if (editingCell.columnId === 'ghiChu') {
        // Luu ghi chu ngay qua duong PATCH nhanh (giong cot orderSize*) thay vi
        // cho debounce 600ms cua toan bo state - tranh mat ghi chu khi F5/luu loi am tham.
        scheduleDirectInputRowSave(nextRow, 'ghiChu');
      }

      return nextRow;
    }));
    localEditSeqRef.current += 1;

    setEditingCell(targetCell);
    if (targetCell) {
      const targetRow = sortedRows.find(row => row.id === targetCell.rowId);
      const nextValue = targetRow?.[targetCell.columnId];
      if (PERCENT_COLUMNS.includes(targetCell.columnId)) {
        setEditValue(String(Math.round(Number(nextValue || 0) * 100)));
      } else {
        setEditValue(String(nextValue ?? ''));
      }
    } else {
      setEditValue('');
    }
  }, [config, editValue, editingCell, scheduleDirectInputRowSave, sortedRows, updateRows]);

  const cancelEdit = () => {
    setEditingCell(null);
    setEditValue('');
  };

  const handleEditKeyDown = (event) => {
    if (!editingCell) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      cancelEdit();
      return;
    }

    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      const nextCell = getNextEditableCell(visibleColumns, sortedRows, editingCell.rowId, editingCell.columnId);
      commitEdit(nextCell);
    }
  };

  const handleSaveConfig = (nextConfig) => {
    replaceConfig(nextConfig);
    setRowsByTab(current => {
      const next = Object.fromEntries(
        Object.entries(current).map(([tabId, tabRows]) => [
          tabId,
          tabRows.map(row => recalculateRow(row, nextConfig))
        ])
      );
      return next;
    });
    toast.success('Đã lưu cấu hình và cập nhật bảng');
  };

  const handleSaveStaff = (nextStaffList) => {
    const { nextRowsByTab, removedCount } = pruneRowsByStaffList(rowsByTab, nextStaffList);

    setStaffList(nextStaffList);
    // Cac ma thuoc ky tu dau vua duoc them da bi prune khoi rowsByTab tu truoc, va
    // loadSourceRows() khong phu thuoc staffList nen phai cho den lan auto-refresh
    // sau (60s) moi merge lai - nhan vien moi khong co dong nao nen nhom cua ho
    // khong hien ra (groupedRows bo qua nhom rong), nhin nhu "khong them duoc".
    // Merge lai ngay tu sourceRows dang co de nhom cua nhan vien moi xuat hien luon.
    setRowsByTab(sourceRows.length
      ? {
          ...nextRowsByTab,
          [activeTab]: mergeSourceRowsWithLocal(
            sourceRows,
            nextRowsByTab[activeTab] || [],
            hiddenCodes,
            config,
            actualQtyByCode
          )
        }
      : nextRowsByTab);

    if (removedCount > 0) {
      toast.success(`Đã lưu danh sách nhân viên và xóa ${removedCount} mã không còn prefix hợp lệ`);
      return;
    }

    toast.success('Đã lưu danh sách nhân viên');
  };

  const handleAddOrder = (nextRow) => {
    const code = normalizeCode(nextRow.ma);
    if (code) {
      setHiddenCodes(current => current.filter(item => normalizeCode(item) !== code));
    }

    // Them lai ma da co: giu ghi chu / order size cu neu form de trong, khong de
    // dong moi ghi de thanh rong. Ghi chu nhap trong form thi luu ngay qua PATCH.
    const existingRow = rows.find(row => normalizeCode(row.ma) === code);
    const savedInput = directInputRef.current[code] || {};
    const mergedRow = { ...nextRow };
    DIRECT_SAVE_FIELDS.forEach(field => {
      if (!String(mergedRow[field] ?? '').trim()) {
        mergedRow[field] = existingRow?.[field] ?? savedInput[field] ?? '';
      }
    });
    if (code && String(nextRow.ghiChu ?? '').trim()) {
      scheduleDirectInputRowSave(mergedRow, 'ghiChu');
    }

    updateRows(currentRows => [mergedRow, ...currentRows.filter(row => normalizeCode(row.ma) !== code)]);
    const prefix = String(nextRow.ma || '').trim().charAt(0).toUpperCase();
    if (prefix) {
      setGroupExpanded(current => ({ ...current, [prefix]: true }));
    }
    toast.success('Đã thêm mã mới');
  };

  const handleDeleteRow = (row) => {
    setDeleteTargetRow(row);
  };

  const confirmDeleteRow = () => {
    if (!deleteTargetRow) return;

    const code = normalizeCode(deleteTargetRow.ma);
    if (code) {
      setHiddenCodes(current => [...new Set([...current, code])]);
    }

    updateRows(currentRows => currentRows.filter(row => row.id !== deleteTargetRow.id));
    toast.success(`Đã xóa mã ${deleteTargetRow.ma}`);
    setDeleteTargetRow(null);
  };

  const handleToggleColumn = (columnId) => {
    setColumnVisibility(current => ({
      ...current,
      [columnId]: current[columnId] === false
    }));
  };

  const commitReturnRateDays = () => {
    const nextDays = normalizeReturnRateDays(String(returnRateDaysInput || '').trim());
    setReturnRateDaysInput(String(nextDays));
    if (nextDays === returnRateDays) return;
    const previousDays = returnRateDays;
    mergeInputsRef.current = { ...mergeInputsRef.current, returnRateDays: nextDays };
    setReturnRateDays(nextDays);
    toast(`Đang tính lại tỉ lệ hoàn ${nextDays} ngày gần nhất...`, { autoClose: 2000 });
    // Luu rieng qua endpoint nay - PUT /state (luu ca bang) khong ghi truong nay nua
    api('PUT', '/deal-stop/return-rate-days', { returnRateDays: nextDays }, { timeoutMs: 30000 })
      .then(res => acknowledgeOwnWrite(res))
      .catch(error => {
        toast.error(`Lưu số ngày TL hoàn lỗi: ${error.message}`);
        mergeInputsRef.current = { ...mergeInputsRef.current, returnRateDays: previousDays };
        setReturnRateDays(previousDays);
        setReturnRateDaysInput(String(previousDays));
      });
  };

  const handleRefreshFilters = () => {
    setSearchInput('');
    setSearchTerm('');
    setSorting([]);
    setGroupExpanded(getDefaultExpanded(staffList));
    cancelEdit();
    loadSourceRows();
    toast('Đã làm mới bộ lọc');
  };

  const handleExport = async () => {
    setExporting(true);
    setExportDone(false);
    try {
      await exportOrdersToExcel({
        groupedRows,
        visibility: columnVisibility,
        columnConfig,
        filenameDate: new Date()
      });
      setExportDone(true);
      toast.success('Xuất Excel thành công');
      window.setTimeout(() => setExportDone(false), 1500);
    } catch (error) {
      toast.error(error.message || 'Xuất Excel thất bại');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div id="page-deal-stop-orders">
      <StatsCards stats={stats} loading={!stateReady || !sourceLoaded} />

      <div className="deal-toolbar-card">
        <SearchBar value={searchInput} onChange={setSearchInput} />
        <ColumnToggle
          columns={columnConfig}
          visibility={columnVisibility}
          onToggle={handleToggleColumn}
        />
        <label
          className="deal-btn deal-btn-ghost deal-return-days"
          title="Số ngày gần nhất (theo ngày tạo đơn) dùng để tính cột TL Hoàn N Ngày"
        >
          TL hoàn
          <input
            type="number"
            min="1"
            max="3650"
            value={returnRateDaysInput}
            disabled={!stateReady}
            onChange={event => setReturnRateDaysInput(event.target.value)}
            onBlur={commitReturnRateDays}
            onKeyDown={event => {
              if (event.key === 'Enter') event.currentTarget.blur();
              if (event.key === 'Escape') {
                setReturnRateDaysInput(String(returnRateDays));
                event.currentTarget.blur();
              }
            }}
          />
          ngày
        </label>
        <button type="button" className="deal-btn deal-btn-ghost" onClick={() => setSettingsOpen(true)} disabled={!stateReady}>
          Cấu hình tỉ lệ
        </button>
        <button type="button" className="deal-btn deal-btn-ghost" onClick={() => setStaffOpen(true)} disabled={!stateReady}>
          Nhân viên
        </button>
        <button type="button" className="deal-btn deal-btn-ghost" onClick={() => setAddOrderOpen(true)} disabled={!stateReady}>
          Thêm mã mới
        </button>
        <button
          type="button"
          className="deal-btn deal-btn-ghost"
          onClick={() => actualQtyInputRef.current?.click()}
          disabled={importingActualQty || !stateReady}
          title="File Excel/CSV 2 cột: mã SP và số lượng thực đặt"
        >
          {importingActualQty ? 'Đang import SL TĐ' : 'Import SL TĐ'}
        </button>
        <input
          ref={actualQtyInputRef}
          type="file"
          accept=".xlsx,.xls,.csv,text/csv"
          disabled={importingActualQty}
          style={{ display: 'none' }}
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            importActualQtyFile(file);
          }}
        />
        {actualQtyImportCount > 0 ? (
          <button
            type="button"
            className="deal-btn deal-btn-ghost"
            onClick={clearActualQtyImport}
            disabled={importingActualQty || !stateReady}
            title="Xóa dữ liệu import và quay lại SL Thực Đặt từ Đặt Hàng"
          >
            Xóa SL TĐ ({actualQtyImportCount.toLocaleString('vi-VN')})
          </button>
        ) : null}
        <button type="button" className="deal-btn deal-btn-ghost" onClick={handleRefreshFilters} disabled={!stateReady}>
          Làm mới
        </button>
        <ExportButton loading={exporting} done={exportDone} onClick={handleExport} />
      </div>

      {!stateReady || !sourceLoaded ? (
        <div className="empty"><span className="spin">...</span><p>Đang tải đủ đơn hàng...</p></div>
      ) : (
        <OrderTable
          groupedRows={groupedRows}
          visibleColumns={visibleColumns}
          table={table}
          groupExpanded={groupExpanded}
          onToggleGroup={(prefix) => setGroupExpanded(current => ({ ...current, [prefix]: current[prefix] === false }))}
          editingCell={editingCell}
          editValue={editValue}
          onStartEdit={startEdit}
          onEditChange={setEditValue}
          onEditKeyDown={handleEditKeyDown}
          onEditBlur={() => commitEdit(null)}
          searchTerm={searchTerm}
          colorRules={colorRules}
          summary={filteredSummary}
          onDeleteRow={handleDeleteRow}
          onDirectInputChange={handleDirectInputChange}
        />
      )}

      <React.Suspense fallback={null}>
        {settingsMounted && (
          <ChuaCoSettings
            open={settingsOpen}
            config={config}
            onClose={() => setSettingsOpen(false)}
            onSave={handleSaveConfig}
          />
        )}

        {staffMounted && (
          <StaffSettings
            open={staffOpen}
            staffList={staffList}
            onClose={() => setStaffOpen(false)}
            onSave={handleSaveStaff}
          />
        )}

        {addOrderMounted && (
          <AddOrderModal
            open={addOrderOpen}
            staffList={staffList}
            config={config}
            orderLookupByCode={orderLookupByCode}
            onClose={() => setAddOrderOpen(false)}
            onAdd={handleAddOrder}
          />
        )}
      </React.Suspense>

      <ConfirmDialog
        open={Boolean(deleteTargetRow)}
        title="Xóa dòng"
        message={deleteTargetRow ? `Xóa mã ${deleteTargetRow.ma}?` : ''}
        confirmText="Xóa"
        cancelText="Hủy"
        onConfirm={confirmDeleteRow}
        onCancel={() => setDeleteTargetRow(null)}
      />
    </div>
  );
}
