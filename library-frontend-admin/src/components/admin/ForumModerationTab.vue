<script setup>
import { computed, onMounted, ref } from 'vue';
import Swal from 'sweetalert2';
import { useToast } from 'vue-toastification';
import {
  getAdminForumModeration,
  rejectAdminForumHighRiskContent,
  reviewAdminForumContent,
} from '@/services/admin.service';

const emit = defineEmits(['updated']);

const aiFeaturesEnabled = import.meta.env.VITE_AI_FEATURES_ENABLED === 'true';
const toast = useToast();

const items = ref([]);
const loading = ref(false);
const error = ref(false);
const page = ref(1);
const totalPages = ref(1);
const total = ref(0);
const highRiskTotal = ref(0);
const reviewThreshold = ref(0.7);
const busyId = ref('');
const rejectingHighRisk = ref(false);
const filterMode = ref('all'); // 'all' | 'ai-flagged' | 'manual'

const thresholdPercent = computed(() => Math.round(reviewThreshold.value * 100));
const manualReviewTotal = computed(() => Math.max(0, total.value - highRiskTotal.value));

function isAiFlagged(item) {
  return aiFeaturesEnabled
    && Boolean(item?.moderation?.model)
    && Number.isFinite(item?.moderation?.score)
    && item.moderation.score >= reviewThreshold.value;
}

function getRiskMeta(item) {
  if (!aiFeaturesEnabled || !item?.moderation?.model || !Number.isFinite(item?.moderation?.score)) {
    return {
      level: 'manual',
      label: 'Chờ duyệt thủ công',
      detail: item?.moderation?.reason || 'Chưa có kết quả quét AI — nhân viên cần đọc và quyết định trực tiếp.',
      percentText: '',
    };
  }
  const score = Number(item.moderation.score);
  const percentText = `${(score * 100).toFixed(1)}%`;
  if (score >= 0.85) {
    return {
      level: 'critical',
      label: 'Nguy cơ vi phạm rất cao',
      detail: item.moderation?.reason || 'AI phát hiện dấu hiệu ngôn từ không phù hợp rõ rệt ở ít nhất một đoạn trong bài.',
      percentText,
    };
  }
  if (score >= reviewThreshold.value) {
    return {
      level: 'warning',
      label: 'Cần kiểm tra kỹ',
      detail: item.moderation?.reason || 'AI phát hiện dấu hiệu có thể không phù hợp, cần nhân viên xem ngữ cảnh trước khi duyệt.',
      percentText,
    };
  }
  return {
    level: 'low',
    label: 'Mức cảnh báo thấp',
    detail: item.moderation?.reason || 'Chờ nhân viên xem xét.',
    percentText,
  };
}

const visibleItems = computed(() => {
  if (filterMode.value === 'ai-flagged') return items.value.filter(isAiFlagged);
  if (filterMode.value === 'manual') return items.value.filter((item) => !isAiFlagged(item));
  return items.value;
});

function authorName(author) {
  return [author?.firstName, author?.lastName].filter(Boolean).join(' ') || author?.code || 'Độc giả';
}

