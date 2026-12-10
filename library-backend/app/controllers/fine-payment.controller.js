const { ok, asyncHandler } = require('../middlewares');
const finePaymentService = require('../services/fine-payment.service');

const createMyFinePayment = asyncHandler(async (req, res) => {
  const payment = await finePaymentService.createFinePayment(req.user._id, req.body.fineId, { ip: req.ip });
  return ok(res, payment, null, 201);
});

const getMyFinePaymentStatus = asyncHandler(async (req, res) => {
  const payment = await finePaymentService.getFinePaymentStatus(req.user._id, req.params.id, { ip: req.ip });
  return ok(res, payment);
});

module.exports = { createMyFinePayment, getMyFinePaymentStatus };
