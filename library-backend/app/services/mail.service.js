const nodemailer = require('nodemailer');
const config = require('../config');
const { User } = require('../models');

let cachedTransporter = null;

function isConfigured() {
  return Boolean(config.mail.enabled && config.mail.user && config.mail.pass);
}

function getTransporter() {
  if (!isConfigured()) return null;
  if (!cachedTransporter) {
    cachedTransporter = nodemailer.createTransport({
      host: config.mail.host,
      port: config.mail.port,
      secure: config.mail.secure,
      auth: {
        user: config.mail.user,
        pass: config.mail.pass,
      },
    });
  }
  return cachedTransporter;
}

/**
 * Chỉ gắn link bấm trực tiếp trong email khi CLIENT_URL là domain công khai HTTPS.
 * Link trỏ về http://localhost hoặc IP nội bộ rất dễ bị bộ lọc chống phishing của Gmail đánh dấu Spam.
 */
function getPublicReaderBaseUrl() {
  const raw = (config.clientUrls[0] || '').trim().replace(/\/$/, '');
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    const isLocal = ['localhost', '127.0.0.1', '0.0.0.0'].includes(parsed.hostname)
      || parsed.hostname.endsWith('.local');
    if (isLocal || parsed.protocol !== 'https:') return '';
    return raw;
  } catch {
    return '';
  }
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDateVi(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    dateStyle: 'medium',
  }).format(date);
}

function formatMoneyVi(amount) {
  return `${Number(amount || 0).toLocaleString('vi-VN')} đồng`;
}

/**
 * Layout HTML tối giản, gọn nhẹ (tỷ lệ text/HTML cao, không gradient/CSS nặng, không link localhost)
 * để tăng độ uy tín và tránh bộ lọc Spam của Gmail.
 */