function plainText(value) {
  return (value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function formatDate(value) {
  return value
    ? new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
    : '—';
}

async function loadItems() {
  loading.value = true;
  error.value = false;
  try {
    const response = await getAdminForumModeration({ page: page.value, limit: 10 });
    items.value = response.data || [];
    total.value = Number(response.meta?.total) || 0;
    totalPages.value = Math.max(1, Number(response.meta?.totalPages) || 1);
    highRiskTotal.value = Number(response.meta?.highRiskTotal) || 0;
    reviewThreshold.value = Number(response.meta?.reviewThreshold) || 0.7;
    emit('updated', { total: total.value, highRiskTotal: highRiskTotal.value });
  } catch (requestError) {
    error.value = true;
    toast.error(requestError.response?.data?.message || 'Không tải được hàng chờ duyệt bài.');
  } finally {
    loading.value = false;
  }
}

async function rejectAllHighRisk() {
  if (!highRiskTotal.value || rejectingHighRisk.value) return;
  const confirmation = await Swal.fire({
    title: `Từ chối ${highRiskTotal.value} bài bị AI cảnh báo?`,
    text: `Chỉ áp dụng cho nội dung có xác suất ngôn từ không phù hợp từ ${thresholdPercent.value}% trở lên. Các bài chưa quét AI (chờ duyệt thủ công) sẽ được giữ nguyên.`,
    icon: 'warning',
    showCancelButton: true,
    confirmButtonText: 'Từ chối các bài AI cảnh báo',
    cancelButtonText: 'Quay lại',
    confirmButtonColor: '#dc2626',
  });
  if (!confirmation.isConfirmed) return;

  rejectingHighRisk.value = true;
  try {
    const result = await rejectAdminForumHighRiskContent();
    if (result.failed) {
      toast.warning(`Đã từ chối ${result.rejected}/${result.matched} bài; ${result.failed} bài chưa xử lý được.`);
    } else {
      toast.success(`Đã từ chối ${result.rejected} bài bị AI cảnh báo.`);
    }
    page.value = 1;
    await loadItems();
  } catch (requestError) {
    toast.error(requestError.response?.data?.message || 'Không thể từ chối hàng loạt bài bị AI cảnh báo.');
  } finally {
    rejectingHighRisk.value = false;
  }
}

async function review(item, decision) {
  let reason = '';
  if (decision === 'reject') {
    const result = await Swal.fire({
      title: 'Từ chối nội dung này?',
      input: 'textarea',
      inputLabel: 'Lý do (sẽ gửi thông báo đến tác giả)',
      inputPlaceholder: 'Nêu ngắn gọn nội dung cần chỉnh sửa…',
      showCancelButton: true,
      confirmButtonText: 'Từ chối bài',
      cancelButtonText: 'Quay lại',
      confirmButtonColor: '#dc2626',
    });
    if (!result.isConfirmed) return;
    reason = result.value || '';
  } else {
    const result = await Swal.fire({
      title: 'Duyệt và công khai nội dung?',
      text: 'Bài đăng sẽ xuất hiện công khai trên diễn đàn.',
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Duyệt bài',
      cancelButtonText: 'Quay lại',
    });
    if (!result.isConfirmed) return;
  }

  busyId.value = item._id;
  try {
    await reviewAdminForumContent(item.targetType, item._id, decision, reason);
    toast.success(decision === 'approve' ? 'Đã duyệt và công khai bài đăng.' : 'Đã từ chối bài đăng.');
    if (items.value.length === 1 && page.value > 1) page.value -= 1;
    await loadItems();
  } catch (requestError) {
    toast.error(requestError.response?.data?.message || 'Không thể cập nhật quyết định kiểm duyệt.');
  } finally {
    busyId.value = '';
  }
}

function changePage(next) {
  page.value = next;
  loadItems();
}

onMounted(loadItems);
defineExpose({ reload: loadItems });
</script>

<template>
  <section class="moderation-panel">
    <!-- Giải thích cơ chế đánh giá tự động của model AI -->
    <div
      class="ai-guide-banner"
      :class="{ 'ai-guide-banner--manual': !aiFeaturesEnabled }"
    >
      <i
        class="bi"
        :class="aiFeaturesEnabled ? 'bi-cpu' : 'bi-person-check'"
        aria-hidden="true"
      />
      <div class="ai-guide-banner__copy">
        <template v-if="aiFeaturesEnabled">
          <strong>Cơ chế sàng lọc tự động bằng AI:</strong>
          Bài viết có xác suất chứa ngôn từ không phù hợp <strong>dưới {{ thresholdPercent }}%</strong> đã được tự động công khai.
          Hàng chờ dưới đây chỉ giữ lại bài <strong>AI cảnh báo (≥ {{ thresholdPercent }}%)</strong> hoặc bài <strong>chưa thể quét AI</strong> cần nhân viên đọc trực tiếp.
          <span class="ai-guide-note">
            Lưu ý: Với bài dài, mô hình phân tích từng đoạn và lấy mức cảnh báo cao nhất; hãy xem kỹ ngữ cảnh trước khi quyết định.
          </span>
        </template>
        <template v-else>
          <strong>Chế độ duyệt thủ công:</strong>
          Tất cả bài đăng mới của độc giả được đưa vào hàng chờ này để nhân viên xem xét trước khi công khai.
        </template>
      </div>
    </div>

    <!-- Thanh tổng quan + Bộ lọc + Nút thao tác -->
    <div class="moderation-toolbar surface-card">
      <div class="queue-metrics">
        <span class="metric-pill metric-pill--total">
          <i
            class="bi bi-hourglass-split"
            aria-hidden="true"
          />
          {{ total }} bài chờ duyệt
        </span>
        <span
          v-if="aiFeaturesEnabled"
          class="metric-pill metric-pill--risk"
        >
          <i
            class="bi bi-exclamation-triangle"
            aria-hidden="true"
          />
          {{ highRiskTotal }} bài AI cảnh báo (≥ {{ thresholdPercent }}%)
        </span>
        <span
          v-if="aiFeaturesEnabled && manualReviewTotal > 0"
          class="metric-pill metric-pill--manual"
        >
          <i
            class="bi bi-eye"
            aria-hidden="true"
          />
          {{ manualReviewTotal }} bài chờ duyệt thủ công
        </span>
      </div>

      <div class="toolbar-actions">
        <div
          v-if="aiFeaturesEnabled"
          class="btn-group btn-group-sm"
          role="group"
          aria-label="Lọc hàng chờ duyệt bài"
        >
          <button
            type="button"
            class="btn"
            :class="filterMode === 'all' ? 'btn-primary' : 'btn-outline-secondary'"
            @click="filterMode = 'all'"
          >
            Tất cả
          </button>
          <button
            type="button"
            class="btn"
            :class="filterMode === 'ai-flagged' ? 'btn-danger' : 'btn-outline-secondary'"
            @click="filterMode = 'ai-flagged'"
          >
            AI cảnh báo
          </button>
          <button
            type="button"
            class="btn"
            :class="filterMode === 'manual' ? 'btn-secondary' : 'btn-outline-secondary'"
            @click="filterMode = 'manual'"
          >
            Chưa quét AI
          </button>
        </div>

        <button
          v-if="aiFeaturesEnabled"
          class="btn btn-outline-danger btn-sm"
          type="button"
          :disabled="loading || rejectingHighRisk || highRiskTotal === 0"
          @click="rejectAllHighRisk"
        >
          <span
            v-if="rejectingHighRisk"
            class="spinner-border spinner-border-sm me-1"
            aria-hidden="true"
          />
          <i
            v-else
            class="bi bi-shield-x me-1"
            aria-hidden="true"
          />
          Từ chối bài AI cảnh báo ({{ highRiskTotal }})
        </button>

        <button
          class="btn btn-outline-primary btn-sm"
          type="button"
          :disabled="loading || rejectingHighRisk"
          @click="loadItems"
        >
          <i
            class="bi bi-arrow-clockwise me-1"
            aria-hidden="true"
          />Làm mới
        </button>
      </div>
    </div>

    <section
      v-if="loading"
      class="state-card"
      aria-live="polite"
    >
      <span
        class="spinner-border spinner-border-sm text-primary me-2"
        aria-hidden="true"
      />Đang tải hàng chờ duyệt bài…
    </section>

    <section
      v-else-if="error"
      class="state-card"
    >
      Không tải được dữ liệu.
      <button
        class="btn btn-sm btn-outline-primary ms-2"
        type="button"
        @click="loadItems"
      >
        Thử lại
      </button>
    </section>

    <section
      v-else-if="!visibleItems.length"
      class="state-card empty-state"
    >
      <i
        class="bi bi-shield-check"
        aria-hidden="true"
      />
      <strong>{{ total === 0 ? 'Hàng chờ đã được xử lý' : 'Không có bài thuộc bộ lọc này ở trang hiện tại' }}</strong>
      <span>{{ total === 0 ? 'Hiện không có bài đăng mới nào cần duyệt.' : 'Hãy chuyển về bộ lọc "Tất cả" để xem các bài còn lại.' }}</span>
    </section>

    <section
      v-else
      class="moderation-list"
      aria-label="Nội dung chờ duyệt"
    >
      <article
        v-for="item in visibleItems"
        :key="`${item.targetType}-${item._id}`"
        class="moderation-card"
        :class="`moderation-card--${getRiskMeta(item).level}`"
      >
        <header class="card-meta">
          <div class="meta-left">
            <span class="type-chip">
              <i
                class="bi"
                :class="item.targetType === 'thread' ? 'bi-chat-square-text' : 'bi-reply'"
                aria-hidden="true"
              />
              {{ item.targetType === 'thread' ? 'Chủ đề mới' : 'Phản hồi' }}
            </span>
            <span
              class="risk-badge"
              :class="`risk-badge--${getRiskMeta(item).level}`"
            >
              {{ getRiskMeta(item).label }}
              <template v-if="getRiskMeta(item).percentText">
                · {{ getRiskMeta(item).percentText }}
              </template>
            </span>
          </div>
          <span class="author-time">{{ authorName(item.author) }} · {{ formatDate(item.createdAt) }}</span>
        </header>

        <h2 v-if="item.targetType === 'thread'">
          {{ item.title }}
        </h2>
        <p
          v-else
          class="parent-thread"
        >
          Trả lời trong: <strong>{{ item.thread?.title || 'Chủ đề đã ẩn' }}</strong>
        </p>

        <p class="content-preview">
          {{ plainText(item.content) }}
        </p>

        <footer class="card-footer">
          <div class="risk-info">
            <span
              v-if="getRiskMeta(item).percentText"
              class="ai-score-note"
              title="Xác suất cao nhất trong các đoạn văn bản mà mô hình AI phát hiện dấu hiệu ngôn từ không phù hợp"
            >
              <i
                class="bi bi-robot me-1"
                aria-hidden="true"
              />
              Độ tin cậy cảnh báo AI: <strong>{{ getRiskMeta(item).percentText }}</strong> (ngưỡng {{ thresholdPercent }}%)
            </span>
            <span>{{ getRiskMeta(item).detail }}</span>
          </div>
          <div class="actions">
            <button
              class="btn btn-sm btn-outline-danger"
              type="button"
              :disabled="busyId === item._id"
              @click="review(item, 'reject')"
            >
              Từ chối
            </button>
            <button
              class="btn btn-sm btn-primary"
              type="button"
              :disabled="busyId === item._id"
              @click="review(item, 'approve')"
            >
              <span
                v-if="busyId === item._id"
                class="spinner-border spinner-border-sm me-1"
                aria-hidden="true"
              />Duyệt và công khai
            </button>
          </div>
        </footer>
      </article>

      <nav
        v-if="totalPages > 1"
        class="pager"
        aria-label="Phân trang hàng chờ duyệt bài"
      >
        <button
          class="btn btn-sm btn-outline-secondary"
          type="button"
          :disabled="page <= 1"
          @click="changePage(page - 1)"
        >
          Trước
        </button>
        <span>Trang {{ page }} / {{ totalPages }}</span>
        <button
          class="btn btn-sm btn-outline-secondary"
          type="button"
          :disabled="page >= totalPages"
          @click="changePage(page + 1)"
        >
          Sau
        </button>
      </nav>
    </section>
  </section>
</template>

<style scoped lang="scss">
.moderation-panel {
  display: grid;
  gap: 0.9rem;
}

.ai-guide-banner {
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  padding: 0.85rem 1rem;
  border: 1px solid #bfdbfe;
  border-radius: 0.75rem;
  background: #eff6ff;
  color: #1e3a8a;
  font-size: 0.84rem;
  line-height: 1.5;
}

.ai-guide-banner--manual {
  border-color: #cbd5e1;
  background: #f8fafc;
  color: #334155;
}

.ai-guide-banner > i {
  margin-top: 0.12rem;
  font-size: 1.15rem;
  flex-shrink: 0;
}

.ai-guide-note {
  display: block;
  margin-top: 0.25rem;
  color: #475569;
  font-size: 0.78rem;
}

.moderation-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.85rem 1rem;
}

.queue-metrics {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.metric-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.3rem 0.65rem;
  border-radius: 999px;
  font-size: 0.8rem;
  font-weight: 600;
}

.metric-pill--total {
  background: #eff6ff;
  color: #1d4ed8;
}

.metric-pill--risk {
  background: #fef2f2;
  color: #b91c1c;
}

.metric-pill--manual {
  background: #f1f5f9;
  color: #475569;
}

.toolbar-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.state-card,
.moderation-card {
  border: 1px solid #e2e8f0;
  border-radius: 0.8rem;
  background: #ffffff;
}

.state-card {
  display: flex;
  min-height: 170px;
  align-items: center;
  justify-content: center;
  padding: 2rem;
  color: #64748b;
}

.empty-state {
  flex-direction: column;
  gap: 0.4rem;
  text-align: center;
}

.empty-state i {
  color: #0d9488;
  font-size: 2rem;
}

.moderation-list {
  display: grid;
  gap: 0.85rem;
}

.moderation-card {
  padding: 1.05rem 1.2rem;
  box-shadow: 0 3px 10px rgb(15 23 42 / 4%);
}

.moderation-card--critical {
  border-left: 4px solid #dc2626;
  background: linear-gradient(100deg, #fff5f5 0%, #ffffff 30%);
}

.moderation-card--warning {
  border-left: 4px solid #d97706;
  background: linear-gradient(100deg, #fffbeb 0%, #ffffff 30%);
}

.moderation-card--manual {
  border-left: 4px solid #64748b;
}

.card-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem;
}

.meta-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.45rem;
}

.author-time {
  color: #64748b;
  font-size: 0.8rem;
}

.type-chip,
.risk-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.24rem 0.58rem;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 600;
}

