<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useToast } from 'vue-toastification';
import { Bar, Doughnut, Line } from 'vue-chartjs';
import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Filler,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip,
} from 'chart.js';
import dayjs from 'dayjs';
import 'dayjs/locale/vi';
import { RouterLink } from 'vue-router';
import ChartCard from '@/components/admin/ChartCard.vue';
import DateRangePicker from '@/components/admin/DateRangePicker.vue';
import StatCard from '@/components/admin/StatCard.vue';
import {
  exportFinesReport,
  exportLoansReport,
  getAdminLoans,
  getDashboardCharts,
  getDashboardSummary,
} from '@/services/admin.service';

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  ArcElement,
  Filler,
  Tooltip,
  Legend
);
dayjs.locale('vi');

const now = new Date();
const toast = useToast();
const periodFilter = ref({
  range: '30d',
  year: now.getFullYear(),
  month: now.getMonth() + 1,
  quarter: Math.ceil((now.getMonth() + 1) / 3),
});
const summary = ref(null);
const charts = ref(null);
const approvedLoans = ref([]);
const loading = ref(true);
const errorMessage = ref('');
const exportLoansLoading = ref(false);
const exportFinesLoading = ref(false);

const STATUS_META = {
  pending: { label: 'Chờ duyệt', tone: 'amber' },
  approved: { label: 'Chờ nhận', tone: 'indigo' },
  borrowing: { label: 'Đang mượn', tone: 'primary' },
  overdue: { label: 'Quá hạn', tone: 'danger' },
  returned: { label: 'Đã trả', tone: 'emerald' },
  rejected: { label: 'Từ chối', tone: 'slate' },
  cancelled: { label: 'Đã hủy', tone: 'slate' },
  expired: { label: 'Hết hạn nhận', tone: 'danger' },
};

const activePeriodSummary = computed(() => {
  if (!charts.value) return '';
  const fromText = charts.value.from ? formatDisplayDate(charts.value.from) : '';
  const toText = charts.value.to ? formatDisplayDate(charts.value.to) : '';
  const label = charts.value.periodLabel || 'Khoảng đã chọn';
  return fromText && toText ? `${label} (${fromText} – ${toText})` : label;
});

const periodHighlightCards = computed(() => {
  const totals = charts.value?.periodTotals;
  if (!totals) return [];
  return [
    {
      label: 'Lượt mượn trong kỳ',
      value: formatNumber(totals.totalBorrowedItems),
      description: charts.value?.periodLabel || '',
      icon: 'bi-arrow-up-right-circle',
      tone: 'primary',
    },
    {
      label: 'Lượt trả trong kỳ',
      value: formatNumber(totals.totalReturnedItems),
      description: totals.onTimeReturnRate !== null
        ? `Trả đúng hạn: ${totals.onTimeReturnRate}%`
        : 'Chưa có lượt trả trong kỳ',
      badge: totals.onTimeReturnRate !== null ? `${totals.onTimeReturnRate}% đúng hạn` : '',
      icon: 'bi-check2-circle',
      tone: 'emerald',
    },
    {
      label: 'Tiền phạt đã thu',
      value: formatCurrency(totals.totalFineRevenue),
      description: charts.value?.periodLabel || '',
      icon: 'bi-wallet2',
      tone: 'amber',
    },
    {
      label: 'Độc giả mới',
      value: formatNumber(totals.totalNewReaders),
      description: 'Đăng ký trong kỳ đang xem',
      icon: 'bi-person-plus',
      tone: 'indigo',
    },
  ];
});

