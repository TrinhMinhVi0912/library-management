<script setup>
import { computed, onMounted, ref } from 'vue';
import { useToast } from 'vue-toastification';
import Swal from 'sweetalert2';
import dayjs from 'dayjs';
import 'dayjs/locale/vi';
import {
  approveLoan,
  getAdminLoan,
  getAdminLoans,
  getCounters,
  getDashboardSummary,
  rejectLoan,
} from '@/services/admin.service';
import { useNotificationStore } from '@/stores/notification.store';

dayjs.locale('vi');

const emit = defineEmits(['completed']);

const toast = useToast();
const notifications = useNotificationStore();

const search = ref('');
const rows = ref([]);
const total = ref(0);
const loading = ref(false);
const loadError = ref(false);
const selectedIds = ref(new Set());
const actingId = ref('');
const bulkLoading = ref(false);

// Chế độ xem chi tiết ngay trong panel (không mở modal chồng lên drawer)
const detail = ref(null);
const selectedLoan = ref(null);
const detailLoading = ref(false);
const detailError = ref(false);
const activeLoanCount = ref(0);

let searchTimer = null;

const allVisibleSelected = computed(
  () => rows.value.length > 0 && rows.value.every((loan) => selectedIds.value.has(loan._id))
);

onMounted(loadRequests);

function handleSearchInput() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadRequests, 260);
}