function renderEmailLayout({ title, greeting, bodyHtml, ctaLabel, ctaPath, fallbackNavHint }) {
  const publicBase = getPublicReaderBaseUrl();
  const ctaUrl = publicBase && ctaPath ? `${publicBase}${ctaPath}` : '';

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:20px;background-color:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#1e293b;font-size:14px;line-height:1.6;">
  <div style="max-width:580px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;padding:24px;">
    <div style="padding-bottom:12px;margin-bottom:16px;border-bottom:2px solid #2563eb;">
      <div style="font-size:12px;color:#475569;font-weight:bold;">THƯ VIỆN TRỰC TUYẾN</div>
      <h2 style="margin:4px 0 0;font-size:18px;color:#0f172a;">${escapeHtml(title)}</h2>
    </div>

    <p style="margin:0 0 12px;">${greeting}</p>
    <div>${bodyHtml}</div>

    ${ctaUrl
    ? `<p style="margin:18px 0 0;"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:10px 16px;background-color:#2563eb;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:bold;">${escapeHtml(ctaLabel)}</a></p>`
    : (fallbackNavHint ? `<p style="margin:16px 0 0;color:#475569;">${escapeHtml(fallbackNavHint)}</p>` : '')}

    <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0 12px;">
    <p style="margin:0;font-size:12px;color:#64748b;">
      Trân trọng,<br>
      Bộ phận Thủ thư — Thư viện Trực tuyến.<br>
      Nếu bạn có thắc mắc, vui lòng phản hồi trực tiếp email này để được hỗ trợ.
    </p>
  </div>
</body>
</html>`;
}

async function resolveReader(readerOrId) {
  if (!readerOrId) return null;
  if (typeof readerOrId === 'object' && readerOrId.email) return readerOrId;
  const id = typeof readerOrId === 'object' ? readerOrId._id : readerOrId;
  if (!id) return null;
  return User.findById(id).select('email firstName lastName').lean();
}

function readerDisplayName(reader) {
  return [reader?.firstName, reader?.lastName].filter(Boolean).join(' ') || 'bạn';
}

async function sendMail({ to, subject, html, text }) {
  if (!to || !isConfigured()) return false;
  const transporter = getTransporter();
  if (!transporter) return false;
  try {
    await transporter.sendMail({
      from: config.mail.from || config.mail.user,
      replyTo: config.mail.user,
      to,
      subject,
      text,
      html,
    });
    return true;
  } catch (error) {
    console.warn(`[MailService] Không thể gửi email tới ${to}:`, error.message);
    return false;
  }
}

async function verifyConnection() {
  if (!isConfigured()) {
    return { ok: false, reason: 'MAIL_ENABLED chưa bật hoặc thiếu MAIL_USER / MAIL_PASS' };
  }
  const transporter = getTransporter();
  try {
    await transporter.verify();
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: error.message };
  }
}

/** 1. Gửi mail khi admin/nhân viên duyệt yêu cầu mượn sách */
async function sendLoanApprovedEmail(readerOrId, loan) {
  const reader = await resolveReader(readerOrId);
  if (!reader?.email || !loan) return false;
  const displayName = readerDisplayName(reader);
  const deadlineText = formatDateVi(loan.pickupDeadline);
  const titles = (loan.items || []).map((item) => item.titleSnapshot || item.book?.title || 'Sách');
  const itemsHtml = titles.map((t) => `<li style="margin:4px 0;">${escapeHtml(t)}</li>`).join('');

  const html = renderEmailLayout({
    title: `Phiếu mượn ${loan.code} đã được duyệt`,
    greeting: `Xin chào ${escapeHtml(displayName)},`,
    bodyHtml: `
      <p style="margin:0 0 10px;">Yêu cầu mượn sách mã <strong>${escapeHtml(loan.code)}</strong> của bạn đã được thư viện phê duyệt.</p>
      ${itemsHtml ? `<p style="margin:0 0 6px;">Danh sách sách được duyệt:</p><ul style="margin:0 0 12px;padding-left:20px;">${itemsHtml}</ul>` : ''}
      <p style="margin:0;padding:10px 12px;background:#f1f5f9;border-left:3px solid #2563eb;">
        <strong>Hạn chót đến nhận sách:</strong> ${escapeHtml(deadlineText)}.<br>
        Vui lòng đến quầy thư viện trước thời hạn trên để nhận sách.
      </p>
    `,
    ctaLabel: 'Xem chi tiết phiếu mượn',
    ctaPath: `/my/loans/${loan._id}`,
    fallbackNavHint: 'Bạn có thể đăng nhập website Thư viện và vào mục Lịch sử mượn để xem chi tiết phiếu.',
  });

  const text = [
    `Xin chào ${displayName},`,
    '',
    `Yêu cầu mượn sách mã ${loan.code} của bạn đã được thư viện phê duyệt.`,
    titles.length ? `Danh sách sách:\n${titles.map((t) => `- ${t}`).join('\n')}` : '',
    `Hạn chót đến nhận sách: ${deadlineText}. Vui lòng đến quầy thư viện trước thời hạn trên để nhận sách.`,
    '',
    'Trân trọng,',
    'Bộ phận Thủ thư - Thư viện Trực tuyến.',
  ].filter((line) => line !== '').join('\n');

  return sendMail({
    to: reader.email,
    subject: `Phiếu mượn ${loan.code} đã được duyệt — Thư viện Trực tuyến`,
    text,
    html,
  });
}

/** 2. Gửi mail khi sách đặt trước đã có bản mới và đang được giữ cho độc giả */
async function sendReservationAvailableEmail(readerOrId, { bookTitle, holdUntil }) {
  const reader = await resolveReader(readerOrId);
  if (!reader?.email) return false;
  const displayName = readerDisplayName(reader);
  const title = bookTitle || 'Sách bạn đặt trước';
  const holdText = formatDateVi(holdUntil);

  const html = renderEmailLayout({
    title: 'Sách đặt trước của bạn đã sẵn sàng',
    greeting: `Xin chào ${escapeHtml(displayName)},`,
    bodyHtml: `
      <p style="margin:0 0 10px;">Cuốn sách <strong>“${escapeHtml(title)}”</strong> mà bạn đã đặt trước hiện đã có bản mới tại thư viện và đang được giữ riêng cho bạn.</p>
      <p style="margin:0;padding:10px 12px;background:#f1f5f9;border-left:3px solid #0d9488;">
        <strong>Thời hạn giữ sách đến hết ngày:</strong> ${escapeHtml(holdText)}.<br>
        Vui lòng gửi yêu cầu mượn trước thời hạn trên để giữ lượt nhận sách.
      </p>
    `,
    ctaLabel: 'Xem sách đặt trước',
    ctaPath: '/my/reservations',
    fallbackNavHint: 'Bạn có thể đăng nhập website Thư viện và vào mục Đặt trước để gửi yêu cầu mượn.',
  });

  const text = [
    `Xin chào ${displayName},`,
    '',
    `Cuốn sách "${title}" mà bạn đã đặt trước hiện đã có tại thư viện và đang được giữ riêng cho bạn.`,
    `Thời hạn giữ sách đến hết ngày: ${holdText}.`,
    'Vui lòng đăng nhập mục Đặt trước trên website Thư viện để gửi yêu cầu mượn trước thời hạn trên.',
    '',
    'Trân trọng,',
    'Bộ phận Thủ thư - Thư viện Trực tuyến.',
  ].join('\n');

  return sendMail({
    to: reader.email,
    subject: `Sách "${title}" đã có và đang được giữ cho bạn`,
    text,
    html,
  });
}

/** 3. Gửi mail nhắc gần đến hạn trả sách (trước 2 ngày) */
async function sendDueReminderEmail(readerOrId, readerLoans = [], now = new Date()) {
  const reader = await resolveReader(readerOrId);
  if (!reader?.email || !readerLoans.length) return false;
  const displayName = readerDisplayName(reader);
  const end = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000);

  const dueEntries = readerLoans.flatMap((loan) => (loan.items || [])
    .filter((item) => item.status === 'borrowing' && item.dueDate && new Date(item.dueDate) > now && new Date(item.dueDate) <= end)
    .map((item) => ({
      code: loan.code,
      title: item.titleSnapshot || 'Sách',
      dueDateText: formatDateVi(item.dueDate),
    })));

  if (!dueEntries.length) return false;

  const listHtml = dueEntries
    .map((entry) => `<li style="margin:4px 0;"><strong>${escapeHtml(entry.title)}</strong> (phiếu ${escapeHtml(entry.code)}) — hạn trả: <strong>${escapeHtml(entry.dueDateText)}</strong></li>`)
    .join('');

  const html = renderEmailLayout({
    title: 'Nhắc lịch sắp đến hạn trả sách',
    greeting: `Xin chào ${escapeHtml(displayName)},`,
    bodyHtml: `
      <p style="margin:0 0 10px;">Thư viện gửi bạn nhắc lịch các cuốn sách sắp đến hạn trả trong 2 ngày tới:</p>
      <ul style="margin:0 0 12px;padding-left:20px;">${listHtml}</ul>
      <p style="margin:0;">Bạn vui lòng sắp xếp trả sách đúng hạn hoặc gửi yêu cầu gia hạn nếu cần thêm thời gian đọc.</p>
    `,
    ctaLabel: 'Xem sách đang mượn',
    ctaPath: '/my/loans',
    fallbackNavHint: 'Bạn có thể đăng nhập website Thư viện và vào mục Lịch sử mượn để kiểm tra hoặc gia hạn.',
  });

  const codes = readerLoans.map((loan) => loan.code).join(', ');
  const text = [
    `Xin chào ${displayName},`,
    '',
    'Thư viện gửi bạn nhắc lịch các cuốn sách sắp đến hạn trả trong 2 ngày tới:',
    ...dueEntries.map((entry) => `- ${entry.title} (phiếu ${entry.code}) - hạn trả: ${entry.dueDateText}`),
    '',
    'Bạn vui lòng sắp xếp trả sách đúng hạn hoặc gửi yêu cầu gia hạn trên website Thư viện.',
    '',
    'Trân trọng,',
    'Bộ phận Thủ thư - Thư viện Trực tuyến.',
  ].join('\n');

  return sendMail({
    to: reader.email,
    subject: `Nhắc lịch trả sách sắp đến hạn (phiếu ${codes})`,
    text,
    html,
  });
}

/** 4. Gửi mail khi phát sinh khoản phạt mới (tạo thủ công hoặc khi trả sách) */
async function sendNewFineEmail(readerOrId, finesInput = [], { loanCode = '', totalFine = null } = {}) {
  const reader = await resolveReader(readerOrId);
  const fines = (Array.isArray(finesInput) ? finesInput : [finesInput]).filter(Boolean);
  if (!reader?.email || !fines.length) return false;

  const displayName = readerDisplayName(reader);
  const computedTotal = totalFine != null
    ? Number(totalFine)
    : fines.reduce((sum, item) => sum + Number(item.amount || 0), 0);

  const fineTypeLabel = {
    late: 'Trả sách trễ hạn',
    damaged: 'Sách hư hỏng',
    lost: 'Báo mất sách',
    other: 'Phí phát sinh khác',
  };

  const listHtml = fines.map((fine) => (
    `<li style="margin:4px 0;"><strong>${escapeHtml(fineTypeLabel[fine.type] || 'Khoản phí')}</strong>: ${escapeHtml(formatMoneyVi(fine.amount))}${fine.reason ? ` (${escapeHtml(fine.reason)})` : ''}</li>`
  )).join('');

  const html = renderEmailLayout({
    title: 'Thông báo ghi nhận khoản phí thư viện',
    greeting: `Xin chào ${escapeHtml(displayName)},`,
    bodyHtml: `
      <p style="margin:0 0 10px;">Tài khoản độc giả của bạn vừa được ghi nhận một khoản phí mới${loanCode ? ` liên quan đến phiếu mượn <strong>${escapeHtml(loanCode)}</strong>` : ''}:</p>
      <ul style="margin:0 0 12px;padding-left:20px;">${listHtml}</ul>
      <p style="margin:0;padding:10px 12px;background:#f1f5f9;border-left:3px solid #2563eb;">
        <strong>Tổng số tiền cần hoàn tất:</strong> ${escapeHtml(formatMoneyVi(computedTotal))}.<br>
        Bạn có thể hoàn tất trực tuyến hoặc trực tiếp tại quầy thủ thư.
      </p>
    `,
    ctaLabel: 'Xem chi tiết khoản phí',
    ctaPath: '/my/fines',
    fallbackNavHint: 'Bạn có thể đăng nhập website Thư viện và vào mục Tiền phạt để kiểm tra chi tiết.',
  });

  const text = [
    `Xin chào ${displayName},`,
    '',
    `Tài khoản độc giả của bạn vừa được ghi nhận một khoản phí mới${loanCode ? ` liên quan đến phiếu mượn ${loanCode}` : ''}:`,
    ...fines.map((fine) => `- ${fineTypeLabel[fine.type] || 'Khoản phí'}: ${formatMoneyVi(fine.amount)}${fine.reason ? ` (${fine.reason})` : ''}`),
    `Tổng số tiền: ${formatMoneyVi(computedTotal)}.`,
    'Bạn có thể kiểm tra chi tiết tại mục Tiền phạt trên website Thư viện hoặc liên hệ quầy thủ thư.',
    '',
    'Trân trọng,',
    'Bộ phận Thủ thư - Thư viện Trực tuyến.',
  ].join('\n');

  return sendMail({
    to: reader.email,
    subject: loanCode
      ? `Cập nhật khoản phí phiếu mượn ${loanCode} — Thư viện Trực tuyến`
      : 'Cập nhật khoản phí tài khoản thư viện của bạn',
    text,
    html,
  });
}

module.exports = {
  isConfigured,
  verifyConnection,
  sendMail,
  sendLoanApprovedEmail,
  sendReservationAvailableEmail,
  sendDueReminderEmail,
  sendNewFineEmail,
};
