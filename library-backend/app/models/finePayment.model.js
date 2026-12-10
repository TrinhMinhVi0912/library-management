const mongoose = require('mongoose');

const finePaymentSchema = new mongoose.Schema({
  reader: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  fine: { type: mongoose.Schema.Types.ObjectId, ref: 'Fine', required: true },
  orderCode: { type: Number, required: true, unique: true },
  paymentLinkId: { type: String, trim: true, default: null },
  checkoutUrl: { type: String, trim: true, default: null },
  amount: { type: Number, required: true, min: 1 },
  status: { type: String, enum: ['pending', 'paid', 'cancelled', 'expired', 'failed'], default: 'pending', index: true },
  providerStatus: { type: String, trim: true, default: null },
  expiresAt: { type: Date, required: true, index: true },
  paidAt: { type: Date, default: null },
}, { timestamps: true, toJSON: { transform: (_doc, ret) => { delete ret.__v; return ret; } } });

finePaymentSchema.index({ reader: 1, status: 1, createdAt: -1 });
finePaymentSchema.index({ fine: 1, status: 1 });
finePaymentSchema.index({ fine: 1 }, { unique: true, partialFilterExpression: { status: 'pending' } });

module.exports = mongoose.model('FinePayment', finePaymentSchema, 'finePayments');
