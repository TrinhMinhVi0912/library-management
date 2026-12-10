<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useToast } from 'vue-toastification';
import { useAuthStore } from '@/stores/auth.store';
import { useCartStore } from '@/stores/cart.store';
import bookService from '@/services/book.service';
import reservationService from '@/services/reservation.service';
import forumService from '@/services/forum.service';
import BookAvailability from '@/components/book/BookAvailability.vue';
import RatingStars from '@/components/book/RatingStars.vue';
import RatingSummary from '@/components/book/RatingSummary.vue';
import ReviewItem from '@/components/book/ReviewItem.vue';
import ReviewForm from '@/components/book/ReviewForm.vue';
import ShelfDropdown from '@/components/book/ShelfDropdown.vue';
import BookCarousel from '@/components/book/BookCarousel.vue';
import ReserveButton from '@/components/book/ReserveButton.vue';
import EmptyState from '@/components/common/EmptyState.vue';
import ThreadItem from '@/components/forum/ThreadItem.vue';
import { formatMoney } from '@/utils/format';
import { cloudinaryThumb } from '@/utils/image';

const route = useRoute();
const router = useRouter();
const toast = useToast();
const authStore = useAuthStore();
const cartStore = useCartStore();

// Trạng thái sách
const book = ref(null);
const relatedBooks = ref([]);
const reviews = ref([]);
const reviewMeta = ref(null);
const bookThreads = ref([]);
const loanPolicy = ref(null);
const isHeldForCurrentReader = ref(false);
const loadingBookThreads = ref(false);
const loading = ref(true);
const error = ref(null);
const isAddingToCart = ref(false);

// Trạng thái hiển thị giao diện
const activeTab = ref('reviews'); // 'reviews' | 'discussion'
const imageFailed = ref(false);
const isExpandedDesc = ref(false);

const coverUrl = computed(() => {
  if (!book.value) return '';
  return cloudinaryThumb(book.value.cover?.url || book.value.cover, 600);
});

const isAvailable = computed(() => {
  return Number(book.value?.availableCopies || 0) > 0;
});

const canBorrowCurrentBook = computed(() => isAvailable.value || isHeldForCurrentReader.value);

const isLongDescription = computed(() => {
  return (book.value?.description || '').length > 320;
});

const displayDescription = computed(() => {
  const desc = book.value?.description || 'Chưa có mô tả chi tiết cho cuốn sách này.';
  if (!isLongDescription.value || isExpandedDesc.value) {
    return desc;
  }
  return desc.slice(0, 320) + '...';
});

const borrowingLimitText = computed(() => {
  if (!loanPolicy.value) return '';
  const perLoan = Number(loanPolicy.value.maxBooksPerLoan);
  const activeLimit = Number(loanPolicy.value.maxActiveBooksPerReader ?? perLoan);
  if (perLoan === activeLimit) {
    return `Mượn tối đa ${perLoan} cuốn (tính cả sách đang chờ duyệt và đang mượn).`;
  }
  return `Mỗi phiếu tối đa ${perLoan} cuốn; tổng sách đang chờ/đang mượn tối đa ${activeLimit} cuốn.`;
});

// Lấy thông tin sách theo slug hoặc id
async function loadBookData(slugOrId) {
  if (!slugOrId) {
    router.replace({ name: 'not-found' });
    return;
  }

  loading.value = true;
  error.value = null;
  imageFailed.value = false;
  isExpandedDesc.value = false;
  isHeldForCurrentReader.value = false;
  loanPolicy.value = null;

  try {
    const bookData = await bookService.getBookByIdOrSlug(slugOrId);
    if (!bookData || bookData.status === 'hidden') {
      router.replace({ name: 'not-found' });
      return;
    }

    book.value = bookData;

    // Cập nhật tiêu đề trang
    if (bookData.title) {
      document.title = `${bookData.title} | Thư viện`;
    }

    // Tải dữ liệu sách tương tự, đánh giá và chủ đề thảo luận song song
    await Promise.allSettled([
      fetchRelated(bookData._id),
      fetchReviews(bookData._id),
      fetchBookThreads(bookData._id),
      fetchHeldReservation(bookData._id),
      fetchLoanPolicy(),
    ]);
  } catch (err) {
    // Nếu lỗi 404 (Không tìm thấy sách) -> chuyển hướng Not Found
    if (err?.response?.status === 404) {
      router.replace({ name: 'not-found' });
      return;
    }
    error.value = err?.response?.data?.message || err?.message || 'Không thể tải thông tin sách';
  } finally {
    loading.value = false;
  }
}

