const { Book, Loan, Review, SearchHistory, Shelf } = require('../app/models');
const config = require('../app/config');
const bookService = require('../app/services/book.service');
const searchHistoryService = require('../app/services/search-history.service');
const recommendationCacheService = require('../app/services/recommendation-cache.service');

describe('Gợi ý sách Phương án B (2-Vector Score Fusion + Lịch sử tìm kiếm)', () => {
  const originalSemanticConfig = { ...config.semanticSearch };
  const originalFetch = global.fetch;

  beforeEach(() => {
    config.semanticSearch.enabled = true;
    config.semanticSearch.serviceUrl = 'http://localhost:8001';
    config.semanticSearch.apiKey = 'test-key';
    recommendationCacheService.clear();
  });

  afterEach(() => {
    Object.assign(config.semanticSearch, originalSemanticConfig);
    global.fetch = originalFetch;
    recommendationCacheService.clear();
    jest.restoreAllMocks();
  });

  describe('search-history.service', () => {
    it('lọc bỏ từ khóa rác và thông tin nhạy cảm (PII)', () => {
      expect(searchHistoryService.isRecordableQuery('')).toBe(false);
      expect(searchHistoryService.isRecordableQuery('a')).toBe(false);
      expect(searchHistoryService.isRecordableQuery('12345')).toBe(false);
      expect(searchHistoryService.isRecordableQuery('user@example.com')).toBe(false);
      expect(searchHistoryService.isRecordableQuery('0912345678')).toBe(false);
      expect(searchHistoryService.isRecordableQuery('Lịch sử Việt Nam')).toBe(true);
    });

    it('không lưu khi đang ở trang > 1 hoặc không có kết quả', async () => {
      const spy = jest.spyOn(SearchHistory, 'findOneAndUpdate');
      await searchHistoryService.recordReaderSearch({ userId: 'u1', query: 'tâm lý', page: 2, resultCount: 10 });
      await searchHistoryService.recordReaderSearch({ userId: 'u1', query: 'xyzabc', page: 1, resultCount: 0 });
      expect(spy).not.toHaveBeenCalled();
    });

    it('upsert lịch sử tìm kiếm hợp lệ và xóa cache gợi ý của độc giả', async () => {
      const upsertSpy = jest.spyOn(SearchHistory, 'findOneAndUpdate').mockResolvedValue({ _id: 'h1', query: 'Lịch sử' });
      jest.spyOn(SearchHistory, 'find').mockReturnValue({
        sort: () => ({ skip: () => ({ select: () => ({ lean: async () => [] }) }) }),
      });
      const clearSpy = jest.spyOn(recommendationCacheService, 'clear');

      await searchHistoryService.recordReaderSearch({
        userId: 'reader-1',
        query: '  Lịch sử   Việt Nam ',
        scope: 'title',
        page: 1,
        resultCount: 5,
      });

      expect(upsertSpy).toHaveBeenCalledWith(
        { reader: 'reader-1', normalizedQuery: 'lịch sử việt nam' },
        expect.objectContaining({
          $set: expect.objectContaining({ query: 'Lịch sử Việt Nam', scope: 'title', resultCount: 5 }),
          $inc: { searchCount: 1 },
        }),
        expect.objectContaining({ upsert: true, new: true })
      );
      expect(clearSpy).toHaveBeenCalledWith('reader-1');
    });
  });

  describe('bookService.getPersonalRecommendations (2-vector Score Fusion)', () => {
    function mockBookFind(booksByCall) {
      let callIndex = 0;
      jest.spyOn(Book, 'find').mockImplementation(() => {
        const list = booksByCall[callIndex] || [];
        callIndex += 1;
        const chain = {
          populate: () => chain,
          sort: () => chain,
          limit: () => chain,
          lean: async () => [...list],
        };
        return chain;
      });
    }

    it('gửi cả long_term_items có trọng số và search_items sang /recommend, loại trừ sách 1-2 sao và đa dạng hóa tác giả', async () => {
      const now = new Date();
      jest.spyOn(Loan, 'find').mockReturnValue({
        select: () => ({
          lean: async () => ([
            { status: 'returned', updatedAt: now, items: [{ book: 'b-loan', status: 'returned' }] },
          ]),
        }),
      });
      jest.spyOn(Shelf, 'find').mockReturnValue({
        select: () => ({ lean: async () => ([{ items: [{ book: 'b-shelf', addedAt: now }] }]) }),
      });
      jest.spyOn(Review, 'find').mockReturnValue({
        select: () => ({
          lean: async () => ([
            { book: 'b-five-star', rating: 5, updatedAt: now },
            { book: 'b-disliked', rating: 2, updatedAt: now },
          ]),
        }),
      });
      jest.spyOn(searchHistoryService, 'getRecentReaderSearches').mockResolvedValue([
        { query: 'trí tuệ nhân tạo', searchCount: 3, lastSearchedAt: now },
      ]);

      mockBookFind([
        [
          { _id: 'b-five-star', title: 'Sách 5 Sao', authorText: 'Tác giả A', categories: [{ name: 'Khoa học' }], description: 'Mô tả 5 sao' },
          { _id: 'b-loan', title: 'Sách Đã Mượn', authorText: 'Tác giả B', categories: [{ name: 'Lịch sử' }], description: 'Mô tả mượn' },
          { _id: 'b-shelf', title: 'Sách Kệ', authorText: 'Tác giả C', categories: [{ name: 'Văn học' }], description: 'Mô tả kệ' },
        ],
        [
          { _id: 'r1', title: 'AI 1', authors: [{ _id: 'a1', name: 'Author 1' }] },
          { _id: 'r2', title: 'AI 2', authors: [{ _id: 'a1', name: 'Author 1' }] },
          { _id: 'r3', title: 'AI 3', authors: [{ _id: 'a1', name: 'Author 1' }] },
          { _id: 'r4', title: 'AI 4', authors: [{ _id: 'a2', name: 'Author 2' }] },
        ],
      ]);

      let sentPayload = null;
      global.fetch = jest.fn(async (_url, init) => {
        sentPayload = JSON.parse(init.body);
        return {
          ok: true,
          text: async () => JSON.stringify({
            results: [
              { book_id: 'r1', score: 0.92 },
              { book_id: 'r2', score: 0.89 },
              { book_id: 'r3', score: 0.87 },
              { book_id: 'r4', score: 0.81 },
            ],
          }),
        };
      });

      const result = await bookService.getPersonalRecommendations('reader-1', 3);

      expect(sentPayload.long_term_weight).toBe(0.7);
      expect(sentPayload.search_weight).toBe(0.3);
      expect(sentPayload.long_term_items).toHaveLength(3);
      expect(sentPayload.search_items).toHaveLength(1);
      expect(sentPayload.search_items[0].text).toBe('Chủ đề tìm kiếm: trí tuệ nhân tạo');
      // Sách 2 sao bị loại trừ nhưng không đưa vào long_term_items
      expect(sentPayload.exclude_book_ids).toContain('b-disliked');
      // Đa dạng hóa tác giả: r3 (cuốn thứ 3 của Author 1) được đẩy xuống sau r4 (Author 2)
      expect(result.books.map((book) => book._id)).toEqual(['r1', 'r2', 'r4']);
      expect(result.reason).toBe('personalized');
    });

    it('cứu cold-start: độc giả mới chưa mượn/lưu kệ nhưng có lịch sử tìm kiếm vẫn nhận gợi ý từ search_items', async () => {
      jest.spyOn(Loan, 'find').mockReturnValue({ select: () => ({ lean: async () => [] }) });
      jest.spyOn(Shelf, 'find').mockReturnValue({ select: () => ({ lean: async () => [] }) });
      jest.spyOn(Review, 'find').mockReturnValue({ select: () => ({ lean: async () => [] }) });
      jest.spyOn(searchHistoryService, 'getRecentReaderSearches').mockResolvedValue([
        { query: 'kinh tế học', searchCount: 2, lastSearchedAt: new Date() },
      ]);

      mockBookFind([
        [{ _id: 'eco-1', title: 'Kinh Tế Học Hài Hước', authors: [{ _id: 'a9', name: 'Steven Levitt' }] }],
      ]);

      let sentPayload = null;
      global.fetch = jest.fn(async (_url, init) => {
        sentPayload = JSON.parse(init.body);
        return {
          ok: true,
          text: async () => JSON.stringify({
            results: [{ book_id: 'eco-1', score: 0.84 }],
          }),
        };
      });

      const result = await bookService.getPersonalRecommendations('new-reader', 5);

      expect(sentPayload.long_term_items).toEqual([]);
      expect(sentPayload.search_items).toHaveLength(1);
      expect(result.reason).toBe('personalized-from-search');
      expect(result.books.map((book) => book._id)).toEqual(['eco-1']);
    });
  });
});