const summaryCards = computed(() => {
  if (!summary.value) return [];
  const totalCopies = Number(summary.value.totalBookCopies) || 0;
  const availableCopies = Number(summary.value.availableBookCopies) || 0;
  const readyRate = totalCopies > 0 ? Math.round((availableCopies / totalCopies) * 100) : 0;
  const overdueCount = Number(summary.value.overdueLoans) || 0;
  const pendingTotal = (Number(summary.value.pendingLoans) || 0) + (Number(summary.value.pendingRenewals) || 0);
  const unpaidAmount = Number(summary.value.unpaidFines?.amount) || 0;
  const lowStock = Number(summary.value.lowStockBooks) || 0;

  return [
    {
      label: 'Đầu sách & bản sách',
      value: formatNumber(summary.value.totalBooks),
      description: `${formatNumber(availableCopies)}/${formatNumber(totalCopies)} bản sẵn sàng (${readyRate}%)`,
      icon: 'bi-book',
      tone: 'primary',
    },
    {
      label: 'Tổng độc giả',
      value: formatNumber(summary.value.totalReaders),
      description: 'Tài khoản độc giả toàn hệ thống',
      icon: 'bi-people',
      tone: 'indigo',
    },
    {
      label: 'Phiếu đang mượn',
      value: formatNumber(summary.value.borrowingLoans),
      description: 'Phiếu đang lưu hành',
      icon: 'bi-journal-bookmark',
      tone: 'teal',
    },
    {
      label: 'Phiếu quá hạn',
      value: formatNumber(overdueCount),
      badge: overdueCount > 0 ? 'Cần xử lý' : 'Ổn định',
      description: overdueCount > 0 ? 'Cần nhắc trả / thu phạt' : 'Không có phiếu quá hạn',
      icon: 'bi-exclamation-circle',
      tone: overdueCount > 0 ? 'danger' : 'emerald',
    },
    {
      label: 'Chờ duyệt xử lý',
      value: formatNumber(pendingTotal),
      description: `${formatNumber(summary.value.pendingLoans)} phiếu mượn · ${formatNumber(summary.value.pendingRenewals)} gia hạn`,
      icon: 'bi-hourglass-split',
      tone: pendingTotal > 0 ? 'amber' : 'emerald',
    },
    {
      label: 'Phạt chưa thu',
      value: formatCurrency(unpaidAmount),
      description: `${formatNumber(summary.value.unpaidFines?.count)} khoản chưa thanh toán`,
      icon: 'bi-cash-coin',
      tone: unpaidAmount > 0 ? 'danger' : 'emerald',
    },
    {
      label: 'Sách sắp hết bản',
      value: formatNumber(lowStock),
      description: 'Đầu sách hoạt động còn ≤ 2 bản',
      icon: 'bi-box-seam',
      tone: lowStock > 0 ? 'amber' : 'teal',
    },
    {
      label: 'Đặt trước đang chờ',
      value: formatNumber(summary.value.waitingReservations),
      description: 'Độc giả đang xếp hàng chờ sách',
      icon: 'bi-bookmark-heart',
      tone: 'teal',
    },
  ];
});

const loansLineData = computed(() => ({
  labels: (charts.value?.loansByPeriod || []).map((item) => formatPeriod(item.period)),
  datasets: [
    {
      label: 'Lượt mượn',
      data: (charts.value?.loansByPeriod || []).map((item) => item.count),
      borderColor: '#2563eb',
      backgroundColor: 'rgba(37, 99, 235, 0.14)',
      pointBackgroundColor: '#2563eb',
      pointRadius: 3.5,
      fill: true,
      tension: 0.28,
    },
    {
      label: 'Lượt trả',
      data: (charts.value?.returnsByPeriod || []).map((item) => item.count),
      borderColor: '#10b981',
      backgroundColor: 'rgba(16, 185, 129, 0.08)',
      pointBackgroundColor: '#10b981',
      pointRadius: 3.5,
      fill: true,
      tension: 0.28,
    },
  ],
}));

const fineRevenueData = computed(() => ({
  labels: (charts.value?.fineRevenueByPeriod || []).map((item) => formatPeriod(item.period)),
  datasets: [{
    label: 'Tiền phạt đã thu (đ)',
    data: (charts.value?.fineRevenueByPeriod || []).map((item) => item.amount),
    backgroundColor: '#f59e0b',
    hoverBackgroundColor: '#d97706',
    borderRadius: 6,
    maxBarThickness: 36,
  }],
}));

