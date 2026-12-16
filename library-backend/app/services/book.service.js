const mongoose = require('mongoose');
const slugify = require('slugify');
const ApiError = require('../api-error');
const config = require('../config');
const {
  Book,
  Author,
  Category,
  Publisher,
  Loan,
  Cart,
  Shelf,
  Reservation,
  Review,
} = require('../models');
const codeUtil = require('../utils/code.util');
const { parsePagination, buildPaginationMeta } = require('../utils/pagination.util');
const cloudinaryUtil = require('../utils/cloudinary.util');
const auditService = require('./audit.service');
const reservationService = require('./reservation.service');
const recommendationCacheService = require('./recommendation-cache.service');
const searchHistoryService = require('./search-history.service');
const bookVectorSyncService = require('./book-vector-sync.service');

/**
 * Sinh chuỗi slug tiếng Việt chuẩn SEO từ tiêu đề sách
 * @param {string} text
 * @returns {string}
 */
const generateSlug = (text) => {
  return slugify(text, {
    lower: true,
    strict: true,
    locale: 'vi',
    trim: true,
  });
};

/**
 * Tạo slug duy nhất cho sách, tự động thêm hậu tố -1, -2 nếu trùng
 * @param {string} baseText
 * @param {string|null} [excludeId=null]
 * @returns {Promise<string>}
 */
const generateUniqueSlug = async (baseText, excludeId = null) => {
  let baseSlug = generateSlug(baseText);
  if (!baseSlug) {
    baseSlug = `book-${Date.now()}`;
  }

  let slug = baseSlug;
  let counter = 1;

  while (true) {
    const query = { slug };
    if (excludeId) {
      query._id = { $ne: excludeId };
    }
    const exists = await Book.exists(query);
    if (!exists) {
      return slug;
    }
    slug = `${baseSlug}-${counter}`;
    counter += 1;
  }
};

/**
 * Loại bỏ các ID trùng lặp, giữ nguyên thứ tự chọn ban đầu
 * @param {Array<string>} ids
 * @returns {string[]}
 */
