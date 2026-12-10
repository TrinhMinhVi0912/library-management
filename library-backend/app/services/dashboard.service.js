const ApiError = require('../api-error');
const { Book, User, Loan, RenewalRequest, Fine, Reservation } = require('../models');

const TIME_ZONE = 'Asia/Ho_Chi_Minh';
const DAY_MS = 24 * 60 * 60 * 1000;
const ROLLING_RANGE_CONFIG = {
  '7d': { unit: 'day', periods: 7, label: '7 ngày gần nhất' },
  '30d': { unit: 'day', periods: 30, label: '30 ngày gần nhất' },
  '12m': { unit: 'month', periods: 12, label: '12 tháng gần nhất' },
};

function localDateParts(date) {
  const values = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  return Object.fromEntries(values.filter((part) => part.type !== 'literal').map(({ type, value }) => [type, Number(value)]));
}

function localMidnightUtc(year, month, day) {
  // Việt Nam dùng UTC+7 quanh năm (không có DST).
  return new Date(Date.UTC(year, month - 1, day) - 7 * 60 * 60 * 1000);
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function resolveRange(rangeOrOptions = '30d', now = new Date()) {
  const options = typeof rangeOrOptions === 'string'
    ? { range: rangeOrOptions }
    : (rangeOrOptions || { range: '30d' });
  const range = options.range || '30d';
  const parts = localDateParts(now);

  if (ROLLING_RANGE_CONFIG[range]) {
    const config = ROLLING_RANGE_CONFIG[range];
    let start;
    if (config.unit === 'day') {
      start = localMidnightUtc(parts.year, parts.month, parts.day - (config.periods - 1));
    } else {
      const monthStart = new Date(Date.UTC(parts.year, parts.month - 1 - (config.periods - 1), 1));
      start = localMidnightUtc(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 1);
    }
    return {
      range,
      unit: config.unit,
      start,
      end: now,
      periods: config.periods,
      periodLabel: config.label,
    };
  }

  const year = Number(options.year) || parts.year;
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw ApiError.badRequest('Năm thống kê không hợp lệ');
  }

  if (range === 'month') {
    const month = Number(options.month);
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      throw ApiError.badRequest('Tháng thống kê phải từ 1 đến 12');
    }
    const totalDays = daysInMonth(year, month);
    const start = localMidnightUtc(year, month, 1);
    const end = new Date(localMidnightUtc(year, month, totalDays + 1).getTime() - 1);
    return {
      range,
      unit: 'day',
      year,
      month,
      start,
      end,
      periods: totalDays,
      periodLabel: `Tháng ${String(month).padStart(2, '0')}/${year}`,
    };
  }

  if (range === 'quarter') {
    const quarter = Number(options.quarter);
    if (!Number.isInteger(quarter) || quarter < 1 || quarter > 4) {
      throw ApiError.badRequest('Quý thống kê phải từ 1 đến 4');
    }
    const startMonth = (quarter - 1) * 3 + 1;
    const endMonth = startMonth + 2;
    const endDays = daysInMonth(year, endMonth);
    const start = localMidnightUtc(year, startMonth, 1);
    const end = new Date(localMidnightUtc(year, endMonth, endDays + 1).getTime() - 1);
    return {
      range,
      unit: 'month',
      year,
      quarter,
      startMonth,
      start,
      end,
      periods: 3,
      periodLabel: `Quý ${quarter}/${year}`,
    };
  }

  if (range === 'year') {
    const start = localMidnightUtc(year, 1, 1);
    const end = new Date(localMidnightUtc(year + 1, 1, 1).getTime() - 1);
    return {
      range,
      unit: 'month',
      year,
      startMonth: 1,
      start,
      end,
      periods: 12,
      periodLabel: `Năm ${year}`,
    };
  }

  throw ApiError.badRequest('Khoảng thời gian phải là 7d, 30d, 12m, month, quarter hoặc year');
}

