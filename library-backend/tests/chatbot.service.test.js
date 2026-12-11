const { Book, Fine, Loan, RenewalRequest } = require('../app/models');
const config = require('../app/config');
const adminStatisticsService = require('../app/services/admin-statistics.service');
const bookService = require('../app/services/book.service');
const dashboardService = require('../app/services/dashboard.service');
const settingsService = require('../app/services/settings.service');
const chatbotService = require('../app/services/chatbot.service');

const {
  splitIntoSubQueries,
  shouldUseLlmPlanner,
  planQueryByRules,
  selectAdminSections,
  sanitizePlan,
  extractJsonObject,
  buildSynthesisPrompts,
} = chatbotService._internals;

describe('Chatbot service (Hybrid 3 tầng: Planner → Grounding → Natural Synthesis)', () => {
  const originalChatbotConfig = { ...config.chatbot };
  const originalSemanticConfig = { ...config.semanticSearch };
  const originalFetch = global.fetch;

  beforeEach(() => {
    config.chatbot.enabled = true;
    config.chatbot.plannerEnabled = true;
    config.chatbot.primaryProvider = 'gemini';
    config.chatbot.fallbackProvider = 'openai';
    config.chatbot.geminiApiKey = 'test-gemini-key';
    config.chatbot.openaiApiKey = '';
    config.semanticSearch.serviceUrl = 'http://localhost:8001';
    config.semanticSearch.apiKey = 'test-key';
  });

  afterEach(() => {
    Object.assign(config.chatbot, originalChatbotConfig);
    Object.assign(config.semanticSearch, originalSemanticConfig);
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  describe('Tầng 1: Nhận diện câu hỏi dài, đa ý & tách truy vấn RAG', () => {
    it('nhận diện nhiều ý định cùng lúc thay vì cắt ngang ở nhánh đầu tiên', () => {
      const longMessage = 'Mình đang mượn sách nào sắp đến hạn, cho hỏi gia hạn tối đa mấy lần, trễ hạn phạt bao nhiêu và gợi ý giúp mình vài cuốn sách lịch sử hay nhé?';
      const plan = planQueryByRules(longMessage, 'reader', []);

      expect(plan.intents).toEqual(expect.arrayContaining([
        'reader_loans',
        'policy',
        'book_search',
        'knowledge_rag',
      ]));
      expect(shouldUseLlmPlanner(longMessage, [])).toBe(true);
    });

    it('đi fast-path (không gọi LLM Planner) với câu ngắn 1 ý đơn giản', () => {
      expect(shouldUseLlmPlanner('Giờ mở cửa thư viện?', [])).toBe(false);
      expect(shouldUseLlmPlanner('Tôi có bị phạt không?', [])).toBe(false);
    });

    it('tách câu hỏi dài nhiều vế thành tối đa 3 truy vấn phụ gọn cho RAG', () => {
      const message = 'Cho mình hỏi quy trình mượn sách tại thư viện thế nào? Ngoài ra nếu mình làm mất sách thì phải bồi thường ra sao? Tiện thể giờ mở cửa cuối tuần là mấy giờ?';
      const subQueries = splitIntoSubQueries(message);

      expect(subQueries.length).toBeGreaterThanOrEqual(2);
      expect(subQueries.length).toBeLessThanOrEqual(3);
    });

    it('chặn leo thang quyền khi sanitizePlan nhận intent không hợp lệ theo vai trò', () => {
      const fallback = planQueryByRules('Cho mình hỏi giờ mở cửa', 'guest', []);
      const sanitized = sanitizePlan(
        { intents: ['reader_fines', 'admin_stats', 'knowledge_rag'], rag_queries: ['giờ mở cửa thư viện'], admin_section: 'loans' },
        fallback,
        'guest'
      );

      expect(sanitized.intents).not.toContain('reader_fines');
      expect(sanitized.intents).not.toContain('admin_stats');
      expect(sanitized.adminSection).toBeNull();
      expect(sanitized.ragQueries).toEqual(['giờ mở cửa thư viện']);
    });

    it('trích xuất được JSON kể cả khi LLM bọc trong khối markdown ```json', () => {
      const parsed = extractJsonObject('```json\n{"intents":["policy"],"rag_queries":["quy định gia hạn"]}\n```');
      expect(parsed).toEqual({ intents: ['policy'], rag_queries: ['quy định gia hạn'] });
    });
  });

  describe('Luồng end-to-end answer()', () => {
    it('từ chối lịch sự khi người dùng tự khai báo thông tin nhạy cảm', async () => {
      const result = await chatbotService.answer('Tên tôi là Nguyễn Văn A, CCCD của tôi là 012345678901', null, []);
      expect(result.provider).toBe('assistant');
      expect(result.answer).toMatch(/bảo vệ thông tin cá nhân/i);
    });

    it('xử lý câu hỏi dài đa ý: gọi Planner → gom song song DB + Settings + Book + RAG → tổng hợp tự nhiên bằng LLM', async () => {
      jest.spyOn(Loan, 'aggregate').mockResolvedValue([{ _id: 'borrowing', count: 1 }]);
      jest.spyOn(Loan, 'find').mockReturnValue({
        select: () => ({
          populate: () => ({
            sort: () => ({
              limit: () => ({
                lean: async () => ([
                  {
                    status: 'borrowing',
                    items: [
                      { status: 'borrowing', titleSnapshot: 'Lược Sử Loài Người', dueDate: new Date('2026-12-20') },
                    ],
                  },
                ]),
              }),
            }),
          }),
        }),
      });
      jest.spyOn(settingsService, 'getSettings').mockResolvedValue({
        maxBooksPerLoan: 3,
        maxActiveBooksPerReader: 5,
        loanDays: 14,
        pickupHoldDays: 3,
        maxRenewals: 2,
        renewDays: 7,
        reservationHoldDays: 2,
        lateFeePerDay: 5000,
        lostBookFeeRate: 1,
        lostBookProcessingFee: 20000,
      });
      jest.spyOn(bookService, 'searchPublicBooksByContent').mockResolvedValue([
        {
          title: 'Đại Việt Sử Ký Toàn Thư',
          authorText: 'Ngô Sĩ Liên',
          categories: [{ name: 'Lịch sử' }],
          availableCopies: 2,
          description: 'Bộ chính sử quan trọng ghi chép lịch sử Việt Nam qua nhiều triều đại.',
        },
      ]);

      let geminiCallCount = 0;
      const ragQueriesReceived = [];
      let synthesisUserPrompt = '';

      global.fetch = jest.fn(async (url, init) => {
        const body = JSON.parse(init.body);
        if (String(url).includes('/knowledge/search')) {
          ragQueriesReceived.push(body.query);
          return {
            ok: true,
            json: async () => ({
              results: [
                {
                  document_id: `doc-${ragQueriesReceived.length}`,
                  title: 'Quy định mượn trả',
                  text: 'Độc giả có thể gửi yêu cầu gia hạn trước ngày hết hạn trong mục Lịch sử mượn.',
                  score: 0.78,
                },
              ],
            }),
          };
        }
        if (String(url).includes('generativelanguage.googleapis.com')) {
          geminiCallCount += 1;
          if (geminiCallCount === 1) {
            // Lượt 1: Planner JSON
            return {
              ok: true,
              json: async () => ({
                status: 'completed',
                output_text: JSON.stringify({
                  intents: ['reader_loans', 'policy', 'book_search', 'knowledge_rag'],
                  rag_queries: ['quy định gia hạn sách', 'mức phạt trả sách trễ'],
                  book_query: 'lịch sử Việt Nam',
                  book_limit: 3,
                  admin_section: null,
                }),
              }),
            };
          }
          // Lượt 2: Synthesis tự nhiên
          synthesisUserPrompt = body.input;
          return {
            ok: true,
            json: async () => ({
              status: 'completed',
              output_text: 'Chào bạn, mình kiểm tra nhanh cho bạn nhé! Hiện bạn đang mượn cuốn Lược Sử Loài Người, mỗi cuốn được gia hạn tối đa 2 lần (mỗi lần thêm 7 ngày), còn sách lịch sử bạn có thể tham khảo Đại Việt Sử Ký Toàn Thư [Nguồn 1].',
            }),
          };
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      });

      const longQuestion = 'Mình đang mượn sách nào thế, cho hỏi thư viện cho gia hạn tối đa mấy lần, nếu trễ hạn phạt bao nhiêu và gợi ý giúp mình vài cuốn sách lịch sử Việt Nam hay với?';
      const result = await chatbotService.answer(longQuestion, { _id: 'reader-1', role: 'reader' }, []);

      expect(geminiCallCount).toBe(2);
      expect(ragQueriesReceived).toEqual(['quy định gia hạn sách', 'mức phạt trả sách trễ']);
      expect(synthesisUserPrompt).toContain('Lược Sử Loài Người');
      expect(synthesisUserPrompt).toContain('Đại Việt Sử Ký Toàn Thư');
      expect(synthesisUserPrompt).toContain('mucPhatTreHanMoiNgayMoiQuyenVnd');
      expect(result.provider).toBe('gemini');
      expect(result.answer).not.toContain('[Nguồn 1]');
      expect(result.answer).toContain('Đại Việt Sử Ký Toàn Thư');
    });

    it('Việt hóa trạng thái yêu cầu gia hạn và fallback an toàn khi LLM tạm lỗi', async () => {
      jest.spyOn(RenewalRequest, 'find').mockReturnValue({
        sort: () => ({
          limit: () => ({
            select: () => ({
              populate: () => ({
                lean: async () => ([
                  {
                    status: 'pending',
                    currentDueDate: new Date('2026-12-15'),
                    requestedDueDate: new Date('2026-12-22'),
                    book: { title: 'Nhà Giả Kim' },
                  },
                ]),
              }),
            }),
          }),
        }),
      });
      jest.spyOn(Fine, 'aggregate').mockResolvedValue([]);

      global.fetch = jest.fn(async () => ({
        ok: false,
        status: 503,
        json: async () => ({ error: { message: 'Service unavailable' } }),
      }));

      const result = await chatbotService.answer('Yêu cầu gia hạn của tôi thế nào?', { _id: 'reader-1', role: 'reader' }, []);

      expect(result.provider).toBe('library-data');
      expect(result.answer).toContain('Nhà Giả Kim');
      expect(result.answer).toContain('đang chờ duyệt');
      expect(result.answer).not.toContain('pending');
    });
  });

  describe('Kiểm thử Chatbot cho Admin & Staff (số liệu, phân quyền, giọng điệu)', () => {
    it('nhận diện chính xác câu hỏi tổng quan, quá hạn, doanh thu phạt và câu hỏi đa nhóm số liệu', () => {
      expect(selectAdminSections('Tình hình tổng quan thư viện hôm nay thế nào?')).toContain('overview');
      expect(selectAdminSections('Có phiếu mượn nào quá hạn không?')).toContain('loans');
      expect(selectAdminSections('Báo cáo doanh thu tiền phạt hiện tại')).toEqual(['fines']);
      expect(selectAdminSections('Cho xem số liệu phiếu mượn và tiền phạt chưa thu')).toEqual(['loans', 'fines']);
      expect(selectAdminSections('Có bao nhiêu bài viết diễn đàn đang chờ duyệt?')).toContain('forum');
    });

    it('chào hỏi theo vai trò vận hành (không dùng văn phong độc giả)', async () => {
      const result = await chatbotService.answer('Xin chào', { _id: 'admin-1', role: 'admin' }, []);
      expect(result.provider).toBe('assistant');
      expect(result.answer).toMatch(/vận hành|tổng quan|tồn kho/i);
      expect(result.answer).not.toMatch(/chúc bạn đọc sách/i);
    });

    it('xử lý phân quyền mềm khi Staff hỏi thống kê nhân viên (không throw 403)', async () => {
      config.chatbot.geminiApiKey = '';
      config.chatbot.openaiApiKey = '';
      const result = await chatbotService.answer(
        'Hiện có bao nhiêu nhân viên đang làm việc?',
        { _id: 'staff-1', role: 'staff' },
        []
      );
      expect(result.provider).toBe('library-data');
      expect(result.answer).toMatch(/Quản trị viên|không có quyền/i);
    });

    it('trả về tổng quan chuẩn xác kèm fallbackText khi LLM tạm gián đoạn', async () => {
      jest.spyOn(dashboardService, 'getSummary').mockResolvedValue({
        totalBooks: 120,
        totalBookCopies: 450,
        availableBookCopies: 380,
        totalReaders: 215,
        borrowingLoans: 34,
        overdueLoans: 5,
        pendingLoans: 8,
        pendingRenewals: 3,
        lowStockBooks: 9,
        waitingReservations: 4,
        unpaidFines: { count: 6, amount: 185000 },
      });
      global.fetch = jest.fn(async () => ({
        ok: false,
        status: 503,
        json: async () => ({ error: { message: 'Unavailable' } }),
      }));

      const result = await chatbotService.answer(
        'Tình hình tổng quan thư viện hôm nay thế nào?',
        { _id: 'admin-1', role: 'admin' },
        []
      );

      expect(result.provider).toBe('library-data');
      expect(result.answer).toContain('120 đầu sách');
      expect(result.answer).toContain('5 phiếu quá hạn');
      expect(result.answer).toContain('185.000 VND');
    });

    it('truyền đủ tongDauSach cho bookCatalog và dùng systemPrompt chuyên nghiệp cho Admin', async () => {
      jest.spyOn(bookService, 'getAdminBookStatistics').mockResolvedValue({
        lowStockThreshold: 2,
        lowStockCount: 7,
        categories: [
          { name: 'Văn học', count: 40 },
          { name: 'Kỹ năng', count: 35 },
        ],
        topAuthors: [{ name: 'Nguyễn Nhật Ánh', bookCount: 12 }],
      });
      jest.spyOn(Book, 'countDocuments')
        .mockResolvedValueOnce(60)
        .mockResolvedValueOnce(55)
        .mockResolvedValueOnce(5);
      jest.spyOn(Book, 'aggregate').mockResolvedValue([{ totalCopies: 240, availableCopies: 195 }]);

      let capturedSystemPrompt = '';
      let capturedUserPrompt = '';
      global.fetch = jest.fn(async (url, init) => {
        const body = JSON.parse(init.body);
        if (String(url).includes('generativelanguage.googleapis.com')) {
          capturedSystemPrompt = body.system_instruction;
          capturedUserPrompt = body.input;
          return {
            ok: true,
            json: async () => ({
              status: 'completed',
              output_text: 'Thư viện hiện có 60 đầu sách (55 đang hiển thị, 5 đang ẩn) với 240 bản sao và 7 đầu sách tồn thấp.',
            }),
          };
        }
        return { ok: true, json: async () => ({ results: [] }) };
      });

      const result = await chatbotService.answer(
        'Thư viện hiện có bao nhiêu đầu sách?',
        { _id: 'admin-1', role: 'admin' },
        []
      );

      expect(result.provider).toBe('gemini');
      expect(capturedUserPrompt).toContain('"tongDauSach": 60');
      expect(capturedSystemPrompt).toContain('KHÔNG bảo người dùng "liên hệ nhân viên thư viện"');
      expect(capturedSystemPrompt).toContain('tongDauSach');
    });

    it('trả về cả số bài diễn đàn mới chờ duyệt (pendingModeration) khi Admin hỏi diễn đàn', async () => {
      jest.spyOn(adminStatisticsService, 'getAdminStatistics').mockResolvedValue({
        reports: {
          total: 4,
          statuses: [
            { key: 'open', count: 2 },
            { key: 'resolved', count: 2 },
            { key: 'dismissed', count: 0 },
          ],
        },
        threads: {
          total: 18,
          statuses: [
            { key: 'active', count: 15 },
            { key: 'hidden', count: 1 },
            { key: 'pending', count: 2 },
          ],
        },
        pendingModeration: { total: 5, threads: 2, posts: 3 },
      });
      config.chatbot.geminiApiKey = '';
      config.chatbot.openaiApiKey = '';

      const result = await chatbotService.answer(
        'Có bao nhiêu bài viết diễn đàn đang chờ duyệt?',
        { _id: 'admin-1', role: 'admin' },
        []
      );

      expect(result.provider).toBe('library-data');
      expect(result.answer).toContain('5 bài viết mới chờ duyệt');
      expect(result.answer).toContain('2 chủ đề, 3 phản hồi');
    });

    it('prompt của Admin khác biệt với prompt của độc giả', () => {
      const adminPrompts = buildSynthesisPrompts('test', [], { readerData: {}, ragSources: [] }, 'admin');
      const readerPrompts = buildSynthesisPrompts('test', [], { readerData: {}, ragSources: [] }, 'reader');
      expect(adminPrompts.systemPrompt).toContain('NHÂN VIÊN / QUẢN TRỊ VIÊN');
      expect(readerPrompts.systemPrompt).toContain('thủ thư thân thiện');
    });
  });
});
