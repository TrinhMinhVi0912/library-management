const config = require('../config');
const auditService = require('./audit.service');

function getSyncHeaders() {
  return {
    'content-type': 'application/json',
    ...(config.semanticSearch.apiKey ? { 'x-service-key': config.semanticSearch.apiKey } : {}),
  };
}

/**
 * Đồng bộ vector 1 cuốn sách lên Qdrant sau khi thêm/sửa/đổi trạng thái (không chặn luồng chính).
 * Nếu sách bị chuyển sang 'hidden', tự động xóa vector khỏi collection để không xuất hiện khi tìm kiếm.
 */
async function syncBookVector(book) {
  if (!config.semanticSearch.enabled || !config.semanticSearch.serviceUrl || !book?._id) {
    return false;
  }
  const bookId = String(book._id);
  if (book.status && book.status !== 'active') {
    return deleteBookVector(bookId);
  }

  const serviceUrl = config.semanticSearch.serviceUrl.replace(/\/$/, '');
  const categoryNames = Array.isArray(book.categories)
    ? book.categories.map((cat) => (typeof cat === 'object' ? cat?.name : '')).filter(Boolean)
    : [];
  const categoryIds = Array.isArray(book.categories)
    ? book.categories.map((cat) => String(typeof cat === 'object' ? cat?._id : cat)).filter(Boolean)
    : [];
  const authorIds = Array.isArray(book.authors)
    ? book.authors.map((author) => String(typeof author === 'object' ? author?._id : author)).filter(Boolean)
    : [];
  const publisherId = book.publisher
    ? String(typeof book.publisher === 'object' ? book.publisher._id : book.publisher)
    : null;
  const authorText = book.authorText
    || (Array.isArray(book.authors)
      ? book.authors.map((author) => (typeof author === 'object' ? author?.name : '')).filter(Boolean).join(', ')
      : '');

  try {
    const response = await fetch(`${serviceUrl}/books/upsert`, {
      method: 'POST',
      headers: getSyncHeaders(),
      body: JSON.stringify({
        book_id: bookId,
        title: String(book.title || ''),
        author_text: String(authorText || ''),
        category_names: categoryNames,
        description: String(book.description || ''),
        status: book.status || 'active',
        category_ids: categoryIds,
        author_ids: authorIds,
        publisher_id: publisherId,
        publish_year: Number.isFinite(Number(book.publishYear)) ? Number(book.publishYear) : null,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      console.warn(`[VectorSync] Upsert vector sách ${bookId} trả HTTP ${response.status}`);
      return false;
    }
    auditService.log({
      action: 'ai.vector.upsert',
      targetType: 'Book',
      targetId: book._id,
      detail: { title: book.title || '', status: book.status || 'active' },
    }).catch(() => { });
    return true;
  } catch (error) {
    console.warn(`[VectorSync] Không thể đồng bộ vector sách ${bookId}:`, error.message);
    return false;
  }
}

/** Xóa vector sách khỏi Qdrant khi sách bị xóa hoặc ẩn. */
async function deleteBookVector(bookId) {
  if (!config.semanticSearch.enabled || !config.semanticSearch.serviceUrl || !bookId) {
    return false;
  }
  const serviceUrl = config.semanticSearch.serviceUrl.replace(/\/$/, '');
  try {
    const response = await fetch(`${serviceUrl}/books/${encodeURIComponent(String(bookId))}`, {
      method: 'DELETE',
      headers: getSyncHeaders(),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      console.warn(`[VectorSync] Xóa vector sách ${bookId} trả HTTP ${response.status}`);
      return false;
    }
    auditService.log({
      action: 'ai.vector.delete',
      targetType: 'Book',
      targetId: bookId,
      detail: { bookId: String(bookId) },
    }).catch(() => { });
    return true;
  } catch (error) {
    console.warn(`[VectorSync] Không thể xóa vector sách ${bookId}:`, error.message);
    return false;
  }
}

module.exports = {
  syncBookVector,
  deleteBookVector,
};