async function fetchLoanPolicy() {
  try {
    loanPolicy.value = await bookService.getLoanPolicy();
  } catch {
    loanPolicy.value = null;
  }
}

async function fetchHeldReservation(bookId) {
  if (!authStore.isAuthenticated || authStore.role !== 'reader') return;
  try {
    const result = await reservationService.getMyReservations({ status: 'available', limit: 100 });
    isHeldForCurrentReader.value = result.reservations.some((reservation) => {
      const reservationBookId = typeof reservation.book === 'object' ? reservation.book?._id : reservation.book;
      return String(reservationBookId) === String(bookId) && reservation.status === 'available';
    });
  } catch {
    isHeldForCurrentReader.value = false;
  }
}

async function fetchRelated(bookId) {
  try {
    const related = await bookService.getRelatedBooks(bookId);
    relatedBooks.value = Array.isArray(related) ? related : [];
  } catch {
    relatedBooks.value = [];
  }
}

async function fetchReviews(bookId) {
  try {
    const { reviews: revList, meta } = await bookService.getBookReviews(bookId, { limit: 10 });
    reviews.value = Array.isArray(revList) ? revList : [];
    reviewMeta.value = meta;
  } catch {
    reviews.value = [];
    reviewMeta.value = null;
  }
}

async function fetchBookThreads(bookId) {
  loadingBookThreads.value = true;
  try {
    const res = await forumService.getThreads({ book: bookId, limit: 10 });
    bookThreads.value = res.threads || [];
  } catch {
    bookThreads.value = [];
  } finally {
    loadingBookThreads.value = false;
  }
}

const myReview = computed(() => {
  if (!authStore.user?._id || !reviews.value.length) return null;
  const userId = String(authStore.user._id);
  return reviews.value.find((r) => {
    const readerId = typeof r.reader === 'object' ? String(r.reader?._id) : String(r.reader);
    return readerId === userId;
  }) || null;
});

async function handleReviewSubmitted() {
  if (!book.value?._id) return;
  await Promise.allSettled([
    fetchReviews(book.value._id),
    (async () => {
      const updated = await bookService.getBookByIdOrSlug(book.value.slug || book.value._id);
      if (updated) book.value = updated;
    })(),
  ]);
}

// Xử lý hành động thêm sách vào giỏ mượn
async function handleAddToCart(targetBook) {
  const item = targetBook || book.value;
  if (!item || !item._id) return;
  if (isAddingToCart.value) return;

  if (!authStore.isAuthenticated) {
    toast.info('Vui lòng đăng nhập để mượn sách.');
    router.push({
      name: 'login',
      query: { redirect: route.fullPath },
    });
    return;
  }

  if (authStore.role !== 'reader') {
    toast.warning('Chỉ tài khoản độc giả mới có thể mượn sách.');
    return;
  }

  if (cartStore.isInCart(item._id)) {
    toast.info(`"${item.title}" đã có trong giỏ mượn của bạn.`);
    return;
  }

  isAddingToCart.value = true;
  try {
    const result = await cartStore.addToCart(item._id);
    if (result.success) {
      toast.success(`Đã thêm "${item.title}" vào giỏ mượn!`);
    } else if (result.requiresAuth) {
      router.push({ name: 'login', query: { redirect: route.fullPath } });
    } else {
      toast.error(result.message || 'Không thể thêm vào giỏ mượn');
    }
  } finally {
    isAddingToCart.value = false;
  }
}

function handleBorrowAction() {
  handleAddToCart(book.value);
}

// Xử lý hành động đặt trước
function handleReserved() {
  router.push({ name: 'my-reservations' });
}

function handleQuickAction(action) {
  const label = action === 'cart' ? 'Giỏ mượn' : 'Kệ sách';
  toast.info(`Tính năng ${label} sẽ được kết nối trong task tương ứng.`);
}

function scrollToReviews() {
  activeTab.value = 'reviews';
  nextTick(() => {
    const el = document.getElementById('book-detail-tabs');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  });
}

