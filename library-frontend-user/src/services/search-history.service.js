import bookService from '@/services/book.service';

const LOCAL_STORAGE_KEY = 'library.reader.search-history.v1';
const MAX_ITEMS = 8;

function normalizeKey(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function readLocalHistory() {
  try {
    const raw = JSON.parse(localStorage.getItem(LOCAL_STORAGE_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((item) => item && typeof item.query === 'string' && item.query.trim().length >= 2)
      .slice(0, MAX_ITEMS);
  } catch {
    return [];
  }
}

function writeLocalHistory(items) {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(items.slice(0, MAX_ITEMS)));
  } catch {
    // Bỏ qua khi trình duyệt chặn localStorage
  }
}

const searchHistoryService = {
  async load(isReader = false) {
    if (isReader) {
      try {
        const items = await bookService.getSearchHistory(MAX_ITEMS);
        if (Array.isArray(items) && items.length > 0) {
          return items;
        }
        return readLocalHistory();
      } catch {
        return readLocalHistory();
      }
    }
    return readLocalHistory();
  },

  addLocal(query) {
    const cleaned = String(query || '').trim().replace(/\s+/g, ' ');
    if (cleaned.length < 2) return readLocalHistory();
    const key = normalizeKey(cleaned);
    const current = readLocalHistory().filter((item) => normalizeKey(item.query) !== key);
    const next = [{ query: cleaned, lastSearchedAt: new Date().toISOString() }, ...current].slice(0, MAX_ITEMS);
    writeLocalHistory(next);
    return next;
  },

  async remove(item, isReader = false) {
    const key = normalizeKey(item?.query);
    const nextLocal = readLocalHistory().filter((entry) => normalizeKey(entry.query) !== key);
    writeLocalHistory(nextLocal);
    if (isReader && item?._id) {
      try {
        await bookService.deleteSearchHistoryItem(item._id);
      } catch {
        // Giữ trải nghiệm mượt nếu API xóa gặp sự cố tạm thời
      }
    }
  },

  async clearAll(isReader = false) {
    writeLocalHistory([]);
    if (isReader) {
      try {
        await bookService.clearSearchHistory();
      } catch {
        // Giữ trải nghiệm mượt nếu API xóa gặp sự cố tạm thời
      }
    }
  },
};

export default searchHistoryService;
