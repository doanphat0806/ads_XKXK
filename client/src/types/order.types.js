export const TAB_OPTIONS = [
  { id: 'tong-sl-hang-dat-new', label: 'Tổng SL Hàng Đặt (NEW)' }
];

export const STAFF_COLOR_OPTIONS = [
  'cyan',
  'red',
  'pink',
  'indigo',
  'orange',
  'yellow',
  'purple',
  'green',
  'slate'
];

export const DEFAULT_STAFF_LIST = [
  { id: 'staff-p', name: 'Thuy ChiHuahua', prefix: 'P', color: 'cyan' },
  { id: 'staff-z', name: 'Hiếu Phát', prefix: 'Z', color: 'red' },
  { id: 'staff-g', name: 'CHỊ MAI', prefix: 'G', color: 'pink' },
  { id: 'staff-f', name: 'LINH BÁCH', prefix: 'F', color: 'indigo' },
  { id: 'staff-l', name: 'LAN', prefix: 'L', color: 'orange' },
  { id: 'staff-u', name: 'UYÊN', prefix: 'U', color: 'yellow' },
  { id: 'staff-t', name: 'TRANG', prefix: 'T', color: 'purple' },
  { id: 'staff-x', name: 'Hoa Lớn', prefix: 'X', color: 'green' }
];

export const ORDER_GROUP_META = {
  thongTin: { id: 'thongTin', label: 'THÔNG TIN', colorClass: 'group-cyan' },
  datHang: { id: 'datHang', label: 'ĐẶT HÀNG', colorClass: 'group-orange' },
  tiLe: { id: 'tiLe', label: 'TỈ LỆ', colorClass: 'group-green' },
  giaoHang: { id: 'giaoHang', label: 'GIAO HÀNG', colorClass: 'group-purple' }
};

export const ORDER_COLUMN_CONFIG = [
  { id: 'actions', header: 'Xóa', group: 'thongTin', width: 76, type: 'action', editable: false, align: 'center', enableSorting: false },
  { id: 'ghiChu', header: 'Ghi Chú', group: 'thongTin', width: 220, type: 'text', editable: true, align: 'left' },
  { id: 'ma', header: 'Mã', group: 'thongTin', width: 112, type: 'text', editable: false, sticky: true, align: 'left' },
  { id: 'maPrefix2', header: '2 kí tự', group: 'thongTin', width: 90, type: 'text', editable: false, align: 'center' },
  { id: 'cpo', header: 'CPO', group: 'thongTin', width: 88, type: 'currency', editable: false, align: 'right' },
  { id: 'slKhachDat', header: 'SL Khách Đặt', group: 'thongTin', width: 94, type: 'number', editable: true, align: 'right' },
  { id: 'slThucDat', header: 'SL Thực Đặt', group: 'thongTin', width: 94, type: 'number', editable: false, align: 'right' },
  { id: 'slHuy', header: 'SL Hủy', group: 'thongTin', width: 94, type: 'number', editable: true, align: 'right' },
  { id: 'sizeS', header: 'SIZE S', group: 'thongTin', width: 70, type: 'text', editable: false, align: 'center' },
  { id: 'sizeM', header: 'SIZE M', group: 'thongTin', width: 70, type: 'text', editable: false, align: 'center' },
  { id: 'sizeL', header: 'SIZE L', group: 'thongTin', width: 70, type: 'text', editable: false, align: 'center' },
  { id: 'sizeXL', header: 'SIZE XL', group: 'thongTin', width: 70, type: 'text', editable: false, align: 'center' },
  { id: 'slCanDatThem', header: 'SL Cần Đặt Thêm', group: 'datHang', width: 130, type: 'numberOrText', editable: false, align: 'right' },
  { id: 'orderSizeS', header: 'ĐH S', group: 'datHang', width: 70, type: 'text', editable: true, align: 'center' },
  { id: 'orderSizeM', header: 'ĐH M', group: 'datHang', width: 70, type: 'text', editable: true, align: 'center' },
  { id: 'orderSizeL', header: 'ĐH L', group: 'datHang', width: 70, type: 'text', editable: true, align: 'center' },
  { id: 'orderSizeXL', header: 'ĐH XL', group: 'datHang', width: 70, type: 'text', editable: true, align: 'center' },
  { id: 'orderSizeFZ', header: 'ĐH FZ', group: 'datHang', width: 70, type: 'text', editable: true, align: 'center' },
  { id: 'slChenh', header: 'SL Chênh', group: 'datHang', width: 106, type: 'number', editable: false, align: 'right' },
  { id: 'tiLeDat', header: 'Tỉ Lệ Đặt', group: 'tiLe', width: 104, type: 'percent', editable: false, align: 'right' },
  { id: 'tiLeHoan', header: 'Tỉ Lệ Hoàn', group: 'tiLe', width: 104, type: 'percent', editable: true, align: 'right' },
  // Header that su do trang dat theo so ngay dang chon (getReturnRateDaysHeader)
  { id: 'tiLeHoanGanDay', header: 'TL Hoàn 45 Ngày', group: 'tiLe', width: 118, type: 'percent', editable: false, align: 'right' },
  { id: 'dangGuiHang', header: 'Đang Gửi Hàng', group: 'giaoHang', width: 118, type: 'number', editable: true, align: 'right' },
  { id: 'tongDaShip', header: 'Tổng Đã Ship', group: 'giaoHang', width: 110, type: 'number', editable: true, align: 'right' },
  { id: 'tiLeShip', header: 'Tỉ Lệ Ship', group: 'giaoHang', width: 104, type: 'percent', editable: false, align: 'right' }
];

