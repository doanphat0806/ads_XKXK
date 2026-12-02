import { useMemo } from 'react';
import {
  createColumnHelper,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable
} from '@tanstack/react-table';
import {
  DEFAULT_STAFF_LIST,
  getStaffByMa,
  ORDER_COLUMN_CONFIG
} from '../types/order.types';
import { averageRate, sumField } from '../utils/calculations';
import { normalizeForSearch } from '../utils/formatters';

const columnHelper = createColumnHelper();

function buildColumns(columnConfig = ORDER_COLUMN_CONFIG) {
  return columnConfig.map(config => columnHelper.accessor(config.id, {
    id: config.id,
    header: config.header,
    enableSorting: config.enableSorting !== false,
    meta: config,
    sortingFn: (rowA, rowB, columnId) => {
      const a = rowA.original[columnId];
      const b = rowB.original[columnId];

      if (typeof a === 'number' && typeof b === 'number') return a - b;

      const aText = String(a ?? '').toLowerCase();
      const bText = String(b ?? '').toLowerCase();
      return aText.localeCompare(bText, 'vi');
    }
  }));
}

function buildGroupSummary(rows) {
  const daNhan = sumField(rows, 'daNhan');
  const dangHoan = sumField(rows, 'dangHoan');
  const daHoan = sumField(rows, 'daHoan');
  const giaoKhongThanh = sumField(rows, 'giaoKhongThanh');
  const returnDenominator = daNhan + dangHoan + daHoan + giaoKhongThanh;
  const recentDaNhan = sumField(rows, 'tiLeHoanGanDayDaNhan');
  const recentHoan = sumField(rows, 'tiLeHoanGanDayHoan');

  return {
    slKhachDat: sumField(rows, 'slKhachDat'),
    slThucDat: sumField(rows, 'slThucDat'),
    tongDaShip: sumField(rows, 'tongDaShip'),
    tiLeDat: averageRate(rows, 'tiLeDat'),
    tiLeHoan: averageRate(rows, 'tiLeHoan'),
    // Ti le hoan tong hop theo so luong thuc te (dangHoan + daHoan + giaoKhongThanh) / (daNhan + dangHoan + daHoan + giaoKhongThanh)
    // thay vi trung binh cong tung dong, de phan anh dung ti le hoan chung cua ca nhan vien.
    tiLeHoanTong: returnDenominator > 0 ? (dangHoan + daHoan + giaoKhongThanh) / returnDenominator : 0,
    // Ti le hoan N ngay gan nhat tong hop theo so luong (giong tiLeHoanTong)
    tiLeHoanGanDayTong: recentDaNhan + recentHoan > 0 ? recentHoan / (recentDaNhan + recentHoan) : 0,
    tiLeShip: averageRate(rows, 'tiLeShip'),
    cpo: averageRate(rows, 'cpo'),
    daNhan,
    dangHoan,
    daHoan,
    giaoKhongThanh,
    dangGuiHang: sumField(rows, 'dangGuiHang')
  };
}

function buildSearchIndex(row) {
  return normalizeForSearch(`${row.ma} ${row.ghiChu}`);
}

export function useOrderTable({
  rows,
  columnConfig = ORDER_COLUMN_CONFIG,
  staffList = DEFAULT_STAFF_LIST,
  searchTerm,
  sorting,
  onSortingChange,
  columnVisibility,
  onColumnVisibilityChange
}) {
  const validRows = useMemo(
    () => rows.filter(row => Boolean(getStaffByMa(row.ma, staffList))),
    [rows, staffList]
  );

  const filteredRows = useMemo(() => {
    const normalizedSearch = normalizeForSearch(searchTerm);
    if (!normalizedSearch) return validRows;

    return validRows.filter(row => buildSearchIndex(row).includes(normalizedSearch));
  }, [validRows, searchTerm]);

  const columns = useMemo(() => buildColumns(columnConfig), [columnConfig]);

  const table = useReactTable({
    data: filteredRows,
    columns,
    state: {
      sorting,
      columnVisibility
    },
    enableMultiSort: true,
    onSortingChange,
    onColumnVisibilityChange,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel()
  });

  const sortedRows = table.getRowModel().rows.map(row => row.original);

  const groupedRows = useMemo(() => {
    const groups = staffList.map(staff => ({
      ...staff,
      rows: []
    }));
    const groupMap = new Map(groups.map(group => [String(group.prefix || '').toUpperCase(), group]));

    sortedRows.forEach(row => {
      const staff = getStaffByMa(row.ma, staffList);
      if (!staff) return;

      const existing = groupMap.get(staff.prefix);
      if (existing) {
        existing.rows.push(row);
      }
    });

    return groups
      .filter(group => group.rows.length > 0)
      .map(group => ({
        ...group,
        summary: buildGroupSummary(group.rows)
      }));
  }, [sortedRows, staffList]);

  const visibleColumns = table.getVisibleLeafColumns().map(column => ({
    id: column.id,
    column,
    ...column.columnDef.meta
  }));

  const filteredSummary = useMemo(() => buildGroupSummary(sortedRows), [sortedRows]);
  const overallSummary = useMemo(() => buildGroupSummary(validRows), [validRows]);
  const stats = useMemo(() => ({
    totalOrders: validRows.length,
    totalQuantity: sumField(validRows, 'slKhachDat'),
    averageRate: averageRate(validRows, 'tiLeDat'),
    totalShipped: sumField(validRows, 'tongDaShip')
  }), [validRows]);

  return {
    table,
    filteredRows,
    sortedRows,
    groupedRows,
    visibleColumns,
    filteredSummary,
    overallSummary,
    stats
  };
}
