const ExcelJS = require('exceljs');
const { Loan, Fine } = require('../models');

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const TIME_ZONE = 'Asia/Ho_Chi_Minh';

const LOAN_STATUS_LABELS = {
  pending: 'Chờ duyệt',
  approved: 'Chờ nhận sách',
  borrowing: 'Đang mượn',
  overdue: 'Quá hạn',
  returned: 'Đã trả',
  rejected: 'Bị từ chối',
  cancelled: 'Đã hủy',
  expired: 'Hết hạn nhận',
};

const ITEM_STATUS_LABELS = {
  pending: 'Chờ duyệt',
  approved: 'Chờ nhận',
  borrowing: 'Đang mượn',
  overdue: 'Quá hạn',
  returned: 'Đã trả',
  lost: 'Mất sách',
  rejected: 'Bị từ chối',
  cancelled: 'Đã hủy',
};

const FINE_TYPE_LABELS = {
  late: 'Trả trễ hạn',
  lost: 'Làm mất sách',
  damaged: 'Làm hư hỏng',
};

const FINE_STATUS_LABELS = {
  unpaid: 'Chưa thu',
  paid: 'Đã thu',
  waived: 'Đã miễn',
};

function parseDate(value, endOfDay = false) {
  if (!value) return null;
  const date = new Date(value);
  if (DATE_ONLY.test(value)) {
    const [year, month, day] = value.split('-').map(Number);
    const localStart = new Date(Date.UTC(year, month - 1, day) - 7 * 60 * 60 * 1000);
    return endOfDay ? new Date(localStart.getTime() + DAY_MS - 1) : localStart;
  }
  return date;
}

/**
 * Định dạng ngày giờ chuẩn Việt Nam (dd/MM/yyyy HH:mm, múi giờ Asia/Ho_Chi_Minh).
 * Xuất dạng chuỗi chuẩn để tránh lỗi lệch múi giờ UTC-7 và tránh hiện ####### trên Excel.
 */
function formatVietnamDateTime(value) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const map = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map(({ type, value: partValue }) => [type, partValue]));
  return `${map.day}/${map.month}/${map.year} ${map.hour}:${map.minute}`;
}

function buildCreatedAtFilter(query = {}) {
  const createdAt = {};
  const from = parseDate(query.from);
  const to = parseDate(query.to, true);
  if (from) createdAt.$gte = from;
  if (to) createdAt.$lte = to;
  return Object.keys(createdAt).length ? { createdAt } : {};
}

function styleWorksheet(worksheet) {
  worksheet.views = [{ state: 'frozen', ySplit: 1 }];
  worksheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: worksheet.columnCount },
  };
  const headerRow = worksheet.getRow(1);
  headerRow.height = 24;
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
  headerRow.alignment = { vertical: 'middle', horizontal: 'center' };

  for (const column of worksheet.columns) {
    if (!column.width) {
      column.width = Math.min(Math.max(String(column.header || '').length + 6, 16), 34);
    }
  }

  worksheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    row.alignment = { vertical: 'middle' };
    if (rowNumber % 2 === 1) {
      row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
    }
  });
}

async function buildWorkbook(sheetName, columns, rows) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Library Management';
  workbook.created = new Date();
  const worksheet = workbook.addWorksheet(sheetName);
  worksheet.columns = columns;
  worksheet.addRows(rows);
  styleWorksheet(worksheet);
  return workbook.xlsx.writeBuffer();
}

async function exportLoans(query = {}) {
  const loans = await Loan.find(buildCreatedAtFilter(query))
    .populate('reader', 'code firstName lastName')
    .sort({ createdAt: 1 })
    .lean();
  const rows = loans.flatMap((loan) => {
    const items = loan.items?.length ? loan.items : [{}];
    return items.map((item) => ({
      loanCode: loan.code,
      readerCode: loan.reader?.code || '',
      readerName: `${loan.reader?.firstName || ''} ${loan.reader?.lastName || ''}`.trim(),
      loanStatus: LOAN_STATUS_LABELS[loan.status] || loan.status || '',
      createdAt: formatVietnamDateTime(loan.createdAt),
      handedOverAt: formatVietnamDateTime(loan.handedOverAt),
      closedAt: formatVietnamDateTime(loan.closedAt),
      bookTitle: item.titleSnapshot || '',
      itemStatus: ITEM_STATUS_LABELS[item.status] || item.status || '',
      dueDate: formatVietnamDateTime(item.dueDate),
    }));
  });
  return buildWorkbook('Phiếu mượn', [
    { header: 'Mã phiếu', key: 'loanCode', width: 16 },
    { header: 'Mã độc giả', key: 'readerCode', width: 16 },
    { header: 'Tên độc giả', key: 'readerName', width: 24 },
    { header: 'Trạng thái phiếu', key: 'loanStatus', width: 18 },
    { header: 'Ngày tạo', key: 'createdAt', width: 20 },
    { header: 'Ngày giao sách', key: 'handedOverAt', width: 20 },
    { header: 'Ngày đóng phiếu', key: 'closedAt', width: 20 },
    { header: 'Tên sách', key: 'bookTitle', width: 34 },
    { header: 'Trạng thái sách', key: 'itemStatus', width: 18 },
    { header: 'Hạn trả', key: 'dueDate', width: 20 },
  ], rows);
}

async function exportFines(query = {}) {
  const fines = await Fine.find(buildCreatedAtFilter(query))
    .populate('reader', 'code firstName lastName')
    .populate('loan', 'code')
    .populate('book', 'code title')
    .sort({ createdAt: 1 })
    .lean();
  const rows = fines.map((fine) => ({
    readerCode: fine.reader?.code || '',
    readerName: `${fine.reader?.firstName || ''} ${fine.reader?.lastName || ''}`.trim(),
    loanCode: fine.loan?.code || '',
    bookCode: fine.book?.code || '',
    bookTitle: fine.book?.title || '',
    type: FINE_TYPE_LABELS[fine.type] || fine.type || '',
    amount: fine.amount,
    status: FINE_STATUS_LABELS[fine.status] || fine.status || '',
    reason: fine.reason || '',
    createdAt: formatVietnamDateTime(fine.createdAt),
    paidAt: formatVietnamDateTime(fine.paidAt),
  }));
  return buildWorkbook('Khoản phạt', [
    { header: 'Mã độc giả', key: 'readerCode', width: 16 },
    { header: 'Tên độc giả', key: 'readerName', width: 24 },
    { header: 'Mã phiếu', key: 'loanCode', width: 16 },
    { header: 'Mã sách', key: 'bookCode', width: 16 },
    { header: 'Tên sách', key: 'bookTitle', width: 34 },
    { header: 'Loại phạt', key: 'type', width: 18 },
    { header: 'Số tiền (VND)', key: 'amount', width: 18, style: { numFmt: '#,##0' } },
    { header: 'Trạng thái', key: 'status', width: 16 },
    { header: 'Lý do', key: 'reason', width: 30 },
    { header: 'Ngày ghi nhận', key: 'createdAt', width: 20 },
    { header: 'Ngày thu', key: 'paidAt', width: 20 },
  ], rows);
}

module.exports = { exportLoans, exportFines, buildCreatedAtFilter, formatVietnamDateTime };
