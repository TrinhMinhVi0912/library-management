const { SearchHistory } = require('../models');
const recommendationCacheService = require('./recommendation-cache.service');

const MAX_HISTORY_PER_READER = 50;
const MIN_QUERY_LENGTH = 2;
const MAX_QUERY_LENGTH = 200;

/** Chuẩn hóa truy vấn để gộp trùng (cắt khoảng trắng thừa, đưa về chữ thường). */
function normalizeSearchQuery(rawQuery) {
  return String(rawQuery || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/** Lọc bỏ dữ liệu nhạy cảm (email, số điện thoại, CCCD 9-12 số, chuỗi JWT) không lưu vào lịch sử tìm kiếm. */
function containsSensitiveText(value) {
  return /[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/.test(value)
    || /(?:\+?84|0)(?:[ .-]?\d){8,10}/.test(value)
    || /\b\d{9,12}\b/.test(value)
    || /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/.test(value);
}

function isRecordableQuery(rawQuery) {
  const cleaned = String(rawQuery || '').trim().replace(/\s+/g, ' ');
  if (cleaned.length < MIN_QUERY_LENGTH || cleaned.length > MAX_QUERY_LENGTH) return false;
  if (!/\p{L}/u.test(cleaned)) return false;
  if (containsSensitiveText(cleaned)) return false;
  return true;
}

/**
 * Lưu lịch sử tìm kiếm hợp lệ cho độc giả đã đăng nhập (chỉ trang 1, có kết quả).
 * Tự động gộp từ khóa trùng và giới hạn tối đa 50 mục gần nhất mỗi độc giả.
 */
async function recordReaderSearch({ userId, query, scope = 'all', page = 1, resultCount = 0 }) {
  if (!userId) return null;
  if (Number(page || 1) !== 1) return null;
  if (Number(resultCount || 0) <= 0) return null;
  if (!isRecordableQuery(query)) return null;

  const displayQuery = String(query).trim().replace(/\s+/g, ' ');
  const normalizedQuery = normalizeSearchQuery(displayQuery);
  const safeScope = ['all', 'title', 'author'].includes(scope) ? scope : 'all';
  const now = new Date();

  const saved = await SearchHistory.findOneAndUpdate(
    { reader: userId, normalizedQuery },
    {
      $set: {
        query: displayQuery,
        scope: safeScope,
        resultCount: Math.max(0, Number(resultCount) || 0),
        lastSearchedAt: now,
      },
      $inc: { searchCount: 1 },
      $setOnInsert: { reader: userId, normalizedQuery },
    },
    { upsert: true, new: true }
  );

  // Xóa cache gợi ý sách của độc giả ngay khi có tìm kiếm mới để nhánh 2-Vector cập nhật kịp thời
  recommendationCacheService.clear(userId);

  // Dọn bớt các mục quá giới hạn lưu trữ gần nhất của độc giả
  const overflow = await SearchHistory.find({ reader: userId })
    .sort({ lastSearchedAt: -1 })
    .skip(MAX_HISTORY_PER_READER)
    .select('_id')
    .lean();

  if (overflow.length > 0) {
    await SearchHistory.deleteMany({ _id: { $in: overflow.map((item) => item._id) } });
  }

  return saved;
}

async function getRecentReaderSearches(userId, limit = 10) {
  if (!userId) return [];
  const safeLimit = Math.max(1, Math.min(Number(limit) || 10, 30));
  return SearchHistory.find({ reader: userId })
    .sort({ lastSearchedAt: -1 })
    .limit(safeLimit)
    .select('query scope resultCount searchCount lastSearchedAt')
    .lean();
}

async function deleteReaderSearchItem(userId, itemId) {
  if (!userId || !itemId) return { deletedCount: 0 };
  const result = await SearchHistory.deleteOne({ _id: itemId, reader: userId });
  if (result.deletedCount > 0) {
    // Xóa cache gợi ý sách của độc giả ngay khi có tìm kiếm mới để nhánh 2-Vector cập nhật kịp thời
  recommendationCacheService.clear(userId);
  }
  return { deletedCount: result.deletedCount || 0 };
}

async function clearReaderSearchHistory(userId) {
  if (!userId) return { deletedCount: 0 };
  const result = await SearchHistory.deleteMany({ reader: userId });
  // Xóa cache gợi ý sách của độc giả ngay khi có tìm kiếm mới để nhánh 2-Vector cập nhật kịp thời
  recommendationCacheService.clear(userId);
  return { deletedCount: result.deletedCount || 0 };
}

module.exports = {
  normalizeSearchQuery,
  isRecordableQuery,
  recordReaderSearch,
  getRecentReaderSearches,
  deleteReaderSearchItem,
  clearReaderSearchHistory,
};