async function loadRequests() {
  loading.value = true;
  loadError.value = false;
  try {
    const result = await getAdminLoans({
      status: 'pending',
      q: search.value.trim() || undefined,
      page: 1,
      limit: 30,
      sort: '-createdAt',
    });
    rows.value = Array.isArray(result.items)
      ? result.items
      : (Array.isArray(result.data) ? result.data : []);
    total.value = Number(result.meta?.total) || rows.value.length;
    selectedIds.value = new Set(
      [...selectedIds.value].filter((id) => rows.value.some((loan) => loan._id === id))
    );
  } catch {
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

function toggleSelected(id, checked) {
  const next = new Set(selectedIds.value);
  if (checked) next.add(id);
  else next.delete(id);
  selectedIds.value = next;
}

function toggleVisible(checked) {
  selectedIds.value = checked ? new Set(rows.value.map((loan) => loan._id)) : new Set();
}

async function openDetail(loan) {
  selectedLoan.value = loan;
  detail.value = null;
  detailError.value = false;
  detailLoading.value = true;
  activeLoanCount.value = 0;
  try {
    const loanDetail = await getAdminLoan(loan._id);
    detail.value = loanDetail;
    const readerId = loanDetail?.reader?._id;
    if (readerId) {
      const [borrowing, overdue] = await Promise.all([
        getAdminLoans({ reader: readerId, status: 'borrowing', page: 1, limit: 1 }),
        getAdminLoans({ reader: readerId, status: 'overdue', page: 1, limit: 1 }),
      ]);
      activeLoanCount.value = Number(borrowing.meta?.total || 0) + Number(overdue.meta?.total || 0);
    }
  } catch {
    detailError.value = true;
  } finally {
    detailLoading.value = false;
  }
}

function closeDetail() {
  detail.value = null;
  selectedLoan.value = null;
  detailError.value = false;
}

async function handleApprove(loan) {
  const target = loan || detail.value;
  if (!target?._id || actingId.value) return;
  actingId.value = target._id;
  try {
    await approveLoan(target._id);
    toast.success(`Đã duyệt phiếu ${target.code}.`);
    closeDetail();
    await refreshAfterMutation();
    emit('completed', { action: 'approve', loanId: target._id });
  } catch (error) {
    const message = error.response?.data?.message || 'Không thể duyệt phiếu mượn. Vui lòng thử lại.';
    toast.error(`Phiếu ${target.code}: ${message}`);
    await loadRequests();
  } finally {
    actingId.value = '';
  }
}

async function handleReject(loan) {
  const target = loan || detail.value;
  if (!target?._id || actingId.value) return;
  const result = await Swal.fire({
    title: `Từ chối phiếu ${target.code}?`,
    text: 'Vui lòng nhập lý do để thông báo cho độc giả.',
    input: 'textarea',
    inputLabel: 'Lý do từ chối',
    inputPlaceholder: 'Nhập lý do (bắt buộc)',
    inputAttributes: { maxlength: 500, 'aria-label': 'Lý do từ chối' },
    showCancelButton: true,
    confirmButtonText: 'Từ chối phiếu',
    cancelButtonText: 'Quay lại',
    confirmButtonColor: '#dc2626',
    inputValidator: (value) => (value?.trim() ? undefined : 'Vui lòng nhập lý do từ chối.'),
  });
  if (!result.isConfirmed) return;

  actingId.value = target._id;
  try {
    await rejectLoan(target._id, result.value.trim());
    toast.success(`Đã từ chối phiếu ${target.code}.`);
    closeDetail();
    await refreshAfterMutation();
    emit('completed', { action: 'reject', loanId: target._id });
  } catch (error) {
    toast.error(error.response?.data?.message || 'Không thể từ chối phiếu mượn. Vui lòng thử lại.');
    await loadRequests();
  } finally {
    actingId.value = '';
  }
}

async function handleBulkApprove() {
  const ids = [...selectedIds.value];
  if (!ids.length || bulkLoading.value) return;
  const confirmation = await Swal.fire({
    title: `Duyệt ${ids.length} yêu cầu?`,
    text: 'Mỗi phiếu được kiểm tra tồn kho riêng. Phiếu lỗi sẽ được giữ lại để xử lý.',
    icon: 'question',
    showCancelButton: true,
    confirmButtonText: 'Duyệt các phiếu',
    cancelButtonText: 'Hủy',
    confirmButtonColor: '#d97706',
  });
  if (!confirmation.isConfirmed) return;

  bulkLoading.value = true;
  const failures = [];
  let succeeded = 0;
  for (const id of ids) {
    const loan = rows.value.find((item) => item._id === id);
    try {
      await approveLoan(id);
      succeeded += 1;
    } catch (error) {
      const code = loan?.code || id;
      const message = error.response?.data?.message || 'Không thể duyệt phiếu.';
      failures.push(`${code}: ${message}`);
    }
  }
  selectedIds.value = new Set();
  if (succeeded) toast.success(`Đã duyệt ${succeeded} phiếu.`);
  if (failures.length) {
    toast.error(`Không duyệt được ${failures.length} phiếu: ${failures.slice(0, 2).join(' · ')}`);
  }
  await refreshAfterMutation();
  if (succeeded) emit('completed', { action: 'bulk-approve', count: succeeded });
  bulkLoading.value = false;
}

async function refreshAfterMutation() {
  const [listResult, counterResult, summaryResult] = await Promise.allSettled([
    loadRequests(),
    getCounters(),
    getDashboardSummary(),
  ]);
  if (counterResult.status === 'fulfilled') notifications.setCounters(counterResult.value);
  else if (summaryResult.status === 'fulfilled') {
    notifications.setCounters({
      pendingLoans: summaryResult.value.pendingLoans,
      pendingRenewals: summaryResult.value.pendingRenewals,
    });
  }
  if (listResult.status === 'rejected') loadError.value = true;
}

function formatName(reader) {
  return [reader?.firstName, reader?.lastName].filter(Boolean).join(' ') || 'Độc giả';
}

function formatDate(value) {
  return value ? dayjs(value).format('DD/MM/YYYY HH:mm') : '—';
}

function formatMoney(value) {
  return `${new Intl.NumberFormat('vi-VN').format(Number(value) || 0)}đ`;
}

defineExpose({ reload: loadRequests });
</script>

<template>
  <div class="requests-drawer-panel">
    <!-- Chế độ chi tiết yêu cầu -->
    <template v-if="detail || detailLoading || detailError">
      <button
        type="button"
        class="btn btn-outline-secondary btn-sm back-btn"
        @click="closeDetail"
      >
        <i
          class="bi bi-arrow-left me-1"
          aria-hidden="true"
        />
        Quay lại danh sách ({{ total }})
      </button>

      <div
        v-if="detailLoading"
        class="drawer-state"
        role="status"
      >
        <span
          class="spinner-border spinner-border-sm text-warning"
          aria-hidden="true"
        />
        <span>Đang tải thông tin phiếu và độc giả...</span>
      </div>

      <div
        v-else-if="detailError"
        class="drawer-state drawer-state--error"
        role="alert"
      >
        <p class="mb-2">
          Không tải được chi tiết phiếu.
        </p>
        <button
          class="btn btn-outline-primary btn-sm"
          type="button"
          @click="selectedLoan && openDetail(selectedLoan)"
        >
          Thử lại
        </button>
      </div>

      <div
        v-else-if="detail"
        class="detail-card"
      >
        <div class="detail-card__head">
          <div>
            <span class="eyebrow">Yêu cầu chờ duyệt</span>
            <h3>{{ detail.code }}</h3>
          </div>
          <span class="time-pill">{{ formatDate(detail.createdAt) }}</span>
        </div>

        <section class="detail-block">
          <h4>Thông tin độc giả</h4>
          <dl class="detail-dl">
            <div><dt>Họ tên</dt><dd>{{ formatName(detail.reader) }}</dd></div>
            <div><dt>Mã độc giả</dt><dd>{{ detail.reader?.code || '—' }}</dd></div>
            <div><dt>Email</dt><dd>{{ detail.reader?.email || '—' }}</dd></div>
            <div><dt>Đang mượn</dt><dd>{{ activeLoanCount }} phiếu</dd></div>
            <div>
              <dt>Nợ phạt</dt>
              <dd :class="{ 'text-danger fw-semibold': Number(detail.reader?.unpaidFineTotal) > 0 }">
                {{ formatMoney(detail.reader?.unpaidFineTotal) }}
              </dd>
            </div>
          </dl>
        </section>

        <section class="detail-block">
          <h4>Sách yêu cầu ({{ detail.items?.length || 0 }})</h4>
          <ul class="book-list">
            <li
              v-for="item in detail.items || []"
              :key="item._id"
            >
              <div>
                <strong>{{ item.titleSnapshot || item.book?.title || 'Sách' }}</strong>
                <small>{{ item.book?.code || '' }}</small>
              </div>
              <span
                class="availability"
                :class="{ 'availability--empty': item.book && item.book.availableCopies < 1 }"
              >
                {{ item.book ? `${item.book.availableCopies} khả dụng` : 'Chưa rõ tồn' }}
              </span>
            </li>
          </ul>
          <p
            v-if="detail.items?.some((item) => item.book && item.book.availableCopies < 1)"
            class="stock-note"
            role="note"
          >
            Một số sách đang hết bản khả dụng. Hệ thống sẽ kiểm tra tồn kho nguyên tử khi duyệt (bao gồm bản giữ theo đặt trước nếu có).
          </p>
        </section>

        <section
          v-if="detail.requestNote"
          class="detail-block"
        >
          <h4>Ghi chú của độc giả</h4>
          <p class="mb-0 note-text">
            {{ detail.requestNote }}
          </p>
        </section>

        <div class="detail-actions">
          <button
            class="btn btn-outline-danger btn-sm"
            type="button"
            :disabled="Boolean(actingId)"
            @click="handleReject()"
          >
            <i
              class="bi bi-x-circle me-1"
              aria-hidden="true"
            />
            Từ chối
          </button>
          <button
            class="btn btn-warning btn-sm text-white fw-semibold"
            type="button"
            :disabled="Boolean(actingId)"
            @click="handleApprove()"
          >
            <span
              v-if="actingId === detail._id"
              class="spinner-border spinner-border-sm me-1"
              aria-hidden="true"
            />
            <i
              v-else
              class="bi bi-check2-circle me-1"
              aria-hidden="true"
            />
            Duyệt yêu cầu
          </button>
        </div>
      </div>
    </template>

    <!-- Danh sách yêu cầu chờ duyệt -->
    <template v-else>
      <div class="panel-toolbar">
        <div class="input-group input-group-sm">
          <span class="input-group-text bg-white">
            <i
              class="bi bi-search text-muted"
              aria-hidden="true"
            />
          </span>
          <input
            v-model="search"
            type="search"
            class="form-control"
            placeholder="Tìm mã phiếu, tên/mã độc giả..."
            aria-label="Tìm yêu cầu mượn chờ duyệt"
            @input="handleSearchInput"
          >
        </div>
        <button
          type="button"
          class="btn btn-outline-secondary btn-sm flex-shrink-0"
          :disabled="loading"
          title="Làm mới danh sách"
          @click="loadRequests"
        >
          <i
            class="bi bi-arrow-clockwise"
            aria-hidden="true"
          />
        </button>
      </div>

      <div class="bulk-bar">
        <label class="select-all-label">
          <input
            type="checkbox"
            :checked="allVisibleSelected"
            :disabled="loading || !rows.length"
            @change="toggleVisible($event.target.checked)"
          >
          <span>Chọn tất cả ({{ total }})</span>
        </label>
        <button
          type="button"
          class="btn btn-warning btn-sm text-white fw-semibold"
          :disabled="!selectedIds.size || bulkLoading"
          @click="handleBulkApprove"
        >
          <span
            v-if="bulkLoading"
            class="spinner-border spinner-border-sm me-1"
            aria-hidden="true"
          />
          Duyệt đã chọn ({{ selectedIds.size }})
        </button>
      </div>

      <div
        v-if="loading"
        class="drawer-state"
        role="status"
      >
        <span
          class="spinner-border spinner-border-sm text-warning"
          aria-hidden="true"
        />
        <span>Đang tải yêu cầu chờ duyệt...</span>
      </div>

      <div
        v-else-if="loadError"
        class="drawer-state drawer-state--error"
        role="alert"
      >
        <p class="mb-2">
          Không tải được danh sách yêu cầu.
        </p>
        <button
          type="button"
          class="btn btn-outline-primary btn-sm"
          @click="loadRequests"
        >
          Thử lại
        </button>
      </div>

      <div
        v-else-if="!rows.length"
        class="drawer-state"
      >
        <i
          class="bi bi-inbox fs-3 text-muted"
          aria-hidden="true"
        />
        <span>Không có yêu cầu mượn nào đang chờ duyệt.</span>
      </div>

      <div
        v-else
        class="request-list"
      >
        <article
          v-for="loan in rows"
          :key="loan._id"
          class="request-card"
        >
          <div class="request-card__top">
            <label class="request-card__check">
              <input
                type="checkbox"
                :aria-label="`Chọn phiếu ${loan.code}`"
                :checked="selectedIds.has(loan._id)"
                @change="toggleSelected(loan._id, $event.target.checked)"
              >
              <button
                type="button"
                class="code-btn"
                @click="openDetail(loan)"
              >
                {{ loan.code }}
              </button>
            </label>
            <span class="time-pill">{{ formatDate(loan.createdAt) }}</span>
          </div>

          <div class="request-card__reader">
            <strong>{{ formatName(loan.reader) }}</strong>
            <small>{{ loan.reader?.code || loan.reader?.email || '' }}</small>
          </div>

          <div class="request-card__books">
            <span class="book-count-pill">
              <i
                class="bi bi-book me-1"
                aria-hidden="true"
              />{{ loan.items?.length || 0 }} quyển
            </span>
            <span class="book-preview">
              {{ (loan.items || []).slice(0, 2).map((i) => i.titleSnapshot).join(', ') }}
              <template v-if="(loan.items || []).length > 2">
                +{{ loan.items.length - 2 }}
              </template>
            </span>
          </div>

          <div class="request-card__actions">
            <button
              type="button"
              class="btn btn-outline-secondary btn-sm"
              :disabled="Boolean(actingId)"
              @click="openDetail(loan)"
            >
              Chi tiết
            </button>
            <button
              type="button"
              class="btn btn-outline-danger btn-sm"
              :disabled="Boolean(actingId)"
              @click="handleReject(loan)"
            >
              Từ chối
            </button>
            <button
              type="button"
              class="btn btn-warning btn-sm text-white fw-semibold ms-auto"
              :disabled="Boolean(actingId)"
              @click="handleApprove(loan)"
            >
              <span
                v-if="actingId === loan._id"
                class="spinner-border spinner-border-sm me-1"
                aria-hidden="true"
              />
              Duyệt
            </button>
          </div>
        </article>
      </div>
    </template>
  </div>
</template>

<style scoped lang="scss">
.requests-drawer-panel {
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
}

.panel-toolbar {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.bulk-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.55rem 0.75rem;
  border: 1px solid #fde68a;
  border-radius: 0.6rem;
  background: #fffbeb;
}

.select-all-label {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  margin: 0;
  color: #92400e;
  font-size: 0.82rem;
  font-weight: 600;
  cursor: pointer;
}

.back-btn {
  align-self: flex-start;
}

.drawer-state {
  display: grid;
  min-height: 180px;
  place-content: center;
  justify-items: center;
  gap: 0.55rem;
  padding: 1.25rem;
  border: 1px dashed #cbd5e1;
  border-radius: 0.75rem;
  background: #ffffff;
  color: #64748b;
  font-size: 0.86rem;
  text-align: center;
}

.drawer-state--error {
  border-color: #fecaca;
  background: #fef2f2;
  color: #b91c1c;
}

.request-list {
  display: grid;
  gap: 0.75rem;
}

.request-card {
  display: grid;
  gap: 0.55rem;
  padding: 0.85rem 0.95rem;
  border: 1px solid #e2e8f0;
  border-radius: 0.75rem;
  background: #ffffff;
  box-shadow: 0 2px 8px rgb(15 23 42 / 4%);
}

.request-card__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.request-card__check {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  margin: 0;
}

.code-btn {
  padding: 0;
  border: 0;
  background: transparent;
  color: #b45309;
  font-size: 0.92rem;
  font-weight: 700;
  cursor: pointer;
}

.code-btn:hover {
  text-decoration: underline;
}

.time-pill {
  color: #64748b;
  font-size: 0.75rem;
  white-space: nowrap;
}

.request-card__reader {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.4rem;
  font-size: 0.85rem;
}

.request-card__reader small {
  color: #64748b;
}

.request-card__books {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
}

.book-count-pill {
  flex: 0 0 auto;
  padding: 0.18rem 0.5rem;
  border-radius: 999px;
  background: #fff7ed;
  color: #c2410c;
  font-size: 0.75rem;
  font-weight: 600;
}

.book-preview {
  overflow: hidden;
  color: #475569;
  font-size: 0.78rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.request-card__actions {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding-top: 0.35rem;
  border-top: 1px solid #f1f5f9;
}

.detail-card {
  display: grid;
  gap: 0.9rem;
  padding: 1rem;
  border: 1px solid #e2e8f0;
  border-radius: 0.75rem;
  background: #ffffff;
}

.detail-card__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.5rem;
  padding-bottom: 0.7rem;
  border-bottom: 1px solid #e2e8f0;
}

.detail-card__head h3 {
  margin: 0.15rem 0 0;
  font-size: 1.05rem;
}

.eyebrow {
  display: block;
  color: #b45309;
  font-size: 0.72rem;
  font-weight: 700;
  text-transform: uppercase;
}

.detail-block {
  padding-bottom: 0.75rem;
  border-bottom: 1px solid #f1f5f9;
}

.detail-block h4 {
  margin: 0 0 0.55rem;
  color: #0f172a;
  font-size: 0.86rem;
  font-weight: 700;
}

.detail-dl {
  display: grid;
  gap: 0.45rem;
  margin: 0;
  font-size: 0.83rem;
}

.detail-dl > div {
  display: flex;
  justify-content: space-between;
  gap: 0.75rem;
}

.detail-dl dt {
  color: #64748b;
  font-weight: 400;
}

.detail-dl dd {
  margin: 0;
  text-align: right;
  overflow-wrap: anywhere;
}

.book-list {
  display: grid;
  gap: 0.55rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.book-list li {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.65rem;
  padding: 0.55rem 0.65rem;
  border-radius: 0.5rem;
  background: #f8fafc;
  font-size: 0.82rem;
}

.book-list small {
  display: block;
  color: #64748b;
}

.availability {
  flex: 0 0 auto;
  color: #15803d;
  font-size: 0.75rem;
  font-weight: 600;
}

.availability--empty {
  color: #dc2626;
}

.stock-note {
  margin: 0.6rem 0 0;
  padding: 0.6rem 0.7rem;
  border-radius: 0.45rem;
  background: #fef2f2;
  color: #991b1b;
  font-size: 0.78rem;
}

.note-text {
  color: #334155;
  font-size: 0.83rem;
}

.detail-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.6rem;
}
</style>
