const mongoose = require('mongoose');
const { Author, Book, Category } = require('../app/models');
const config = require('../app/config');
const bookService = require('../app/services/book.service');
const bookVectorSyncService = require('../app/services/book-vector-sync.service');

describe('Cải tiến tìm kiếm ngữ nghĩa / Hybrid & đồng bộ vector Qdrant', () => {
  const originalSemanticConfig = { ...config.semanticSearch };
  const originalFetch = global.fetch;

  beforeEach(() => {
    config.semanticSearch.enabled = true;
    config.semanticSearch.serviceUrl = 'http://localhost:8001';
    config.semanticSearch.apiKey = 'test-key';
    config.semanticSearch.scoreThreshold = 0.35;
  });

  afterEach(() => {
    Object.assign(config.semanticSearch, originalSemanticConfig);
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('áp dụng đầy đủ bộ lọc category/year cho cả nhánh metadata và khớp tiếng Việt không dấu (đ → d)', async () => {
    const validId = new mongoose.Types.ObjectId().toString();
    const catId = new mongoose.Types.ObjectId().toString();

    let sentSearchBody = null;
    global.fetch = jest.fn(async (_url, init) => {
      sentSearchBody = JSON.parse(init.body);
      return {
        ok: true,
        json: async () => ({ results: [{ book_id: validId, score: 0.62 }] }),
      };
    });

    jest.spyOn(Author, 'find').mockReturnValue({
      select: () => ({ limit: () => ({ lean: async () => [] }) }),
    });
    jest.spyOn(Category, 'find').mockReturnValue({
      select: () => ({ limit: () => ({ lean: async () => [] }) }),
    });

    const bookFindFilters = [];
    jest.spyOn(Book, 'find').mockImplementation((filter) => {
      bookFindFilters.push(filter);
      if (filter.$or) {
        return { select: () => ({ limit: () => ({ lean: async () => [{ _id: validId }] }) }) };
      }
      if (filter.$text) {
        return { sort: () => ({ limit: () => ({ lean: async () => [{ _id: validId, textScore: 2.5 }] }) }) };
      }
      const chain = {
        populate: () => chain,
        lean: async () => ([
          {
            _id: validId,
            title: 'Đắc Nhân Tâm',
            authorText: 'Dale Carnegie',
            categories: [{ _id: catId, name: 'Kỹ năng sống' }],
            description: 'Nghệ thuật thu phục lòng người.',
            borrowCount: 15,
          },
        ]),
      };
      return chain;
    });

    const result = await bookService.getPublicBooks({
      q: 'dac nhan tam',
      mode: 'hybrid',
      category: catId,
      year: '2020',
      page: 1,
      limit: 12,
    });

    expect(sentSearchBody.score_threshold).toBe(0.35);
    expect(sentSearchBody.relative_drop).toBe(0.14);
    // Tất cả truy vấn Book.find (metadata, $text, final fetch) đều áp dụng category + publishYear
    expect(bookFindFilters[0]).toMatchObject({ status: 'active', categories: catId, publishYear: 2020 });
    expect(bookFindFilters[1]).toMatchObject({ status: 'active', categories: catId, publishYear: 2020 });
    expect(bookFindFilters[2]).toMatchObject({ status: 'active', categories: catId, publishYear: 2020 });
    // Khớp tiêu đề tiếng Việt không dấu ("dac nhan tam" -> "Đắc Nhân Tâm") đạt điểm hybrid cao
    expect(result.books).toHaveLength(1);
    expect(result.books[0].searchScore).toBeGreaterThanOrEqual(0.8);
  });

  it('làm sạch cụm mở đầu câu tìm kiếm ("Những quyển sách lấy ...") và kết hợp $text description trong Hybrid', async () => {
    const voNhatId = new mongoose.Types.ObjectId().toString();
    const laoHacId = new mongoose.Types.ObjectId().toString();
    const unrelatedId = new mongoose.Types.ObjectId().toString();

    let sentQuery = '';
    global.fetch = jest.fn(async (_url, init) => {
      sentQuery = JSON.parse(init.body).query;
      return {
        ok: true,
        json: async () => ({
          results: [
            { book_id: voNhatId, score: 0.4514 },
            { book_id: unrelatedId, score: 0.35 },
          ],
        }),
      };
    });

    jest.spyOn(Author, 'find').mockReturnValue({
      select: () => ({ limit: () => ({ lean: async () => [] }) }),
    });
    jest.spyOn(Category, 'find').mockReturnValue({
      select: () => ({ limit: () => ({ lean: async () => [] }) }),
    });
    jest.spyOn(Book, 'find').mockImplementation((filter) => {
      if (filter.$or) {
        return { select: () => ({ limit: () => ({ lean: async () => [] }) }) };
      }
      if (filter.$text) {
        return {
          sort: () => ({
            limit: () => ({
              lean: async () => ([
                { _id: voNhatId, textScore: 3.2 },
                { _id: laoHacId, textScore: 2.6 },
              ]),
            }),
          }),
        };
      }
      const chain = {
        populate: () => chain,
        lean: async () => ([
          { _id: voNhatId, title: 'Vợ Nhặt', description: 'Lấy bối cảnh nạn đói năm 1945 đầy bi thương.', borrowCount: 10 },
          { _id: laoHacId, title: 'Lão Hạc', description: 'Nỗi khốn khổ và cái đói của người nông dân trước năm 1945.', borrowCount: 8 },
          { _id: unrelatedId, title: 'Homo Deus', description: 'Tương lai loài người và công nghệ sinh học.', borrowCount: 12 },
        ]),
      };
      return chain;
    });

    const result = await bookService.getPublicBooks({
      q: 'Những quyển sách lấy bối cảnh nạn đói năm 1945',
      mode: 'hybrid',
      page: 1,
      limit: 12,
    });

    expect(sentQuery).toBe('bối cảnh nạn đói năm 1945');
    // Vợ Nhặt đứng #1, Lão Hạc (khớp description qua $text) vượt lên trên Homo Deus!
    expect(result.books.map((book) => book.title)).toEqual(['Vợ Nhặt', 'Lão Hạc', 'Homo Deus']);
  });

  it('chế độ semantic thuần không gọi nhánh metadata và chỉ trả kết quả vector', async () => {
    const validId = new mongoose.Types.ObjectId().toString();
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ results: [{ book_id: validId, score: 0.71 }] }),
    }));
    const authorSpy = jest.spyOn(Author, 'find');
    const categorySpy = jest.spyOn(Category, 'find');
    jest.spyOn(Book, 'find').mockImplementation(() => {
      const chain = {
        populate: () => chain,
        lean: async () => ([{ _id: validId, title: 'Sách Ngữ Nghĩa', borrowCount: 2 }]),
      };
      return chain;
    });

    const result = await bookService.getPublicBooks({ q: 'vượt qua áp lực', mode: 'semantic', page: 1, limit: 12 });

    expect(authorSpy).not.toHaveBeenCalled();
    expect(categorySpy).not.toHaveBeenCalled();
    expect(result.books[0].searchScore).toBe(0.71);
    expect(result.meta.metadataCandidates).toBe(0);
  });

  it('tự động fallback về lexical khi dịch vụ embedding tạm lỗi thay vì trả 503', async () => {
    global.fetch = jest.fn(async () => ({ ok: false, status: 503 }));
    jest.spyOn(Author, 'find').mockReturnValue({ select: () => ({ lean: async () => [] }) });
    jest.spyOn(Book, 'find').mockImplementation(() => {
      const chain = {
        populate: () => chain,
        sort: () => chain,
        skip: () => chain,
        limit: () => chain,
        lean: async () => ([{ _id: 'b1', title: 'Sách Dự Phòng' }]),
      };
      return chain;
    });
    jest.spyOn(Book, 'countDocuments').mockResolvedValue(1);

    const result = await bookService.getPublicBooks({ q: 'dự phòng', mode: 'hybrid', page: 1, limit: 12 });

    expect(result.meta.fallback).toBe(true);
    expect(result.meta.searchMode).toBe('lexical');
    expect(result.meta.requestedMode).toBe('hybrid');
    expect(result.books).toHaveLength(1);
  });

  it('đồng bộ vector sách lên Qdrant khi active và xóa vector khi chuyển sang hidden', async () => {
    const calls = [];
    global.fetch = jest.fn(async (url, init) => {
      calls.push({ url: String(url), method: init.method, body: init.body ? JSON.parse(init.body) : null });
      return { ok: true, json: async () => ({ status: 'ok' }) };
    });

    const bookId = new mongoose.Types.ObjectId().toString();
    const okUpsert = await bookVectorSyncService.syncBookVector({
      _id: bookId,
      title: 'Lược Sử Thời Gian',
      authorText: 'Stephen Hawking',
      categories: [{ _id: 'c1', name: 'Khoa học' }],
      authors: [{ _id: 'a1', name: 'Stephen Hawking' }],
      description: 'Vũ trụ học hiện đại.',
      status: 'active',
      publishYear: 2021,
    });
    const okDelete = await bookVectorSyncService.syncBookVector({ _id: bookId, status: 'hidden' });

    expect(okUpsert).toBe(true);
    expect(okDelete).toBe(true);
    expect(calls[0]).toMatchObject({ url: 'http://localhost:8001/books/upsert', method: 'POST' });
    expect(calls[0].body).toMatchObject({ book_id: bookId, title: 'Lược Sử Thời Gian', category_names: ['Khoa học'] });
    expect(calls[1]).toMatchObject({ url: `http://localhost:8001/books/${bookId}`, method: 'DELETE' });
  });
});
