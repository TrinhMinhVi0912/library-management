<script setup>
import { computed, onMounted, ref } from 'vue';
import { useToast } from 'vue-toastification';
import Swal from 'sweetalert2';
import ReturnItemRow from '@/components/loan/ReturnItemRow.vue';
import {
  getAdminBook,
  getAdminLoan,
  getAdminLoans,
  getLoanReturnPolicy,
  returnLoan,
} from '@/services/admin.service';

const emit = defineEmits(['completed']);

const toast = useToast();
const searchInput = ref('');
const searchLoading = ref(false);
const searchError = ref('');
const matches = ref([]);
const selectedLoan = ref(null);
const detailLoading = ref(false);
const detailError = ref(false);
const finePolicy = ref(null);
const policyLoading = ref(false);
const policyError = ref(false);
const returnSelections = ref({});
const returnLoading = ref(false);
const operationResult = ref(null);

const returnableItems = computed(() => (selectedLoan.value?.items || []).filter((item) => item.status === 'borrowing'));
const selectedItems = computed(() => returnableItems.value.filter((item) => returnSelections.value[item._id]?.selected));
const previewTotal = computed(() => selectedItems.value.reduce((sum, item) => sum + previewFine(item), 0));

onMounted(() => {
  loadFinePolicy();
  loadActiveLoans();
});

async function loadFinePolicy() {
  policyLoading.value = true;
  policyError.value = false;
  try {
    finePolicy.value = await getLoanReturnPolicy();
    if (!finePolicy.value) throw new Error('Missing return policy');
  } catch {
    finePolicy.value = null;
    policyError.value = true;
  } finally {
    policyLoading.value = false;
  }
}

async function loadActiveLoans() {
  searchError.value = '';
  searchLoading.value = true;
  try {
    const query = searchInput.value.trim() || undefined;
    const results = await Promise.all(['overdue', 'borrowing'].map((status) => getAdminLoans({
      status,
      q: query,
      page: 1,
      limit: 10,
      sort: '-createdAt',
    })));
    matches.value = results.flatMap((result) => Array.isArray(result.data) ? result.data : (Array.isArray(result.items) ? result.items : []));
    if (query && !matches.value.length) {
      searchError.value = 'Không tìm thấy phiếu đang mượn hoặc quá hạn phù hợp.';
    } else if (query && matches.value.length === 1) {
      await openLoan(matches.value[0]);
    }
  } catch (error) {
    searchError.value = error.response?.data?.message || 'Không tải được danh sách phiếu đang mượn.';
  } finally {
    searchLoading.value = false;
  }
}

async function searchLoans() {
  selectedLoan.value = null;
  operationResult.value = null;
  await loadActiveLoans();
}

async function openLoan(loan) {
  selectedLoan.value = null;
  detailError.value = false;
  detailLoading.value = true;
  operationResult.value = null;
  try {
    selectedLoan.value = await getAdminLoan(loan._id);
    initializeSelections();
  } catch {
    detailError.value = true;
  } finally {
    detailLoading.value = false;
  }
}

function backToList() {
  selectedLoan.value = null;
  operationResult.value = null;
  loadActiveLoans();
}

async function reloadLoan() {
  if (!selectedLoan.value?._id) return;
  const current = { _id: selectedLoan.value._id };
  const previousResult = operationResult.value;
  await openLoan(current);
  operationResult.value = previousResult;
}

function initializeSelections() {
  returnSelections.value = Object.fromEntries((selectedLoan.value?.items || []).map((item) => [
    item._id,
    { selected: false, condition: 'good', damagedFineAmount: 0 },
  ]));
}

function updateSelection(itemId, value) {
  returnSelections.value = { ...returnSelections.value, [itemId]: value };
}

function previewFine(item) {
  const selection = returnSelections.value[item._id];
  if (!selection || !finePolicy.value) return 0;
  const daysLate = item.dueDate
    ? Math.max(0, Math.ceil((Date.now() - new Date(item.dueDate).getTime()) / 86400000))
    : 0;
  const lateFee = daysLate * Number(finePolicy.value.lateFeePerDay || 0);
  if (selection.condition === 'damaged') return lateFee + Math.max(0, Number(selection.damagedFineAmount) || 0);
  if (selection.condition === 'lost') {
    return lateFee
      + Number(item.priceSnapshot || 0) * Number(finePolicy.value.lostBookFeeRate || 0)
      + Number(finePolicy.value.lostBookProcessingFee || 0);
  }
  return lateFee;
}