// Theo dõi thay đổi slug (khi người dùng bấm sách tương tự)
watch(
  () => route.params.slug,
  (newSlug) => {
    if (newSlug) {
      loadBookData(newSlug);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }
);

watch(
  () => [authStore.user?._id, book.value?._id],
  ([userId, bookId]) => {
    if (userId && bookId) fetchHeldReservation(bookId);
  }
);

onMounted(() => {
  loadBookData(route.params.slug);
});
</script>

<template>
  <div class="book-detail-view py-4">
    <div class="container">
      <!-- Breadcrumb -->
      <nav
        aria-label="Đường dẫn trang"
        class="mb-3"
      >
        <ol class="breadcrumb">
          <li class="breadcrumb-item">
            <RouterLink :to="{ name: 'home' }">
              <i
                class="bi bi-house-door me-1"
                aria-hidden="true"
              />Trang chủ
            </RouterLink>
          </li>
          <li class="breadcrumb-item">
            <RouterLink :to="{ name: 'books' }">
              Danh mục sách
            </RouterLink>
          </li>
          <li
            class="breadcrumb-item active text-truncate"
            style="max-width: 320px;"
            aria-current="page"
          >
            {{ book?.title || 'Chi tiết sách' }}
          </li>
        </ol>
      </nav>

      <!-- Trạng thái Loading Skeleton -->
      <div
        v-if="loading"
        class="book-detail-skeleton py-3"
        aria-busy="true"
        aria-label="Đang tải thông tin sách"
      >
        <div class="row g-4">
          <div class="col-12 col-md-4 col-lg-3">
            <div class="skeleton-cover placeholder-glow">
              <div
                class="placeholder w-100 rounded"
                style="height: 380px;"
              />
            </div>
          </div>
          <div class="col-12 col-md-8 col-lg-6">
            <div class="placeholder-glow">
              <span class="placeholder col-8 mb-3 placeholder-lg" />
              <span class="placeholder col-5 mb-2" />
              <span class="placeholder col-4 mb-4" />
              <div class="d-flex gap-2 mb-4">
                <span class="placeholder col-2 rounded-pill" />
                <span class="placeholder col-2 rounded-pill" />
              </div>
              <span class="placeholder col-12 mb-2" />
              <span class="placeholder col-12 mb-2" />
              <span class="placeholder col-9 mb-2" />
            </div>
          </div>
          <div class="col-12 col-lg-3">
            <div class="placeholder-glow p-4 border rounded bg-white">
              <span class="placeholder col-7 mb-3" />
              <span class="placeholder col-10 mb-4" />
              <span
                class="placeholder col-12 py-3 rounded mb-2"
                style="height: 44px;"
              />
              <span
                class="placeholder col-12 py-2 rounded"
                style="height: 38px;"
              />
            </div>
          </div>
        </div>
      </div>

      <!-- Trạng thái Lỗi -->
      <div
        v-else-if="error"
        class="alert alert-danger d-flex align-items-center justify-content-between my-4"
        role="alert"
      >
        <div class="d-flex align-items-center">
          <i
            class="bi bi-exclamation-triangle-fill me-2 fs-5"
            aria-hidden="true"
          />
          <span>{{ error }}</span>
        </div>
        <button
          class="btn btn-outline-danger btn-sm"
          type="button"
          @click="loadBookData(route.params.slug)"
        >
          <i
            class="bi bi-arrow-clockwise me-1"
            aria-hidden="true"
          />Thử lại
        </button>
      </div>

      <!-- Nội dung chi tiết sách (Bố cục 3 cột) -->
      <div
        v-else-if="book"
        class="book-detail-content"
      >
        <div class="row g-4">
          <!-- Cột 1: Ảnh bìa lớn -->
          <div class="col-12 col-md-4 col-lg-3">
            <div class="book-cover-card card border-0 shadow-sm p-2 text-center">
              <div class="book-cover-wrapper position-relative">
                <img
                  v-if="coverUrl && !imageFailed"
                  :src="coverUrl"
                  :alt="`Bìa sách ${book.title}`"
                  class="img-fluid rounded book-cover-img"
                  @error="imageFailed = true"
                >
                <div
                  v-else
                  class="book-cover-fallback rounded d-flex flex-column align-items-center justify-content-center text-muted"
                >
                  <i
                    class="bi bi-book fs-1 mb-2 text-secondary"
                    aria-hidden="true"
                  />
                  <span class="small">Chưa có ảnh bìa</span>
                </div>
              </div>

              <!-- Mã sách thư viện -->
              <div
                v-if="book.code"
                class="mt-2 pt-2 border-top text-muted small text-center"
              >
                Mã sách: <span class="fw-semibold text-dark">{{ book.code }}</span>
              </div>
            </div>
          </div>

          <!-- Cột 2: Thông tin chi tiết sách -->
          <div class="col-12 col-md-8 col-lg-6">
            <article class="book-info-section">
              <!-- Tiêu đề sách -->
              <h1 class="book-title h2 fw-bold text-dark mb-2">
                {{ book.title }}
              </h1>

              <!-- Tác giả & Đánh giá -->
              <div class="d-flex flex-wrap align-items-center gap-3 mb-3">
                <div class="book-authors text-secondary">
                  Tác giả:
                  <template v-if="book.authors && book.authors.length > 0">
                    <span
                      v-for="(author, idx) in book.authors"
                      :key="author._id || idx"
                    >
                      <RouterLink
                        v-if="author._id"
                        :to="{ name: 'author-detail', params: { id: author._id } }"
                        class="author-link fw-semibold text-primary text-decoration-none"
                      >
                        {{ author.name }}
                      </RouterLink>
                      <span
                        v-else
                        class="fw-semibold text-dark"
                      >{{ author.name || author }}</span>
                      <span v-if="idx < book.authors.length - 1">, </span>
                    </span>
                  </template>
                  <span
                    v-else-if="book.authorText"
                    class="fw-semibold text-dark"
                  >
                    {{ book.authorText }}
                  </span>
                  <span
                    v-else
                    class="text-muted fst-italic"
                  >Đang cập nhật</span>
                </div>

                <span class="text-muted opacity-50">|</span>

                <!-- Đánh giá sao -->
                <button
                  type="button"
                  class="btn btn-link p-0 text-decoration-none d-inline-flex align-items-center"
                  @click="scrollToReviews"
                >
                  <RatingStars
                    :rating="book.ratingAvg || 0"
                    :count="book.ratingCount || 0"
                  />
                </button>
              </div>

              <!-- Thể loại chips -->
              <div
                v-if="book.categories && book.categories.length > 0"
                class="book-categories d-flex flex-wrap gap-1 mb-4"
              >
                <RouterLink
                  v-for="cat in book.categories"
                  :key="cat._id || cat.slug"
                  :to="{ name: 'books', query: { category: cat.slug } }"
                  class="badge bg-light text-primary border text-decoration-none px-2 py-1.5 fw-normal category-chip"
                >
                  <i
                    class="bi bi-tag me-1"
                    aria-hidden="true"
                  />{{ cat.name }}
                </RouterLink>
              </div>

              <!-- Bảng thông tin xuất bản & lưu trữ -->
              <div class="card bg-light border-0 rounded-3 p-3 mb-4">
                <div class="row g-2 small">
                  <div class="col-sm-6">
                    <span class="text-muted">Nhà xuất bản:</span>
                    <span class="fw-semibold text-dark ms-1">
                      {{ book.publisher?.name || 'Đang cập nhật' }}
                    </span>
                  </div>
                  <div class="col-sm-6">
                    <span class="text-muted">Năm xuất bản:</span>
                    <span class="fw-semibold text-dark ms-1">
                      {{ book.publishYear || '—' }}
                    </span>
                  </div>
                  <div class="col-sm-6">
                    <span class="text-muted">Mã ISBN:</span>
                    <span class="fw-semibold text-dark ms-1">
                      {{ book.isbn || '—' }}
                    </span>
                  </div>
                  <div class="col-sm-6">
                    <span class="text-muted">Ngôn ngữ:</span>
                    <span class="fw-semibold text-dark ms-1">
                      {{ book.language || 'Tiếng Việt' }}
                    </span>
                  </div>
                  <div class="col-sm-6">
                    <span class="text-muted">Số trang:</span>
                    <span class="fw-semibold text-dark ms-1">
                      {{ book.pages ? `${book.pages} trang` : '—' }}
                    </span>
                  </div>
                  <div class="col-sm-6">
                    <span class="text-muted">Vị trí kệ:</span>
                    <span class="fw-semibold text-primary ms-1">
                      <i
                        class="bi bi-geo-alt me-1"
                        aria-hidden="true"
                      />{{ book.location || 'Khu sách chung' }}
                    </span>
                  </div>
                  <div
                    v-if="book.price"
                    class="col-sm-6"
                  >
                    <span class="text-muted">Giá bìa / cọc:</span>
                    <span class="fw-semibold text-dark ms-1">
                      {{ formatMoney(book.price) }}
                    </span>
                  </div>
                </div>
              </div>

              <!-- Giới thiệu / Mô tả nội dung -->
              <div class="book-description-wrap mb-4">
                <h2 class="h5 fw-bold text-dark mb-2">
                  Giới thiệu tác phẩm
                </h2>
                <div class="book-description-text text-secondary lh-lg">
                  {{ displayDescription }}
                </div>
                <button
                  v-if="isLongDescription"
                  type="button"
                  class="btn btn-link btn-sm p-0 mt-1 text-primary text-decoration-none fw-semibold"
                  @click="isExpandedDesc = !isExpandedDesc"
                >
                  <span>{{ isExpandedDesc ? 'Thu gọn' : 'Xem thêm' }}</span>
                  <i
                    class="bi ms-1"
                    :class="isExpandedDesc ? 'bi-chevron-up' : 'bi-chevron-down'"
                    aria-hidden="true"
                  />
                </button>
              </div>
            </article>
          </div>

          <!-- Cột 3: Hộp mượn sách (Borrow Box) -->
          <div class="col-12 col-lg-3">
            <aside class="borrow-box-card card border shadow-sm rounded-3 p-3 sticky-borrow-box">
              <h2 class="h5 fw-bold text-dark mb-3 border-bottom pb-2">
                Thông tin mượn sách
              </h2>

              <!-- Trạng thái còn / hết sách -->
              <div class="mb-3">
                <div class="d-flex align-items-center justify-content-between mb-2">
                  <span class="text-muted small">Tình trạng:</span>
                  <BookAvailability
                    :available-copies="book.availableCopies"
                    :held-for-reader="isHeldForCurrentReader"
                  />
                </div>
                <div class="d-flex align-items-center justify-content-between small text-muted">
                  <span>Số bản khả dụng:</span>
                  <span class="fw-semibold text-dark">{{ book.availableCopies || 0 }} / {{ book.totalCopies || 0 }}</span>
                </div>
                <div class="d-flex align-items-center justify-content-between small text-muted mt-1">
                  <span>Vị trí trên kệ:</span>
                  <span class="fw-semibold text-primary">{{ book.location || 'Khu chung' }}</span>
                </div>
              </div>

              <!-- Nút hành động chính -->
              <div class="action-buttons mb-3">
                <!-- Trường hợp CÒN SÁCH: Nút Thêm vào giỏ mượn -->
                <button
                  v-if="canBorrowCurrentBook"
                  type="button"
                  class="btn btn-primary w-100 py-2.5 fw-semibold d-flex align-items-center justify-content-center gap-2 mb-2"
                  :disabled="isAddingToCart"
                  :aria-busy="isAddingToCart"
                  @click="handleBorrowAction"
                >
                  <i
                    class="bi bi-bag-plus fs-5"
                    aria-hidden="true"
                  />
                  <span>{{ isAddingToCart ? 'Đang thêm...' : (isHeldForCurrentReader ? 'Thêm sách đang giữ vào giỏ' : 'Thêm vào giỏ mượn') }}</span>
                </button>

                <!-- Trường hợp HẾT SÁCH: Nút Đặt trước -->
                <ReserveButton
                  v-else
                  :book-id="book._id"
                  :book-title="book.title"
                  class="mb-2"
                  @reserved="handleReserved"
                />

                <!-- Nút phụ: Thêm vào kệ sách -->
                <ShelfDropdown
                  :book="book"
                  variant="outline-primary"
                  menu-theme="ocean"
                  class="w-100"
                  button-class="w-100 py-2 d-flex align-items-center justify-content-center gap-2"
                  label="Thêm vào kệ sách"
                />
              </div>

              <!-- Ghi chú quy định mượn sách -->
              <div
                v-if="loanPolicy"
                class="borrow-rules-note bg-light rounded p-2.5 small text-muted"
              >
                <div class="d-flex align-items-start gap-2 mb-1.5">
                  <i
                    class="bi bi-collection text-primary mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{{ borrowingLimitText }}</span>
                </div>
                <div class="d-flex align-items-start gap-2 mb-1.5">
                  <i
                    class="bi bi-info-circle text-primary mt-0.5"
                    aria-hidden="true"
                  />
                  <span>
                    Thời hạn mượn: <strong>{{ loanPolicy.loanDays }} ngày</strong>
                    <template v-if="loanPolicy.maxRenewals > 0">
                      (có thể gia hạn online tối đa {{ loanPolicy.maxRenewals }} lần, mỗi lần {{ loanPolicy.renewDays }} ngày).
                    </template>
                    <template v-else>(không hỗ trợ gia hạn online).</template>
                  </span>
                </div>
                <div class="d-flex align-items-start gap-2">
                  <i
                    class="bi bi-shield-check text-success mt-0.5"
                    aria-hidden="true"
                  />
                  <span>Giữ sách tại quầy trong <strong>{{ loanPolicy.pickupHoldDays }} ngày</strong> sau khi đơn được duyệt.</span>
                </div>
              </div>
            </aside>
          </div>
        </div>

        <!-- Khối dưới: Tab Đánh giá / Thảo luận & Sách tương tự -->
        <section
          id="book-detail-tabs"
          class="book-additional-section mt-5 pt-4 border-top"
        >
          <div class="row">
            <div class="col-12 col-lg-8">
              <!-- Tab Header -->
              <ul
                class="nav nav-tabs mb-4"
                role="tablist"
              >
                <li
                  class="nav-item"
                  role="presentation"
                >
                  <button
                    class="nav-link fw-semibold"
                    :class="{ active: activeTab === 'reviews' }"
                    type="button"
                    role="tab"
                    @click="activeTab = 'reviews'"
                  >
                    <i
                      class="bi bi-star me-1"
                      aria-hidden="true"
                    />
                    Đánh giá từ độc giả
                    <span
                      v-if="book.ratingCount"
                      class="badge bg-secondary ms-1"
                    >{{ book.ratingCount }}</span>
                  </button>
                </li>
                <li
                  class="nav-item"
                  role="presentation"
                >
                  <button
                    class="nav-link fw-semibold"
                    :class="{ active: activeTab === 'discussion' }"
                    type="button"
                    role="tab"
                    @click="activeTab = 'discussion'"
                  >
                    <i
                      class="bi bi-chat-dots me-1"
                      aria-hidden="true"
                    />
                    Thảo luận về sách
                  </button>
                </li>
              </ul>

              <!-- Tab Content: Đánh giá -->
              <div
                v-if="activeTab === 'reviews'"
                class="tab-pane-reviews"
              >
                <!-- Tóm tắt đánh giá & phân bố sao -->
                <RatingSummary
                  :rating-avg="book.ratingAvg || 0"
                  :rating-count="book.ratingCount || 0"
                  :reviews="reviews"
                />

                <!-- Biểu mẫu đánh giá hoặc gợi ý mượn sách -->
                <ReviewForm
                  :book-id="book._id"
                  :book-title="book.title"
                  :existing-review="myReview"
                  @submitted="handleReviewSubmitted"
                />

                <!-- Danh sách nhận xét -->
                <div
                  v-if="reviews.length > 0"
                  class="reviews-list d-flex flex-column"
                >
                  <ReviewItem
                    v-for="rev in reviews"
                    :key="rev._id"
                    :review="rev"
                  />
                </div>

                <EmptyState
                  v-else
                  title="Chưa có đánh giá nào"
                  message="Hãy là người đầu tiên mượn và gửi cảm nhận về cuốn sách này nhé!"
                  icon="bi-chat-left-text"
                />
              </div>

              <!-- Tab Content: Thảo luận -->
              <div
                v-else-if="activeTab === 'discussion'"
                class="tab-pane-discussion"
              >
                <div class="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
                  <div>
                    <h3 class="h5 fw-bold text-dark mb-1">
                      Thảo luận về cuốn sách này
                    </h3>
                    <p class="text-secondary small mb-0">
                      Trao đổi cảm nghĩ, bài phân tích hoặc đặt câu hỏi cùng cộng đồng độc giả.
                    </p>
                  </div>
                  <RouterLink
                    :to="`/forum/new?bookId=${book._id}&bookTitle=${encodeURIComponent(book.title)}`"
                    class="btn btn-sm btn-primary rounded-pill px-3 d-inline-flex align-items-center gap-1.5"
                  >
                    <i
                      class="bi bi-pencil-square"
                      aria-hidden="true"
                    />
                    <span>Tạo chủ đề thảo luận</span>
                  </RouterLink>
                </div>

                <div
                  v-if="loadingBookThreads"
                  class="py-4 text-center text-muted"
                >
                  <div
                    class="spinner-border spinner-border-sm text-primary me-2"
                    role="status"
                  />
                  <span>Đang tải các chủ đề thảo luận...</span>
                </div>

                <div
                  v-else-if="bookThreads.length > 0"
                  class="d-flex flex-column gap-2.5"
                >
                  <ThreadItem
                    v-for="th in bookThreads"
                    :key="th._id"
                    :thread="th"
                    compact
                  />
                </div>

                <EmptyState
                  v-else
                  title="Chưa có chủ đề thảo luận nào"
                  message="Cuốn sách này chưa có bài thảo luận nào trên diễn đàn. Hãy mở đầu cuộc trò chuyện nhé!"
                  icon="bi-chat-square-quote"
                >
                  <template #action>
                    <RouterLink
                      :to="`/forum/new?bookId=${book._id}&bookTitle=${encodeURIComponent(book.title)}`"
                      class="btn btn-sm btn-primary rounded-pill px-4 mt-2"
                    >
                      <i
                        class="bi bi-plus-lg me-1"
                        aria-hidden="true"
                      />
                      Bắt đầu thảo luận đầu tiên
                    </RouterLink>
                  </template>
                </EmptyState>
              </div>
            </div>
          </div>

          <!-- Khối Sách tương tự -->
          <div
            v-if="relatedBooks && relatedBooks.length > 0"
            class="related-books-section mt-5 pt-3"
          >
            <BookCarousel
              title="Sách tương tự có thể bạn thích"
              :books="relatedBooks"
              aria-label="Danh sách sách tương tự"
              @add-to-cart="handleAddToCart"
              @add-to-shelf="handleQuickAction('shelf')"
            />
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.book-detail-view {
  background-color: #041426;
  color: #e6f4fb;
  min-height: 80vh;
}

.book-detail-view :deep(.breadcrumb-item),
.book-detail-view :deep(.breadcrumb-item.active) { color: #a9bfce; }
.book-detail-view :deep(.breadcrumb-item a) { color: #61dce8; text-decoration: none; }
.book-detail-view :deep(.breadcrumb-item a:hover) { color: #a5f3fc; }
.book-detail-view :deep(.breadcrumb-item + .breadcrumb-item::before) { color: #648194; }
.book-detail-view :deep(.text-dark) { color: #e8f4fa !important; }
.book-detail-view :deep(.text-secondary),
.book-detail-view :deep(.text-muted) { color: #9eb4c3 !important; }
.book-detail-view :deep(.text-primary) { color: #63dce8 !important; }
.book-detail-view :deep(.book-cover-card),
.book-detail-view :deep(.borrow-box-card),
.book-detail-view :deep(.book-detail-skeleton .border),
.book-detail-view :deep(.book-additional-section .card) { border: 1px solid rgb(119 177 202 / 18%) !important; background: #081d31 !important; color: #d5e8f1; }
.book-detail-view :deep(.book-cover-card) { padding: .75rem !important; box-shadow: 0 .75rem 2rem rgb(0 8 20 / 24%) !important; }
.book-detail-view :deep(.book-cover-fallback) { border-color: rgb(119 177 202 / 26%); background: #0b263d; color: #9eb4c3 !important; }
.book-detail-view :deep(.category-chip) { border-color: rgb(72 210 228 / 24%) !important; background: #10364b !important; color: #8beaf0 !important; }

.book-cover-img {
  width: 100%;
  max-height: 420px;
  object-fit: cover;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
}

.book-cover-fallback {
  width: 100%;
  height: 340px;
  background-color: #f8f9fa;
  border: 1px dashed #dee2e6;
}

.category-chip {
  transition: all 0.2s ease;
}

.category-chip:hover {
  background-color: #0d8299 !important;
  color: #ffffff !important;
  border-color: #20bfd0 !important;
}

.book-detail-view :deep(.bg-light) { border-color: rgb(119 177 202 / 18%) !important; background: #0a2338 !important; }
.book-detail-view :deep(.borrow-rules-note) { color: #a9bfce !important; }
.book-detail-view :deep(.book-additional-section) { border-color: rgb(119 177 202 / 18%) !important; }
.book-detail-view :deep(.nav-tabs) { border-color: rgb(119 177 202 / 20%); }
.book-detail-view :deep(.nav-tabs .nav-link) { border-color: transparent; color: #9eb4c3; }
.book-detail-view :deep(.nav-tabs .nav-link:hover) { border-color: rgb(119 177 202 / 20%); color: #72e5ed; }
.book-detail-view :deep(.nav-tabs .nav-link.active) { border-color: rgb(119 177 202 / 20%) rgb(119 177 202 / 20%) #081d31; background: #081d31; color: #72e5ed; }
.book-detail-view :deep(.form-control),
.book-detail-view :deep(.form-select) { border-color: rgb(119 177 202 / 24%); background-color: #06172a; color: #e6f4fb; }
.book-detail-view :deep(.form-control::placeholder) { color: #819aab; }
.book-detail-view :deep(.form-control:focus),
.book-detail-view :deep(.form-select:focus) { border-color: #35cddd; box-shadow: 0 0 0 .2rem rgb(40 201 216 / 15%); }
.book-detail-view :deep(.btn-primary) { border-color: #20bfd0; background: linear-gradient(105deg, #21cabb, #29c3e9); color: #03253a; font-weight: 700; }
.book-detail-view :deep(.btn-primary:hover) { border-color: #45d7df; background: linear-gradient(105deg, #45e0cc, #5ed7f2); color: #03253a; }
.book-detail-view :deep(.btn-outline-primary) { border-color: #25bfd0; color: #6de4ed; }
.book-detail-view :deep(.btn-outline-primary:hover) { background: #0d3a50; color: #a5f3fc; }
.book-detail-view :deep(.thread-item) { border-color: rgb(119 177 202 / 18%) !important; background: #091f33 !important; color: #d5e8f1; }
.book-detail-view :deep(.thread-link) { color: #edf7fb !important; }
.book-detail-view :deep(.thread-preview),
.book-detail-view :deep(.thread-meta) { color: #a9bfce !important; }
.book-detail-view :deep(.thread-item .bg-light) { border-color: rgb(119 177 202 / 18%) !important; background: #10334a !important; color: #c7dbe7 !important; }
.book-detail-view :deep(.book-carousel-heading h2) { color: #f4fbff; }
.book-detail-view :deep(.book-carousel-controls .btn) { border-color: rgb(119 177 202 / 28%); color: #b9cfdb; }
.book-detail-view :deep(.book-carousel-controls .btn:hover) { border-color: #35cddd; background: #0d3a50; color: #72e5ed; }
.book-detail-view :deep(.book-card) { border-color: rgb(119 177 202 / 18%); background: #081d31; }
.book-detail-view :deep(.book-card-title) { color: #e8f4fa; }
.book-detail-view :deep(.book-card-title:hover) { color: #61dce8; }
.book-detail-view :deep(.rating-summary-card .rating-number) { color: #f4fbff; text-shadow: 0 0 18px rgb(74 222 238 / 18%); }
.book-detail-view :deep(.book-card-author),
.book-detail-view :deep(.rating-stars-count) { color: #9eb4c3; }
.book-detail-view :deep(.rating-stars-value) { color: #e8f4fa; }
.book-detail-view :deep(.placeholder) { background-color: #14344e; }
.book-detail-view :deep(.alert-danger) { border-color: rgb(248 113 113 / 25%); background: #351d2a; color: #ffd1d1; }
.book-detail-view :deep(.empty-state h2) { color: #e8f4fa; }
.book-detail-view :deep(.empty-state-icon) { color: #61dce8; }

.author-link:hover {
  text-decoration: underline !important;
}

.sticky-borrow-box {
  top: 90px;
}

.extra-small {
  font-size: 0.75rem;
}

.user-avatar {
  width: 36px;
  height: 36px;
  font-size: 0.875rem;
}

@media (min-width: 576px) {
  .border-end-sm {
    border-right: 1px solid #dee2e6;
  }
}
</style>
