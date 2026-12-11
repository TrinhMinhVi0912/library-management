const mongoose = require('mongoose');
const { AuditLog } = require('../models');
const config = require('../config');
const { parsePagination, buildPaginationMeta } = require('../utils/pagination.util');

const toValidObjectId = (value) => (
  value && mongoose.Types.ObjectId.isValid(value) && /^[0-9a-fA-F]{24}$/.test(String(value))
    ? value
    : null
);

const CATEGORY_ACTION_PATTERNS = {
  payment: /^(fine|payment)\./i,
  ai_search: /^ai\.(search|recommendation|vector)\./i,
  ai_forum: /^(ai\.forum|forum\.moderation)\./i,
  ai_chatbot: /^ai\.chatbot\./i,
  ai: /^(ai\.|forum\.moderation\.)/i,
};

const NON_CRUD_PATTERN = /^(fine\.|payment\.|ai\.|forum\.moderation\.)/i;

/**
 * Ghi nhật ký hoạt động hệ thống (audit log).
 *
 * @param {Object} params
 * @param {import('mongoose').Types.ObjectId|string|null} [params.actor] ID người thực hiện (null nếu hệ thống/khách)
 * @param {string} params.action Hành động thực hiện (ví dụ: 'book.create', 'user.lock')
 * @param {string|null} [params.targetType] Loại đối tượng bị tác động (ví dụ: 'Book', 'User')
 * @param {import('mongoose').Types.ObjectId|string|null} [params.targetId] ID đối tượng bị tác động
 * @param {Object} [params.detail] Dữ liệu chi tiết bổ sung
 * @param {string|null} [params.ip] Địa chỉ IP người gọi
 * @returns {Promise<import('mongoose').Document|null>}
 */
async function log({
  actor = null,
  action,
  targetType = null,
  targetId = null,
  detail = {},
  ip = null,
} = {}) {
  try {
    return await AuditLog.create({
      actor: toValidObjectId(actor),
      action,
      targetType,
      targetId: toValidObjectId(targetId),
      detail,
      ip,
    });
  } catch (error) {
    // Không để lỗi ghi audit log chặn luồng nghiệp vụ chính
    console.error('Lỗi khi ghi audit log:', error);
    return null;
  }
}

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildCategoryCondition(category) {
  if (!category || category === 'all') return null;
  if (category === 'crud') {
    return { action: { $not: NON_CRUD_PATTERN } };
  }
  const pattern = CATEGORY_ACTION_PATTERNS[category];
  return pattern ? { action: pattern } : null;
}

async function getAuditLogs(query = {}) {
  const { page, limit, skip, sort } = parsePagination(query, { defaultLimit: 10 });
  const conditions = [];

  if (query.actor) conditions.push({ actor: query.actor });

  const categoryCondition = buildCategoryCondition(query.category);
  if (categoryCondition) conditions.push(categoryCondition);

  if (query.action && String(query.action).trim()) {
    conditions.push({ action: new RegExp(escapeRegex(String(query.action).trim()), 'i') });
  }

  if (query.from || query.to) {
    const createdAt = {};
    if (query.from) createdAt.$gte = query.from;
    if (query.to) createdAt.$lte = query.to;
    conditions.push({ createdAt });
  }

  const filter = conditions.length > 1 ? { $and: conditions } : (conditions[0] || {});

  const [items, total] = await Promise.all([
    AuditLog.find(filter)
      .populate('actor', 'code firstName lastName role')
      .sort(sort).skip(skip).limit(limit).lean(),
    AuditLog.countDocuments(filter),
  ]);
  return { items, meta: buildPaginationMeta(total, page, limit) };
}

/**
 * Thống kê lượng token đã sử dụng & số token còn lại theo hạn mức của 2 API key Chatbot (Gemini & OpenAI).
 */
