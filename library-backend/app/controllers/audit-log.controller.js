const { ok, asyncHandler } = require('../middlewares');
const auditService = require('../services/audit.service');

const getAuditLogs = asyncHandler(async (req, res) => {
  const result = await auditService.getAuditLogs(req.query);
  return ok(res, result.items, result.meta);
});

const getAiTokenStatus = asyncHandler(async (_req, res) => {
  const status = await auditService.getAiTokenStatus();
  return ok(res, status);
});

module.exports = { getAuditLogs, getAiTokenStatus };
