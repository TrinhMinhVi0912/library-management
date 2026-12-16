const crypto = require('crypto');
const mongoose = require('mongoose');
const config = require('../config');
const ApiError = require('../api-error');
const { Fine, FinePayment, User } = require('../models');
const payosService = require('./payos.service');
const notifyService = require('./notify.service');
const auditService = require('./audit.service');

const LINK_TTL_MS = 15 * 60 * 1000;

function paymentView(payment) {
  return {
    _id: payment._id,
    status: payment.status,
    amount: payment.amount,
    orderCode: payment.orderCode,
    checkoutUrl: payment.checkoutUrl,
    expiresAt: payment.expiresAt,
    paidAt: payment.paidAt,
    providerStatus: payment.providerStatus,
  };
}

async function createFinePayment(readerId, fineId, options = {}) {
  if (!config.payos.enabled) throw ApiError.unavailable('Thanh toán PayOS chưa được cấu hình');
  const fine = await Fine.findOne({ _id: fineId, reader: readerId }).populate('book', 'title').lean();
  if (!fine) throw ApiError.notFound('Khoản phạt không tồn tại');
  if (fine.status !== 'unpaid') throw ApiError.conflict('Chỉ có thể thanh toán khoản phạt chưa nộp');
  const amount = Number(fine.amount);
  if (!Number.isSafeInteger(amount) || amount < 1) throw ApiError.conflict('Số tiền phạt không hợp lệ để thanh toán trực tuyến');

  const now = new Date();
  await FinePayment.updateMany({ fine: fine._id, status: 'pending', expiresAt: { $lte: now } }, { $set: { status: 'expired', providerStatus: 'EXPIRED' } });
  const pending = await FinePayment.findOne({ fine: fine._id, status: 'pending', expiresAt: { $gt: now } });
  if (pending) return paymentView(pending);

  const orderCode = crypto.randomInt(100000000, 999999999);
  const expiresAt = new Date(now.getTime() + LINK_TTL_MS);
  const paymentId = new mongoose.Types.ObjectId();
  const claimedFine = await Fine.findOneAndUpdate({
    _id: fine._id,
    reader: readerId,
    status: 'unpaid',
    $or: [
      { activePaymentId: null },
      { activePaymentId: { $exists: false } },
      { activePaymentExpiresAt: { $lte: now } },
    ],
  }, { $set: { activePaymentId: paymentId, activePaymentExpiresAt: expiresAt } }, { new: true });
  if (!claimedFine) {
    const current = await Fine.findById(fine._id).lean();
    if (current?.status !== 'unpaid') throw ApiError.conflict('Khoản phạt vừa được thanh toán hoặc miễn');
    const active = current?.activePaymentId ? await FinePayment.findById(current.activePaymentId) : null;
    if (active?.status === 'pending' && active.expiresAt > now) return paymentView(active);
    throw ApiError.conflict('Khoản phạt đang được xử lý thanh toán; vui lòng tải lại sau ít giây');
  }

  const payment = await FinePayment.create({
    _id: paymentId,
    reader: readerId,
    fine: fine._id,
    orderCode,
    amount,
    expiresAt,
  });
  const origin = config.clientUrls[0] || 'http://localhost:5173';
  const returnUrl = `${origin}/my/fines?paymentId=${payment._id}`;
  const cancelUrl = `${origin}/my/fines?paymentId=${payment._id}&cancelled=1`;
  try {
    const payosLink = await payosService.createPaymentLink(payment, { returnUrl, cancelUrl }, fine.book?.title || 'Tien phat');
    if (!payosLink.checkoutUrl) throw ApiError.badGateway('PayOS không trả về đường dẫn thanh toán');
    payment.paymentLinkId = payosLink.paymentLinkId || payosLink.id || null;
    payment.checkoutUrl = payosLink.checkoutUrl;
    payment.providerStatus = payosLink.status || 'PENDING';
    await payment.save();
  } catch (error) {
    payment.status = 'failed';
    payment.providerStatus = 'CREATE_FAILED';
    await payment.save().catch(() => {});
    await Fine.updateOne({ _id: fine._id, activePaymentId: payment._id }, { $set: { activePaymentId: null, activePaymentExpiresAt: null } });
    throw error;
  }
  await auditService.log({ actor: readerId, action: 'fine.payment.create', targetType: 'FinePayment', targetId: payment._id, detail: { fine: fine._id, amount, orderCode }, ip: options.ip || null });
  return paymentView(payment);
}

