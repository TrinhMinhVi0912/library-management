const dotenv = require('dotenv');

dotenv.config();

if (process.env.NODE_ENV === 'production') {
  const requiredProductionValues = ['MONGODB_URI', 'CLIENT_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'JOBS_SECRET', 'COOKIE_SAMESITE'];
  const missingValues = requiredProductionValues.filter((key) => !process.env[key]?.trim());
  if (missingValues.length) {
    throw new Error(`Thiếu cấu hình production bắt buộc: ${missingValues.join(', ')}`);
  }
  const invalidClientUrls = process.env.CLIENT_URL.split(',').map((value) => value.trim()).filter((value) => {
    try {
      const parsed = new URL(value);
      return parsed.protocol !== 'https:' || parsed.origin !== value;
    } catch {
      return true;
    }
  });
  if (invalidClientUrls.length) {
    throw new Error('CLIENT_URL production phải là danh sách origin HTTPS chính xác, không có path hoặc dấu / cuối');
  }
  const productionSecrets = ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'JOBS_SECRET'];
  const weakSecrets = productionSecrets.filter((key) => (
    process.env[key].length < 32 || /^(your_|local_|default_|change_me)/i.test(process.env[key])
  ));
  if (weakSecrets.length) {
    throw new Error(`Cấu hình secret production không an toàn: ${weakSecrets.join(', ')} (cần secret ngẫu nhiên tối thiểu 32 ký tự)`);
  }
  if (process.env.JWT_ACCESS_SECRET === process.env.JWT_REFRESH_SECRET) {
    throw new Error('JWT_ACCESS_SECRET và JWT_REFRESH_SECRET phải khác nhau trong production');
  }
  if (process.env.COOKIE_SECURE !== 'true') {
    throw new Error('COOKIE_SECURE phải là true trong production (yêu cầu HTTPS)');
  }
  const cookieSameSite = (process.env.COOKIE_SAMESITE || 'lax').toLowerCase();
  if (!['strict', 'lax', 'none'].includes(cookieSameSite)) {
    throw new Error('COOKIE_SAMESITE phải là strict, lax hoặc none');
  }
}

const clientUrlRaw = process.env.CLIENT_URL || 'http://localhost:5173';
const clientUrls = clientUrlRaw
  .split(',')
  .map((url) => url.trim())
  .filter(Boolean);
const aiFeaturesEnabled = process.env.AI_FEATURES_ENABLED === 'true';

const config = {
  env: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT, 10) || 5000,
  mongodbUri:
    process.env.MONGODB_URI || 'mongodb://localhost:27017/library?replicaSet=rs0&retryWrites=true&w=majority',
  clientUrls,
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET || 'default_jwt_access_secret_key',
    refreshSecret: process.env.JWT_REFRESH_SECRET || 'default_jwt_refresh_secret_key',
    accessTtl: process.env.ACCESS_TOKEN_TTL || '15m',
    refreshTtlDays: parseInt(process.env.REFRESH_TOKEN_TTL_DAYS, 10) || 7,
  },
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || '',
  },
  cookie: {
    secure: process.env.COOKIE_SECURE === 'true',
    sameSite: (process.env.COOKIE_SAMESITE || 'lax').toLowerCase(),
  },
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME || '',
    apiKey: process.env.CLOUDINARY_API_KEY || '',
    apiSecret: process.env.CLOUDINARY_API_SECRET || '',
  },
  payos: {
    clientId: process.env.PAYOS_CLIENT_ID || '',
    apiKey: process.env.PAYOS_API_KEY || '',
    checksumKey: process.env.PAYOS_CHECKSUM_KEY || '',
    enabled: Boolean(process.env.PAYOS_CLIENT_ID && process.env.PAYOS_API_KEY && process.env.PAYOS_CHECKSUM_KEY),
  },
  semanticSearch: {
    enabled: aiFeaturesEnabled,
    serviceUrl: process.env.EMBEDDING_SERVICE_URL || '',
    apiKey: process.env.EMBEDDING_SERVICE_API_KEY || '',
    scoreThreshold: Number(process.env.EMBEDDING_SCORE_THRESHOLD) || 0.35,
  },
  forumModeration: {
    enabled: aiFeaturesEnabled && process.env.FORUM_MODERATION_ENABLED !== 'false',
    serviceUrl: process.env.FORUM_MODERATION_URL || '',
    apiKey: process.env.FORUM_MODERATION_API_KEY || '',
    threshold: Number(process.env.FORUM_MODERATION_THRESHOLD) || 0.7,
    timeoutMs: Number(process.env.FORUM_MODERATION_TIMEOUT_MS) || 5000,
  },
  chatbot: {
    enabled: aiFeaturesEnabled && process.env.CHATBOT_ENABLED !== 'false',
    primaryProvider: (process.env.CHATBOT_PRIMARY_PROVIDER || 'gemini').toLowerCase(),
    fallbackProvider: (process.env.CHATBOT_FALLBACK_PROVIDER || 'openai').toLowerCase(),
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    geminiTokenQuota: Math.max(0, Number(process.env.GEMINI_TOKEN_QUOTA) || 1000000),
    openaiApiKey: process.env.OPENAI_API_KEY || '',
    openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    openaiTokenQuota: Math.max(0, Number(process.env.OPENAI_TOKEN_QUOTA) || 1000000),
    timeoutMs: Number(process.env.CHATBOT_TIMEOUT_MS) || 20000,
    plannerEnabled: process.env.CHATBOT_PLANNER_ENABLED !== 'false',
    plannerTimeoutMs: Number(process.env.CHATBOT_PLANNER_TIMEOUT_MS) || 6000,
    knowledgeTimeoutMs: Number(process.env.CHATBOT_KNOWLEDGE_TIMEOUT_MS) || 6000,
    maxOutputTokens: Number(process.env.CHATBOT_MAX_OUTPUT_TOKENS) || 1100,
    knowledgeScoreThreshold: Number(process.env.CHATBOT_KNOWLEDGE_SCORE_THRESHOLD) || 0.3,
  },
  jobs: {
    secret: process.env.JOBS_SECRET || '',
    disableInternalCron: process.env.DISABLE_INTERNAL_CRON === 'true',
  },
  mail: {
    enabled: process.env.MAIL_ENABLED === 'true',
    host: process.env.MAIL_HOST || 'smtp.gmail.com',
    port: parseInt(process.env.MAIL_PORT, 10) || 465,
    secure: process.env.MAIL_SECURE !== 'false',
    user: process.env.MAIL_USER || '',
    pass: process.env.MAIL_PASS || '',
    from: process.env.MAIL_FROM || process.env.MAIL_USER || '',
  },
  enableDocs: process.env.ENABLE_DOCS === 'true',
};

module.exports = config;