export const ORDER_COLUMN_MAP = ORDER_COLUMN_CONFIG.reduce((acc, column) => {
  acc[column.id] = column;
  return acc;
}, {});

export const DEFAULT_COLUMN_VISIBILITY = ORDER_COLUMN_CONFIG.reduce((acc, column) => {
  acc[column.id] = true;
  return acc;
}, {});

export const EDITABLE_COLUMNS = ORDER_COLUMN_CONFIG.filter(column => column.editable).map(column => column.id);

export const NUMERIC_COLUMNS = [
  'slKhachDat',
  'slThucDat',
  'slHuy',
  'orderSizeS',
  'orderSizeM',
  'orderSizeL',
  'orderSizeXL',
  'orderSizeFZ',
  'dangGuiHang',
  'tongDaShip'
];

export const PERCENT_COLUMNS = ['tiLeDat', 'tiLeHoan', 'tiLeShip'];

export const DEFAULT_RETURN_RATE_DAYS = 45;
export const MAX_RETURN_RATE_DAYS = 3650;

export function normalizeReturnRateDays(value) {
  const days = Math.floor(Number(value));
  if (!Number.isFinite(days) || days <= 0) return DEFAULT_RETURN_RATE_DAYS;
  return Math.min(days, MAX_RETURN_RATE_DAYS);
}

export function getReturnRateDaysHeader(days) {
  return `TL Hoàn ${normalizeReturnRateDays(days)} Ngày`;
}

export function parseStaffPrefixes(value) {
  return String(value || '')
    .split(',')
    .map(part => String(part || '').trim().toUpperCase())
    .map(part => part.replace(/[^A-Z]/g, ''))
    .filter(part => /^[A-Z]{1,2}$/.test(part));
}

export function normalizeStaffPrefix(value) {
  return parseStaffPrefixes(value).join(',');
}

export function getStaffByMa(ma, staffList = DEFAULT_STAFF_LIST) {
  const code = String(ma || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!code) return null;

  let bestMatch = null;
  let bestLength = 0;

  staffList.forEach(staff => {
    const prefixes = parseStaffPrefixes(staff.prefix);
    prefixes.forEach(prefix => {
      if (code.startsWith(prefix) && prefix.length > bestLength) {
        bestMatch = staff;
        bestLength = prefix.length;
      }
    });
  });

  return bestMatch;
}

export function createUnknownStaff(prefix) {
  return {
    id: `staff-${String(prefix || '').toLowerCase() || 'unknown'}`,
    name: `Nhóm ${String(prefix || '').toUpperCase() || '?'}`,
    prefix: String(prefix || '?').toUpperCase(),
    color: 'slate'
  };
}

export function getMaPrefix2(ma) {
  const code = String(ma || '').trim().toUpperCase().replace(/\s+/g, '');
  const prefix = code.slice(0, 2);
  return /^[A-Z]{2}$/.test(prefix) ? prefix : '';
}