const topBooksData = computed(() => ({
  labels: (charts.value?.topBooks || []).map((item) => truncateLabel(item.title, 30)),
  datasets: [{
    label: 'Lượt mượn',
    data: (charts.value?.topBooks || []).map((item) => item.borrowCount),
    backgroundColor: ['#2563eb', '#0d9488', '#4f46e5', '#0284c7', '#16a34a', '#d97706', '#0891b2', '#7c3aed', '#e11d48', '#475569'],
    borderRadius: 6,
    barThickness: 18,
  }],
}));

const categoriesData = computed(() => ({
  labels: (charts.value?.borrowingsByCategory || []).map((item) => item.name),
  datasets: [{
    label: 'Lượt mượn',
    data: (charts.value?.borrowingsByCategory || []).map((item) => item.borrowCount),
    backgroundColor: ['#2563eb', '#0d9488', '#f59e0b', '#e11d48', '#4f46e5', '#16a34a', '#06b6d4', '#8b5cf6'],
    borderWidth: 2,
    borderColor: '#ffffff',
  }],
}));

const loanLineOptions = {
  responsive: true,
  maintainAspectRatio: false,
  interaction: { mode: 'index', intersect: false },
  plugins: {
    legend: { position: 'top', align: 'end' },
  },
  scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
};

const fineRevenueOptions = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    legend: { display: false },
    tooltip: {
      callbacks: {
        label: (ctx) => `Đã thu: ${formatCurrency(ctx.parsed.y)}`,
      },
    },
  },
  scales: {
    y: {
      beginAtZero: true,
      ticks: {
        callback: (value) => (Number(value) >= 1000 ? `${Math.round(Number(value) / 1000)}k` : value),
      },
    },
  },
};

const topBooksOptions = {
  indexAxis: 'y',
  responsive: true,
  maintainAspectRatio: false,
  plugins: { legend: { display: false } },
  scales: { x: { beginAtZero: true, ticks: { precision: 0 } } },
};

const categoryOptions = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: { legend: { position: 'bottom' } },
};

const statusBreakdownItems = computed(() => (charts.value?.loanStatusBreakdown || []).map((item) => {
  const meta = STATUS_META[item.status] || { label: item.status, tone: 'slate' };
  return { ...item, ...meta };
}));

const soonPickupCount = computed(() => {
  const currentTs = Date.now();
  const deadline = currentTs + 3 * 24 * 60 * 60 * 1000;
  return approvedLoans.value.filter((loan) => {
    const pickupDeadline = new Date(loan.pickupDeadline).getTime();
    return Number.isFinite(pickupDeadline) && pickupDeadline >= currentTs && pickupDeadline <= deadline;
  }).length;
});

const actionRows = computed(() => [
  { label: 'Phiếu mượn quá hạn', count: summary.value?.overdueLoans || 0, route: '/admin/loans?panel=returns', icon: 'bi-exclamation-triangle', tone: 'danger' },
  { label: 'Yêu cầu mượn chờ duyệt', count: summary.value?.pendingLoans || 0, route: '/admin/loans?panel=requests', icon: 'bi-inbox', tone: 'amber' },
  { label: 'Yêu cầu gia hạn chờ duyệt', count: summary.value?.pendingRenewals || 0, route: '/admin/renewals', icon: 'bi-calendar-check', tone: 'amber' },
  { label: 'Sắp đến hạn nhận sách (3 ngày)', count: soonPickupCount.value, route: '/admin/loans?panel=handover', icon: 'bi-box-arrow-in-down', tone: 'primary' },
  { label: 'Đặt trước đang chờ có sách', count: summary.value?.waitingReservations || 0, route: '/admin/books', icon: 'bi-bookmark-heart', tone: 'teal' },
]);

const hasLoanChart = computed(() => (
  (charts.value?.loansByPeriod || []).some((item) => item.count > 0)
  || (charts.value?.returnsByPeriod || []).some((item) => item.count > 0)
));
const hasFineRevenue = computed(() => (charts.value?.fineRevenueByPeriod || []).some((item) => item.amount > 0));
const hasTopBooks = computed(() => (charts.value?.topBooks || []).length > 0);
const hasCategories = computed(() => (charts.value?.borrowingsByCategory || []).length > 0);