function buildPeriodLabels(periodRange, now = new Date()) {
  const { range, unit, periods, year, month, startMonth } = periodRange;
  if (range === 'month') {
    return Array.from({ length: periods }, (_value, index) => (
      `${year}-${String(month).padStart(2, '0')}-${String(index + 1).padStart(2, '0')}`
    ));
  }
  if (range === 'quarter' || range === 'year') {
    const baseMonth = startMonth || 1;
    return Array.from({ length: periods }, (_value, index) => (
      `${year}-${String(baseMonth + index).padStart(2, '0')}`
    ));
  }

  const parts = localDateParts(now);
  if (unit === 'day') {
    const first = new Date(Date.UTC(parts.year, parts.month - 1, parts.day - (periods - 1)));
    return Array.from({ length: periods }, (_value, index) => {
      const date = new Date(first.getTime() + index * DAY_MS);
      return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
    });
  }
  const firstMonth = new Date(Date.UTC(parts.year, parts.month - 1 - (periods - 1), 1));
  return Array.from({ length: periods }, (_value, index) => {
    const date = new Date(Date.UTC(firstMonth.getUTCFullYear(), firstMonth.getUTCMonth() + index, 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
  });
}

function periodFormat(unit) {
  return unit === 'day' ? '%Y-%m-%d' : '%Y-%m';
}

function fillPeriods(labels, rows, field = 'count') {
  const values = new Map(rows.map((row) => [row.period, row[field]]));
  return labels.map((period) => ({ period, [field]: values.get(period) || 0 }));
}

async function getSummary() {
  const [
    totalBooks,
    bookCopyStats,
    totalReaders,
    borrowingLoans,
    overdueLoans,
    pendingLoans,
    pendingRenewals,
    unpaidFineStats,
    lowStockBooks,
    waitingReservations,
  ] = await Promise.all([
    Book.countDocuments({}),
    Book.aggregate([{
      $group: {
        _id: null,
        total: { $sum: '$totalCopies' },
        available: { $sum: '$availableCopies' },
      },
    }]),
    User.countDocuments({ role: 'reader' }),
    Loan.countDocuments({ status: 'borrowing' }),
    Loan.countDocuments({ status: 'overdue' }),
    Loan.countDocuments({ status: 'pending' }),
    RenewalRequest.countDocuments({ status: 'pending' }),
    Fine.aggregate([
      { $match: { status: 'unpaid' } },
      { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: '$amount' } } },
    ]),
    Book.countDocuments({ status: 'active', availableCopies: { $lte: 2 } }),
    Reservation.countDocuments({ status: 'waiting' }),
  ]);

  const unpaidFines = unpaidFineStats[0] || { count: 0, amount: 0 };
  const totalBookCopies = bookCopyStats[0]?.total || 0;
  const availableBookCopies = bookCopyStats[0]?.available || 0;

  return {
    totalBooks,
    totalBookCopies,
    availableBookCopies,
    totalReaders,
    borrowingLoans,
    overdueLoans,
    pendingLoans,
    pendingRenewals,
    lowStockBooks,
    waitingReservations,
    unpaidFines: { count: unpaidFines.count, amount: unpaidFines.amount },
  };
}

