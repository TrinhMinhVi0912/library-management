<script setup>
import { onMounted, ref } from 'vue';
import { useToast } from 'vue-toastification';
import Swal from 'sweetalert2';
import { getAdminLoans, getCounters, handoverLoan } from '@/services/admin.service';
import { useNotificationStore } from '@/stores/notification.store';

const emit = defineEmits(['completed']);

const toast = useToast();
const notifications = useNotificationStore();
const searchInput = ref('');
const rows = ref([]);
const total = ref(0);
const loading = ref(false);
const loadError = ref(false);
const handoverLoadingId = ref('');

onMounted(loadApprovedLoans);

async function loadApprovedLoans() {
  loading.value = true;
  loadError.value = false;
  try {
    const result = await getAdminLoans({
      status: 'approved',
      q: searchInput.value.trim() || undefined,
      page: 1,
      limit: 20,
      sort: 'pickupDeadline',
    });
    rows.value = Array.isArray(result.data) ? result.data : (Array.isArray(result.items) ? result.items : []);
    total.value = Number(result.meta?.total) || rows.value.length;
  } catch {
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

function readerName(reader) {
  return [reader?.firstName, reader?.lastName].filter(Boolean).join(' ') || 'Độc giả';
}

function formatDate(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Asia/Ho_Chi_Minh',
  }).format(new Date(value));
}

function deadlineState(value) {
  if (!value) return { label: 'Chưa có hạn nhận', className: 'badge-neutral' };
  const remainingMs = new Date(value).getTime() - Date.now();
  if (remainingMs <= 0) return { label: 'Đã quá hạn nhận', className: 'badge-danger' };
  if (remainingMs <= 3 * 24 * 60 * 60 * 1000) {
    const days = Math.max(1, Math.ceil(remainingMs / (24 * 60 * 60 * 1000)));
    return { label: `Còn ${days} ngày`, className: 'badge-warning' };
  }
  return { label: 'Còn thời hạn', className: 'badge-success' };
}

async function confirmHandover(loan) {
  if (handoverLoadingId.value) return;
  const deadline = deadlineState(loan.pickupDeadline);
  const confirmation = await Swal.fire({
    title: `Xác nhận đã giao phiếu ${loan.code}?`,
    text: `Độc giả: ${readerName(loan.reader)} · ${loan.items?.length || 0} quyển sách.`,
    icon: 'question',
    showCancelButton: true,
    confirmButtonText: 'Đã giao sách',
    cancelButtonText: 'Quay lại',
    confirmButtonColor: '#2563eb',
    footer: deadline.label === 'Đã quá hạn nhận' ? 'Phiếu đã quá hạn nhận; xác nhận chỉ khi sách đã được giao thực tế.' : undefined,
  });
  if (!confirmation.isConfirmed) return;

  handoverLoadingId.value = loan._id;
  try {
    await handoverLoan(loan._id);
    toast.success(`Đã xác nhận giao phiếu ${loan.code}.`);
    await Promise.all([loadApprovedLoans(), refreshCounters()]);
    emit('completed');
  } catch (error) {
    toast.error(error.response?.data?.message || `Không thể xác nhận giao phiếu ${loan.code}.`);
    await loadApprovedLoans();
  } finally {
    handoverLoadingId.value = '';
  }
}

async function refreshCounters() {
  try {
    notifications.setCounters(await getCounters());
  } catch {
    // Không chặn giao diện nếu không làm mới được bộ đếm
  }
}
</script>