onMounted(loadDashboard);
watch(periodFilter, loadChartsOnly, { deep: true });

function buildChartRequestParams() {
  const f = periodFilter.value;
  if (f.range === 'month') return { range: 'month', year: f.year, month: f.month };
  if (f.range === 'quarter') return { range: 'quarter', year: f.year, quarter: f.quarter };
  if (f.range === 'year') return { range: 'year', year: f.year };
  return { range: f.range };
}

async function loadDashboard() {
  loading.value = true;
  errorMessage.value = '';
  try {
    const [summaryData, chartData, approvedResult] = await Promise.all([
      getDashboardSummary(),
      getDashboardCharts(buildChartRequestParams()),
      getAdminLoans({ status: 'approved', limit: 100, sort: 'pickupDeadline' }),
    ]);
    summary.value = summaryData;
    charts.value = chartData;
    approvedLoans.value = Array.isArray(approvedResult.data) ? approvedResult.data : (approvedResult.data?.items || []);
  } catch {
    errorMessage.value = 'Không tải được dữ liệu tổng quan. Vui lòng thử lại.';
    toast.error(errorMessage.value);
  } finally {
    loading.value = false;
  }
}

async function loadChartsOnly() {
  loading.value = true;
  errorMessage.value = '';
  try {
    charts.value = await getDashboardCharts(buildChartRequestParams());
  } catch {
    errorMessage.value = 'Không tải được biểu đồ theo kỳ đã chọn. Vui lòng thử lại.';
    toast.error(errorMessage.value);
  } finally {
    loading.value = false;
  }
}

function buildExportParams() {
  const params = {};
  if (charts.value?.from) params.from = formatDateParam(charts.value.from);
  if (charts.value?.to) params.to = formatDateParam(charts.value.to);
  return params;
}

function downloadBlob(file, filename) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function handleExportLoans() {
  exportLoansLoading.value = true;
  try {
    const file = await exportLoansReport(buildExportParams());
    downloadBlob(file, `bao-cao-phieu-muon-${dayjs().format('YYYY-MM-DD')}.xlsx`);
  } catch {
    toast.error('Không xuất được báo cáo phiếu mượn. Vui lòng thử lại.');
  } finally {
    exportLoansLoading.value = false;
  }
}

async function handleExportFines() {
  exportFinesLoading.value = true;
  try {
    const file = await exportFinesReport(buildExportParams());
    downloadBlob(file, `bao-cao-khoan-phat-${dayjs().format('YYYY-MM-DD')}.xlsx`);
  } catch {
    toast.error('Không xuất được báo cáo khoản phạt. Vui lòng thử lại.');
  } finally {
    exportFinesLoading.value = false;
  }
}

function formatNumber(value) {
  return new Intl.NumberFormat('vi-VN').format(Number(value) || 0);
}

function formatCurrency(value) {
  return `${formatNumber(value)}đ`;
}

function formatPeriod(period) {
  return period?.length === 7 ? `T${dayjs(`${period}-01`).format('MM/YYYY')}` : dayjs(period).format('DD/MM');
}

function formatDisplayDate(value) {
  return dayjs(value).format('DD/MM/YYYY');
}

function truncateLabel(text, maxLength = 30) {
  const str = String(text || '');
  return str.length > maxLength ? `${str.slice(0, maxLength - 1)}…` : str;
}

function formatDateParam(value) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(value));
  const date = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map(({ type, value: partValue }) => [type, partValue]));
  return `${date.year}-${date.month}-${date.day}`;
}
</script>