async function confirmReturn() {
  if (!selectedLoan.value?._id || !selectedItems.value.length || !finePolicy.value || returnLoading.value) return;
  const selectedTitles = selectedItems.value.map((item) => item.titleSnapshot || item.book?.title || 'Sách').join(', ');
  const confirmation = await Swal.fire({
    title: `Xác nhận trả ${selectedItems.value.length} quyển?`,
    text: `Phiếu ${selectedLoan.value.code}: ${selectedTitles}. Tiền phạt dự kiến ${formatMoney(previewTotal.value)}.`,
    icon: 'question',
    showCancelButton: true,
    confirmButtonText: 'Xác nhận trả sách',
    cancelButtonText: 'Kiểm tra lại',
    confirmButtonColor: '#0d9488',
  });
  if (!confirmation.isConfirmed) return;

  returnLoading.value = true;
  try {
    const payload = selectedItems.value.map((item) => {
      const selection = returnSelections.value[item._id];
      const entry = { bookId: item.book?._id || item.book, condition: selection.condition };
      if (selection.condition === 'damaged') entry.fineAmount = Math.max(0, Number(selection.damagedFineAmount) || 0);
      return entry;
    });
    const result = await returnLoan(selectedLoan.value._id, payload);
    const returnedIds = result?.returned || selectedItems.value.map((item) => item.book?._id || item.book);
    const returnedIdSet = new Set(returnedIds.map(String));
    const returnedDetails = selectedItems.value
      .filter((item) => returnedIdSet.has(String(item.book?._id || item.book)))
      .map((item) => ({
        id: item.book?._id || item.book,
        title: item.titleSnapshot || item.book?.title || 'Sách',
        condition: returnSelections.value[item._id]?.condition || 'good',
      }));
    const stock = await loadStockResults(returnedDetails);
    operationResult.value = {
      code: selectedLoan.value.code,
      status: result?.loan?.status || 'borrowing',
      returnedDetails,
      totalFine: Number(result?.totalFine) || 0,
      fines: Array.isArray(result?.fines) ? result.fines : [],
      stock,
    };
    toast.success(`Đã ghi nhận trả ${returnedDetails.length} quyển sách.`);
    await reloadLoan();
    emit('completed');
  } catch (error) {
    toast.error(error.response?.data?.message || 'Không thể ghi nhận trả sách. Vui lòng tải lại phiếu.');
    await reloadLoan();
  } finally {
    returnLoading.value = false;
  }
}

async function loadStockResults(returnedDetails) {
  const ids = [...new Set(returnedDetails.map((item) => String(item.id)).filter(Boolean))];
  const results = await Promise.allSettled(ids.map((id) => getAdminBook(id)));
  return results.flatMap((result, index) => (result.status === 'fulfilled' && result.value
    ? [{
      id: ids[index],
      title: result.value.title || returnedDetails.find((item) => String(item.id) === ids[index])?.title || 'Sách',
      availableCopies: result.value.availableCopies,
      totalCopies: result.value.totalCopies,
    }]
    : []));
}