const dedupeIds = (ids) => {
  if (!Array.isArray(ids)) return [];
  const seen = new Set();
  const result = [];
  for (const rawId of ids) {
    const id = String(rawId || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
};

/**
 * Tạo chuỗi tên tác giả hiển thị theo đúng thứ tự mảng ID đã chọn
 * @param {Array<string>} authorIds
 * @returns {Promise<string>}
 */
const buildAuthorTextFromIds = async (authorIds) => {
  const uniqueIds = dedupeIds(authorIds);
  if (uniqueIds.length === 0) return '';
  const authorDocs = await Author.find({ _id: { $in: uniqueIds } }).select('name').lean();
  const nameById = new Map(authorDocs.map((doc) => [String(doc._id), doc.name]));
  return uniqueIds.map((id) => nameById.get(id)).filter(Boolean).join(', ');
};

/**
 * Xác thực tính hợp lệ của các ID tham chiếu (tác giả, thể loại, nhà xuất bản)
 * @param {object} param
 * @param {string[]} [param.authors]
 * @param {string[]} [param.categories]
 * @param {string} [param.publisher]
 */
const validateReferences = async ({ authors, categories, publisher }) => {
  const uniqueAuthors = dedupeIds(authors);
  if (uniqueAuthors.length > 0) {
    const authorCount = await Author.countDocuments({ _id: { $in: uniqueAuthors } });
    if (authorCount !== uniqueAuthors.length) {
      throw ApiError.badRequest('Một hoặc nhiều tác giả được chọn không tồn tại trong hệ thống');
    }
  }

  const uniqueCategories = dedupeIds(categories);
  if (uniqueCategories.length > 0) {
    const categoryCount = await Category.countDocuments({ _id: { $in: uniqueCategories } });
    if (categoryCount !== uniqueCategories.length) {
      throw ApiError.badRequest('Một hoặc nhiều thể loại được chọn không tồn tại trong hệ thống');
    }
  }

  if (publisher) {
    const publisherExists = await Publisher.exists({ _id: publisher });
    if (!publisherExists) {
      throw ApiError.badRequest('Nhà xuất bản được chọn không tồn tại trong hệ thống');
    }
  }
};

/**
 * Tạo mới một đầu sách (Dành cho Quản trị viên & Thủ thư)
 * @param {object} data
 * @param {object} [context]
 */
async function createBook(data, context = {}) {
  const normalizedAuthors = dedupeIds(data.authors);
  const normalizedCategories = dedupeIds(data.categories);

  await validateReferences({
    authors: normalizedAuthors,
    categories: normalizedCategories,
    publisher: data.publisher,
  });

  // Tự sinh mã sách qua counter (S000001, S000002, ...)
  const code = await codeUtil.nextCode('book');

  // Sinh slug duy nhất từ tiêu đề sách (nếu không truyền slug riêng)
  const slug = data.slug
    ? await generateUniqueSlug(data.slug)
    : await generateUniqueSlug(data.title);

  // Tự động tạo authorText theo đúng thứ tự đồng tác giả nếu chưa nhập tay
  let authorText = data.authorText ? data.authorText.trim() : '';
  if (!authorText && normalizedAuthors.length > 0) {
    authorText = await buildAuthorTextFromIds(normalizedAuthors);
  }

  const totalCopies = typeof data.totalCopies === 'number' ? data.totalCopies : 0;
  // Khi tạo sách mới: availableCopies = totalCopies
  const availableCopies = totalCopies;

  const book = await Book.create({
    ...data,
    authors: normalizedAuthors,
    categories: normalizedCategories,
    code,
    slug,
    authorText,
    totalCopies,
    availableCopies,
  });

  await auditService.log({
    actor: context.actor?._id || null,
    action: 'book.create',
    targetType: 'Book',
    targetId: book._id,
    detail: {
      code: book.code,
      title: book.title,
      totalCopies: book.totalCopies,
    },
    ip: context.ip || null,
  });

  const createdBook = await Book.findById(book._id)
    .populate('authors', 'name photo')
    .populate('categories', 'name slug')
    .populate('publisher', 'code name');

  bookVectorSyncService.syncBookVector(createdBook).catch(() => {});
  return createdBook;
}

/**
 * Lấy danh sách sách dành cho trang quản trị (hỗ trợ phân trang, tìm kiếm & lọc đầy đủ)
 * @param {object} query
 */
async function getAdminBooks(query = {}) {
  const filter = {};

  // Tìm kiếm theo từ khóa (tiêu đề, mã sách, tác giả, ISBN)
  if (query.q && query.q.trim()) {
    const q = query.q.trim();
    filter.$or = [
      { title: { $regex: q, $options: 'i' } },
      { code: { $regex: q, $options: 'i' } },
      { authorText: { $regex: q, $options: 'i' } },
      { isbn: { $regex: q, $options: 'i' } },
    ];
  }

  // Lọc theo thể loại
  if (query.category) {
    filter.categories = query.category;
  }

  // Lọc theo tác giả
  if (query.author) {
    filter.authors = query.author;
  }

  // Lọc theo nhà xuất bản
  if (query.publisher) {
    filter.publisher = query.publisher;
  }

  // Lọc theo trạng thái hiển thị
  if (query.status && query.status !== 'all') {
    filter.status = query.status;
  }

  const { page, limit, skip, sort } = parsePagination(query, { defaultSort: '-createdAt' });

  const [books, total] = await Promise.all([
    Book.find(filter)
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .populate('authors', 'name photo')
      .populate('categories', 'name slug')
      .populate('publisher', 'code name')
      .lean(),
    Book.countDocuments(filter),
  ]);

  return {
    books,
    meta: buildPaginationMeta(total, page, limit),
  };
}

/**
 * Tổng hợp thống kê kho sách; đếm đầu sách theo thể loại/tác giả và sách có bản khả dụng dưới ngưỡng.
 * @param {{lowStockThreshold?:number,lowStockPage?:number}} [query] Ngưỡng exclusive 2–5 và trang sách tồn thấp.
 * @returns {Promise<object>}
 * @see docs/09-tai-lieu-api-frontend.md – API thống kê sách quản trị
 */
async function getAdminBookStatistics(query = {}) {
  const threshold = Number(query.lowStockThreshold) || 2;
  const page = Math.max(Number(query.lowStockPage) || 1, 1);
  const limit = 10;
  const [categoryCounts, uncategorizedResult, topAuthors, lowStockCount, lowStockBooks] = await Promise.all([
    Book.aggregate([
      { $unwind: '$categories' },
      { $group: { _id: '$categories', count: { $sum: 1 } } },
      {
        $lookup: {
          from: Category.collection.name,
          localField: '_id',
          foreignField: '_id',
          as: 'category',
        },
      },
      { $unwind: '$category' },
      { $project: { _id: 0, categoryId: '$_id', name: '$category.name', count: 1 } },
      { $sort: { count: -1, name: 1 } },
    ]),
    Book.aggregate([
      { $match: { $or: [{ categories: { $exists: false } }, { categories: { $size: 0 } }] } },
      { $count: 'count' },
    ]),
    Book.aggregate([
      { $unwind: '$authors' },
      { $group: { _id: '$authors', bookCount: { $sum: 1 } } },
      {
        $lookup: {
          from: Author.collection.name,
          localField: '_id',
          foreignField: '_id',
          as: 'author',
        },
      },
      { $unwind: '$author' },
      { $project: { _id: '$author._id', name: '$author.name', bookCount: 1 } },
      { $sort: { bookCount: -1, name: 1 } },
      { $limit: 5 },
    ]),
    Book.countDocuments({ availableCopies: { $lt: threshold } }),
    Book.find({ availableCopies: { $lt: threshold } })
      .select('code title availableCopies totalCopies status')
      .sort({ availableCopies: 1, title: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
  ]);

  const categories = [...categoryCounts];
  const uncategorizedCount = uncategorizedResult[0]?.count || 0;
  if (uncategorizedCount > 0) {
    categories.push({ categoryId: null, name: 'Chưa phân loại', count: uncategorizedCount });
  }

  return {
    lowStockThreshold: threshold,
    categories,
    topAuthors,
    lowStockCount,
    lowStockBooks,
    lowStockMeta: {
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(lowStockCount / limit)),
    },
  };
}

/**
 * Lấy chi tiết sách theo ID dành cho quản trị
 * @param {string} id
 */
async function getBookById(id) {
  const book = await Book.findById(id)
    .populate('authors', 'name photo bio')
    .populate('categories', 'name slug description')
    .populate('publisher', 'code name address');

  if (!book) {
    throw ApiError.notFound('Không tìm thấy thông tin sách');
  }

  return book;
}

/**
 * Cập nhật thông tin sách
 * - Đảm bảo thay đổi totalCopies không vi phạm số lượng đang được mượn
 * - Xóa ảnh cũ trên Cloudinary nếu thay đổi ảnh bìa
 * - Ghi nhận audit log
 * 
 * @param {string} id
 * @param {object} data
 * @param {object} [context]
 */
async function updateBook(id, data, context = {}) {
  const book = await Book.findById(id);
  if (!book) {
    throw ApiError.notFound('Không tìm thấy thông tin sách');
  }

  const normalizedAuthors = data.authors !== undefined ? dedupeIds(data.authors) : undefined;
  const normalizedCategories = data.categories !== undefined ? dedupeIds(data.categories) : undefined;

  await validateReferences({
    authors: normalizedAuthors,
    categories: normalizedCategories,
    publisher: data.publisher,
  });

  // Xử lý slug nếu có yêu cầu đổi slug hoặc thay đổi tiêu đề
  if (data.slug && data.slug !== book.slug) {
    book.slug = await generateUniqueSlug(data.slug, book._id);
  } else if (data.title && data.title !== book.title && !data.slug) {
    book.slug = await generateUniqueSlug(data.title, book._id);
  }

  // Xử lý ràng buộc tồn kho khi đổi totalCopies:
  // Số sách đang được mượn (hoặc giữ) = totalCopies - availableCopies
  let requestedStockTotal = null;
  let availableCopiesAfterIncrease = null;
  let decreaseStockPlan = null;
  if (data.totalCopies !== undefined) {
    const newTotal = Number(data.totalCopies);
    const currentlyBorrowed = Math.max(0, book.totalCopies - book.availableCopies);

    if (newTotal < currentlyBorrowed) {
      throw ApiError.badRequest(
        `Không thể giảm tổng số lượng sách xuống ${newTotal} vì hiện đang có ${currentlyBorrowed} cuốn đang được mượn hoặc đang được giữ`
      );
    }

    if (newTotal > book.totalCopies) {
      // Cộng tồn trong transaction riêng cùng lúc phân bổ bản mới cho hàng đặt trước.
      requestedStockTotal = newTotal;
      availableCopiesAfterIncrease = newTotal - currentlyBorrowed;
    } else if (newTotal < book.totalCopies) {
      // Giảm tồn nguyên tử có điều kiện để tránh lost update với approveLoan/returnItems chạy đồng thời.
      decreaseStockPlan = {
        expectedTotal: book.totalCopies,
        delta: book.totalCopies - newTotal,
      };
    }
  }

  // Xử lý thay đổi hoặc xóa ảnh bìa trên Cloudinary
  if (data.cover !== undefined) {
    const oldPublicId = book.cover?.publicId;
    const newPublicId = data.cover?.publicId;

    if (oldPublicId && oldPublicId !== newPublicId) {
      await cloudinaryUtil.destroy(oldPublicId);
    }

    if (data.cover === null) {
      book.cover = { url: '', publicId: '' };
    } else {
      book.cover = data.cover;
    }
  }

  // Cập nhật tác giả & đồng bộ authorText theo đúng thứ tự đồng tác giả
  if (normalizedAuthors !== undefined) {
    const previousAutoText = await buildAuthorTextFromIds(book.authors);
    const incomingText = typeof data.authorText === 'string' ? data.authorText.trim() : '';
    const isManualCustomText = Boolean(incomingText) && incomingText !== previousAutoText;

    book.authors = normalizedAuthors;
    if (isManualCustomText) {
      book.authorText = incomingText;
    } else if (normalizedAuthors.length > 0) {
      book.authorText = await buildAuthorTextFromIds(normalizedAuthors);
    } else {
      book.authorText = incomingText;
    }
  } else if (data.authorText !== undefined) {
    book.authorText = data.authorText ? data.authorText.trim() : '';
  }

  // Cập nhật các trường thông tin khác
  if (data.title !== undefined) book.title = data.title;
  if (data.isbn !== undefined) book.isbn = data.isbn ? data.isbn.trim() : '';
  if (data.publisher !== undefined) book.publisher = data.publisher || null;
  if (data.publishYear !== undefined) book.publishYear = data.publishYear;
  if (data.price !== undefined) book.price = data.price;
  if (normalizedCategories !== undefined) book.categories = normalizedCategories;
  if (data.language !== undefined) book.language = data.language;
  if (data.pages !== undefined) book.pages = data.pages;
  if (data.description !== undefined) book.description = data.description;
  if (data.location !== undefined) book.location = data.location;
  if (data.status !== undefined) book.status = data.status;

  await book.save();

  if (decreaseStockPlan) {
    const decreased = await Book.findOneAndUpdate(
      {
        _id: book._id,
        totalCopies: decreaseStockPlan.expectedTotal,
        availableCopies: { $gte: decreaseStockPlan.delta },
      },
      {
        $inc: {
          totalCopies: -decreaseStockPlan.delta,
          availableCopies: -decreaseStockPlan.delta,
        },
      },
      { new: true }
    );
    if (!decreased) {
      throw ApiError.conflict('Tồn kho vừa được cập nhật bởi giao dịch khác, vui lòng tải lại và thử lại');
    }
    book.totalCopies = decreased.totalCopies;
    book.availableCopies = decreased.availableCopies;
  }

  let offeredReservations = [];
  if (requestedStockTotal !== null) {
    offeredReservations = await reservationService.increaseStockToTotal(book._id, requestedStockTotal);
    // Giữ response của lần cập nhật nhất quán; giá trị lưu bền vững do transaction cập nhật.
    book.totalCopies = requestedStockTotal;
    book.availableCopies = Math.max(0, availableCopiesAfterIncrease - offeredReservations.length);
  }

  await auditService.log({
    actor: context.actor?._id || null,
    action: 'book.update',
    targetType: 'Book',
    targetId: book._id,
    detail: {
      title: book.title,
      code: book.code,
      updatedFields: Object.keys(data),
    },
    ip: context.ip || null,
  });

  for (const reservation of offeredReservations) {
    await reservationService.notifyAvailable(reservation);
    await auditService.log({
      action: 'reservation.available',
      targetType: 'Reservation',
      targetId: reservation._id,
      detail: { book: reservation.book, source: 'admin_stock_increase' },
      ip: context.ip || null,
    });
  }

  const updatedBook = await Book.findById(book._id)
    .populate('authors', 'name photo bio')
    .populate('categories', 'name slug')
    .populate('publisher', 'code name');

  bookVectorSyncService.syncBookVector(updatedBook).catch(() => {});
  return updatedBook;
}

/**
 * Cập nhật trạng thái hiển thị (ẩn / hiện) của sách
 * @param {string} id
 * @param {'active'|'hidden'} status
 * @param {object} [context]
 */
async function updateBookStatus(id, status, context = {}) {
  const book = await Book.findById(id);
  if (!book) {
    throw ApiError.notFound('Không tìm thấy thông tin sách');
  }

  const oldStatus = book.status;
  book.status = status;
  await book.save();

  await auditService.log({
    actor: context.actor?._id || null,
    action: 'book.status.update',
    targetType: 'Book',
    targetId: book._id,
    detail: {
      oldStatus,
      newStatus: status,
      title: book.title,
      code: book.code,
    },
    ip: context.ip || null,
  });

  if (status === 'active') {
    const populatedForSync = await Book.findById(book._id)
      .populate('authors', 'name')
      .populate('categories', 'name')
      .lean();
    bookVectorSyncService.syncBookVector(populatedForSync).catch(() => {});
  } else {
    bookVectorSyncService.deleteBookVector(book._id).catch(() => {});
  }

  return book;
}

/**
 * Xóa một đầu sách
 * Chỉ cho phép xóa khi chưa có bất kỳ lịch sử mượn nào trong bảng loans (ném lỗi 409 nếu vi phạm).
 * Dọn ảnh bìa trên Cloudinary và làm sạch các liên kết giỏ hàng / kệ sách / đặt trước.
 * 
 * @param {string} id
 * @param {object} [context]
 */
async function deleteBook(id, context = {}) {
  const book = await Book.findById(id);
  if (!book) {
    throw ApiError.notFound('Không tìm thấy thông tin sách');
  }

  // 1. Kiểm tra lịch sử mượn
  const hasLoanHistory = await Loan.exists({ 'items.book': id });
  if (hasLoanHistory) {
    throw ApiError.conflict(
      'Không thể xóa sách đã có lịch sử mượn trong hệ thống. Bạn có thể chuyển trạng thái sách sang ẩn thay vì xóa.'
    );
  }

  // 2. Dọn ảnh bìa trên Cloudinary (nếu có)
  if (book.cover?.publicId) {
    await cloudinaryUtil.destroy(book.cover.publicId);
  }

  // 3. Dọn các tham chiếu phụ (giỏ hàng, kệ sách cá nhân, đặt trước, đánh giá)
  await Promise.all([
    Cart.updateMany({ 'items.book': id }, { $pull: { items: { book: id } } }),
    Shelf.updateMany({ 'items.book': id }, { $pull: { items: { book: id } } }),
    Reservation.deleteMany({ book: id }),
    Review.deleteMany({ book: id }),
    Book.findByIdAndDelete(id),
  ]);

  // 4. Ghi audit log
  await auditService.log({
    actor: context.actor?._id || null,
    action: 'book.delete',
    targetType: 'Book',
    targetId: id,
    detail: {
      code: book.code,
      title: book.title,
    },
    ip: context.ip || null,
  });

  bookVectorSyncService.deleteBookVector(id).catch(() => {});

  return {
    id,
    code: book.code,
    title: book.title,
  };
}

/**
 * Lấy danh sách sách công khai (tìm kiếm, lọc, phân trang, sắp xếp)
 * @param {object} query
 * @returns {Promise<{ books: Array, meta: object }>}
 */
async function getPublicBooks(query = {}) {
  const { page, limit, skip } = parsePagination(query, { defaultLimit: 12, maxLimit: 100 });
  if (config.semanticSearch.enabled && ['semantic', 'hybrid'].includes(query.mode) && query.q?.trim()) {
    return getRankedPublicBooks(query, { page, limit, skip });
  }

  const filter = { status: 'active' };

  if (query.category) {
    filter.categories = query.category;
  }
  if (query.author) {
    filter.authors = query.author;
  }
  if (query.publisher) {
    filter.publisher = query.publisher;
  }
  if (query.year) {
    filter.publishYear = Number(query.year);
  }
  if (query.available === true || query.available === 'true' || query.available === '1' || query.available === 1) {
    filter.availableCopies = { $gt: 0 };
  }

  let projection = null;
  let sortOption;

  const hasSearch = Boolean(query.q && query.q.trim());
  if (hasSearch) {
    filter.$text = { $search: query.q.trim() };
  }

  switch (query.sort) {
  case 'relevance':
    if (hasSearch) {
      projection = { score: { $meta: 'textScore' } };
      sortOption = { score: { $meta: 'textScore' }, createdAt: -1 };
    } else {
      sortOption = { createdAt: -1 };
    }
    break;
  case 'new':
    sortOption = { createdAt: -1 };
    break;
  case 'popular':
    sortOption = { borrowCount: -1, createdAt: -1 };
    break;
  case 'az':
    sortOption = { title: 1 };
    break;
  default:
    if (hasSearch) {
      projection = { score: { $meta: 'textScore' } };
      sortOption = { score: { $meta: 'textScore' }, createdAt: -1 };
    } else {
      sortOption = { createdAt: -1 };
    }
    break;
  }

  const [totalItems, books] = await Promise.all([
    Book.countDocuments(filter),
    Book.find(filter, projection)
      .sort(sortOption)
      .skip(skip)
      .limit(limit)
      .populate('authors', 'name')
      .populate('publisher', 'name')
      .populate('categories', 'name slug')
      .lean(),
  ]);

  return {
    books,
    meta: buildPaginationMeta(totalItems, page, limit),
  };
}

/** Find active books whose catalog text explicitly covers every meaningful query term. */
async function searchPublicBooksByContent(query, limit = 5) {
  const terms = [...new Set((String(query || '').match(/[\p{L}\p{N}]+/gu) || [])
    .filter((term) => term.length > 1)
    .map((term) => term.toLocaleLowerCase('vi')))];
  if (!terms.length) return [];
  const fields = ['title', 'authorText', 'description'];
  const conditions = terms.map((term) => {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return { $or: fields.map((field) => ({ [field]: { $regex: escaped, $options: 'i' } })) };
  });
  const candidates = await Book.find({ status: 'active', $and: conditions })
    .limit(100)
    .populate('authors', 'name')
    .populate('publisher', 'name')
    .populate('categories', 'name slug')
    .lean();
  const normalizeWords = (value) => new Set((String(value || '').match(/[\p{L}\p{N}]+/gu) || [])
    .map((word) => word.toLocaleLowerCase('vi').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd')));
  const normalizedTerms = terms.map((term) => term.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd'));
  return candidates.map((book) => {
    const titleWords = normalizeWords(book.title);
    const authorWords = normalizeWords(`${book.authorText || ''} ${book.authors?.map((author) => author.name).join(' ') || ''}`);
    const descriptionWords = normalizeWords(book.description);
    const categoryWords = normalizeWords(book.categories?.map((category) => category.name).join(' ') || '');
    const score = normalizedTerms.reduce((total, term) => total
      + (titleWords.has(term) ? 4 : 0)
      + (authorWords.has(term) ? 4 : 0)
      + (categoryWords.has(term) ? 2 : 0)
      + (descriptionWords.has(term) ? 1 : 0), 0);
    return { ...book, contentMatchScore: score };
  }).sort((a, b) => b.contentMatchScore - a.contentMatchScore || b.borrowCount - a.borrowCount || b.ratingAvg - a.ratingAvg)
    .slice(0, Math.max(1, Math.min(Number(limit) || 5, 20)));
}

/**
 * Tìm sách theo độ gần nghĩa từ Qdrant, sau đó lấy dữ liệu gốc và áp dụng bộ lọc động từ MongoDB.
 * @param {object} query
 * @param {{page:number,limit:number,skip:number}} pagination
 */
function normalizeVietnamese(value) {
  return String(value || '')
    .toLocaleLowerCase('vi')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

const VIETNAMESE_CHAR_CLASSES = {
  a: '[aàáảãạăằắẳẵặâầấẩẫậ]',
  d: '[dđ]',
  e: '[eèéẻẽẹêềếểễệ]',
  i: '[iìíỉĩị]',
  o: '[oòóỏõọôồốổỗộơờớởỡợ]',
  u: '[uùúủũụưừứửữự]',
  y: '[yỳýỷỹỵ]',
};

/** Tạo Regex khớp không phân biệt dấu tiếng Việt (hỗ trợ cả gõ không dấu như "dac nhan tam", "nguyen nhat anh"). */
function buildAccentInsensitiveRegex(term) {
  const normalized = normalizeVietnamese(term);
  const pattern = [...normalized].map((char) => (
    VIETNAMESE_CHAR_CLASSES[char] || char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  )).join('');
  return new RegExp(pattern, 'i');
}

const SEARCH_FILLER_PREFIX_REGEX = /^(?:(?:cho\s+(?:tôi|mình)\s+)?(?:tìm(?:\s+kiếm)?|gợi\s+ý|đề\s+xuất|giới\s+thiệu|xem)\s+)?(?:(?:những|các|một\s+số|vài|một)\s+)?(?:(?:quyển|cuốn|đầu|tác\s+phẩm|truyện|tiểu\s+thuyết)\s+)?(?:sách\s+)?(?:(?:nói\s+về|viết\s+về|kể\s+về|liên\s+quan\s+đến|về\s+chủ\s+đề|về\s+đề\s+tài|về|có\s+nội\s+dung|lấy)\s+)?/i;

function cleanSemanticQuery(rawQuery) {
  const compact = String(rawQuery || '').trim().replace(/\s+/g, ' ');
  const cleaned = compact.replace(SEARCH_FILLER_PREFIX_REGEX, '').replace(/^[\s,;:-?!]+|[\s,;:-?!]+$/g, '').trim();
  return cleaned.length >= 2 ? cleaned : compact;
}

/**
 * Tìm kiếm sách theo chế độ Semantic-only hoặc Hybrid (từ khóa + ngữ nghĩa):
 * - Bước 1: Làm sạch truy vấn và gọi microservice Python (/search) lấy ứng viên vector từ Qdrant.
 *           Nếu dịch vụ AI lỗi/timeout -> tự động fallback về tìm kiếm từ khóa (lexical) để không gián đoạn.
 * - Bước 2 (chế độ hybrid): Tìm thêm ứng viên khớp metadata (mã, ISBN, tiêu đề, tác giả, thể loại) và MongoDB $text.
 * - Bước 3: Hợp nhất tập ứng viên, tính điểm Lexical và trộn với điểm Semantic theo công thức:
 *           searchScore = 0.55 * semanticScore + 0.45 * lexicalSignal (+ 0.12 thưởng nếu khớp cả 2 nhánh).
 * - Bước 4: Ghi nhật ký AI (tab Nhật ký AI -> Tìm kiếm/Gợi ý) và phân trang kết quả.
 */
async function getRankedPublicBooks(query, { page, limit, skip }) {
  // Bước 4: Gửi 2 nhóm tín hiệu sang dịch vụ Python (/recommend) để trộn 70% dài hạn + 30% lịch sử tìm kiếm
  const serviceUrl = config.semanticSearch.serviceUrl.replace(/\/$/, '');
  const fallbackToLexical = async (reason) => {
    console.warn(`[Semantic Search] Chuyển sang tìm kiếm từ khóa dự phòng (${reason})`);
    const lexicalResult = await getPublicBooks({ ...query, mode: 'lexical' });
    return {
      ...lexicalResult,
      meta: {
        ...lexicalResult.meta,
        searchMode: 'lexical',
        requestedMode: query.mode,
        fallback: true,
      },
    };
  };

  if (!serviceUrl) {
    return fallbackToLexical('chưa cấu hình EMBEDDING_SERVICE_URL');
  }

  const rawKeyword = query.q.trim();
  const cleanedQuery = cleanSemanticQuery(rawKeyword);

  let response;
  try {
    response = await fetch(`${serviceUrl}/search`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(config.semanticSearch.apiKey
          ? { 'x-service-key': config.semanticSearch.apiKey }
          : {}),
      },
      body: JSON.stringify({
        query: cleanedQuery,
        category_id: query.category || null,
        author_id: query.author || null,
        publisher_id: query.publisher || null,
        year: query.year ? Number(query.year) : null,
        limit: 100,
        score_threshold: config.semanticSearch.scoreThreshold,
        relative_drop: 0.14,
      }),
      signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    return fallbackToLexical(`không kết nối được dịch vụ embedding: ${error.message}`);
  }
  if (!response.ok) {
    return fallbackToLexical(`dịch vụ embedding trả HTTP ${response.status}`);
  }

  const result = await response.json();
  const vectorResults = Array.isArray(result.results) ? result.results : [];
  const vectorIds = vectorResults.map((item) => item.book_id).filter((id) => mongoose.isValidObjectId(id));
  const keyword = cleanedQuery;
  const normalizedKeyword = normalizeVietnamese(keyword);
  const accentPhraseRegex = buildAccentInsensitiveRegex(keyword);

  const queryTerms = normalizedKeyword
    .split(/[^a-z0-9]+/)
    .filter((term) => term.length >= 2 && !['nhung', 'cuon', 'quyen', 'sach', 'cua', 'toi', 'minh', 'tim', 'muon', 'doc', 've', 'cho', 'hay', 'nao', 'lay', 'nam', 'voi', 'cac'].includes(term));
  const termRegexes = queryTerms.map(buildAccentInsensitiveRegex);

  // Bộ lọc danh mục chung áp dụng nhất quán cho cả nhánh vector và nhánh metadata
  const baseCatalogFilter = { status: 'active' };
  if (query.category) baseCatalogFilter.categories = query.category;
  if (query.author) baseCatalogFilter.authors = query.author;
  if (query.publisher) baseCatalogFilter.publisher = query.publisher;
  if (query.year) baseCatalogFilter.publishYear = Number(query.year);
  if (query.available === true || query.available === 'true' || query.available === '1' || query.available === 1) {
    baseCatalogFilter.availableCopies = { $gt: 0 };
  }
  if (query.minRating) baseCatalogFilter.ratingAvg = { $gte: Number(query.minRating) };

  let identifierCandidates = [];
  let textCandidates = [];
  let authorIds = [];
  let categoryIds = [];

  // Chỉ kết hợp ứng viên metadata + MongoDB $text (khớp description) khi ở chế độ hybrid
  if (query.mode === 'hybrid') {
    const [matchedAuthors, matchedCategories] = await Promise.all([
      termRegexes.length
        ? Author.find({ $and: termRegexes.map((regex) => ({ name: regex })) }).select('_id name').limit(30).lean()
        : [],
      termRegexes.length
        ? Category.find({ $or: [accentPhraseRegex, ...termRegexes].map((regex) => ({ name: regex })) }).select('_id name').limit(20).lean()
        : [],
    ]);
    authorIds = matchedAuthors.map((author) => author._id);
    categoryIds = matchedCategories.map((category) => category._id);

    const metadataConditions = [
      { code: accentPhraseRegex },
      { isbn: accentPhraseRegex },
      { title: accentPhraseRegex },
      { authorText: accentPhraseRegex },
    ];
    if (termRegexes.length) {
      metadataConditions.push({ $and: termRegexes.map((regex) => ({ title: regex })) });
      metadataConditions.push({ $and: termRegexes.map((regex) => ({ authorText: regex })) });
    }
    if (authorIds.length) metadataConditions.push({ authors: { $in: authorIds } });
    if (categoryIds.length) metadataConditions.push({ categories: { $in: categoryIds } });

    const [metaDocs, textDocs] = await Promise.all([
      Book.find({
        ...baseCatalogFilter,
        $or: metadataConditions,
      }).select('_id').limit(100).lean(),
      Book.find(
        { ...baseCatalogFilter, $text: { $search: cleanedQuery } },
        { textScore: { $meta: 'textScore' } }
      ).sort({ textScore: { $meta: 'textScore' } }).limit(30).lean().catch(() => []),
    ]);
    identifierCandidates = metaDocs;
    textCandidates = Array.isArray(textDocs) ? textDocs : [];
  }

  const textScoreById = new Map(
    textCandidates.map((doc) => [String(doc._id), Number(doc.textScore) || 0])
  );
  const maxTextScore = Math.max(...textScoreById.values(), 0);

  const candidateIds = query.mode === 'hybrid'
    ? [...new Set([
      ...vectorIds,
      ...identifierCandidates.map((book) => String(book._id)),
      ...textCandidates.map((book) => String(book._id)),
    ])]
    : [...new Set(vectorIds)];

  if (candidateIds.length === 0) {
    return { books: [], meta: { ...buildPaginationMeta(0, page, limit), searchMode: query.mode } };
  }

  const booksById = await Book.find({ ...baseCatalogFilter, _id: { $in: candidateIds } })
    .populate('authors', 'name')
    .populate('publisher', 'name')
    .populate('categories', 'name slug')
    .lean();

  const semanticById = new Map(vectorResults.map((item) => [String(item.book_id), Number(item.score) || 0]));
  const rankedBooks = booksById.map((book) => {
    const normalizedTitle = normalizeVietnamese(book.title || '');
    const normalizedAuthorText = normalizeVietnamese(
      book.authorText || book.authors?.map((author) => author.name).join(' ') || ''
    );
    const normalizedCategories = normalizeVietnamese(
      book.categories?.map((category) => category.name).join(' ') || ''
    );
    const normalizedDesc = normalizeVietnamese(book.description || '');

    const titlePhraseMatch = normalizedTitle.includes(normalizedKeyword);
    const titleMatchedTerms = queryTerms.filter((term) => normalizedTitle.includes(term)).length;
    const titleAllTermsMatch = queryTerms.length > 0 && titleMatchedTerms === queryTerms.length;

    const authorMatchedTerms = queryTerms.filter((term) => normalizedAuthorText.includes(term)).length;
    const authorMatch = normalizedAuthorText.includes(normalizedKeyword)
      || (queryTerms.length > 0 && authorMatchedTerms === queryTerms.length)
      || book.authors?.some((author) => authorIds.some((id) => String(id) === String(author._id)));

    const categoryMatch = book.categories?.some((category) => categoryIds.some((id) => String(id) === String(category._id)))
      || (queryTerms.length > 0 && queryTerms.some((term) => normalizedCategories.includes(term)));

    const descMatchedTerms = queryTerms.filter((term) => normalizedDesc.includes(term)).length;
    const termRatio = queryTerms.length > 0
      ? Math.min(1, (titleMatchedTerms * 1.2 + descMatchedTerms * 0.6) / queryTerms.length)
      : 0;

    const isbnMatch = Boolean(book.isbn && book.isbn.replace(/[-\s]/g, '').includes(keyword.replace(/[-\s]/g, '')));
    const codeMatch = Boolean(book.code && book.code.toLowerCase() === keyword.toLowerCase());
    const semanticScore = semanticById.get(String(book._id)) || 0;

    const rawTextScore = textScoreById.get(String(book._id)) || 0;
    const normalizedTextScore = maxTextScore > 0 ? Math.min(1, rawTextScore / maxTextScore) : 0;

    // Tính điểm khớp từ khóa (lexicalSignal ∈ [0, 1]) theo mức độ ưu tiên: mã sách > ISBN > cụm tiêu đề > tác giả > thể loại > tỷ lệ từ
    let metadataScore = 0;
    if (codeMatch) metadataScore = 1;
    else if (isbnMatch) metadataScore = 0.98;
    else if (titlePhraseMatch) metadataScore = 0.93;
    else if (authorMatch) metadataScore = 0.92;
    else if (titleAllTermsMatch) metadataScore = 0.86;
    else if (categoryMatch) metadataScore = 0.72;
    else if (termRatio >= 0.5) metadataScore = Number((0.45 + termRatio * 0.25).toFixed(4));

    const lexicalSignal = Math.max(
      metadataScore,
      normalizedTextScore > 0 && (descMatchedTerms >= 1 || titleMatchedTerms >= 1)
        ? Number((0.42 + normalizedTextScore * 0.36).toFixed(4))
        : 0
    );

    // Công thức hợp nhất Hybrid: 55% ngữ nghĩa + 45% từ khóa + 0.12 điểm thưởng đồng thuận khi cả 2 nhánh cùng tìm thấy
    const searchScore = query.mode === 'hybrid'
      ? Number(((semanticScore * 0.55) + (lexicalSignal * 0.45) + (semanticScore > 0 && lexicalSignal > 0 ? 0.12 : 0)).toFixed(4))
      : semanticScore;

    return {
      ...book,
      semanticScore,
      searchScore,
    };
  }).sort((a, b) => b.searchScore - a.searchScore || b.borrowCount - a.borrowCount);

  if (page === 1) {
    auditService.log({
      action: 'ai.search.semantic',
      targetType: 'BookSearch',
      detail: {
        mode: query.mode,
        query: rawKeyword.slice(0, 120),
        cleanedQuery: cleanedQuery.slice(0, 120),
        vectorCandidates: vectorIds.length,
        metadataCandidates: identifierCandidates.length,
        resultCount: rankedBooks.length,
      },
    }).catch(() => {});
  }

  return {
    books: rankedBooks.slice(skip, skip + limit),
    meta: {
      ...buildPaginationMeta(rankedBooks.length, page, limit),
      searchMode: query.mode,
      vectorCandidates: vectorIds.length,
      metadataCandidates: identifierCandidates.length,
    },
  };
}

/**
 * Gợi ý tìm kiếm sách công khai (tối đa 8 quyển)
 * @param {string} q
 * @returns {Promise<Array>}
 */
async function suggestBooks(q) {
  if (!q || typeof q !== 'string' || !q.trim()) {
    return [];
  }

  const keyword = q.trim();
  let books;

  try {
    books = await Book.find(
      { status: 'active', $text: { $search: keyword } },
      { score: { $meta: 'textScore' } }
    )
      .sort({ score: { $meta: 'textScore' } })
      .limit(8)
      .select('_id title slug cover authorText price availableCopies ratingAvg')
      .lean();
  } catch {
    books = [];
  }

  // Fallback regex nếu text search không trả về kết quả
  if (!books || books.length === 0) {
    const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    books = await Book.find({
      status: 'active',
      $or: [{ title: regex }, { authorText: regex }],
    })
      .limit(8)
      .select('_id title slug cover authorText price availableCopies ratingAvg')
      .lean();
  }

  return books;
}

/**
 * Lấy dữ liệu cho trang chủ (mới nhất, mượn nhiều nhất, đánh giá cao)
 * @returns {Promise<{ newest: Array, popular: Array, topRated: Array }>}
 */
async function getHomeBooks() {
  const [newest, popular, topRated] = await Promise.all([
    Book.find({ status: 'active' })
      .sort({ createdAt: -1 })
      .limit(8)
      .populate('authors', 'name')
      .populate('publisher', 'name')
      .populate('categories', 'name slug')
      .lean(),
    Book.find({ status: 'active' })
      .sort({ borrowCount: -1, createdAt: -1 })
      .limit(8)
      .populate('authors', 'name')
      .populate('publisher', 'name')
      .populate('categories', 'name slug')
      .lean(),
    Book.find({ status: 'active' })
      .sort({ ratingAvg: -1, ratingCount: -1, createdAt: -1 })
      .limit(8)
      .populate('authors', 'name')
      .populate('publisher', 'name')
      .populate('categories', 'name slug')
      .lean(),
  ]);

  return {
    newest,
    popular,
    topRated,
  };
}

async function readCachedPersonalRecommendations(userId, limit) {
  const cached = recommendationCacheService.get(userId);
  if (!cached) return null;
  const ids = cached.books.map((item) => item.id);
  const books = await Book.find({ _id: { $in: ids }, status: 'active' })
    .populate('authors', 'name')
    .populate('publisher', 'name')
    .populate('categories', 'name slug')
    .lean();
  const byId = new Map(books.map((book) => [String(book._id), book]));
  return {
    ...cached,
    books: cached.books.map((item) => {
      const book = byId.get(item.id);
      return book && item.score !== null ? { ...book, recommendationScore: item.score } : book;
    }).filter(Boolean).slice(0, limit),
  };
}

function storePersonalRecommendationSnapshot(userId, result, limit) {
  recommendationCacheService.set(userId, {
    reason: result.reason,
    excludedCount: result.excludedCount,
    books: result.books.map((book) => ({
      id: String(book._id),
      score: Number.isFinite(book.recommendationScore) ? book.recommendationScore : null,
    })),
  });
  return { ...result, books: result.books.slice(0, limit) };
}

/**
 * Tính hệ số suy giảm theo thời gian (Exponential Time Decay):
 * - Tương tác càng mới -> hệ số càng gần 1.0; sau mỗi `halfLifeDays` ngày hệ số giảm một nửa,
 *   nhưng không thấp hơn `minFactor` để vẫn giữ ký ức sở thích cũ.
 */
function computeRecencyDecay(dateValue, halfLifeDays = 90, minFactor = 0.45) {
  if (!dateValue) return 0.75;
  const timestamp = new Date(dateValue).getTime();
  if (!Number.isFinite(timestamp)) return 0.75;
  const ageDays = Math.max(0, (Date.now() - timestamp) / (1000 * 60 * 60 * 24));
  const decay = Math.exp((-Math.LN2 * ageDays) / halfLifeDays);
  return Math.max(minFactor, Math.min(1, decay));
}

/** Đa dạng hóa kết quả: giới hạn tối đa maxPerAuthor cuốn cùng tác giả chính ở danh sách ưu tiên. */
function applyAuthorDiversity(books, maxPerAuthor = 2) {
  const authorCounts = new Map();
  const primary = [];
  const overflow = [];

  for (const book of books) {
    const firstAuthor = book.authors?.[0]?._id
      ? String(book.authors[0]._id)
      : (book.authorText || '').trim().toLowerCase();
    if (!firstAuthor) {
      primary.push(book);
      continue;
    }
    const count = authorCounts.get(firstAuthor) || 0;
    if (count < maxPerAuthor) {
      authorCounts.set(firstAuthor, count + 1);
      primary.push(book);
    } else {
      overflow.push(book);
    }
  }
  return [...primary, ...overflow];
}

/** Tạo gợi ý 2-vector (dài hạn: kệ + mượn + review ≥4★; ngắn hạn: lịch sử tìm kiếm) kèm Score Fusion & đa dạng tác giả. */
async function getPersonalRecommendations(userId, limit = 12, options = {}) {
  const { allowFallbackWhenDisabled = false, forcePopularFallback = false } = options;
  if (!config.semanticSearch.enabled && !allowFallbackWhenDisabled) throw new ApiError(503, 'Gợi ý sách đang tạm ẩn.');
  const safeLimit = Math.max(1, Math.min(Number(limit) || 12, 30));
  // Bước 1: Kiểm tra bộ đệm 5 phút theo userId để tránh gọi lại Python/Qdrant liên tục khi tải lại trang
  if (!forcePopularFallback) {
    const cached = await readCachedPersonalRecommendations(userId, safeLimit);
    if (cached) return cached;
  }
  const calculationLimit = 30;
  // Bước 2: Đọc song song 4 nguồn tín hiệu của độc giả từ MongoDB (phiếu mượn, kệ sách, đánh giá, 10 tìm kiếm gần nhất)
  const [loans, shelves, reviews, recentSearches] = await Promise.all([
    Loan.find({
      reader: userId,
      status: { $in: ['approved', 'borrowing', 'overdue', 'returned'] },
    }).select('items.book items.status updatedAt createdAt').lean(),
    Shelf.find({ user: userId }).select('items.book items.addedAt').lean(),
    Review.find({ reader: userId }).select('book rating updatedAt createdAt').lean(),
    searchHistoryService.getRecentReaderSearches(userId, 10),
  ]);

  const signalWeights = new Map();
  const addSignalWeight = (bookId, baseWeight, dateValue) => {
    const id = String(bookId);
    const weighted = baseWeight * computeRecencyDecay(dateValue, 90, 0.45);
    const existing = signalWeights.get(id) || 0;
    // Nếu một cuốn xuất hiện ở nhiều tín hiệu (ví dụ vừa mượn vừa chấm 5★), cộng thưởng nhẹ tối đa 1.25
    const nextWeight = existing > 0
      ? Math.min(1.25, Math.max(existing, weighted) + (Math.min(existing, weighted) * 0.25))
      : weighted;
    signalWeights.set(id, Number(nextWeight.toFixed(4)));
  };

  const borrowedIds = [];
  for (const loan of loans) {
    const loanDate = loan.updatedAt || loan.createdAt;
    for (const item of loan.items || []) {
      if (loan.status === 'approved' || ['borrowing', 'returned', 'lost'].includes(item.status)) {
        borrowedIds.push(item.book);
        addSignalWeight(item.book, 0.75, loanDate);
      }
    }
  }

  const shelfIds = [];
  for (const shelf of shelves) {
    for (const item of shelf.items || []) {
      shelfIds.push(item.book);
      addSignalWeight(item.book, 0.65, item.addedAt);
    }
  }

  const allReviewedIds = [];
  for (const review of reviews) {
    allReviewedIds.push(review.book);
    if (Number(review.rating) >= 5) {
      addSignalWeight(review.book, 1.0, review.updatedAt || review.createdAt);
    } else if (Number(review.rating) >= 4) {
      addSignalWeight(review.book, 0.85, review.updatedAt || review.createdAt);
    }
  }

  // Loại trừ cả sách đã mượn, đang trong kệ và sách đã đánh giá (bao gồm cả 1–2★ để không gợi ý lại sách bị chê)
  const excludedIds = [...new Set([...borrowedIds, ...shelfIds, ...allReviewedIds].map(String))];
  const excludedSet = new Set(excludedIds);

  const rankedProfileEntries = [...signalWeights.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 100);
  const profileIds = rankedProfileEntries.map(([id]) => id);

  // Bước 3: Tính trọng số cho nhánh Tìm kiếm ngắn hạn = độ lặp lại (freqBoost) * suy giảm thời gian (chu kỳ bán rã 21 ngày)
  const searchItems = (recentSearches || [])
    .filter((item) => item?.query && item.query.trim().length >= 2)
    .map((item) => {
      const freqBoost = Math.min(1.5, 1 + (0.15 * Math.log1p(Math.max(0, Number(item.searchCount || 1) - 1))));
      const recency = computeRecencyDecay(item.lastSearchedAt, 21, 0.25);
      return {
        text: `Chủ đề tìm kiếm: ${item.query.trim()}`,
        weight: Number((freqBoost * recency).toFixed(4)),
      };
    });

  // Trường hợp độc giả mới (Cold-Start: chưa mượn, chưa có kệ, chưa tìm kiếm) -> gợi ý sách mượn nhiều & sách mới
  if (forcePopularFallback || !config.semanticSearch.enabled || (profileIds.length === 0 && searchItems.length === 0)) {
    const fallback = await Book.find({ status: 'active', _id: { $nin: excludedIds } })
      .sort({ borrowCount: -1, createdAt: -1 })
      .limit(calculationLimit)
      .populate('authors', 'name')
      .populate('publisher', 'name')
      .populate('categories', 'name slug')
      .lean();
    const reason = (profileIds.length === 0 && searchItems.length === 0) ? 'popular-and-new' : 'popular-fallback';
    return storePersonalRecommendationSnapshot(userId, {
      books: applyAuthorDiversity(fallback, 2),
      reason,
      excludedCount: excludedSet.size,
    }, safeLimit);
  }

  const profileBooks = profileIds.length
    ? await Book.find({ _id: { $in: profileIds }, status: 'active' })
      .populate('authors', 'name')
      .populate('categories', 'name')
      .lean()
    : [];
  const longTermItems = profileBooks.map((book) => ({
    text: [
      `Tên sách: ${book.title || ''}`,
      `Tác giả: ${book.authorText || book.authors?.map((author) => author.name).join(', ') || ''}`,
      `Thể loại: ${book.categories?.map((category) => category.name).join(', ') || ''}`,
      `Nội dung: ${book.description || ''}`,
    ].filter(Boolean).join(' '),
    weight: signalWeights.get(String(book._id)) || 0.7,
  }));

  if (longTermItems.length === 0 && searchItems.length === 0) {
    return storePersonalRecommendationSnapshot(userId, { books: [], reason: 'no-profile-books', excludedCount: excludedSet.size }, safeLimit);
  }

  // Bước 4: Gửi 2 nhóm tín hiệu sang dịch vụ Python (/recommend) để trộn 70% dài hạn + 30% lịch sử tìm kiếm
  const serviceUrl = config.semanticSearch.serviceUrl.replace(/\/$/, '');
  if (!serviceUrl) throw new ApiError(503, 'Dịch vụ gợi ý sách chưa được cấu hình.');
  let response;
  try {
    response = await fetch(`${serviceUrl}/recommend`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(config.semanticSearch.apiKey ? { 'x-service-key': config.semanticSearch.apiKey } : {}),
      },
      body: JSON.stringify({
        long_term_items: longTermItems,
        search_items: searchItems,
        long_term_weight: 0.7,
        search_weight: 0.3,
        exclude_book_ids: excludedIds,
        limit: calculationLimit,
      }),
      signal: AbortSignal.timeout(30000),
    });
  } catch (error) {
    console.error('[Recommendations] Không kết nối được dịch vụ embedding:', error.message);
    throw new ApiError(503, 'Dịch vụ gợi ý sách hiện chưa sẵn sàng.');
  }
  const responseBody = await response.text();
  if (!response.ok) {
    console.error(`[Recommendations] Dịch vụ embedding trả HTTP ${response.status}: ${responseBody.slice(0, 1000)}`);
    throw new ApiError(503, 'Dịch vụ gợi ý sách gặp lỗi. Xem log backend để biết chi tiết.');
  }
  let result;
  try {
    result = JSON.parse(responseBody);
  } catch (error) {
    console.error('[Recommendations] Dịch vụ embedding trả JSON không hợp lệ:', error.message);
    throw new ApiError(503, 'Phản hồi từ dịch vụ gợi ý sách không hợp lệ.');
  }
  const ranked = Array.isArray(result.results) ? result.results : [];
  auditService.log({
    actor: userId || null,
    action: 'ai.recommendation.personal',
    targetType: 'Recommendation',
    detail: {
      longTermCount: longTermItems.length,
      searchCount: searchItems.length,
      resultCount: ranked.length,
      excludedCount: excludedSet.size,
    },
  }).catch(() => {});
  // Bước 5: Nạp đầy đủ thông tin sách từ MongoDB, giữ đúng thứ hạng AI, giới hạn tối đa 2 cuốn/tác giả và lưu cache 5 phút
  const rankById = new Map(ranked.map((item, index) => [String(item.book_id), { index, score: item.score }]));
  const books = await Book.find({
    _id: { $in: ranked.map((item) => item.book_id), $nin: excludedIds },
    status: 'active',
  })
    .populate('authors', 'name')
    .populate('publisher', 'name')
    .populate('categories', 'name slug')
    .lean();
  books.sort((a, b) => rankById.get(String(a._id)).index - rankById.get(String(b._id)).index);
  const diversifiedBooks = applyAuthorDiversity(
    books.map((book) => ({ ...book, recommendationScore: rankById.get(String(book._id))?.score || 0 })),
    2
  );
  const reason = longTermItems.length === 0 ? 'personalized-from-search' : 'personalized';
  return storePersonalRecommendationSnapshot(userId, {
    books: diversifiedBooks,
    reason,
    excludedCount: excludedSet.size,
  }, safeLimit);
}

/**
 * Lấy chi tiết sách công khai theo id hoặc slug (chỉ lấy sách active)
 * @param {string} idOrSlug
 * @returns {Promise<object>}
 */
async function getBookByIdOrSlug(idOrSlug) {
  const isObjectId = mongoose.Types.ObjectId.isValid(idOrSlug) && /^[0-9a-fA-F]{24}$/.test(idOrSlug);
  const query = {
    status: 'active',
    ...(isObjectId ? { $or: [{ _id: idOrSlug }, { slug: idOrSlug }] } : { slug: idOrSlug }),
  };

  const book = await Book.findOne(query)
    .populate('authors', 'name bio photo')
    .populate('publisher', 'code name address')
    .populate('categories', 'name slug description');

  if (!book) {
    throw ApiError.notFound('Không tìm thấy thông tin sách hoặc sách đã ngừng phát hành');
  }

  return book;
}

/**
 * Lấy danh sách sách liên quan (cùng thể loại hoặc cùng tác giả)
 * @param {string} bookId
 * @param {number} [limit=6]
 * @returns {Promise<Array>}
 */
async function getRelatedBooks(bookId, limit = 6) {
  const isObjectId = mongoose.Types.ObjectId.isValid(bookId) && /^[0-9a-fA-F]{24}$/.test(bookId);
  if (!isObjectId) {
    throw ApiError.badRequest('ID sách không hợp lệ');
  }

  const currentBook = await Book.findOne({ _id: bookId, status: 'active' });
  if (!currentBook) {
    throw ApiError.notFound('Không tìm thấy thông tin sách hoặc sách đã ngừng phát hành');
  }

  const conditions = [];
  if (currentBook.categories && currentBook.categories.length > 0) {
    conditions.push({ categories: { $in: currentBook.categories } });
  }
  if (currentBook.authors && currentBook.authors.length > 0) {
    conditions.push({ authors: { $in: currentBook.authors } });
  }

  const filter = {
    _id: { $ne: currentBook._id },
    status: 'active',
  };

  if (conditions.length > 0) {
    filter.$or = conditions;
  }

  const related = await Book.find(filter)
    .sort({ borrowCount: -1, createdAt: -1 })
    .limit(Math.min(Math.max(Number(limit) || 6, 1), 20))
    .populate('authors', 'name')
    .populate('publisher', 'name')
    .populate('categories', 'name slug')
    .lean();

  return related;
}

module.exports = {
  generateSlug,
  generateUniqueSlug,
  createBook,
  getAdminBooks,
  getAdminBookStatistics,
  getBookById,
  updateBook,
  updateBookStatus,
  deleteBook,
  getPublicBooks,
  searchPublicBooksByContent,
  suggestBooks,
  getHomeBooks,
  getPersonalRecommendations,
  getBookByIdOrSlug,
  getRelatedBooks,
};

