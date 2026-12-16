const mongoose = require('mongoose');
const ApiError = require('../api-error');
const { Loan, Book, User, Cart, RenewalRequest, Reservation } = require('../models');
const settingsService = require('./settings.service');
const notifyService = require('./notify.service');
const countersService = require('./counters.service');
const auditService = require('./audit.service');
const fineService = require('./fine.service');
const mailService = require('./mail.service');
const reservationService = require('./reservation.service');
const loanEligibilityService = require('./loan-eligibility.service');
const codeUtil = require('../utils/code.util');
const { parsePagination, buildPaginationMeta } = require('../utils/pagination.util');

/**
 * Độc giả gửi yêu cầu mượn sách từ giỏ mượn
 * 
 * Kiểm tra các điều kiện:
 * 1. User active, không bị khóa
 * 2. Nợ phạt = 0 (unpaidFineTotal === 0)
 * 3. Không có sách đang mượn quá hạn
 * 4. Mỗi phiếu không vượt maxBooksPerLoan; tổng sách chờ/đang mượn không vượt maxActiveBooksPerReader
 * 5. Không gửi yêu cầu trùng sách đang chờ/đang mượn; sách đã mất không thể mượn lại
 * 
 * Tạo phiếu mượn với snapshot tên/giá, xóa giỏ mượn, thông báo nhân viên & emit counters
 * 
 * @param {string} userId - ID của độc giả
 * @param {object} data - Dữ liệu yêu cầu mượn (expectedPickupDate, requestNote / note, [items])
 * @returns {Promise<object>} Phiếu mượn đã tạo
 */