async function settlePayosPayment(paymentId, providerData, options = {}) {
  const session = await mongoose.startSession();
  let payment;
  let fine;
  let newlyPaid = false;
  try {
    await session.withTransaction(async () => {
      payment = await FinePayment.findById(paymentId).session(session);
      if (!payment) throw ApiError.notFound('Giao dịch thanh toán không tồn tại');
      if (payment.status === 'paid') return;
      fine = await Fine.findById(payment.fine).session(session);
      if (!fine) throw ApiError.conflict('Khoản phạt của giao dịch không còn tồn tại');
      if (fine.status !== 'unpaid') throw ApiError.conflict('Khoản phạt đã được xử lý trước khi PayOS xác nhận');

      const reader = await User.findOneAndUpdate(
        { _id: payment.reader, unpaidFineTotal: { $gte: payment.amount } },
        { $inc: { unpaidFineTotal: -payment.amount } },
        { new: true, session }
      );
      if (!reader) throw ApiError.conflict('Tổng nợ phạt không khớp; cần đối soát trước khi ghi nhận thanh toán');

      fine.status = 'paid';
      fine.paidAt = new Date();
      fine.paymentMethod = 'payos';
      fine.paidConfirmedBy = null;
      fine.activePaymentId = null;
      fine.activePaymentExpiresAt = null;
      await fine.save({ session });

      payment.status = 'paid';
      payment.providerStatus = providerData.status || 'PAID';
      payment.paidAt = new Date();
      await payment.save({ session });
      newlyPaid = true;
    });
  } finally { await session.endSession(); }

  if (newlyPaid) {
    await notifyService.notifyUser(payment.reader.toString(), {
      type: 'fine', title: 'Đã thanh toán tiền phạt',
      content: `Khoản phạt ${payment.amount.toLocaleString('vi-VN')}đ đã được PayOS xác nhận.`,
      link: '/my/fines', createdBy: null,
    });
    await auditService.log({ actor: payment.reader, action: 'fine.payment.paid', targetType: 'FinePayment', targetId: payment._id, detail: { fine: payment.fine, amount: payment.amount, orderCode: payment.orderCode }, ip: options.ip || null });
  }
  return payment;
}

async function getFinePaymentStatus(readerId, paymentId, options = {}) {
  let payment = await FinePayment.findOne({ _id: paymentId, reader: readerId });
  if (!payment) throw ApiError.notFound('Giao dịch thanh toán không tồn tại');
  if (payment.status !== 'pending') return paymentView(payment);

  let providerData;
  try {
    providerData = await payosService.getPaymentLink(payment.orderCode);
  } catch {
    // Lỗi mạng không được biến thành thất bại; client sẽ thử lại sau 4 giây.
    return paymentView(payment);
  }

  const providerStatus = String(providerData.status || '').toUpperCase();
  payment.providerStatus = providerStatus || payment.providerStatus;
  if (providerStatus === 'PAID') {
    const amountPaid = Number(providerData.amountPaid ?? payment.amount);
    const amountRemaining = Number(providerData.amountRemaining ?? 0);
    if (amountPaid < payment.amount || amountRemaining > 0) {
      await payment.save();
      return paymentView(payment);
    }
    payment = await settlePayosPayment(payment._id, providerData, options);
  } else if (providerStatus === 'CANCELLED') {
    payment.status = 'cancelled';
    await payment.save();
    await Fine.updateOne({ _id: payment.fine, activePaymentId: payment._id }, { $set: { activePaymentId: null, activePaymentExpiresAt: null } });
  } else if (providerStatus === 'EXPIRED' || payment.expiresAt <= new Date()) {
    payment.status = 'expired';
    await payment.save();
    await Fine.updateOne({ _id: payment.fine, activePaymentId: payment._id }, { $set: { activePaymentId: null, activePaymentExpiresAt: null } });
  } else {
    await payment.save();
  }
  return paymentView(payment);
}

/**
 * Đối soát giao dịch PayOS đang ở trạng thái pending của một khoản phạt trước khi thu tiền mặt hoặc miễn phạt.
 * - Nếu PayOS đã PAID: tự động ghi nhận thanh toán và trả `{ settled: true }` để tránh thu trùng.
 * - Nếu link vẫn đang chờ thanh toán (còn hạn): trả `{ activePending: true }`.
 * - Nếu đã hủy/hết hạn: cập nhật trạng thái và giải phóng khóa `activePaymentId`.
 */
async function reconcilePendingFinePayment(fineId, options = {}) {
  const pendingPayment = await FinePayment.findOne({ fine: fineId, status: 'pending' }).sort({ createdAt: -1 });
  if (!pendingPayment) return { settled: false, activePending: false };

  const now = new Date();
  if (!config.payos.enabled) {
    return { settled: false, activePending: pendingPayment.expiresAt > now };
  }

  let providerData;
  try {
    providerData = await payosService.getPaymentLink(pendingPayment.orderCode);
  } catch {
    // Nếu không hỏi được PayOS, giữ an toàn khi link còn hiệu lực
    return { settled: false, activePending: pendingPayment.expiresAt > now };
  }

  const providerStatus = String(providerData?.status || '').toUpperCase();
  pendingPayment.providerStatus = providerStatus || pendingPayment.providerStatus;

  if (providerStatus === 'PAID') {
    const amountPaid = Number(providerData.amountPaid ?? pendingPayment.amount);
    const amountRemaining = Number(providerData.amountRemaining ?? 0);
    if (amountPaid >= pendingPayment.amount && amountRemaining <= 0) {
      await settlePayosPayment(pendingPayment._id, providerData, options);
      return { settled: true, activePending: false };
    }
  }

  if (providerStatus === 'CANCELLED') {
    pendingPayment.status = 'cancelled';
    await pendingPayment.save();
    await Fine.updateOne({ _id: fineId, activePaymentId: pendingPayment._id }, { $set: { activePaymentId: null, activePaymentExpiresAt: null } });
    return { settled: false, activePending: false };
  }

  if (providerStatus === 'EXPIRED' || pendingPayment.expiresAt <= now) {
    pendingPayment.status = 'expired';
    await pendingPayment.save();
    await Fine.updateOne({ _id: fineId, activePaymentId: pendingPayment._id }, { $set: { activePaymentId: null, activePaymentExpiresAt: null } });
    return { settled: false, activePending: false };
  }

  await pendingPayment.save();
  return { settled: false, activePending: true };
}

module.exports = { createFinePayment, getFinePaymentStatus, reconcilePendingFinePayment };
