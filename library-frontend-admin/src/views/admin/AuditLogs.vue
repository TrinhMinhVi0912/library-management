<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useToast } from 'vue-toastification';
import DataTable from '@/components/admin/DataTable.vue';
import {
  getAdminAiTokenStatus,
  getAdminAuditLogs,
  getAdminUser,
  searchAdminActors,
} from '@/services/admin.service';

const route = useRoute();
const router = useRouter();
const toast = useToast();

const mainTabs = [
  { key: 'crud', label: 'Tác vụ CRUD', icon: 'bi-database-gear', description: 'Quản lý sách, danh mục, phiếu mượn, độc giả và cài đặt' },
  { key: 'payment', label: 'Thanh toán', icon: 'bi-credit-card-2-front', description: 'Tạo khoản phạt, thu tiền trực tiếp, thanh toán PayOS và miễn phạt' },
  { key: 'ai', label: 'Nhật ký AI', icon: 'bi-cpu', description: 'Gợi ý & tìm kiếm ngữ nghĩa, kiểm duyệt diễn đàn và chatbot' },
];

const aiSubTabs = [
  { key: 'ai_search', label: 'Gợi ý & Tìm kiếm ngữ nghĩa', icon: 'bi-search-heart' },
  { key: 'ai_forum', label: 'Diễn đàn (AI)', icon: 'bi-shield-check' },
  { key: 'ai_chatbot', label: 'Chatbot', icon: 'bi-robot' },
];

const rows = ref([]);
const total = ref(0);
const totalPages = ref(1);
const loading = ref(false);
const loadError = ref(false);
const actionInput = ref(String(route.query.action || ''));
const actorQuery = ref('');
const actorMatches = ref([]);
const actorLoading = ref(false);
const selectedActor = ref(null);

const tokenStatus = ref(null);
const tokenStatusLoading = ref(false);
const tokenStatusError = ref(false);

const activeTab = computed(() => {
  const raw = String(route.query.tab || 'crud');
  return mainTabs.some((t) => t.key === raw) ? raw : 'crud';
});

const activeAiTab = computed(() => {
  const raw = String(route.query.aiTab || 'ai_search');
  return aiSubTabs.some((t) => t.key === raw) ? raw : 'ai_search';
});

const effectiveCategory = computed(() => (
  activeTab.value === 'ai' ? activeAiTab.value : activeTab.value
));

const page = computed(() => Math.max(1, Number(route.query.page) || 1));
const actorId = computed(() => String(route.query.actor || ''));
const action = computed(() => String(route.query.action || ''));
const from = computed(() => String(route.query.from || ''));
const to = computed(() => String(route.query.to || ''));
const sortValue = computed(() => String(route.query.sort || '-createdAt'));
const sortBy = computed(() => sortValue.value.replace(/^-/, ''));
const sortOrder = computed(() => sortValue.value.startsWith('-') ? 'desc' : 'asc');

const columns = [
  { key: 'action', label: 'Hành động', sortable: true },
  { key: 'actor', label: 'Người thực hiện' },
  { key: 'targetType', label: 'Đối tượng' },
  { key: 'targetId', label: 'Mã đối tượng' },
  { key: 'detail', label: 'Chi tiết' },
  { key: 'ip', label: 'IP' },
  { key: 'createdAt', label: 'Thời gian', sortable: true },
];

onMounted(() => {
  loadLogs();
  loadSelectedActor();
  if (effectiveCategory.value === 'ai_chatbot') loadAiTokenStatus();
});

watch(
  () => [
    effectiveCategory.value,
    route.query.page,
    route.query.actor,
    route.query.action,
    route.query.from,
    route.query.to,
    route.query.sort,
  ],
  loadLogs
);

watch(effectiveCategory, (next) => {
  if (next === 'ai_chatbot') loadAiTokenStatus();
});

watch(() => route.query.action, (value) => { actionInput.value = String(value || ''); });
watch(() => route.query.actor, loadSelectedActor);

