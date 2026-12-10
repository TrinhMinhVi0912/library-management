const ApiError = require('../api-error');
const { Cart, Book, Reservation } = require('../models');
const settingsService = require('./settings.service');
const loanEligibilityService = require('./loan-eligibility.service');

/**
 * Lấy giỏ mượn của người dùng, kèm thông tin sách & cờ còn/hết.
 * Nếu chưa có giỏ → trả mảng trống.
 *
 * @param {string} userId
 * @returns {Promise<Object>} { items: [...] }
 */
async function getCart(userId) {
  const cart = await Cart.findOne({ user: userId }).populate({
    path: 'items.book',
    select: 'title slug cover authors authorText categories availableCopies totalCopies status price',
    populate: [
      { path: 'authors', select: 'name' },
      { path: 'categories', select: 'name slug' },
    ],
  });

  if (!cart) {
    return { items: [] };
  }

  const bookIds = cart.items.map((item) => item.book?._id).filter(Boolean);
  const heldReservations = bookIds.length
    ? await Reservation.find({ reader: userId, book: { $in: bookIds }, status: 'available', holdUntil: { $gt: new Date() } }).select('book').lean()
    : [];
  const heldBookIds = new Set(heldReservations.map((reservation) => String(reservation.book)));

  // A reader may add a copy held specifically for their active reservation.
  const items = cart.items.map((item) => {
    const bookObj = item.book ? item.book.toObject() : null;
    return {
      book: bookObj,
      addedAt: item.addedAt,
      available: bookObj ? bookObj.status === 'active' && (bookObj.availableCopies > 0 || heldBookIds.has(String(bookObj._id))) : false,
    };
  });

  return { items };
}

/**
 * Thêm sách vào giỏ mượn.
 * Kiểm tra: sách tồn tại & active, còn bản sao, chưa có trong giỏ, giỏ < maxBooksPerLoan.
 *
 * @param {string} userId
 * @param {string} bookId
 * @returns {Promise<Object>} Giỏ sau khi thêm
 */
async function addItem(userId, bookId) {
  // 1. Kiểm tra sách tồn tại & active
  const book = await Book.findById(bookId);
  if (!book) {
    throw ApiError.notFound('Sách không tồn tại');
  }
  if (book.status !== 'active') {
    throw ApiError.badRequest('Sách hiện không khả dụng');
  }

  // 2. Lấy hoặc tạo giỏ
  let cart = await Cart.findOne({ user: userId });
  if (!cart) {
    cart = new Cart({ user: userId, items: [] });
  }

  // 3. Không thêm lại quyển đang chờ xử lý, đang mượn hoặc đã ghi nhận mất.
  const alreadyInCart = cart.items.some(
    (item) => item.book.toString() === bookId
  );
  if (alreadyInCart) {
    throw ApiError.conflict('Sách đã có trong giỏ mượn');
  }

  const settings = await settingsService.getSettings();
  const activeLoans = await loanEligibilityService.getActiveLoans(userId);
  const blockedBookIds = await loanEligibilityService.getBlockedBookIds(
    userId,
    new Set([String(bookId)]),
    activeLoans
  );
  if (blockedBookIds.has(String(bookId))) {
    throw ApiError.conflict('Bạn chỉ có thể mượn lại sách sau khi đã trả sách; sách đang chờ xử lý, đang mượn hoặc đã ghi nhận mất không thể thêm vào giỏ');
  }

  // 4. A held reservation lets only its reader add the otherwise unavailable copy.
  const hasHeldReservation = book.availableCopies <= 0 && await Reservation.exists({
    reader: userId,
    book: bookId,
    status: 'available',
    holdUntil: { $gt: new Date() },
  });
  if (book.availableCopies <= 0 && !hasHeldReservation) {
    throw ApiError.badRequest('Sách đã hết, không thể thêm vào giỏ');
  }

  // 5. Kiểm tra giới hạn theo từng phiếu và tổng số sách chờ/đang mượn.
  const maxBooksPerLoan = settings.maxBooksPerLoan;
  const maxActiveBooks = settings.maxActiveBooksPerReader ?? maxBooksPerLoan;
  if (cart.items.length >= maxBooksPerLoan) {
    throw ApiError.badRequest(`Giỏ mượn đã đầy (tối đa ${maxBooksPerLoan} cuốn mỗi phiếu)`);
  }
  const currentCount = loanEligibilityService.countOutstandingBooks(activeLoans);
  if (currentCount + cart.items.length + 1 > maxActiveBooks) {
    throw ApiError.badRequest(
      `Bạn đang có ${currentCount} cuốn chờ/đang mượn. Giới hạn cùng lúc là ${maxActiveBooks} cuốn.`
    );
  }

  // 6. Thêm sách vào giỏ
  cart.items.push({ book: bookId, addedAt: new Date() });
  await cart.save();

  // Trả giỏ đã populate
  return getCart(userId);
}

/**
 * Xóa sách khỏi giỏ mượn.
 *
 * @param {string} userId
 * @param {string} bookId
 * @returns {Promise<Object>} Giỏ sau khi xóa
 */
async function removeItem(userId, bookId) {
  const cart = await Cart.findOne({ user: userId });
  if (!cart) {
    throw ApiError.notFound('Giỏ mượn không tồn tại');
  }

  const itemIndex = cart.items.findIndex(
    (item) => item.book.toString() === bookId
  );
  if (itemIndex === -1) {
    throw ApiError.notFound('Sách không có trong giỏ mượn');
  }

  cart.items.splice(itemIndex, 1);
  await cart.save();

  return getCart(userId);
}

module.exports = {
  getCart,
  addItem,
  removeItem,
};