<template>
  <section>
    <nav
      class="breadcrumb-line"
      aria-label="Đường dẫn"
    >
      <span>Quản trị</span>
      <i
        class="bi bi-chevron-right"
        aria-hidden="true"
      />
      <span aria-current="page">Tổng quan</span>
    </nav>

    <div class="page-heading dashboard-heading">
      <div>
        <h1>Tổng quan thư viện</h1>
        <p class="text-muted-strong mb-0">
          Theo dõi hoạt động mượn trả, kho sách và doanh thu phạt
        </p>
        <span
          v-if="activePeriodSummary"
          class="period-pill mt-2"
        >
          <i
            class="bi bi-calendar3 me-1"
            aria-hidden="true"
          />
          Kỳ thống kê: <strong>{{ activePeriodSummary }}</strong>
        </span>
      </div>
      <div class="dashboard-actions">
        <DateRangePicker v-model="periodFilter" />
        <div class="export-buttons">
          <button
            class="btn btn-primary btn-sm"
            type="button"
            :disabled="exportLoansLoading"
            @click="handleExportLoans"
          >
            <span
              v-if="exportLoansLoading"
              class="spinner-border spinner-border-sm me-1"
              aria-hidden="true"
            />
            <i
              v-else
              class="bi bi-file-earmark-spreadsheet me-1"
              aria-hidden="true"
            />
            Xuất phiếu mượn
          </button>
          <button
            class="btn btn-outline-warning btn-sm export-fines-btn"
            type="button"
            :disabled="exportFinesLoading"
            @click="handleExportFines"
          >
            <span
              v-if="exportFinesLoading"
              class="spinner-border spinner-border-sm me-1"
              aria-hidden="true"
            />
            <i
              v-else
              class="bi bi-receipt me-1"
              aria-hidden="true"
            />
            Xuất khoản phạt
          </button>
        </div>
      </div>
    </div>

    <div
      v-if="errorMessage"
      class="surface-card dashboard-error"
      role="alert"
    >
      <p class="mb-2">
        {{ errorMessage }}
      </p>
      <button
        class="btn btn-outline-primary btn-sm"
        type="button"
        @click="loadDashboard"
      >
        Thử lại
      </button>
    </div>

    <div v-else>
      <!-- Khối 1: Số liệu nổi bật theo kỳ đang chọn (Tháng / Quý / Năm / Khoảng nhanh) -->
      <div class="section-label">
        <i
          class="bi bi-graph-up-arrow text-primary"
          aria-hidden="true"
        />
        <span>Kết quả theo kỳ đang chọn</span>
      </div>
      <div
        v-if="loading && !periodHighlightCards.length"
        class="dashboard-grid period-grid"
        aria-busy="true"
      >
        <div
          v-for="item in 4"
          :key="item"
          class="surface-card stat-skeleton"
        >
          <span />
        </div>
      </div>
      <div
        v-else
        class="dashboard-grid period-grid"
      >
        <StatCard
          v-for="card in periodHighlightCards"
          :key="card.label"
          v-bind="card"
        />
      </div>

      <!-- Khối 2: Tổng quan hiện trạng kho & vận hành thư viện -->
      <div class="section-label">
        <i
          class="bi bi-grid-1x2-fill text-teal"
          aria-hidden="true"
        />
        <span>Hiện trạng toàn thư viện</span>
      </div>
      <div
        v-if="loading && !summaryCards.length"
        class="dashboard-grid stats-grid"
        aria-label="Đang tải số liệu"
        aria-busy="true"
      >
        <div
          v-for="item in 8"
          :key="item"
          class="surface-card stat-skeleton"
        >
          <span />
        </div>
      </div>
      <div
        v-else
        class="dashboard-grid stats-grid"
      >
        <StatCard
          v-for="card in summaryCards"
          :key="card.label"
          v-bind="card"
        />
      </div>

      <!-- Khối 3: Biểu đồ trực quan -->
      <div class="dashboard-grid charts-grid">
        <ChartCard
          title="Xu hướng mượn & trả sách"
          :description="`So sánh lượt mượn (xanh dương) và lượt trả (xanh lá) · ${charts?.periodLabel || ''}`"
          :loading="loading"
          :empty="!hasLoanChart"
        >
          <div class="chart-canvas">
            <Line
              :data="loansLineData"
              :options="loanLineOptions"
            />
          </div>
        </ChartCard>

        <ChartCard
          title="Doanh thu tiền phạt đã thu"
          :description="`Tổng tiền phạt thu được theo từng mốc · ${charts?.periodLabel || ''}`"
          :loading="loading"
          :empty="!hasFineRevenue"
        >
          <div class="chart-canvas">
            <Bar
              :data="fineRevenueData"
              :options="fineRevenueOptions"
            />
          </div>
        </ChartCard>

        <ChartCard
          title="Top 10 sách được mượn nhiều nhất"
          :description="`Xếp hạng đầu sách nổi bật · ${charts?.periodLabel || ''}`"
          :loading="loading"
          :empty="!hasTopBooks"
        >
          <div class="chart-canvas chart-canvas-tall">
            <Bar
              :data="topBooksData"
              :options="topBooksOptions"
            />
          </div>
        </ChartCard>

        <ChartCard
          title="Cơ cấu lượt mượn theo thể loại"
          :description="`Tỷ trọng bạn đọc quan tâm · ${charts?.periodLabel || ''}`"
          :loading="loading"
          :empty="!hasCategories"
        >
          <div class="chart-canvas chart-canvas-doughnut">
            <Doughnut
              :data="categoriesData"
              :options="categoryOptions"
            />
          </div>
          <div
            v-if="statusBreakdownItems.length"
            class="status-breakdown"
          >
            <p class="status-breakdown-title">
              Trạng thái phiếu mượn tạo trong kỳ
            </p>
            <div class="status-pill-list">
              <span
                v-for="item in statusBreakdownItems"
                :key="item.status"
                class="status-pill"
                :class="`status-pill--${item.tone}`"
              >
                {{ item.label }}: <strong>{{ formatNumber(item.count) }}</strong>
              </span>
            </div>
          </div>
        </ChartCard>
      </div>

      <!-- Khối 4: Cần xử lý hôm nay -->
      <section class="surface-card action-card">
        <header class="action-heading">
          <div>
            <h2>Cần xử lý hôm nay</h2>
            <p class="mb-0 text-muted-strong">
              Các nhóm công việc ưu tiên cần nhân viên theo dõi
            </p>
          </div>
        </header>
        <div
          v-if="loading && !summary"
          class="action-loading"
          role="status"
        >
          Đang tải danh sách cần xử lý...
        </div>
        <div
          v-else-if="actionRows.every((item) => item.count === 0)"
          class="action-empty text-muted-strong"
        >
          Hiện không có công việc cần xử lý.
        </div>
        <div
          v-else
          class="table-responsive"
        >
          <table class="table align-middle mb-0 action-table">
            <thead>
              <tr>
                <th scope="col">
                  Công việc
                </th>
                <th scope="col">
                  Số lượng
                </th>
                <th scope="col">
                  <span class="visually-hidden">Thao tác</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="item in actionRows"
                v-show="item.count > 0"
                :key="item.label"
              >
                <td>
                  <i
                    class="bi me-2 action-icon"
                    :class="[item.icon, `action-icon--${item.tone}`]"
                    aria-hidden="true"
                  />{{ item.label }}
                </td>
                <td>
                  <span
                    class="action-count-badge"
                    :class="`action-count-badge--${item.tone}`"
                  >
                    {{ formatNumber(item.count) }}
                  </span>
                </td>
                <td class="text-end">
                  <RouterLink
                    class="btn btn-link btn-sm"
                    :to="item.route"
                  >
                    Xem danh sách
                  </RouterLink>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  </section>