<template>
  <div class="drawer-workflow">
    <form
      class="drawer-search"
      @submit.prevent="loadApprovedLoans"
    >
      <div class="input-group input-group-sm">
        <span class="input-group-text"><i
          class="bi bi-search"
          aria-hidden="true"
        /></span>
        <input
          v-model="searchInput"
          type="search"
          class="form-control"
          placeholder="Tìm mã phiếu hoặc độc giả chờ nhận..."
          autocomplete="off"
        >
        <button
          class="btn btn-primary"
          type="submit"
          :disabled="loading"
        >
          Tìm
        </button>
      </div>
      <div class="drawer-meta-bar">
        <span><strong>{{ total }}</strong> phiếu đã duyệt đang chờ giao</span>
        <button
          type="button"
          class="btn btn-link btn-sm p-0"
          :disabled="loading"
          @click="loadApprovedLoans"
        >
          <i
            class="bi bi-arrow-clockwise me-1"
            aria-hidden="true"
          />Tải lại
        </button>
      </div>
    </form>

    <div
      v-if="loading"
      class="drawer-state"
      role="status"
    >
      <span
        class="spinner-border spinner-border-sm text-primary"
        aria-hidden="true"
      />
      <span>Đang tải danh sách phiếu chờ giao...</span>
    </div>

    <div
      v-else-if="loadError"
      class="drawer-state text-danger"
      role="alert"
    >
      <span>Không tải được danh sách phiếu chờ giao.</span>
      <button
        type="button"
        class="btn btn-outline-primary btn-sm"
        @click="loadApprovedLoans"
      >
        Thử lại
      </button>
    </div>

    <div
      v-else-if="!rows.length"
      class="drawer-state text-muted"
    >
      <i
        class="bi bi-box-seam fs-3"
        aria-hidden="true"
      />
      <span>Không có phiếu nào đang chờ giao sách.</span>
    </div>

    <div
      v-else
      class="handover-list"
    >
      <article
        v-for="loan in rows"
        :key="loan._id"
        class="handover-card"
      >
        <div class="handover-card-top">
          <div>
            <strong class="loan-code">{{ loan.code }}</strong>
            <div class="reader-info">
              {{ readerName(loan.reader) }}
              <span v-if="loan.reader?.code">· {{ loan.reader.code }}</span>
            </div>
          </div>
          <span
            class="deadline-pill"
            :class="deadlineState(loan.pickupDeadline).className"
          >
            {{ deadlineState(loan.pickupDeadline).label }}
          </span>
        </div>

        <ul
          v-if="loan.items?.length"
          class="handover-books"
        >
          <li
            v-for="item in loan.items"
            :key="item._id || item.book"
          >
            <i
              class="bi bi-book me-1 text-primary"
              aria-hidden="true"
            />{{ item.titleSnapshot || item.book?.title || 'Sách' }}
          </li>
        </ul>

        <div class="handover-card-footer">
          <small class="text-muted">Hạn nhận: {{ formatDate(loan.pickupDeadline) }}</small>
          <button
            class="btn btn-primary btn-sm"
            type="button"
            :disabled="Boolean(handoverLoadingId)"
            @click="confirmHandover(loan)"
          >
            <span
              v-if="handoverLoadingId === loan._id"
              class="spinner-border spinner-border-sm me-1"
              aria-hidden="true"
            />
            <i
              v-else
              class="bi bi-check2-circle me-1"
              aria-hidden="true"
            />
            Xác nhận đã giao
          </button>
        </div>
      </article>
    </div>
  </div>
</template>

<style scoped lang="scss">
.drawer-workflow {
  display: grid;
  gap: 1rem;
}

.drawer-search {
  display: grid;
  gap: 0.5rem;
}

.drawer-meta-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: #64748b;
  font-size: 0.8rem;
}

.drawer-state {
  display: flex;
  min-height: 180px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.6rem;
  text-align: center;
  font-size: 0.88rem;
}

.handover-list {
  display: grid;
  gap: 0.75rem;
}

.handover-card {
  display: grid;
  gap: 0.65rem;
  padding: 0.9rem;
  border: 1px solid #dbeafe;
  border-left: 4px solid #2563eb;
  border-radius: 0.65rem;
  background: #ffffff;
  box-shadow: 0 2px 8px rgb(15 23 42 / 4%);
}

.handover-card-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.5rem;
}

.loan-code {
  color: #0f172a;
  font-size: 0.95rem;
}

.reader-info {
  color: #475569;
  font-size: 0.8rem;
}

.deadline-pill {
  padding: 0.18rem 0.5rem;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 600;
  white-space: nowrap;
}

.badge-danger { background: #fee2e2; color: #b91c1c; }
.badge-warning { background: #fef3c7; color: #b45309; }
.badge-success { background: #dcfce7; color: #15803d; }
.badge-neutral { background: #f1f5f9; color: #475569; }

.handover-books {
  margin: 0;
  padding: 0.5rem 0.65rem;
  border-radius: 0.45rem;
  background: #f8fafc;
  list-style: none;
  display: grid;
  gap: 0.25rem;
  font-size: 0.8rem;
  color: #1e293b;
}

.handover-card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  flex-wrap: wrap;
}
</style>