function formatReader(reader) {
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

function formatMoney(value) {
  return `${new Intl.NumberFormat('vi-VN').format(Number(value) || 0)}đ`;
}

function statusLabel(status) {
  if (status === 'overdue') return 'Quá hạn';
  if (status === 'returned') return 'Đã trả';
  return 'Đang mượn';
}

function conditionLabel(condition) {
  return { good: 'Tốt', damaged: 'Hư hỏng', lost: 'Mất' }[condition] || condition;
}
</script>

<template>
  <div class="drawer-workflow">
    <form
      class="drawer-search"
      @submit.prevent="searchLoans"
    >
      <div class="input-group input-group-sm">
        <span class="input-group-text"><i
          class="bi bi-upc-scan"
          aria-hidden="true"
        /></span>
        <input
          v-model="searchInput"
          class="form-control"
          type="search"
          autocomplete="off"
          placeholder="Quét hoặc nhập mã phiếu, mã độc giả..."
          :disabled="searchLoading || returnLoading"
        >
        <button
          class="btn btn-success"
          type="submit"
          :disabled="searchLoading"
        >
          <span
            v-if="searchLoading"
            class="spinner-border spinner-border-sm"
            aria-hidden="true"
          />
          <span v-else>Tìm</span>
        </button>
      </div>
      <p
        v-if="searchError"
        class="lookup-error mb-0"
        role="alert"
      >
        {{ searchError }}
      </p>
    </form>

    <div
      v-if="policyError"
      class="alert alert-warning py-2 px-3 small d-flex align-items-center justify-content-between gap-2 mb-0"
      role="alert"
    >
      <span>Chưa tải được mức phạt hiện hành.</span>
      <button
        class="btn btn-outline-primary btn-sm"
        type="button"
        :disabled="policyLoading"
        @click="loadFinePolicy"
      >
        Thử lại
      </button>
    </div>

    <div
      v-if="detailLoading"
      class="drawer-state"
      role="status"
    >
      <span
        class="spinner-border spinner-border-sm text-primary"
        aria-hidden="true"
      />
      <span>Đang tải chi tiết phiếu...</span>
    </div>

    <div
      v-else-if="detailError"
      class="drawer-state text-danger"
      role="alert"
    >
      <span>Không tải được chi tiết phiếu.</span>
      <button
        class="btn btn-outline-primary btn-sm"
        type="button"
        @click="reloadLoan"
      >
        Thử lại
      </button>
    </div>

    <!-- Chi tiết xử lý trả 1 phiếu -->
    <section
      v-else-if="selectedLoan"
      class="return-detail"
    >
      <button
        type="button"
        class="btn btn-link btn-sm p-0 text-decoration-none back-btn"
        @click="backToList"
      >
        <i
          class="bi bi-arrow-left me-1"
          aria-hidden="true"
        />Danh sách phiếu đang mượn
      </button>

      <header class="loan-summary">
        <div>
          <strong>{{ selectedLoan.code }}</strong>
          <div class="reader-info">
            {{ formatReader(selectedLoan.reader) }} · {{ selectedLoan.reader?.code || selectedLoan.reader?.email }}
          </div>
        </div>
        <span
          class="badge"
          :class="selectedLoan.status === 'overdue' ? 'text-bg-danger' : 'text-bg-primary'"
        >{{ statusLabel(selectedLoan.status) }}</span>
      </header>

      <div
        v-if="operationResult"
        class="result-card"
        role="status"
      >
        <strong class="d-block mb-1 text-success">Đã ghi nhận trả {{ operationResult.returnedDetails.length }} quyển</strong>
        <p class="mb-1 small">
          Trạng thái phiếu: <strong>{{ statusLabel(operationResult.status) }}</strong> · Phạt: <strong>{{ formatMoney(operationResult.totalFine) }}</strong>
        </p>
        <ul class="result-list">
          <li
            v-for="item in operationResult.returnedDetails"
            :key="item.id"
          >
            {{ item.title }} ({{ conditionLabel(item.condition) }})
          </li>
        </ul>
      </div>

      <div
        v-if="returnableItems.length"
        class="return-items"
      >
        <div class="items-heading">
          <span>Sách đang mượn ({{ returnableItems.length }})</span>
          <strong>{{ selectedItems.length }} đã chọn</strong>
        </div>

        <ReturnItemRow
          v-for="item in returnableItems"
          :key="item._id"
          :item="item"
          :model-value="returnSelections[item._id]"
          :fine-policy="finePolicy"
          :disabled="returnLoading"
          @update:model-value="updateSelection(item._id, $event)"
        />

        <footer class="return-footer">
          <div>
            <small class="text-muted">Phạt dự kiến</small>
            <strong>{{ formatMoney(previewTotal) }}</strong>
          </div>
          <button
            class="btn btn-success btn-sm"
            type="button"
            :disabled="!selectedItems.length || !finePolicy || returnLoading"
            @click="confirmReturn"
          >
            <span
              v-if="returnLoading"
              class="spinner-border spinner-border-sm me-1"
              aria-hidden="true"
            />
            Xác nhận trả sách
          </button>
        </footer>
      </div>

      <div
        v-else
        class="all-returned-state"
      >
        <i
          class="bi bi-check-circle-fill text-success"
          aria-hidden="true"
        />
        <span>Tất cả sách trong phiếu đã được ghi nhận trả.</span>
      </div>
    </section>

    <!-- Danh sách phiếu đang mượn / quá hạn để chọn nhanh -->
    <div
      v-else-if="searchLoading"
      class="drawer-state"
      role="status"
    >
      <span
        class="spinner-border spinner-border-sm text-success"
        aria-hidden="true"
      />
      <span>Đang tải phiếu đang mượn...</span>
    </div>

    <div
      v-else-if="!matches.length"
      class="drawer-state text-muted"
    >
      <i
        class="bi bi-journal-check fs-3"
        aria-hidden="true"
      />
      <span>Hiện không có phiếu đang mượn hoặc quá hạn.</span>
    </div>

    <div
      v-else
      class="match-cards"
    >
      <div class="drawer-meta-bar">
        <span>Chọn nhanh phiếu để nhận trả ({{ matches.length }})</span>
      </div>
      <article
        v-for="loan in matches"
        :key="loan._id"
        class="match-card"
        :class="{ 'match-card--overdue': loan.status === 'overdue' }"
      >
        <div class="match-card-top">
          <div>
            <strong>{{ loan.code }}</strong>
            <div class="reader-info">
              {{ formatReader(loan.reader) }}
              <span v-if="loan.reader?.code">· {{ loan.reader.code }}</span>
            </div>
          </div>
          <span
            class="badge"
            :class="loan.status === 'overdue' ? 'text-bg-danger' : 'text-bg-primary'"
          >
            {{ statusLabel(loan.status) }}
          </span>
        </div>
        <div class="match-card-footer">
          <small class="text-muted">
            Hạn trả: {{ formatDate(loan.items?.find((item) => item.status === 'borrowing')?.dueDate) }}
          </small>
          <button
            type="button"
            class="btn btn-outline-success btn-sm"
            @click="openLoan(loan)"
          >
            Nhận trả
          </button>
        </div>
      </article>
    </div>
  </div>
</template>

<style scoped lang="scss">
.drawer-workflow {
  display: grid;
  gap: 0.9rem;
}

.drawer-search {
  display: grid;
  gap: 0.4rem;
}

.lookup-error {
  color: #b91c1c;
  font-size: 0.8rem;
}

.drawer-meta-bar {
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

.match-cards {
  display: grid;
  gap: 0.65rem;
}

.match-card {
  display: grid;
  gap: 0.55rem;
  padding: 0.85rem;
  border: 1px solid #d1fae5;
  border-left: 4px solid #0d9488;
  border-radius: 0.65rem;
  background: #ffffff;
}

.match-card--overdue {
  border-color: #fecaca;
  border-left-color: #dc2626;
}

.match-card-top,
.match-card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.reader-info {
  color: #475569;
  font-size: 0.8rem;
}

.return-detail {
  display: grid;
  gap: 0.8rem;
}

.back-btn {
  width: fit-content;
}

.loan-summary {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.85rem;
  border: 1px solid #e2e8f0;
  border-radius: 0.6rem;
  background: #f8fafc;
}

.result-card {
  padding: 0.8rem;
  border: 1px solid #bbf7d0;
  border-radius: 0.6rem;
  background: #f0fdf4;
}

.result-list {
  margin: 0;
  padding-left: 1.15rem;
  font-size: 0.8rem;
}

.return-items {
  display: grid;
  gap: 0.65rem;
}

.items-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.85rem;
  color: #334155;
}

.return-footer {
  position: sticky;
  bottom: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.85rem;
  border: 1px solid #e2e8f0;
  border-radius: 0.6rem;
  background: #ffffff;
  box-shadow: 0 -4px 12px rgb(15 23 42 / 5%);
}

.return-footer > div {
  display: grid;
}

.all-returned-state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  padding: 1.25rem;
  border: 1px solid #bbf7d0;
  border-radius: 0.6rem;
  background: #f0fdf4;
  font-size: 0.88rem;
}
</style>