async function getAiTokenStatus() {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const periodLabel = `Tháng ${now.getMonth() + 1}/${now.getFullYear()}`;

  const [monthlyAgg, allTimeAgg] = await Promise.all([
    AuditLog.aggregate([
      {
        $match: {
          action: 'ai.chatbot.reply',
          createdAt: { $gte: monthStart },
        },
      },
      {
        $group: {
          _id: '$detail.provider',
          requests: { $sum: 1 },
          inputTokens: { $sum: { $ifNull: ['$detail.inputTokens', 0] } },
          outputTokens: { $sum: { $ifNull: ['$detail.outputTokens', 0] } },
          totalTokens: { $sum: { $ifNull: ['$detail.totalTokens', 0] } },
        },
      },
    ]),
    AuditLog.aggregate([
      { $match: { action: 'ai.chatbot.reply' } },
      {
        $group: {
          _id: '$detail.provider',
          requests: { $sum: 1 },
          totalTokens: { $sum: { $ifNull: ['$detail.totalTokens', 0] } },
        },
      },
    ]),
  ]);

  const monthByProvider = new Map(monthlyAgg.map((item) => [item._id, item]));
  const totalByProvider = new Map(allTimeAgg.map((item) => [item._id, item]));

  let runtimeMetrics = { gemini: {}, openai: {} };
  try {
    // Lazy require tránh circular dependency giữa audit.service và chatbot.service
    const chatbotService = require('./chatbot.service');
    if (typeof chatbotService.getProviderRuntimeMetrics === 'function') {
      runtimeMetrics = chatbotService.getProviderRuntimeMetrics();
    }
  } catch {
    // Bỏ qua nếu chưa khởi tạo
  }

  const buildProviderSummary = (provider, label, apiKey, model, tokenQuota) => {
    const monthStat = monthByProvider.get(provider) || {};
    const totalStat = totalByProvider.get(provider) || {};
    const runtime = runtimeMetrics[provider] || {};
    const quota = Math.max(0, Number(tokenQuota) || 0);
    const usedTokensMonth = Number(monthStat.totalTokens) || 0;
    const remainingTokens = Math.max(0, quota - usedTokensMonth);
    const remainingPercent = quota > 0
      ? Number(((remainingTokens / quota) * 100).toFixed(1))
      : 0;

    return {
      provider,
      label,
      configured: Boolean(String(apiKey || '').trim()),
      isPrimary: config.chatbot.primaryProvider === provider,
      isFallback: config.chatbot.fallbackProvider === provider,
      model: model || '',
      tokenQuota: quota,
      usedTokensMonth,
      inputTokensMonth: Number(monthStat.inputTokens) || 0,
      outputTokensMonth: Number(monthStat.outputTokens) || 0,
      remainingTokens,
      remainingPercent,
      requestsMonth: Number(monthStat.requests) || 0,
      totalUsedTokens: Number(totalStat.totalTokens) || 0,
      totalRequests: Number(totalStat.requests) || 0,
      rateLimitLimitTokens: runtime.rateLimitLimitTokens ?? null,
      rateLimitRemainingTokens: runtime.rateLimitRemainingTokens ?? null,
      rateLimitResetTokens: runtime.rateLimitResetTokens ?? null,
      lastCalledAt: runtime.lastCalledAt || null,
      lastError: runtime.lastError || null,
    };
  };

  return {
    periodLabel,
    primaryProvider: config.chatbot.primaryProvider,
    fallbackProvider: config.chatbot.fallbackProvider,
    providers: [
      buildProviderSummary(
        'gemini',
        'Google Gemini',
        config.chatbot.geminiApiKey,
        config.chatbot.geminiModel,
        config.chatbot.geminiTokenQuota
      ),
      buildProviderSummary(
        'openai',
        'OpenAI',
        config.chatbot.openaiApiKey,
        config.chatbot.openaiModel,
        config.chatbot.openaiTokenQuota
      ),
    ],
  };
}

module.exports = {
  log,
  getAuditLogs,
  getAiTokenStatus,
};