</template>

<style scoped lang="scss">
.breadcrumb-line {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 1rem;
  color: #6b7280;
  font-size: 0.825rem;
}

.dashboard-heading,
.dashboard-actions {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
}

.dashboard-heading {
  margin-bottom: 1.25rem;
}

.dashboard-heading > div:first-child p {
  margin-top: 0.3rem;
  font-size: 0.9rem;
}

.period-pill {
  display: inline-flex;
  align-items: center;
  padding: 0.25rem 0.7rem;
  border: 1px solid #bfdbfe;
  border-radius: 999px;
  background: #eff6ff;
  color: #1e40af;
  font-size: 0.8rem;
}

.dashboard-actions {
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
}

.export-buttons {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 0.45rem;
}

.export-fines-btn {
  color: #92400e;
  border-color: #f59e0b;
}

.export-fines-btn:hover {
  background: #f59e0b;
  color: #ffffff;
}

.section-label {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  margin: 0.25rem 0 0.65rem;
  color: #334155;
  font-size: 0.86rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.text-teal {
  color: #0d9488;
}

.dashboard-grid {
  display: grid;
  gap: 1rem;
}

.period-grid {
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin-bottom: 1.25rem;
}

.stats-grid {
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin-bottom: 1.25rem;
}

.charts-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  margin-bottom: 1.25rem;
}