async function getCharts(rangeOrOptions = '30d', now = new Date()) {
  const periodRange = resolveRange(rangeOrOptions, now);
  const labels = buildPeriodLabels(periodRange, now);
  const format = periodFormat(periodRange.unit);
  const borrowMatch = { 'items.borrowDate': { $gte: periodRange.start, $lte: periodRange.end } };
  const returnMatch = { 'items.returnDate': { $gte: periodRange.start, $lte: periodRange.end } };

  const borrowDateGroup = {
    $dateToString: { format, date: '$items.borrowDate', timezone: TIME_ZONE },
  };
  const returnDateGroup = {
    $dateToString: { format, date: '$items.returnDate', timezone: TIME_ZONE },
  };
  const fineDateGroup = {
    $dateToString: { format, date: '$paidAt', timezone: TIME_ZONE },
  };
  const baseBorrowPipeline = [
    { $match: borrowMatch },
    { $unwind: '$items' },
    { $match: { 'items.borrowDate': { $gte: periodRange.start, $lte: periodRange.end } } },
  ];
  const baseReturnPipeline = [
    { $match: returnMatch },
    { $unwind: '$items' },
    { $match: { 'items.returnDate': { $gte: periodRange.start, $lte: periodRange.end } } },
  ];

  const [
    loanRows,
    topBooks,
    categoryRows,
    fineRows,
    returnRows,
    returnPunctuality,
    loanStatusRows,
    newReadersCount,
  ] = await Promise.all([
    Loan.aggregate([
      ...baseBorrowPipeline,
      { $group: { _id: borrowDateGroup, count: { $sum: 1 } } },
      { $project: { _id: 0, period: '$_id', count: 1 } },
      { $sort: { period: 1 } },
    ]),
    Loan.aggregate([
      ...baseBorrowPipeline,
      { $group: { _id: '$items.book', title: { $first: '$items.titleSnapshot' }, borrowCount: { $sum: 1 } } },
      { $sort: { borrowCount: -1, title: 1 } },
      { $limit: 10 },
      { $project: { _id: 0, bookId: '$_id', title: 1, borrowCount: 1 } },
    ]),
    Loan.aggregate([
      ...baseBorrowPipeline,
      { $lookup: { from: 'books', localField: 'items.book', foreignField: '_id', as: 'book' } },
      { $unwind: '$book' },
      { $unwind: '$book.categories' },
      { $lookup: { from: 'categories', localField: 'book.categories', foreignField: '_id', as: 'category' } },
      { $unwind: '$category' },
      { $group: { _id: '$category._id', name: { $first: '$category.name' }, borrowCount: { $sum: 1 } } },
      { $sort: { borrowCount: -1, name: 1 } },
      { $project: { _id: 0, categoryId: '$_id', name: 1, borrowCount: 1 } },
    ]),
    Fine.aggregate([
      { $match: { status: 'paid', paidAt: { $gte: periodRange.start, $lte: periodRange.end } } },
      { $group: { _id: fineDateGroup, amount: { $sum: '$amount' } } },
      { $project: { _id: 0, period: '$_id', amount: 1 } },
      { $sort: { period: 1 } },
    ]),
    Loan.aggregate([
      ...baseReturnPipeline,
      { $group: { _id: returnDateGroup, count: { $sum: 1 } } },
      { $project: { _id: 0, period: '$_id', count: 1 } },
      { $sort: { period: 1 } },
    ]).catch(() => []),
    Loan.aggregate([
      ...baseReturnPipeline,
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          onTime: {
            $sum: {
              $cond: [
                { $or: [{ $eq: ['$items.dueDate', null] }, { $lte: ['$items.returnDate', '$items.dueDate'] }] },
                1,
                0,
              ],
            },
          },
        },
      },
    ]).catch(() => []),
    Loan.aggregate([
      { $match: { createdAt: { $gte: periodRange.start, $lte: periodRange.end } } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
      { $project: { _id: 0, status: '$_id', count: 1 } },
      { $sort: { count: -1 } },
    ]).catch(() => []),
    User.countDocuments({
      role: 'reader',
      createdAt: { $gte: periodRange.start, $lte: periodRange.end },
    }).catch(() => 0),
  ]);

  const safeLoanRows = Array.isArray(loanRows) ? loanRows : [];
  const safeTopBooks = Array.isArray(topBooks) ? topBooks : [];
  const safeCategoryRows = Array.isArray(categoryRows) ? categoryRows : [];
  const safeFineRows = Array.isArray(fineRows) ? fineRows : [];
  const safeReturnRows = Array.isArray(returnRows) ? returnRows : [];
  const safeReturnPunctuality = Array.isArray(returnPunctuality) ? returnPunctuality : [];
  const safeLoanStatusRows = Array.isArray(loanStatusRows) ? loanStatusRows : [];

  const loansByPeriod = fillPeriods(labels, safeLoanRows, 'count');
  const returnsByPeriod = fillPeriods(labels, safeReturnRows, 'count');
  const fineRevenueByPeriod = fillPeriods(labels, safeFineRows, 'amount');

  const totalBorrowedItems = loansByPeriod.reduce((sum, item) => sum + item.count, 0);
  const totalReturnedItems = returnsByPeriod.reduce((sum, item) => sum + item.count, 0);
  const totalFineRevenue = fineRevenueByPeriod.reduce((sum, item) => sum + item.amount, 0);
  const punctuality = safeReturnPunctuality[0];
  const onTimeReturnRate = punctuality?.total > 0
    ? Math.round((punctuality.onTime / punctuality.total) * 100)
    : null;

  return {
    range: periodRange.range,
    unit: periodRange.unit,
    periodLabel: periodRange.periodLabel,
    year: periodRange.year || null,
    month: periodRange.month || null,
    quarter: periodRange.quarter || null,
    from: periodRange.start,
    to: periodRange.end,
    periodTotals: {
      totalBorrowedItems,
      totalReturnedItems,
      totalFineRevenue,
      totalNewReaders: Number(newReadersCount) || 0,
      onTimeReturnRate,
    },
    loansByPeriod,
    returnsByPeriod,
    topBooks: safeTopBooks,
    borrowingsByCategory: safeCategoryRows,
    fineRevenueByPeriod,
    loanStatusBreakdown: safeLoanStatusRows,
  };
}

module.exports = { getSummary, getCharts, resolveRange, buildPeriodLabels };
