const mongoose = require('mongoose');

const SEARCH_HISTORY_TTL_SECONDS = 90 * 24 * 60 * 60; // Tự động xóa sau 90 ngày

const searchHistorySchema = new mongoose.Schema({
  reader: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  query: {
    type: String,
    required: true,
    trim: true,
    maxlength: 200,
  },
  normalizedQuery: {
    type: String,
    required: true,
    trim: true,
    lowercase: true,
    maxlength: 200,
  },
  scope: {
    type: String,
    enum: ['all', 'title', 'author'],
    default: 'all',
  },
  resultCount: {
    type: Number,
    default: 0,
    min: 0,
  },
  searchCount: {
    type: Number,
    default: 1,
    min: 1,
  },
  lastSearchedAt: {
    type: Date,
    default: Date.now,
  },
}, {
  timestamps: true,
  toJSON: {
    transform: (_doc, ret) => {
      delete ret.__v;
      return ret;
    },
  },
});

searchHistorySchema.index({ reader: 1, normalizedQuery: 1 }, { unique: true });
searchHistorySchema.index({ reader: 1, lastSearchedAt: -1 });
searchHistorySchema.index({ lastSearchedAt: 1 }, { expireAfterSeconds: SEARCH_HISTORY_TTL_SECONDS });

module.exports = mongoose.model('SearchHistory', searchHistorySchema, 'searchHistories');