async function loadLogs() {
  loading.value = true;
  loadError.value = false;
  try {
    const result = await getAdminAuditLogs({
      category: effectiveCategory.value,
      actor: actorId.value || undefined,
      action: action.value || undefined,
      from: from.value ? dayStartIso(from.value) : undefined,
      to: to.value ? dayEndIso(to.value) : undefined,
      page: page.value,
      limit: 10,
      sort: sortValue.value,
    });
    rows.value = Array.isArray(result.data) ? result.data : (Array.isArray(result.items) ? result.items : []);
    total.value = Number(result.meta?.total) || 0;
    totalPages.value = Math.max(1, Number(result.meta?.totalPages) || 1);
  } catch {
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

async function loadAiTokenStatus() {
  tokenStatusLoading.value = true;
  tokenStatusError.value = false;
  try {
    tokenStatus.value = await getAdminAiTokenStatus();
  } catch {
    tokenStatusError.value = true;
  } finally {
    tokenStatusLoading.value = false;
  }
}

function dayStartIso(value) { return new Date(`${value}T00:00:00`).toISOString(); }
function dayEndIso(value) { return new Date(`${value}T23:59:59.999`).toISOString(); }

function setQuery(values) {
  const nextQuery = { ...route.query, ...values };
  Object.keys(nextQuery).forEach((key) => { if (nextQuery[key] === '' || nextQuery[key] == null) delete nextQuery[key]; });
  router.replace({ query: nextQuery });
}

function chooseMainTab(tabKey) {
  setQuery({
    tab: tabKey === 'crud' ? undefined : tabKey,
    aiTab: tabKey === 'ai' ? activeAiTab.value : undefined,
    action: undefined,
    page: undefined,
  });
}

function chooseAiSubTab(aiTabKey) {
  setQuery({
    tab: 'ai',
    aiTab: aiTabKey === 'ai_search' ? undefined : aiTabKey,
    action: undefined,
    page: undefined,
  });
}

function applyActionFilter() { setQuery({ action: actionInput.value.trim() || undefined, page: undefined }); }
function updatePage(value) { setQuery({ page: value === 1 ? undefined : String(value) }); }
function updateSort({ key, order }) { setQuery({ sort: order === 'desc' ? `-${key}` : key, page: undefined }); }

function updateDateFilter(key, value) {
  const other = key === 'from' ? to.value : from.value;
  if (value && other && ((key === 'from' && value > other) || (key === 'to' && value < other))) {
    toast.error('Khoảng ngày không hợp lệ.');
    return;
  }
  setQuery({ [key]: value || undefined, page: undefined });
}

function formatDate(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function formatNumber(value) {
  return new Intl.NumberFormat('vi-VN').format(Number(value) || 0);
}

function actorName(actor) {
  return [actor?.firstName, actor?.lastName].filter(Boolean).join(' ') || actor?.code || 'Hệ thống';
}

function tokenBarTone(percent) {
  if (percent <= 20) return 'danger';
  if (percent <= 50) return 'warning';
  return 'success';
}

function actionPlaceholder() {
  if (effectiveCategory.value === 'payment') return 'Ví dụ: fine.payment.paid';
  if (effectiveCategory.value === 'ai_search') return 'Ví dụ: ai.search.semantic';
  if (effectiveCategory.value === 'ai_forum') return 'Ví dụ: ai.forum.moderate';
  if (effectiveCategory.value === 'ai_chatbot') return 'Ví dụ: ai.chatbot.reply';
  return 'Ví dụ: book.create';
}

function quickSummary(row) {
  const detail = row.detail || {};
  if (row.action === 'ai.chatbot.reply') {
    const providerLabel = detail.provider === 'gemini' ? 'Gemini' : (detail.provider === 'openai' ? 'OpenAI' : detail.provider || 'LLM');
    const tokenText = Number.isFinite(Number(detail.totalTokens)) ? `${formatNumber(detail.totalTokens)} tokens` : '';
    return [providerLabel, tokenText, detail.latencyMs ? `${detail.latencyMs}ms` : ''].filter(Boolean).join(' · ');
  }
  if (row.action === 'ai.forum.moderate') {
    const pct = Number.isFinite(Number(detail.score)) ? `${(Number(detail.score) * 100).toFixed(1)}%` : '';
    return [detail.decision === 'pending' ? 'Cảnh báo chờ duyệt' : 'Tự động duyệt', pct].filter(Boolean).join(' · ');
  }
  if (row.action === 'ai.search.semantic') {
    return `"${detail.query || ''}" · ${detail.resultCount ?? 0} kết quả`;
  }
  if (row.action === 'ai.recommendation.personal') {
    return `${detail.resultCount ?? 0} gợi ý (${detail.longTermCount ?? 0} sở thích, ${detail.searchCount ?? 0} tìm kiếm)`;
  }
  if (row.action?.startsWith('fine.')) {
    return detail.amount != null ? `${formatNumber(detail.amount)}đ` : '';
  }
  return '';
}

async function loadSelectedActor() {
  if (!actorId.value) {
    selectedActor.value = null;
    actorQuery.value = '';
    return;
  }
  try {
    selectedActor.value = await getAdminUser(actorId.value);
    actorQuery.value = `${selectedActor.value.code || ''} — ${actorName(selectedActor.value)}`;
  } catch {
    selectedActor.value = null;
    actorQuery.value = `ID: ${actorId.value}`;
  }
}

async function findActors() {
  const value = actorQuery.value.trim();
  if (!value) {
    actorMatches.value = [];
    return;
  }
  actorLoading.value = true;
  try {
    actorMatches.value = await searchAdminActors(value);
  } catch (error) {
    toast.error(error.response?.data?.message || 'Không tìm được người thực hiện.');
  } finally {
    actorLoading.value = false;
  }
}

function chooseActor(user) {
  selectedActor.value = user;
  actorMatches.value = [];
  actorQuery.value = `${user.code || ''} — ${actorName(user)}`;
  setQuery({ actor: user._id, page: undefined });
}

function clearActor() {
  selectedActor.value = null;
  actorQuery.value = '';
  actorMatches.value = [];
  setQuery({ actor: undefined, page: undefined });
}

function prettyDetail(value) {
  if (value == null) return '—';
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}
</script>

<template>
  <section class="audit-page">
    <nav
      class="breadcrumb-line"
      aria-label="Đường dẫn"
    >
      <span>Quản trị</span><i
        class="bi bi-chevron-right"
        aria-hidden="true"
      /><span aria-current="page">Nhật ký hệ thống</span>
    </nav>
    <div class="page-heading audit-heading">
      <div>
        <h1>Nhật ký hệ thống</h1>
        <p class="text-muted-strong mb-0">
          Theo dõi riêng biệt tác vụ CRUD, giao dịch thanh toán và hoạt động của các mô hình AI.
        </p>
      </div>
    </div>

    <!-- 3 Tab chính: CRUD | Thanh toán | Nhật ký AI -->
    <div
      class="audit-main-tabs"
      role="tablist"
      aria-label="Nhóm nhật ký hệ thống"
    >
      <button
        v-for="tab in mainTabs"
        :key="tab.key"
        type="button"
        role="tab"
        class="audit-main-tab"
        :class="{ 'is-active': activeTab === tab.key }"
        :aria-selected="activeTab === tab.key"
        @click="chooseMainTab(tab.key)"
      >
        <i
          class="bi"
          :class="tab.icon"
          aria-hidden="true"
        />
        <span>{{ tab.label }}</span>
      </button>
    </div>

    <!-- 3 Sub-tab trong Nhật ký AI -->
    <div
      v-if="activeTab === 'ai'"
      class="ai-subtabs"
      role="tablist"
      aria-label="Phân nhóm nhật ký AI"
    >
      <button
        v-for="sub in aiSubTabs"
        :key="sub.key"
        type="button"
        role="tab"
        class="ai-subtab"
        :class="{ 'is-active': activeAiTab === sub.key }"
        :aria-selected="activeAiTab === sub.key"
        @click="chooseAiSubTab(sub.key)"
      >
        <i
          class="bi"
          :class="sub.icon"
          aria-hidden="true"
        />
        <span>{{ sub.label }}</span>
      </button>
    </div>

    <!-- Bảng hiển thị số token còn lại của 2 API key (Gemini & OpenAI) trong sub-tab Chatbot -->
    <section
      v-if="effectiveCategory === 'ai_chatbot'"
      class="token-panel surface-card"
      aria-label="Số token còn lại của các API key Chatbot"
    >
      <header class="token-panel__head">
        <div>
          <h2>
            <i
              class="bi bi-key me-2 text-primary"
              aria-hidden="true"
            />
            Hạn mức &amp; Số token còn lại của 2 API Key Chatbot
          </h2>
          <p class="mb-0">
            Theo dõi mức tiêu thụ {{ tokenStatus?.periodLabel || 'tháng hiện tại' }} dựa trên nhật ký Chatbot và hạn mức cấu hình (`GEMINI_TOKEN_QUOTA`, `OPENAI_TOKEN_QUOTA`).
          </p>
        </div>
        <button
          type="button"
          class="btn btn-outline-primary btn-sm"
          :disabled="tokenStatusLoading"
          @click="loadAiTokenStatus"
        >
          <span
            v-if="tokenStatusLoading"
            class="spinner-border spinner-border-sm me-1"
            aria-hidden="true"
          />
          <i
            v-else
            class="bi bi-arrow-clockwise me-1"
            aria-hidden="true"
          />
          Làm mới
        </button>
      </header>

      <div
        v-if="tokenStatusLoading && !tokenStatus"
        class="token-state"
      >
        <span class="spinner-border spinner-border-sm text-primary me-2" />Đang tải trạng thái token API key…
      </div>

      <div
        v-else-if="tokenStatusError"
        class="token-state text-danger"
      >
        Không tải được thông tin token của các API key.
      </div>

      <div
        v-else-if="tokenStatus?.providers?.length"
        class="token-grid"
      >
        <article
          v-for="item in tokenStatus.providers"
          :key="item.provider"
          class="token-card"
          :class="{ 'token-card--unconfigured': !item.configured }"
        >
          <div class="token-card__top">
            <div>
              <h3>{{ item.label }}</h3>
              <small class="model-name">Model: {{ item.model || 'Chưa cấu hình' }}</small>
            </div>
            <div class="token-badges">
              <span
                v-if="item.isPrimary"
                class="role-pill role-pill--primary"
              >Key chính</span>
              <span
                v-else-if="item.isFallback"
                class="role-pill role-pill--fallback"
              >Key dự phòng</span>
              <span
                class="status-pill"
                :class="item.configured ? 'status-pill--ok' : 'status-pill--off'"
              >
                {{ item.configured ? 'Đã cấu hình' : 'Chưa có key' }}
              </span>
            </div>
          </div>

          <div class="token-remaining">
            <span class="token-remaining__label">Token còn lại ({{ tokenStatus.periodLabel }})</span>
            <strong
              class="token-remaining__value"
              :class="`tone-${tokenBarTone(item.remainingPercent)}`"
            >
              {{ formatNumber(item.remainingTokens) }}
              <small>/ {{ formatNumber(item.tokenQuota) }}</small>
            </strong>
          </div>

          <div
            class="token-progress"
            role="progressbar"
            :aria-valuenow="item.remainingPercent"
            aria-valuemin="0"
            aria-valuemax="100"
          >
            <div
              class="token-progress__bar"
              :class="`tone-${tokenBarTone(item.remainingPercent)}`"
              :style="{ width: `${Math.min(100, Math.max(0, item.remainingPercent))}%` }"
            />
          </div>

          <dl class="token-stats">
            <div>
              <dt>Đã dùng trong tháng</dt>
              <dd>{{ formatNumber(item.usedTokensMonth) }} tokens ({{ (100 - item.remainingPercent).toFixed(1) }}%)</dd>
            </div>
            <div>
              <dt>Chi tiết Input / Output</dt>
              <dd>{{ formatNumber(item.inputTokensMonth) }} in · {{ formatNumber(item.outputTokensMonth) }} out</dd>
            </div>
            <div>
              <dt>Số lượt gọi tháng này</dt>
              <dd>{{ formatNumber(item.requestsMonth) }} lượt (tổng: {{ formatNumber(item.totalRequests) }})</dd>
            </div>
            <div v-if="item.rateLimitRemainingTokens !== null">
              <dt>Rate-limit còn lại (tức thời)</dt>
              <dd>
                {{ formatNumber(item.rateLimitRemainingTokens) }}
                <template v-if="item.rateLimitLimitTokens">
                  / {{ formatNumber(item.rateLimitLimitTokens) }}
                </template>
                <template v-if="item.rateLimitResetTokens">
                  (reset {{ item.rateLimitResetTokens }})
                </template>
              </dd>
            </div>
            <div
              v-if="item.lastError"
              class="text-danger"
            >
              <dt>Lỗi gần nhất</dt>
              <dd>{{ item.lastError }}</dd>
            </div>
          </dl>
        </article>
      </div>
    </section>

    <DataTable
      :columns="columns"
      :rows="rows"
      :loading="loading"
      :error="loadError"
      :page="page"
      :total-pages="totalPages"
      :total="total"
      :sort-by="sortBy"
      :sort-order="sortOrder"
      :searchable="false"
      @sort="updateSort"
      @page="updatePage"
      @retry="loadLogs"
    >
      <template #toolbar>
        <div class="audit-filters">
          <label class="filter-field action-filter">
            <span>Hành động</span>
            <div class="search-row">
              <input
                v-model="actionInput"
                class="form-control form-control-sm"
                type="search"
                :placeholder="actionPlaceholder()"
                @keydown.enter.prevent="applyActionFilter"
              >
              <button
                class="btn btn-sm btn-outline-primary"
                type="button"
                @click="applyActionFilter"
              >Lọc</button>
            </div>
          </label>
          <div class="filter-field actor-filter">
            <label for="actor-search">Người thực hiện</label>
            <div class="search-row">
              <input
                id="actor-search"
                v-model="actorQuery"
                class="form-control form-control-sm"
                type="search"
                placeholder="Mã, tên hoặc email"
                @keydown.enter.prevent="findActors"
              >
              <button
                class="btn btn-sm btn-outline-primary"
                type="button"
                :disabled="actorLoading"
                @click="findActors"
              >
                Tìm
              </button>
              <button
                v-if="actorId"
                class="btn btn-sm btn-outline-secondary"
                type="button"
                aria-label="Xóa bộ lọc người thực hiện"
                @click="clearActor"
              >
                <i class="bi bi-x-lg" />
              </button>
            </div>
            <div
              v-if="actorMatches.length"
              class="actor-results"
            >
              <button
                v-for="user in actorMatches"
                :key="user._id"
                type="button"
                @click="chooseActor(user)"
              >
                <strong>{{ user.code }} · {{ actorName(user) }}</strong><small>{{ user.email }}</small>
              </button>
            </div>
          </div>
          <label class="filter-field">
            <span>Từ ngày</span>
            <input
              class="form-control form-control-sm"
              type="date"
              :value="from"
              :max="to || undefined"
              @change="updateDateFilter('from', $event.target.value)"
            >
          </label>
          <label class="filter-field">
            <span>Đến ngày</span>
            <input
              class="form-control form-control-sm"
              type="date"
              :value="to"
              :min="from || undefined"
              @change="updateDateFilter('to', $event.target.value)"
            >
          </label>
        </div>
      </template>

      <template #cell-action="{ row }">
        <div class="action-cell">
          <code class="action-code">{{ row.action }}</code>
          <small
            v-if="quickSummary(row)"
            class="action-summary"
          >{{ quickSummary(row) }}</small>
        </div>
      </template>

      <template #cell-actor="{ row }">
        <div class="actor-cell">
          <strong>{{ actorName(row.actor) }}</strong>
          <small>{{ row.actor?.code || (row.actor ? '—' : 'Hệ thống') }}</small>
        </div>
      </template>

      <template #cell-targetId="{ value }">
        <code v-if="value">{{ value }}</code><span v-else>—</span>
      </template>

      <template #cell-detail="{ value }">
        <details
          v-if="value && Object.keys(value).length"
          class="detail-popover"
        >
          <summary>Xem chi tiết</summary>
          <pre>{{ prettyDetail(value) }}</pre>
        </details>
        <span v-else>—</span>
      </template>

      <template #cell-createdAt="{ value }">
        {{ formatDate(value) }}
      </template>

      <template #empty>
        <div class="empty-state">
          <i
            class="bi bi-journal-text"
            aria-hidden="true"
          />
          <span>Chưa có nhật ký nào trong mục này.</span>
        </div>
      </template>

      <template #error>
        Không tải được nhật ký hệ thống.
        <button
          class="btn btn-sm btn-outline-primary ms-2"
          type="button"
          @click="loadLogs"
        >
          Thử lại
        </button>
      </template>
    </DataTable>
  </section>
</template>

<style scoped lang="scss">
.breadcrumb-line { display: flex; align-items: center; gap: .5rem; margin-bottom: 1rem; color: #6b7280; font-size: .825rem; }
.audit-heading { margin-bottom: 1rem; }
.audit-heading p { margin-top: .35rem; font-size: .9rem; }

.audit-main-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
  margin-bottom: 0.9rem;
  padding-bottom: 0.35rem;
  border-bottom: 1px solid #e2e8f0;
}

.audit-main-tab {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.6rem 1.05rem;
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: 0.5rem 0.5rem 0 0;
  background: transparent;
  color: #64748b;
  font-size: 0.9rem;
  font-weight: 600;
  cursor: pointer;
}

.audit-main-tab:hover {
  background: #f8fafc;
  color: #1d4ed8;
}

.audit-main-tab.is-active {
  border-bottom-color: #2563eb;
  background: #eff6ff;
  color: #1d4ed8;
}

.ai-subtabs {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-bottom: 1rem;
}

.ai-subtab {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.45rem 0.9rem;
  border: 1px solid #cbd5e1;
  border-radius: 999px;
  background: #ffffff;
  color: #475569;
  font-size: 0.82rem;
  font-weight: 600;
  cursor: pointer;
}

.ai-subtab:hover {
  border-color: #93c5fd;
  color: #1d4ed8;
}

.ai-subtab.is-active {
  border-color: #2563eb;
  background: #2563eb;
  color: #ffffff;
}

/* Panel hiển thị số token còn lại của 2 API key Chatbot */
.token-panel {
  margin-bottom: 1rem;
  padding: 1.1rem 1.25rem;
}

.token-panel__head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 0.9rem;
}

.token-panel__head h2 {
  margin: 0;
  font-size: 1rem;
  font-weight: 700;
}

.token-panel__head p {
  margin-top: 0.2rem;
  color: #64748b;
  font-size: 0.8rem;
}

.token-state {
  padding: 1.25rem;
  text-align: center;
  color: #64748b;
  font-size: 0.85rem;
}

.token-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.9rem;
}

.token-card {
  display: grid;
  gap: 0.65rem;
  padding: 1rem;
  border: 1px solid #dbeafe;
  border-radius: 0.75rem;
  background: linear-gradient(180deg, #f8fbff 0%, #ffffff 45%);
}

.token-card--unconfigured {
  border-color: #e2e8f0;
  background: #f8fafc;
  opacity: 0.88;
}

.token-card__top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.5rem;
}

.token-card__top h3 {
  margin: 0;
  font-size: 0.96rem;
  font-weight: 700;
}

.model-name {
  color: #64748b;
  font-size: 0.76rem;
}

.token-badges {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 0.35rem;
}

.role-pill,
.status-pill {
  padding: 0.16rem 0.5rem;
  border-radius: 999px;
  font-size: 0.7rem;
  font-weight: 700;
  white-space: nowrap;
}

.role-pill--primary { background: #dbeafe; color: #1d4ed8; }
.role-pill--fallback { background: #f3e8ff; color: #7e22ce; }
.status-pill--ok { background: #dcfce7; color: #15803d; }
.status-pill--off { background: #f1f5f9; color: #64748b; }

.token-remaining {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
}

.token-remaining__label {
  color: #475569;
  font-size: 0.8rem;
  font-weight: 600;
}

.token-remaining__value {
  font-size: 1.35rem;
  font-weight: 800;
}

.token-remaining__value small {
  color: #64748b;
  font-size: 0.78rem;
  font-weight: 500;
}

.token-remaining__value.tone-success { color: #0f766e; }
.token-remaining__value.tone-warning { color: #b45309; }
.token-remaining__value.tone-danger { color: #dc2626; }

.token-progress {
  height: 8px;
  overflow: hidden;
  border-radius: 999px;
  background: #e2e8f0;
}

.token-progress__bar {
  height: 100%;
  border-radius: 999px;
  transition: width 0.25s ease;
}

.token-progress__bar.tone-success { background: linear-gradient(90deg, #0d9488, #16a34a); }
.token-progress__bar.tone-warning { background: linear-gradient(90deg, #d97706, #f59e0b); }
.token-progress__bar.tone-danger { background: linear-gradient(90deg, #dc2626, #ef4444); }

.token-stats {
  display: grid;
  gap: 0.3rem;
  margin: 0;
  padding-top: 0.4rem;
  border-top: 1px solid #f1f5f9;
  font-size: 0.78rem;
}

.token-stats > div {
  display: flex;
  justify-content: space-between;
  gap: 0.6rem;
}

.token-stats dt {
  color: #64748b;
  font-weight: 400;
}

.token-stats dd {
  margin: 0;
  font-weight: 600;
  text-align: right;
}

.audit-filters { display: flex; flex-wrap: wrap; align-items: flex-end; gap: .75rem; width: 100%; }
.filter-field { position: relative; display: grid; min-width: 150px; gap: .25rem; color: #6b7280; font-size: .75rem; }
.action-filter,.actor-filter { flex: 1 1 220px; }
.search-row { display: flex; gap: .35rem; }
.search-row input { min-width: 0; }
.actor-results { position: absolute; z-index: 5; top: 100%; right: 0; left: 0; display: grid; max-height: 200px; overflow-y: auto; border: 1px solid #e5e7eb; border-radius: .4rem; background: #fff; box-shadow: 0 8px 20px rgb(17 24 39 / 12%); }
.actor-results button { display: grid; gap: .2rem; padding: .55rem .7rem; border: 0; border-bottom: 1px solid #e5e7eb; background: #fff; text-align: left; }
.actor-results small { color: #6b7280; }
.action-cell { display: grid; gap: .2rem; }
.action-code { font-size: .78rem; color: #1d4ed8; }
.action-summary { color: #475569; font-size: .74rem; }
.actor-cell { display: grid; gap: .2rem; }
.actor-cell small { color: #6b7280; font-size: .75rem; }
.detail-popover { min-width: 95px; }
.detail-popover summary { color: #2563eb; cursor: pointer; font-size: .8rem; }
.detail-popover pre { position: absolute; z-index: 3; width: min(360px, 60vw); max-height: 280px; overflow: auto; padding: .75rem; border: 1px solid #e5e7eb; border-radius: .5rem; background: #fff; box-shadow: 0 8px 24px rgb(17 24 39 / 14%); color: #374151; font-size: .72rem; white-space: pre-wrap; }
.empty-state { display: flex; align-items: center; justify-content: center; gap: .6rem; padding: 1rem; }

@media (max-width: 991.98px) {
  .token-grid { grid-template-columns: 1fr; }
}

@media (max-width: 575.98px) {
  .audit-filters { display: grid; grid-template-columns: 1fr; }
  .filter-field,.search-row { width: 100%; }
  .detail-popover pre { width: min(300px, 70vw); }
}
</style>