.type-chip {
  background: #eff6ff;
  color: #1d4ed8;
}

.risk-badge--critical {
  background: #fee2e2;
  color: #b91c1c;
}

.risk-badge--warning {
  background: #fef3c7;
  color: #b45309;
}

.risk-badge--manual {
  background: #f1f5f9;
  color: #475569;
}

.risk-badge--low {
  background: #ecfdf5;
  color: #047857;
}

.moderation-card h2 {
  margin: 0.75rem 0 0.4rem;
  font-size: 1.05rem;
  font-weight: 700;
}

.parent-thread {
  margin: 0.7rem 0 0.35rem;
  color: #64748b;
  font-size: 0.84rem;
}

.content-preview {
  margin: 0.55rem 0 0.95rem;
  color: #334155;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.card-footer {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 0.75rem;
  padding-top: 0.75rem;
  border-top: 1px solid #f1f5f9;
}

.risk-info {
  display: grid;
  gap: 0.2rem;
  color: #64748b;
  font-size: 0.78rem;
}

.ai-score-note {
  color: #334155;
}

.actions {
  display: flex;
  flex-shrink: 0;
  gap: 0.45rem;
}

.pager {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 1rem;
  padding: 0.5rem;
}

@media (max-width: 650px) {
  .card-footer {
    align-items: stretch;
    flex-direction: column;
  }
  .actions {
    justify-content: flex-end;
  }
}
</style>
