const { ok, asyncHandler } = require('../middlewares');
const dashboardService = require('../services/dashboard.service');

const getSummary = asyncHandler(async (_req, res) => {
  return ok(res, await dashboardService.getSummary());
});

const getCharts = asyncHandler(async (req, res) => {
  const { range = '30d', year, month, quarter } = req.query;
  const hasCalendarParams = ['month', 'quarter', 'year'].includes(range)
    || year !== undefined
    || month !== undefined
    || quarter !== undefined;
  const result = hasCalendarParams
    ? await dashboardService.getCharts({
      range,
      year: year !== undefined ? Number(year) : undefined,
      month: month !== undefined ? Number(month) : undefined,
      quarter: quarter !== undefined ? Number(quarter) : undefined,
    })
    : await dashboardService.getCharts(range);
  return ok(res, result);
});

module.exports = { getSummary, getCharts };