async function submitLoan(userId, data = {}) {
  const session = await mongoose.startSession();
  let user;
  let loan;
  let submittedItemCount = 0;
  try {
    await session.withTransaction(async () => {
      // Ghi vào document độc giả để các yêu cầu gửi đồng thời được tuần tự hóa.
      const lockResult = await User.updateOne({ _id: userId }, { $inc: { __v: 1 } }, { session });
      if (!lockResult.matchedCount) throw ApiError.notFound('Người dùng không tồn tại');

      user = await User.findById(userId).session(session);
      if (!user) throw ApiError.notFound('Người dùng không tồn tại');
      if (user.status !== 'active') {
        throw ApiError.forbidden('Tài khoản của bạn đang bị khóa, không thể mượn sách');
      }
      if ((user.unpaidFineTotal || 0) > 0) {
        throw ApiError.badRequest('Bạn đang có tiền phạt chưa thanh toán, vui lòng thanh toán trước khi mượn sách');
      }

      const overdueQuery = Loan.exists({
        reader: userId,
        $or: [
          { status: 'overdue' },
          {
            status: 'borrowing',
            items: { $elemMatch: { status: 'borrowing', dueDate: { $lt: new Date() } } },
          },
        ],
      });
      if (await overdueQuery.session(session)) {
        throw ApiError.badRequest('Bạn đang có sách mượn quá hạn chưa trả, không thể mượn thêm sách');
      }

      let rawItems = [];
      if (data.items && Array.isArray(data.items) && data.items.length > 0) {
        rawItems = data.items;
      } else {
        const cartQuery = Cart.findOne({ user: userId }).populate('items.book');
        const cart = await cartQuery.session(session);
        if (cart?.items) rawItems = cart.items;
      }
      if (!rawItems.length) throw ApiError.badRequest('Giỏ mượn đang trống');

      const requestedBookIds = rawItems.map((item) => {
        const book = item.book || item;
        return String(book?._id || book);
      });
      if (new Set(requestedBookIds).size !== requestedBookIds.length) {
        throw ApiError.conflict('Mỗi yêu cầu chỉ được có một bản của cùng đầu sách');
      }

      const resolvedItems = [];
      const requestAt = new Date();
      for (const item of rawItems) {
        const bookValue = item.book || item;
        const bookDoc = bookValue?._id
          ? bookValue
          : await Book.findById(bookValue).session(session);
        if (!bookDoc) throw ApiError.badRequest('Sách trong giỏ mượn không tồn tại trong hệ thống');
        if (bookDoc.status !== 'active') {
          throw ApiError.badRequest(`Sách "${bookDoc.title}" hiện không khả dụng`);
        }
        const heldReservationQuery = Reservation.exists({
          reader: userId,
          book: bookDoc._id,
          status: 'available',
          holdUntil: { $gt: requestAt },
        });
        const heldReservation = bookDoc.availableCopies <= 0
          && await heldReservationQuery.session(session);
        if (bookDoc.availableCopies <= 0 && !heldReservation) {
          throw ApiError.badRequest(`Sách "${bookDoc.title}" hiện đã hết bản sao có thể mượn`);
        }
        resolvedItems.push({
          book: bookDoc._id,
          titleSnapshot: bookDoc.title,
          priceSnapshot: bookDoc.price || 0,
          status: 'pending',
        });
      }

      const settings = await settingsService.getSettings();
      const activeLoans = await loanEligibilityService.getActiveLoans(userId, session);
      const requestedIds = new Set(requestedBookIds);
      const blockedBookIds = await loanEligibilityService.getBlockedBookIds(
        userId,
        requestedIds,
        activeLoans,
        session
      );
      if (blockedBookIds.size) {
        const blockedBook = resolvedItems.find((item) => blockedBookIds.has(String(item.book)));
        const lostBookQuery = Loan.exists({
          reader: userId,
          items: { $elemMatch: { book: blockedBook.book, status: 'lost' } },
        });
        const isLost = await lostBookQuery.session(session);
        throw ApiError.conflict(isLost
          ? `Sách "${blockedBook.titleSnapshot}" đã được ghi nhận mất nên không thể mượn lại`
          : `Bạn đang có yêu cầu còn hiệu lực hoặc đang mượn sách "${blockedBook.titleSnapshot}". Chỉ được mượn lại sau khi đã trả sách`);
      }

      const maxBooksPerLoan = settings.maxBooksPerLoan;
      if (resolvedItems.length > maxBooksPerLoan) {
        throw ApiError.badRequest(`Mỗi phiếu mượn tối đa ${maxBooksPerLoan} cuốn`);
      }

      const currentCount = loanEligibilityService.countOutstandingBooks(activeLoans);
      const maxActiveBooks = settings.maxActiveBooksPerReader ?? maxBooksPerLoan;
      if (currentCount + resolvedItems.length > maxActiveBooks) {
        throw ApiError.badRequest(
          `Bạn đang có ${currentCount} cuốn chờ/đang mượn. Giới hạn cùng lúc là ${maxActiveBooks} cuốn; yêu cầu này thêm ${resolvedItems.length} cuốn.`
        );
      }

      const code = await codeUtil.nextCode('loan', session);
      submittedItemCount = resolvedItems.length;
      [loan] = await Loan.create([{
        code,
        reader: userId,
        status: 'pending',
        items: resolvedItems,
        expectedPickupDate: data.expectedPickupDate,
        requestNote: data.requestNote || data.note || '',
        createdAt: requestAt,
      }], { session });

      await Cart.updateOne({ user: userId }, { $set: { items: [] } }, { session });
    });
  } finally {
    await session.endSession();
  }

  // Chỉ phát thông báo sau khi transaction tạo phiếu đã commit.
  const readerName = `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.code || 'Độc giả';
  await notifyService.notifyStaff({
    type: 'loan',
    title: 'Yêu cầu mượn sách mới',
    content: `Độc giả ${readerName} đã gửi yêu cầu mượn ${submittedItemCount} cuốn sách (Mã phiếu: ${loan.code})`,
    link: '/admin/requests',
  });
  await countersService.emitStaffCounters();

  return loan;
}

/**
 * Lấy danh sách phiếu mượn của người dùng hiện tại
 * 
 * @param {string} userId - ID người dùng
 * @param {object} query - Bộ lọc query (status, page, limit, sort)
 * @returns {Promise<{ items: Array, meta: object }>}
 */
async function getMyLoans(userId, query = {}) {
  const filter = { reader: userId };
  if (query.status) {
    filter.status = query.status;
  }

  const { page, limit, skip, sort } = parsePagination(query, {
    defaultLimit: 10,
    defaultSort: '-createdAt',
  });

  const [items, total] = await Promise.all([
    Loan.find(filter)
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .populate({
        path: 'items.book',
        select: 'title slug cover authors authorText price',
      }),
    Loan.countDocuments(filter),
  ]);

  return {
    items,
    meta: buildPaginationMeta(total, page, limit),
  };
}

/**
 * Lấy chi tiết một phiếu mượn của người dùng hiện tại
 * 
 * @param {string} userId - ID người dùng
 * @param {string} loanId - ID phiếu mượn
 * @returns {Promise<object>}
 */
async function getMyLoanById(userId, loanId) {
  const loan = await Loan.findOne({ _id: loanId, reader: userId })
    .populate({
      path: 'items.book',
      select: 'title slug cover authors authorText price',
    })
    .populate('approvedBy', 'firstName lastName code')
    .populate('handedOverBy', 'firstName lastName code')
    .populate('returnedBy', 'firstName lastName code');

  if (!loan) {
    throw ApiError.notFound('Phiếu mượn không tồn tại');
  }

  return loan;
}

/**
 * Độc giả hủy phiếu mượn
 * Chỉ được phép hủy khi phiếu ở trạng thái pending hoặc approved
 * Nếu phiếu đã approved: hoàn lại số lượng tồn kho (availableCopies += 1) cho từng sách trong MongoDB transaction
 * 
 * @param {string} userId - ID người dùng
 * @param {string} loanId - ID phiếu mượn
 * @returns {Promise<object>} Phiếu mượn sau khi hủy
 */
async function cancelLoan(userId, loanId) {
  const session = await mongoose.startSession();
  let wasPending;
  let cancelledLoan;
  let offeredReservations = [];

  try {
    await session.withTransaction(async () => {
      offeredReservations = [];
      const loan = await Loan.findOne({ _id: loanId, reader: userId }).session(session);
      if (!loan) {
        throw ApiError.notFound('Phiếu mượn không tồn tại');
      }

      if (!['pending', 'approved'].includes(loan.status)) {
        throw ApiError.badRequest(`Không thể hủy phiếu mượn ở trạng thái "${loan.status}"`);
      }

      wasPending = loan.status === 'pending';

      // Nếu phiếu đã duyệt, hoàn tồn kho nguyên tử có điều kiện availableCopies < totalCopies
      if (loan.status === 'approved') {
        for (const item of loan.items) {
          const restored = await Book.updateOne(
            { _id: item.book, $expr: { $lt: ['$availableCopies', '$totalCopies'] } },
            { $inc: { availableCopies: 1 } },
            { session }
          );
          if (!restored.modifiedCount) {
            throw ApiError.conflict(`Không thể hoàn tồn kho cho sách "${item.titleSnapshot || item.book}" vì tồn kho không khớp`);
          }
          const offered = await reservationService.reserveReturnedCopy(item.book, { session });
          if (offered) offeredReservations.push(offered);
        }
      }

      loan.status = 'cancelled';
      loan.closedAt = new Date();
      await loan.save({ session });
      cancelledLoan = loan;
    });
  } finally {
    await session.endSession();
  }

  // Phát sự kiện Socket và cập nhật số đếm sau commit
  notifyService.emitLoanUpdated(userId, loanId, 'cancelled');
  if (wasPending) {
    await countersService.emitStaffCounters();
  }
  for (const reservation of offeredReservations) {
    await reservationService.notifyAvailable(reservation);
    await auditService.log({ action: 'reservation.available', targetType: 'Reservation', targetId: reservation._id, detail: { book: reservation.book } });
  }

  return cancelledLoan;
}

/**
 * Nhân viên duyệt yêu cầu mượn sách (transaction)
 * Điều kiện:
 * 1. Phiếu mượn phải ở trạng thái pending
 * 2. Từng cuốn sách phải cập nhật giảm availableCopies nguyên tử ($gte: 1, $inc: -1)
 *    Nếu hết sách giữa chừng -> rollback và ném lỗi 422 nêu rõ tên cuốn sách hết
 * 3. Cập nhật phiếu mượn sang approved, gán pickupDeadline = now + pickupHoldDays, approvedBy, approvedAt
 * 4. Sau commit: gửi thông báo độc giả, emit socket loan:updated, emit staff:counters, ghi audit log
 *
 * @param {string} loanId - ID phiếu mượn
 * @param {string} staffId - ID nhân viên duyệt
 * @param {object} [options] - Tuỳ chọn bổ sung (ip, ...)
 * @returns {Promise<object>} Phiếu mượn sau khi duyệt
 */
async function approveLoan(loanId, staffId, options = {}) {
  const session = await mongoose.startSession();
  let approvedLoan;

  try {
    await session.withTransaction(async () => {
      const loan = await Loan.findById(loanId).session(session);
      if (!loan) {
        throw ApiError.notFound('Phiếu mượn không tồn tại');
      }
      if (loan.status !== 'pending') {
        throw ApiError.badRequest('Chỉ có thể duyệt phiếu mượn ở trạng thái chờ duyệt');
      }

      const reader = await User.findById(loan.reader).select('status unpaidFineTotal').session(session);
      if (!reader) {
        throw ApiError.notFound('Độc giả không tồn tại');
      }
      if (reader.status !== 'active') {
        throw ApiError.conflict('Không thể duyệt phiếu vì tài khoản độc giả đang bị khóa');
      }
      if ((reader.unpaidFineTotal || 0) > 0) {
        throw ApiError.conflict('Không thể duyệt phiếu vì độc giả đang có khoản phạt chưa thanh toán');
      }

      for (const item of loan.items) {
        const bookId = item.book && item.book._id ? item.book._id : item.book;
        const heldReservation = await reservationService.findAvailableReservation(loan.reader, bookId, session);
        if (heldReservation) {
          if (!heldReservation.holdUntil || (new Date(heldReservation.holdUntil) < new Date() && new Date(loan.createdAt) > new Date(heldReservation.holdUntil))) {
            throw ApiError.conflict('Thời hạn giữ sách đặt trước đã hết');
          }
          const activeBook = await Book.exists({ _id: bookId, status: 'active' }).session(session);
          if (!activeBook) {
            throw ApiError.unprocessableEntity(`Sách "${item.titleSnapshot || 'không xác định'}" hiện đã ngừng phục vụ`);
          }
          await reservationService.fulfillReservation(heldReservation, session);
          continue;
        }
        const updatedBook = await Book.findOneAndUpdate(
          { _id: bookId, status: 'active', availableCopies: { $gte: 1 } },
          { $inc: { availableCopies: -1 } },
          { session, new: true }
        );

        if (!updatedBook) {
          throw ApiError.unprocessableEntity(
            `Sách "${item.titleSnapshot || 'không xác định'}" đã hết bản sao có thể mượn hoặc đã bị ẩn`
          );
        }
      }

      const settings = await settingsService.getSettings();
      const pickupHoldDays = settings.pickupHoldDays;
      const now = new Date();
      const pickupDeadline = new Date(now.getTime() + pickupHoldDays * 24 * 60 * 60 * 1000);

      loan.status = 'approved';
      loan.approvedBy = staffId;
      loan.approvedAt = now;
      loan.pickupDeadline = pickupDeadline;

      await loan.save({ session });
      approvedLoan = loan;
    });
  } finally {
    await session.endSession();
  }

  // Sau commit: thông báo độc giả, emit loan:updated, cập nhật staff:counters, ghi audit log
  const readerId = approvedLoan.reader.toString();
  const deadlineStr = approvedLoan.pickupDeadline.toISOString().split('T')[0];

  await notifyService.notifyUser(readerId, {
    type: 'loan',
    title: 'Yêu cầu mượn sách đã được duyệt',
    content: `Yêu cầu mượn sách ${approvedLoan.code} của bạn đã được duyệt. Vui lòng nhận sách trước ngày ${deadlineStr}.`,
    link: `/my/loans/${approvedLoan._id}`,
    createdBy: staffId,
  });
  mailService.sendLoanApprovedEmail(readerId, approvedLoan).catch(() => {});

  notifyService.emitLoanUpdated(readerId, approvedLoan._id.toString(), 'approved');
  await countersService.emitStaffCounters();

  await auditService.log({
    actor: staffId,
    action: 'loan.approve',
    targetType: 'Loan',
    targetId: approvedLoan._id,
    detail: {
      code: approvedLoan.code,
      pickupDeadline: approvedLoan.pickupDeadline,
    },
    ip: options.ip || null,
  });

  return approvedLoan;
}

/**
 * Nhân viên từ chối yêu cầu mượn sách
 * Bắt buộc phải có lý do từ chối.
 * Chuyển trạng thái phiếu sang rejected, lưu rejectReason, approvedBy, approvedAt.
 * Sau khi lưu: thông báo độc giả, emit loan:updated, cập nhật staff:counters, ghi audit log.
 *
 * @param {string} loanId - ID phiếu mượn
 * @param {string} staffId - ID nhân viên từ chối
 * @param {string} reason - Lý do từ chối (bắt buộc)
 * @param {object} [options] - Tuỳ chọn bổ sung (ip, ...)
 * @returns {Promise<object>} Phiếu mượn sau khi từ chối
 */
async function rejectLoan(loanId, staffId, reason, options = {}) {
  if (!reason || typeof reason !== 'string' || !reason.trim()) {
    throw ApiError.unprocessableEntity('Lý do từ chối là bắt buộc');
  }

  const loan = await Loan.findById(loanId);
  if (!loan) {
    throw ApiError.notFound('Phiếu mượn không tồn tại');
  }
  if (loan.status !== 'pending') {
    throw ApiError.badRequest('Chỉ có thể từ chối phiếu mượn ở trạng thái chờ duyệt');
  }

  const trimmedReason = reason.trim();
  loan.status = 'rejected';
  loan.rejectReason = trimmedReason;
  loan.approvedBy = staffId;
  loan.approvedAt = new Date();
  await loan.save();

  // Sau khi từ chối: thông báo độc giả, emit loan:updated, cập nhật staff:counters, ghi audit log
  const readerId = loan.reader.toString();
  await notifyService.notifyUser(readerId, {
    type: 'loan',
    title: 'Yêu cầu mượn sách bị từ chối',
    content: `Yêu cầu mượn sách ${loan.code} của bạn đã bị từ chối. Lý do: ${trimmedReason}`,
    link: `/my/loans/${loan._id}`,
    createdBy: staffId,
  });

  notifyService.emitLoanUpdated(readerId, loan._id.toString(), 'rejected');
  await countersService.emitStaffCounters();

  await auditService.log({
    actor: staffId,
    action: 'loan.reject',
    targetType: 'Loan',
    targetId: loan._id,
    detail: {
      code: loan.code,
      reason: trimmedReason,
    },
    ip: options.ip || null,
  });

  return loan;
}

/**
 * Nhân viên xác nhận giao sách cho độc giả (transaction)
 * Điều kiện:
 * 1. Phiếu mượn phải ở trạng thái approved
 * 2. Cập nhật từng item: status = 'borrowing', borrowDate = now, dueDate = now + loanDays từ settings
 * 3. Tăng borrowCount của các sách tương ứng (+1)
 * 4. Cập nhật phiếu mượn: status = 'borrowing', handedOverBy = staffId, handedOverAt = now
 * 5. Sau commit: thông báo cho độc giả, emit socket loan:updated, emit staff:counters, ghi audit log
 *
 * @param {string} loanId - ID phiếu mượn
 * @param {string} staffId - ID nhân viên giao sách
 * @param {object} [options] - Tuỳ chọn bổ sung (ip, ...)
 * @returns {Promise<object>} Phiếu mượn sau khi giao sách
 */
async function handoverLoan(loanId, staffId, options = {}) {
  const session = await mongoose.startSession();
  let handedOverLoan;

  try {
    await session.withTransaction(async () => {
      const loan = await Loan.findById(loanId).session(session);
      if (!loan) {
        throw ApiError.notFound('Phiếu mượn không tồn tại');
      }
      if (loan.status !== 'approved') {
        throw ApiError.badRequest('Chỉ có thể giao sách cho phiếu mượn đã được duyệt');
      }

      const now = new Date();
      if (loan.pickupDeadline && new Date(loan.pickupDeadline) < now) {
        throw ApiError.conflict('Phiếu mượn đã quá hạn nhận sách, không thể giao');
      }

      const reader = await User.findById(loan.reader).select('status').session(session);
      if (!reader) {
        throw ApiError.notFound('Độc giả không tồn tại');
      }
      if (reader.status !== 'active') {
        throw ApiError.conflict('Không thể giao sách vì tài khoản độc giả đang bị khóa');
      }

      const settings = await settingsService.getSettings();
      const loanDays = settings.loanDays;
      const dueDate = new Date(now.getTime() + loanDays * 24 * 60 * 60 * 1000);

      for (const item of loan.items) {
        item.status = 'borrowing';
        item.borrowDate = now;
        item.dueDate = dueDate;

        const bookId = item.book && item.book._id ? item.book._id : item.book;
        await Book.findByIdAndUpdate(
          bookId,
          { $inc: { borrowCount: 1 } },
          { session }
        );
      }

      loan.status = 'borrowing';
      loan.handedOverBy = staffId;
      loan.handedOverAt = now;

      await loan.save({ session });
      handedOverLoan = loan;
    });
  } finally {
    await session.endSession();
  }

  // Sau commit: thông báo cho độc giả, emit socket loan:updated, emit staff:counters, ghi audit log
  const readerId = handedOverLoan.reader.toString();
  const firstItemDueDate = handedOverLoan.items[0]?.dueDate;
  const dueDateStr = firstItemDueDate
    ? new Date(firstItemDueDate).toISOString().split('T')[0]
    : '';

  await notifyService.notifyUser(readerId, {
    type: 'loan',
    title: 'Sách đã được giao thành công',
    content: `Phiếu mượn ${handedOverLoan.code} đã được giao. Hạn trả sách là ngày ${dueDateStr}. Chúc bạn đọc sách vui vẻ!`,
    link: `/my/loans/${handedOverLoan._id}`,
    createdBy: staffId,
  });

  notifyService.emitLoanUpdated(readerId, handedOverLoan._id.toString(), 'borrowing');
  await countersService.emitStaffCounters();

  await auditService.log({
    actor: staffId,
    action: 'loan.handover',
    targetType: 'Loan',
    targetId: handedOverLoan._id,
    detail: {
      code: handedOverLoan.code,
      handedOverAt: handedOverLoan.handedOverAt,
      itemsCount: handedOverLoan.items.length,
    },
    ip: options.ip || null,
  });

  return handedOverLoan;
}

/**
 * Nhân viên/Admin lấy danh sách phiếu mượn
 * Hỗ trợ lọc theo trạng thái, độc giả, từ khóa (mã phiếu, tên sách), khoảng thời gian, phân trang.
 *
 * @param {object} query - Tham số truy vấn (status, reader, q, from, to, page, limit, sort)
 * @returns {Promise<{ items: Array, meta: object }>}
 */
async function getAdminLoans(query = {}) {
  const filter = {};
  if (query.status) {
    filter.status = query.status;
  }
  if (query.reader) {
    filter.reader = query.reader;
  }
  if (query.q) {
    const q = query.q.trim();
    const matchingUsers = await User.find(
      {
        $or: [
          { code: { $regex: q, $options: 'i' } },
          { firstName: { $regex: q, $options: 'i' } },
          { lastName: { $regex: q, $options: 'i' } },
          { phone: { $regex: q, $options: 'i' } },
          { email: { $regex: q, $options: 'i' } },
        ],
      },
      '_id'
    ).lean();
    const userIds = matchingUsers.map((u) => u._id);

    const orConditions = [
      { code: { $regex: q, $options: 'i' } },
      { 'items.titleSnapshot': { $regex: q, $options: 'i' } },
    ];
    if (userIds.length > 0) {
      orConditions.push({ reader: { $in: userIds } });
    }
    filter.$or = orConditions;
  }
  if (query.from || query.to) {
    filter.createdAt = {};
    if (query.from) {
      filter.createdAt.$gte = new Date(query.from);
    }
    if (query.to) {
      const toDate = new Date(query.to);
      toDate.setHours(23, 59, 59, 999);
      filter.createdAt.$lte = toDate;
    }
  }

  const { page, limit, skip, sort } = parsePagination(query, {
    defaultLimit: 10,
    defaultSort: '-createdAt',
  });

  const [items, total] = await Promise.all([
    Loan.find(filter)
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .populate('reader', 'code firstName lastName email phone avatar')
      .populate('items.book', 'title slug cover authors authorText price availableCopies')
      .populate('approvedBy', 'code firstName lastName')
      .populate('handedOverBy', 'code firstName lastName')
      .populate('returnedBy', 'code firstName lastName'),
    Loan.countDocuments(filter),
  ]);

  return {
    items,
    meta: buildPaginationMeta(total, page, limit),
  };
}

/**
 * Nhân viên/Admin lấy chi tiết một phiếu mượn theo ID
 *
 * @param {string} loanId - ID phiếu mượn
 * @returns {Promise<object>}
 */
async function getAdminLoanById(loanId) {
  const loan = await Loan.findById(loanId)
    .populate('reader', 'code firstName lastName email phone address avatar status unpaidFineTotal')
    .populate('items.book', 'title slug cover authors authorText price location availableCopies totalCopies')
    .populate('approvedBy', 'code firstName lastName role')
    .populate('handedOverBy', 'code firstName lastName role')
    .populate('returnedBy', 'code firstName lastName role');

  if (!loan) {
    throw ApiError.notFound('Phiếu mượn không tồn tại');
  }

  return loan;
}

/** Nhân viên ghi nhận trả một hoặc nhiều quyển sách trong transaction. */
async function returnItems(loanId, items, staffId, options = {}) {
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const loan = await Loan.findById(loanId).session(session);
      if (!loan) throw ApiError.notFound('Phiếu mượn không tồn tại');
      if (!['borrowing', 'overdue'].includes(loan.status)) {
        throw ApiError.badRequest('Chỉ có thể trả sách thuộc phiếu đang mượn hoặc quá hạn');
      }
      const reader = await User.findById(loan.reader).session(session);
      if (!reader) throw ApiError.notFound('Độc giả không tồn tại');
      const settings = await settingsService.getSettings();
      const now = new Date();
      const fines = [];
      let totalFine = 0;
      const returned = [];
      const cancelledRenewalIds = [];
      const offeredReservations = [];

      for (const entry of items) {
        const returnedBookId = entry.bookId || entry.book;
        const item = loan.items.find((row) => row.book.toString() === returnedBookId);
        if (!item || item.status !== 'borrowing') throw ApiError.badRequest('Sách không thuộc danh sách đang mượn của phiếu');
        if (returned.includes(returnedBookId)) throw ApiError.badRequest('Không thể trả trùng một quyển sách');
        const book = await Book.findById(item.book).session(session);
        if (!book) throw ApiError.notFound('Sách không tồn tại');
        const daysLate = item.dueDate ? Math.max(0, Math.ceil((now - new Date(item.dueDate)) / 86400000)) : 0;
        const addFine = async (type, amount, reason, lateDays = 0) => {
          if (!amount) return;
          fines.push(await fineService.createFine({ reader: reader._id, loan: loan._id, book: book._id, type, amount, reason, daysLate: lateDays, recordedBy: staffId }, { session }));
          totalFine += amount;
        };
        if (daysLate) await addFine('late', daysLate * settings.lateFeePerDay, `Trễ hạn ${daysLate} ngày`, daysLate);
        if (entry.condition === 'damaged') await addFine('damaged', entry.fineAmount, 'Phạt sách hư hỏng');
        if (entry.condition === 'lost') await addFine('lost', item.priceSnapshot * settings.lostBookFeeRate + settings.lostBookProcessingFee, 'Mất sách');
        if (entry.condition === 'lost') {
          const stockUpdate = await Book.updateOne({ _id: book._id, totalCopies: { $gt: 0 } }, { $inc: { totalCopies: -1 } }, { session });
          if (!stockUpdate.modifiedCount) throw ApiError.conflict('Không thể giảm tồn kho: số lượng bản sách không hợp lệ');
        }
        else {
          const restored = await Book.updateOne(
            { _id: book._id, $expr: { $lt: ['$availableCopies', '$totalCopies'] } },
            { $inc: { availableCopies: 1 } },
            { session }
          );
          if (!restored.modifiedCount) {
            throw ApiError.conflict(`Không thể hoàn tồn kho cho sách "${book.title || book._id}" vì số bản khả dụng đã đạt tổng số bản`);
          }
          const offered = await reservationService.reserveReturnedCopy(book._id, { now, session });
          if (offered) offeredReservations.push(offered);
        }
        item.status = entry.condition === 'lost' ? 'lost' : 'returned';
        item.condition = entry.condition;
        item.returnDate = now;
        returned.push(returnedBookId);
        const pendingRenewals = await RenewalRequest.find({ loan: loan._id, book: book._id, status: 'pending' }).select('_id').session(session);
        await RenewalRequest.updateMany(
          { loan: loan._id, book: book._id, status: 'pending' },
          { $set: { status: 'cancelled', decidedBy: staffId, decidedAt: now } },
          { session }
        );
        cancelledRenewalIds.push(...pendingRenewals.map((request) => request._id.toString()));
      }
      if (totalFine) {
        reader.unpaidFineTotal = (reader.unpaidFineTotal || 0) + totalFine;
        await reader.save({ session });
      }
      const hasBorrowing = loan.items.some((item) => item.status === 'borrowing');
      loan.status = hasBorrowing
        ? (loan.items.some((item) => item.status === 'borrowing' && item.dueDate < now) ? 'overdue' : 'borrowing')
        : 'returned';
      loan.returnedBy = staffId;
      if (!hasBorrowing) loan.closedAt = now;
      await loan.save({ session });
      result = { loan, fines, totalFine, returned, cancelledRenewalIds, offeredReservations };
    });
  } finally { await session.endSession(); }
  const readerId = result.loan.reader.toString();
  await notifyService.notifyUser(readerId, { type: 'loan', title: 'Đã ghi nhận trả sách', content: `Phiếu ${result.loan.code} đã cập nhật. Tổng tiền phạt: ${result.totalFine.toLocaleString('vi-VN')}đ.`, link: `/my/loans/${result.loan._id}`, createdBy: staffId });
  if (result.totalFine > 0 && result.fines?.length) {
    mailService.sendNewFineEmail(readerId, result.fines, {
      loanCode: result.loan.code,
      totalFine: result.totalFine,
    }).catch(() => {});
  }
  notifyService.emitLoanUpdated(readerId, result.loan._id.toString(), result.loan.status);
  for (const requestId of result.cancelledRenewalIds) {
    notifyService.emitRenewalUpdated(readerId, requestId, 'cancelled');
  }
  for (const reservation of result.offeredReservations) {
    await reservationService.notifyAvailable(reservation);
    await auditService.log({ action: 'reservation.available', targetType: 'Reservation', targetId: reservation._id, detail: { book: reservation.book } });
  }
  await auditService.log({ actor: staffId, action: 'loan.return', targetType: 'Loan', targetId: result.loan._id, detail: { code: result.loan.code, totalFine: result.totalFine, items: result.returned }, ip: options.ip || null });
  return result;
}

module.exports = {
  submitLoan,
  getMyLoans,
  getMyLoanById,
  cancelLoan,
  approveLoan,
  rejectLoan,
  handoverLoan,
  getAdminLoans,
  getAdminLoanById,
  returnItems,
};