.chart-canvas {
  position: relative;
  height: 270px;
}

.chart-canvas-tall {
  height: 300px;
}

.chart-canvas-doughnut {
  max-width: 440px;
  height: 240px;
  margin: 0 auto;
}

.status-breakdown {
  margin-top: 1rem;
  padding-top: 0.85rem;
  border-top: 1px solid #e5e7eb;
}

.status-breakdown-title {
  margin: 0 0 0.5rem;
  color: #64748b;
  font-size: 0.78rem;
  font-weight: 600;
}

.status-pill-list {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.2rem 0.6rem;
  border-radius: 999px;
  font-size: 0.76rem;
}

.status-pill--primary { background: #eff6ff; color: #1d4ed8; }
.status-pill--emerald { background: #dcfce7; color: #15803d; }
.status-pill--amber { background: #fef3c7; color: #b45309; }
.status-pill--danger { background: #fee2e2; color: #b91c1c; }
.status-pill--indigo { background: #eef2ff; color: #4338ca; }
.status-pill--slate { background: #f1f5f9; color: #475569; }

.action-card {
  overflow: hidden;
}

.action-heading {
  padding: 1rem 1.25rem;
  border-bottom: 1px solid #e5e7eb;
}

.action-heading h2 {
  margin: 0 0 0.3rem;
  font-size: 1rem;
  font-weight: 600;
}

.action-heading p,
.action-empty,
.action-loading {
  font-size: 0.85rem;
}

.action-empty,
.action-loading {
  padding: 1.5rem;
  text-align: center;
}

.action-table th {
  color: #6b7280;
  font-size: 0.8rem;
  font-weight: 600;
}

.action-table td {
  min-width: 130px;
}

.action-icon--danger { color: #dc2626; }
.action-icon--amber { color: #d97706; }
.action-icon--primary { color: #2563eb; }
.action-icon--teal { color: #0d9488; }

.action-count-badge {
  display: inline-flex;
  min-width: 2rem;
  justify-content: center;
  padding: 0.18rem 0.6rem;
  border-radius: 999px;
  font-size: 0.82rem;
  font-weight: 700;
}

.action-count-badge--danger { background: #fee2e2; color: #b91c1c; }
.action-count-badge--amber { background: #fef3c7; color: #b45309; }
.action-count-badge--primary { background: #dbeafe; color: #1d4ed8; }
.action-count-badge--teal { background: #ccfbf1; color: #0f766e; }

.stat-skeleton {
  display: flex;
  min-height: 128px;
  align-items: center;
  padding: 1.1rem;
}

.stat-skeleton span {
  width: 70%;
  height: 1.25rem;
  border-radius: 0.35rem;
  background: #e5e7eb;
}

.dashboard-error {
  padding: 1.25rem;
  border-color: #fecaca;
}

@media (max-width: 1199.98px) {
  .period-grid,
  .stats-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

@media (max-width: 767.98px) {
  .dashboard-heading,
  .dashboard-actions {
    align-items: flex-start;
    flex-direction: column;
  }

  .dashboard-actions,
  .export-buttons { width: 100%; }
  .export-buttons button { flex: 1; }
  .period-grid,
  .stats-grid,
  .charts-grid { grid-template-columns: minmax(0, 1fr); }
  .chart-canvas { height: 230px; }
}
</style>
