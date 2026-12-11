const config = require('../config');
const auditService = require('./audit.service');

async function classify(content, actorId = null) {
  const settings = config.forumModeration;
  if (!settings.serviceUrl) return { state: 'pending', score: null, model: '', reason: 'Chưa cấu hình dịch vụ AI' };
  const startedAt = Date.now();
  try {
    const response = await fetch(`${settings.serviceUrl.replace(/\/$/, '')}/moderate`, {
      method: 'POST',
      signal: AbortSignal.timeout(settings.timeoutMs),
      headers: {
        'content-type': 'application/json',
        ...(settings.apiKey ? { 'x-api-key': settings.apiKey } : {}),
      },
      body: JSON.stringify({ text: content }),
    });
    if (!response.ok) throw new Error(`Dịch vụ AI trả về HTTP ${response.status}`);
    const result = await response.json();
    if (!Number.isFinite(result?.toxicityScore) || result.toxicityScore < 0 || result.toxicityScore > 1) {
      throw new Error('Kết quả phân loại không hợp lệ');
    }
    const pending = result.toxicityScore >= settings.threshold;
    const assessment = {
      state: pending ? 'pending' : 'approved',
      score: result.toxicityScore,
      model: String(result.model || ''),
      reason: pending ? 'AI phát hiện dấu hiệu ngôn từ không phù hợp, cần nhân viên xem xét' : '',
    };
    auditService.log({
      actor: actorId,
      action: 'ai.forum.moderate',
      targetType: 'ForumModeration',
      detail: {
        model: assessment.model,
        score: Number(assessment.score.toFixed(4)),
        threshold: settings.threshold,
        decision: assessment.state,
        chunks: Number(result.chunks) || 1,
        contentLength: String(content || '').length,
        latencyMs: Date.now() - startedAt,
      },
    }).catch(() => {});
    return assessment;
  } catch (error) {
    auditService.log({
      actor: actorId,
      action: 'ai.forum.moderate_error',
      targetType: 'ForumModeration',
      detail: {
        error: error.message || 'Không thể kiểm tra tự động',
        contentLength: String(content || '').length,
        latencyMs: Date.now() - startedAt,
      },
    }).catch(() => {});
    // Fail closed: bài độc giả không công khai nếu dịch vụ AI không phản hồi.
    return { state: 'pending', score: null, model: '', reason: 'Không thể kiểm tra tự động; cần nhân viên xem xét' };
  }
}

function staffBypass(user) {
  return ['staff', 'admin'].includes(user?.role);
}

async function assess(user, content) {
  if (staffBypass(user)) return { state: 'bypassed', score: null, model: '', reason: '' };
  if (!config.forumModeration.enabled) {
    return { state: 'pending', score: null, model: '', reason: 'Chờ nhân viên kiểm duyệt thủ công' };
  }
  return classify(content, user?._id || null);
}

module.exports = { assess };
