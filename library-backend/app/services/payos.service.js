const crypto = require('crypto');
const config = require('../config');
const ApiError = require('../api-error');

const API_BASE = 'https://api-merchant.payos.vn';

function ensureConfigured() {
  if (!config.payos.enabled) throw ApiError.unavailable('Thanh toán PayOS chưa được cấu hình');
}

async function request(path, options = {}) {
  ensureConfigured();
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...options,
      signal: AbortSignal.timeout(12000),
      headers: {
        'Content-Type': 'application/json',
        'x-client-id': config.payos.clientId,
        'x-api-key': config.payos.apiKey,
        ...(options.headers || {}),
      },
    });
  } catch {
    throw ApiError.badGateway('Không thể kết nối PayOS lúc này');
  }
  const body = await response.json().catch(() => null);
  if (!response.ok || body?.code !== '00') {
    throw ApiError.badGateway(body?.desc || 'PayOS không chấp nhận yêu cầu thanh toán');
  }
  return body.data;
}

function createPaymentSignature({ amount, cancelUrl, description, orderCode, returnUrl }) {
  const payload = `amount=${amount}&cancelUrl=${cancelUrl}&description=${description}&orderCode=${orderCode}&returnUrl=${returnUrl}`;
  return crypto.createHmac('sha256', config.payos.checksumKey).update(payload).digest('hex');
}

async function createPaymentLink(payment, urls, itemName) {
  const description = `P${String(payment.orderCode).slice(-8)}`;
  return request('/v2/payment-requests', {
    method: 'POST',
    body: JSON.stringify({
      orderCode: payment.orderCode,
      amount: payment.amount,
      description,
      cancelUrl: urls.cancelUrl,
      returnUrl: urls.returnUrl,
      items: [{ name: String(itemName || 'Tien phat').slice(0, 50), quantity: 1, price: payment.amount }],
      expiredAt: Math.floor(payment.expiresAt.getTime() / 1000),
      signature: createPaymentSignature({ amount: payment.amount, cancelUrl: urls.cancelUrl, description, orderCode: payment.orderCode, returnUrl: urls.returnUrl }),
    }),
  });
}

async function getPaymentLink(orderCode) {
  return request(`/v2/payment-requests/${encodeURIComponent(orderCode)}`);
}

module.exports = { createPaymentLink, getPaymentLink };
