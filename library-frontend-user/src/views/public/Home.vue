<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useToast } from 'vue-toastification';
import { useAuthStore } from '@/stores/auth.store';
import { useCartStore } from '@/stores/cart.store';
import EmptyState from '@/components/common/EmptyState.vue';
import SkeletonCard from '@/components/common/SkeletonCard.vue';
import bookService from '@/services/book.service';
import recommendationCacheService from '@/services/recommendation-cache.service';
import searchHistoryService from '@/services/search-history.service';
import catalogService from '@/services/catalog.service';
import forumService from '@/services/forum.service';
import ThreadItem from '@/components/forum/ThreadItem.vue';
import BookCard from '@/components/book/BookCard.vue';
import { cloudinaryThumb } from '@/utils/image';

const router = useRouter();
const toast = useToast();
const authStore = useAuthStore();
const cartStore = useCartStore();
const aiFeaturesEnabled = import.meta.env.VITE_AI_FEATURES_ENABLED === 'true';
const homeBooks = ref({ newest: [], popular: [], topRated: [], recommended: [] });
const featuredNewBook = computed(() => homeBooks.value.newest[0] || null);
const supportingNewBooks = computed(() => homeBooks.value.newest.slice(1, 5));
const popularBooks = computed(() => homeBooks.value.popular.slice(0, 6));
const topRatedBooks = computed(() => homeBooks.value.topRated
  .filter((book) => Number(book.ratingCount) > 0)
  .slice(0, 6));
const recommendationPanelOpen = ref(false);
const recommendationsLoading = ref(false);
const recommendationsError = ref('');
const categories = ref([]);
const featuredThreads = ref([]);
const loading = ref(true);
const error = ref('');
const searchQuery = ref('');
const semanticSearchEnabled = ref(false);
const suggestions = ref([]);
const suggestionsOpen = ref(false);
const suggestionsLoading = ref(false);
const suggestionsError = ref(false);
const activeSuggestion = ref(-1);
const searchHistory = ref([]);
const historyOpen = ref(false);
const isReader = computed(() => authStore.isAuthenticated && authStore.role === 'reader');
const homeIsEmpty = computed(() => (
  homeBooks.value.newest.length === 0
  && homeBooks.value.popular.length === 0
  && homeBooks.value.topRated.length === 0
  && categories.value.length === 0
));
const quickCategories = computed(() => categories.value.slice(0, 5));
let searchTimer;
let suggestionRequestId = 0;

async function loadHome() {
  loading.value = true;
  error.value = '';
  try {
    const [booksResult, categoriesResult, forumResult] = await Promise.all([
      bookService.getHomeBooks(),
      catalogService.getCategories({ all: true }),
      forumService.getThreads({ sort: 'popular', limit: 3 }).catch(() => ({ threads: [] })),
    ]);
    homeBooks.value = {
      newest: booksResult.newest || [],
      popular: booksResult.popular || [],
      topRated: booksResult.topRated || [],
      recommended: [],
    };
    categories.value = categoriesResult.categories || [];
    featuredThreads.value = forumResult?.threads || [];
  } catch (requestError) {
    error.value = requestError.response?.data?.message || 'Không tải được dữ liệu trang chủ. Vui lòng thử lại.';
  } finally {
    loading.value = false;
  }
}

async function openRecommendations() {
  if (!aiFeaturesEnabled) return;
  recommendationPanelOpen.value = true;
  if (!authStore.isAuthenticated || authStore.role !== 'reader') {
    router.push({ name: 'login', query: { redirect: '/' } });
    return;
  }
  if (recommendationsLoading.value) return;
  const userId = authStore.user?._id;
  const cachedRecommendations = recommendationCacheService.get(userId);
  if (cachedRecommendations) {
    homeBooks.value.recommended = cachedRecommendations;
    return;
  }
  recommendationsLoading.value = true;
  recommendationsError.value = '';
  try {
    homeBooks.value.recommended = await recommendationCacheService.load(
      userId,
      async () => bookService.getPersonalRecommendations(),
    );
  } catch (requestError) {
    recommendationsError.value = requestError.response?.data?.message || 'Chưa tải được sách gợi ý. Vui lòng thử lại.';
  } finally {
    recommendationsLoading.value = false;
  }
}

function closeRecommendations() {
  recommendationPanelOpen.value = false;
}

function handleRecommendationKeydown(event) {
  if (event.key === 'Escape') closeRecommendations();
}

async function loadSuggestions(query) {
  const requestId = ++suggestionRequestId;
  const normalizedQuery = query.trim();
  if (normalizedQuery.length < 2) {
    suggestions.value = [];
    suggestionsLoading.value = false;
    suggestionsError.value = false;
    return;
  }

  suggestionsLoading.value = true;
  suggestionsError.value = false;
  suggestionsOpen.value = true;
  try {
    const result = await bookService.suggestBooks(normalizedQuery);
    if (requestId !== suggestionRequestId) return;
    suggestions.value = result;
    activeSuggestion.value = -1;
  } catch {
    if (requestId !== suggestionRequestId) return;
    suggestions.value = [];
    suggestionsError.value = true;
  } finally {
    if (requestId === suggestionRequestId) suggestionsLoading.value = false;
  }
}

async function loadSearchHistory() {
  searchHistory.value = await searchHistoryService.load(isReader.value);
}

async function handleSearchFocus() {
  if (searchQuery.value.trim().length >= 2) {
    historyOpen.value = false;
    suggestionsOpen.value = suggestions.value.length > 0 || suggestionsLoading.value;
    return;
  }
  await loadSearchHistory();
  historyOpen.value = searchHistory.value.length > 0;
}

function chooseHistoryItem(item) {
  if (!item?.query) return;
  searchQuery.value = item.query;
  historyOpen.value = false;
  submitSearch();
}

async function removeHistoryItem(item) {
  searchHistory.value = searchHistory.value.filter((entry) => entry.query !== item.query);
  if (searchHistory.value.length === 0) historyOpen.value = false;
  await searchHistoryService.remove(item, isReader.value);
}

async function clearAllHistory() {
  searchHistory.value = [];
  historyOpen.value = false;
  await searchHistoryService.clearAll(isReader.value);
}

function handleSearchInput() {
  clearTimeout(searchTimer);
  suggestionRequestId += 1;
  suggestions.value = [];
  suggestionsError.value = false;
  if (searchQuery.value.trim().length < 2) {
    suggestionsOpen.value = false;
    suggestionsLoading.value = false;
    historyOpen.value = searchHistory.value.length > 0;
    suggestionRequestId += 1;
    return;
  }
  historyOpen.value = false;
  suggestionsOpen.value = true;
  suggestionsLoading.value = true;
  searchTimer = setTimeout(() => loadSuggestions(searchQuery.value), 650);
}

function submitSearch() {
  const query = searchQuery.value.trim();
  suggestionsOpen.value = false;
  historyOpen.value = false;
  if (!query) return;
  searchHistory.value = searchHistoryService.addLocal(query);
  router.push({
    name: 'books',
    query: { q: query, ...(aiFeaturesEnabled && semanticSearchEnabled.value ? { mode: 'hybrid' } : {}) },
  });
}

function chooseSuggestion(book) {
  suggestionsOpen.value = false;
  router.push({ name: 'book-detail', params: { slug: book.slug || book._id } });
}

function handleSuggestionKeydown(event) {
  if (event.key === 'Escape') {
    suggestionsOpen.value = false;
    historyOpen.value = false;
    activeSuggestion.value = -1;
    return;
  }
  if (!suggestionsOpen.value || suggestions.value.length === 0) return;
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    activeSuggestion.value = (activeSuggestion.value + 1) % suggestions.value.length;
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    activeSuggestion.value = activeSuggestion.value <= 0
      ? suggestions.value.length - 1
      : activeSuggestion.value - 1;
  } else if (event.key === 'Enter' && activeSuggestion.value >= 0) {
    event.preventDefault();
    chooseSuggestion(suggestions.value[activeSuggestion.value]);
  }
}

function closeSuggestions(event) {
  if (!event.currentTarget.contains(event.relatedTarget)) {
    suggestionsOpen.value = false;
    historyOpen.value = false;
  }
}

function openCategory(category) {
  router.push({ name: 'books', query: { category: category._id } });
}

function getBookCover(book, size = 320) {
  return cloudinaryThumb(book?.cover?.url || book?.cover, size);
}

function getPopularProgress(book) {
  const highestBorrowCount = Math.max(...popularBooks.value.map((item) => Number(item.borrowCount) || 0), 1);
  return Math.max(8, Math.round(((Number(book?.borrowCount) || 0) / highestBorrowCount) * 100));
}

function getCategoryName(book) {
  return book?.categories?.[0]?.name || 'Sách thư viện';
}

function getCategoryMeta(category) {
  const normalizedName = String(category?.name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .toLocaleLowerCase('vi-VN');
  const categoriesMeta = [
    { match: ['cong nghe', 'lap trinh', 'ky thuat'], icon: 'bi-cpu', description: 'Khám phá lập trình, phần mềm và những ý tưởng công nghệ mới.' },
    { match: ['kinh doanh', 'kinh te', 'tai chinh'], icon: 'bi-graph-up-arrow', description: 'Kiến thức quản trị, khởi nghiệp và phát triển sự nghiệp.' },
    { match: ['khoa hoc', 'tu nhien'], icon: 'bi-stars', description: 'Tìm hiểu thế giới tự nhiên qua những trang sách khám phá.' },
    { match: ['van hoc', 'tieu thuyet', 'truyen'], icon: 'bi-feather', description: 'Những câu chuyện và tác phẩm đưa trí tưởng tượng đi xa.' },
    { match: ['lich su', 'dia ly'], icon: 'bi-globe-americas', description: 'Du hành qua các thời đại, vùng đất và nền văn minh.' },
    { match: ['thieu nhi', 'tre em'], icon: 'bi-balloon', description: 'Những câu chuyện nuôi dưỡng trí tò mò và niềm vui đọc sách.' },
    { match: ['tam ly', 'ky nang', 'phat trien ban than'], icon: 'bi-compass', description: 'Gợi mở góc nhìn mới và đồng hành cùng bạn trưởng thành.' },
  ];
  const match = categoriesMeta.find((item) => item.match.some((keyword) => normalizedName.includes(keyword)));
  return {
    icon: match?.icon || 'bi-book-half',
    description: category?.description || match?.description || 'Mở rộng hiểu biết và tìm cảm hứng mới qua những cuốn sách trong chủ đề này.',
  };
}

async function handleAddToCart(book) {
  if (!book?._id) return;
  if (!authStore.isAuthenticated) {
    toast.info('Vui lòng đăng nhập để mượn sách.');
    router.push({ name: 'login', query: { redirect: '/' } });
    return;
  }
  if (authStore.role !== 'reader') {
    toast.warning('Chỉ tài khoản độc giả mới có thể mượn sách.');
    return;
  }
  if (cartStore.isInCart(book._id)) {
    toast.info(`"${book.title}" đã có trong giỏ mượn.`);
    return;
  }
  const result = await cartStore.addToCart(book._id);
  if (result.success) {
    toast.success(`Đã thêm "${book.title}" vào giỏ mượn!`);
  } else if (result.requiresAuth) {
    router.push({ name: 'login', query: { redirect: '/' } });
  } else {
    toast.error(result.message || 'Không thể thêm vào giỏ mượn');
  }
}

function handleQuickAction(action) {
  const label = action === 'cart' ? 'Giỏ mượn' : 'Kệ sách';
  toast.info(`Tính năng ${label} sẽ được kết nối trong task tương ứng.`);
}

onMounted(loadHome);
onBeforeUnmount(() => clearTimeout(searchTimer));
</script>

<template>
  <main class="home-page">
    <section
      class="home-search-section"
      aria-labelledby="home-search-title"
    >
      <div class="container home-search-content">
        <span class="home-search-eyebrow"><i
          class="bi bi-water me-2"
          aria-hidden="true"
        />Thư viện trực tuyến · Mở lối tri thức</span>
        <h1 id="home-search-title">
          Khám phá đại dương sách<br><span>theo cách của bạn</span>
        </h1>
        <p class="home-search-description">
          Tìm cuốn sách tiếp theo theo tên sách, tác giả hoặc ISBN và bắt đầu hành trình khám phá của riêng bạn.
        </p>

        <form
          class="home-search-form"
          role="search"
          @submit.prevent="submitSearch"
          @focusout="closeSuggestions"
        >
          <div class="home-search-input-wrap">
            <label
              class="visually-hidden"
              for="home-book-search"
            >Tìm sách</label>
            <i
              class="bi bi-search home-search-icon"
              aria-hidden="true"
            />
            <input
              id="home-book-search"
              v-model="searchQuery"
              class="form-control home-search-input"
              type="search"
              role="combobox"
              aria-autocomplete="list"
              aria-controls="home-book-suggestions"
              :aria-expanded="suggestionsOpen"
              :aria-activedescendant="activeSuggestion >= 0 ? `home-suggestion-${activeSuggestion}` : undefined"
              placeholder="Nhập tên sách, tác giả hoặc ISBN..."
              autocomplete="off"
              @input="handleSearchInput"
              @focus="handleSearchFocus"
              @click="handleSearchFocus"
              @keydown="handleSuggestionKeydown"
            >
            <div
              v-if="historyOpen && !suggestionsOpen && searchHistory.length"
              class="home-suggestions home-search-history list-group"
              role="listbox"
              aria-label="Lịch sử tìm kiếm gần đây"
            >
              <div class="list-group-item search-history-header">
                <span><i
                  class="bi bi-clock-history me-1"
                  aria-hidden="true"
                />Tìm kiếm gần đây</span>
                <button
                  type="button"
                  class="search-history-clear"
                  @mousedown.prevent="clearAllHistory"
                >
                  Xóa tất cả
                </button>
              </div>
              <div
                v-for="item in searchHistory"
                :key="item._id || item.query"
                class="list-group-item list-group-item-action home-suggestion search-history-row"
                role="option"
                @mousedown.prevent="chooseHistoryItem(item)"
              >
                <span class="search-history-text">
                  <i
                    class="bi bi-clock-history"
                    aria-hidden="true"
                  />
                  <span>{{ item.query }}</span>
                </span>
                <button
                  type="button"
                  class="search-history-remove"
                  :aria-label="`Xóa từ khóa ${item.query}`"
                  @mousedown.prevent.stop="removeHistoryItem(item)"
                >
                  <i
                    class="bi bi-x-lg"
                    aria-hidden="true"
                  />
                </button>
              </div>
            </div>
            <div
              v-if="suggestionsOpen"
              id="home-book-suggestions"
              class="home-suggestions list-group"
              role="listbox"
            >
              <div
                v-if="suggestionsLoading"
                class="list-group-item text-secondary"
                role="status"
              >
                Đang tìm gợi ý...
              </div>
              <div
                v-else-if="suggestionsError"
                class="list-group-item text-secondary"
                role="status"
              >
                Không tải được gợi ý. Nhấn Enter để tìm kiếm.
              </div>
              <div
                v-else-if="suggestions.length === 0"
                class="list-group-item text-secondary"
                role="status"
              >
                Chưa có gợi ý phù hợp. Nhấn Enter để tìm trong danh sách sách.
              </div>
              <button
                v-for="(book, index) in suggestions"
                :id="`home-suggestion-${index}`"
                :key="book._id"
                class="list-group-item list-group-item-action home-suggestion"
                :class="{ active: index === activeSuggestion }"
                type="button"
                role="option"
                :aria-selected="index === activeSuggestion"
                @click="chooseSuggestion(book)"
              >
                <span class="home-suggestion-title">{{ book.title }}</span>
                <span class="home-suggestion-author">{{ book.authorText || 'Chưa cập nhật tác giả' }}</span>
              </button>
            </div>
          </div>
          <button
            class="btn home-search-button"
            type="submit"
          >
            <i
              class="bi bi-search me-2"
              aria-hidden="true"
            />Tìm sách
          </button>
        </form>
        <label
          v-if="aiFeaturesEnabled"
          class="home-semantic-toggle"
        >
          <input
            v-model="semanticSearchEnabled"
            type="checkbox"
          >
          <i
            class="bi bi-stars"
            aria-hidden="true"
          />
          <span>Tìm kết hợp ngữ nghĩa và thông tin sách</span>
        </label>
        <div
          v-if="quickCategories.length"
          class="home-quick-categories"
          aria-label="Khám phá nhanh thể loại"
        >
          <span class="home-quick-label"><i
            class="bi bi-lightning-charge-fill"
            aria-hidden="true"
          /> Khám phá nhanh</span>
          <button
            v-for="category in quickCategories"
            :key="category._id"
            type="button"
            @click="openCategory(category)"
          >
            {{ category.name }}
          </button>
        </div>
      </div>
      <button
        v-if="aiFeaturesEnabled && authStore.isAuthenticated && authStore.role === 'reader'"
        type="button"
        class="home-recommendation-trigger"
        aria-haspopup="dialog"
        :aria-expanded="recommendationPanelOpen"
        @click="openRecommendations"
      >
        <i
          class="bi bi-stars"
          aria-hidden="true"
        />
        <span>Gợi ý cho tôi</span>
      </button>
    </section>

    <div class="container home-content-shell py-4">
      <div
        v-if="error"
        class="alert alert-danger d-flex flex-column flex-sm-row align-items-sm-center justify-content-between gap-2"
        role="alert"
      >
        <span>{{ error }}</span>
        <button
          class="btn btn-sm btn-outline-danger align-self-start"
          type="button"
          @click="loadHome"
        >
          Thử lại
        </button>
      </div>

      <div
        v-if="loading"
        class="home-loading"
        aria-label="Đang tải trang chủ"
        aria-busy="true"
      >
        <section
          v-for="section in 3"
          :key="section"
          class="mb-5"
        >
          <div class="placeholder-glow mb-3">
            <span class="placeholder col-3" />
          </div>
          <div class="row g-3 flex-nowrap overflow-hidden">
            <div
              v-for="card in 4"
              :key="card"
              class="col-6 col-md-3"
            >
              <SkeletonCard />
            </div>
          </div>
        </section>
        <div class="placeholder-glow mb-3">
          <span class="placeholder col-2" />
        </div>
        <div class="row g-3">
          <div
            v-for="tile in 6"
            :key="tile"
            class="col-6 col-md-4 col-lg-2"
          >
            <div class="home-category-skeleton placeholder-glow">
              <span class="placeholder col-8" />
            </div>
          </div>
        </div>
      </div>

      <template v-else-if="!error && homeIsEmpty">
        <EmptyState
          title="Thư viện chưa có dữ liệu hiển thị"
          description="Hiện chưa có sách hoặc thể loại công khai. Vui lòng quay lại sau."
          action-label="Tải lại"
          @action="loadHome"
        />
      </template>

      <template v-else-if="!error">
        <section
          v-if="featuredNewBook"
          class="home-section home-new-arrivals mb-4"
          aria-labelledby="home-new-arrivals-heading"
        >
          <header class="home-content-heading">
            <div>
              <p class="home-section-eyebrow">
                Vừa cập bến
              </p>
              <h2
                id="home-new-arrivals-heading"
                class="home-section-title mb-1"
              >
                Sách mới cập bến
              </h2>
            </div>
            <RouterLink
              :to="{ name: 'books', query: { sort: 'new' } }"
              class="home-view-all"
            >
              Khám phá sách mới <i
                class="bi bi-arrow-right"
                aria-hidden="true"
              />
            </RouterLink>
          </header>

          <div class="home-new-arrivals-grid">
            <article class="home-featured-book home-surface">
              <div class="home-featured-cover-wrap">
                <RouterLink
                  :to="{ name: 'book-detail', params: { slug: featuredNewBook.slug || featuredNewBook._id } }"
                  :aria-label="`Xem sách ${featuredNewBook.title}`"
                >
                  <img
                    v-if="getBookCover(featuredNewBook, 560)"
                    class="home-featured-cover"
                    :src="getBookCover(featuredNewBook, 560)"
                    :alt="`Bìa sách ${featuredNewBook.title}`"
                    fetchpriority="high"
                  >
                  <span
                    v-else
                    class="home-cover-fallback"
                  ><i
                    class="bi bi-book-half"
                    aria-hidden="true"
                  /></span>
                </RouterLink>
                <span class="home-featured-label"><i
                  class="bi bi-stars"
                  aria-hidden="true"
                /> Điểm mới</span>
              </div>
              <div class="home-featured-copy">
                <span class="home-category-pill">{{ getCategoryName(featuredNewBook) }}</span>
                <h3>
                  <RouterLink :to="{ name: 'book-detail', params: { slug: featuredNewBook.slug || featuredNewBook._id } }">
                    {{ featuredNewBook.title }}
                  </RouterLink>
                </h3>
                <p class="home-featured-author">
                  {{ featuredNewBook.authorText || 'Tác giả đang được cập nhật' }}
                </p>
                <p class="home-featured-description">
                  {{ featuredNewBook.description || 'Khám phá cuốn sách mới vừa có mặt trong bộ sưu tập của thư viện.' }}
                </p>
                <div class="home-featured-rating">
                  <i
                    class="bi bi-star-fill"
                    aria-hidden="true"
                  />
                  <strong>{{ Number(featuredNewBook.ratingAvg || 0).toFixed(1) }}</strong>
                  <span>({{ featuredNewBook.ratingCount || 0 }} đánh giá)</span>
                </div>
                <div class="home-featured-actions">
                  <button
                    class="btn home-primary-action"
                    type="button"
                    @click="handleAddToCart(featuredNewBook)"
                  >
                    <i
                      class="bi bi-bag-plus me-1"
                      aria-hidden="true"
                    /> Mượn ngay
                  </button>
                  <RouterLink
                    class="btn home-secondary-action"
                    :to="{ name: 'book-detail', params: { slug: featuredNewBook.slug || featuredNewBook._id } }"
                  >
                    Chi tiết sách
                  </RouterLink>
                </div>
              </div>
            </article>

            <div
              v-if="supportingNewBooks.length"
              class="home-new-book-grid"
            >
              <article
                v-for="book in supportingNewBooks"
                :key="book._id"
                class="home-new-book-card home-surface"
              >
                <RouterLink
                  class="home-new-book-cover-wrap"
                  :to="{ name: 'book-detail', params: { slug: book.slug || book._id } }"
                  :aria-label="`Xem sách ${book.title}`"
                >
                  <img
                    v-if="getBookCover(book, 300)"
                    :src="getBookCover(book, 300)"
                    :alt="`Bìa sách ${book.title}`"
                    loading="lazy"
                  >
                  <span
                    v-else
                    class="home-cover-fallback"
                  ><i
                    class="bi bi-book-half"
                    aria-hidden="true"
                  /></span>
                </RouterLink>
                <div class="home-new-book-copy">
                  <span class="home-category-pill">{{ getCategoryName(book) }}</span>
                  <RouterLink
                    class="home-new-book-title"
                    :to="{ name: 'book-detail', params: { slug: book.slug || book._id } }"
                  >
                    {{ book.title }}
                  </RouterLink>
                  <span class="home-new-book-author">{{ book.authorText || 'Đang cập nhật tác giả' }}</span>
                  <span class="home-new-book-meta"><i
                    class="bi bi-star-fill"
                    aria-hidden="true"
                  /> {{ Number(book.ratingAvg || 0).toFixed(1) }} <span>·</span> Còn {{ Number(book.availableCopies) || 0 }} quyển</span>
                </div>
              </article>
            </div>
          </div>
        </section>

        <section
          v-if="popularBooks.length"
          class="home-section mb-4"
          aria-labelledby="home-popular-heading"
        >
          <header class="home-content-heading">
            <div>
              <p class="home-section-eyebrow">
                Được độc giả lựa chọn
              </p>
              <h2
                id="home-popular-heading"
                class="home-section-title mb-1"
              >
                Mượn nhiều nhất
              </h2>
            </div>
            <span class="home-section-note"><i
              class="bi bi-bar-chart-line"
              aria-hidden="true"
            /> Theo lượt mượn</span>
          </header>
          <div class="home-popular-grid">
            <article
              v-for="(book, index) in popularBooks"
              :key="book._id"
              class="home-popular-card home-surface"
            >
              <span class="home-popular-rank">#{{ index + 1 }}</span>
              <RouterLink
                class="home-popular-cover-wrap"
                :to="{ name: 'book-detail', params: { slug: book.slug || book._id } }"
                :aria-label="`Xem sách ${book.title}`"
              >
                <img
                  v-if="getBookCover(book, 220)"
                  :src="getBookCover(book, 220)"
                  :alt="`Bìa sách ${book.title}`"
                  loading="lazy"
                >
                <span
                  v-else
                  class="home-cover-fallback"
                ><i
                  class="bi bi-book-half"
                  aria-hidden="true"
                /></span>
              </RouterLink>
              <div class="home-popular-copy">
                <span class="home-category-pill">{{ getCategoryName(book) }}</span>
                <RouterLink
                  class="home-popular-title"
                  :to="{ name: 'book-detail', params: { slug: book.slug || book._id } }"
                >
                  {{ book.title }}
                </RouterLink>
                <span class="home-popular-author">{{ book.authorText || 'Đang cập nhật tác giả' }}</span>
                <div class="home-popular-stats">
                  <span><i
                    class="bi bi-star-fill"
                    aria-hidden="true"
                  /> {{ Number(book.ratingAvg || 0).toFixed(1) }}</span>
                  <span>{{ Number(book.borrowCount) || 0 }} lượt mượn</span>
                </div>
                <div class="home-popular-stock">
                  <span class="home-stock-track"><span :style="{ width: `${getPopularProgress(book)}%` }" /></span>
                  <span :class="{ 'is-unavailable': !Number(book.availableCopies) }">{{ Number(book.availableCopies) ? `Còn ${book.availableCopies} quyển` : 'Đang chờ trả' }}</span>
                </div>
              </div>
            </article>
          </div>
        </section>

        <section
          v-if="topRatedBooks.length"
          class="home-section mb-4"
          aria-labelledby="home-top-rated-heading"
        >
          <header class="home-content-heading">
            <div>
              <p class="home-section-eyebrow">
                Được yêu thích
              </p>
              <h2
                id="home-top-rated-heading"
                class="home-section-title mb-1"
              >
                Đánh giá cao
              </h2>
            </div>
            <span class="home-section-note"><i
              class="bi bi-stars"
              aria-hidden="true"
            /> Sách được độc giả đánh giá tốt</span>
          </header>
          <div class="home-top-rated-grid">
            <article
              v-for="book in topRatedBooks"
              :key="book._id"
              class="home-top-rated-card"
            >
              <BookCard
                :book="book"
                @add-to-cart="handleAddToCart"
                @add-to-shelf="handleQuickAction('shelf')"
              />
            </article>
          </div>
        </section>

        <section
          v-if="categories.length"
          class="home-category-section home-section mb-4"
          aria-labelledby="home-categories-heading"
        >
          <header class="home-content-heading">
            <div>
              <p class="home-section-eyebrow">
                Khám phá theo lĩnh vực
              </p>
              <h2
                id="home-categories-heading"
                class="home-section-title mb-1"
              >
                Lãnh địa tri thức
              </h2>
              <p class="home-section-description mb-0">
                Chọn một chủ đề để tìm cuốn sách khơi nguồn cảm hứng tiếp theo.
              </p>
            </div>
            <RouterLink
              :to="{ name: 'books' }"
              class="home-view-all"
            >
              Tất cả thể loại <i
                class="bi bi-arrow-right"
                aria-hidden="true"
              />
            </RouterLink>
          </header>
          <div class="home-category-grid">
            <button
              v-for="category in categories"
              :key="category._id"
              class="home-category-card"
              type="button"
              @click="openCategory(category)"
            >
              <span class="home-category-icon"><i
                class="bi"
                :class="getCategoryMeta(category).icon"
                aria-hidden="true"
              /></span>
              <span class="home-category-copy"><strong>{{ category.name }}</strong><span>{{ getCategoryMeta(category).description }}</span></span>
              <i
                class="bi bi-arrow-up-right home-category-arrow"
                aria-hidden="true"
              />
            </button>
          </div>
        </section>
        <div class="row g-3">
          <div class="col-md-6">
            <section
              class="home-forum-section home-surface h-100 p-3 rounded-3"
              aria-labelledby="home-forum-heading"
            >
              <div class="d-flex align-items-center justify-content-between mb-3">
                <h2
                  id="home-forum-heading"
                  class="h5 fw-bold mb-0 d-flex align-items-center gap-2"
                >
                  <i
                    class="bi bi-chat-quote-fill"
                    aria-hidden="true"
                  />
                  <span>Chủ đề diễn đàn nổi bật</span>
                </h2>
                <RouterLink
                  :to="{ name: 'forum' }"
                  class="home-view-all text-decoration-none fs-xs fw-medium d-inline-flex align-items-center gap-1"
                >
                  <span>Xem tất cả</span>
                  <i
                    class="bi bi-arrow-right"
                    aria-hidden="true"
                  />
                </RouterLink>
              </div>

              <div
                v-if="featuredThreads.length > 0"
                class="featured-threads-list"
              >
                <ThreadItem
                  v-for="thread in featuredThreads"
                  :key="thread._id"
                  :thread="thread"
                  compact
                  :show-category="true"
                />
              </div>

              <p
                v-else
                class="text-secondary mb-0 fs-sm"
              >
                Chưa có chủ đề thảo luận nào. Hãy ghé thăm
                <RouterLink :to="{ name: 'forum' }">
                  Diễn đàn
                </RouterLink>
                để mở đầu chủ đề đầu tiên!
              </p>
            </section>
          </div>
          <div class="col-md-6">
            <section
              class="home-guide-section home-surface h-100"
              aria-labelledby="home-guide-heading"
            >
              <div class="home-guide-heading">
                <span class="home-guide-icon"><i
                  class="bi bi-compass"
                  aria-hidden="true"
                /></span>
                <div>
                  <p class="home-section-eyebrow mb-1">
                    Bắt đầu hành trình đọc
                  </p>
                  <h2 id="home-guide-heading">
                    Khám phá thư viện
                  </h2>
                </div>
              </div>
              <div class="home-guide-steps">
                <div><span>01</span><p><strong>Tìm cuốn sách bạn cần</strong><small>Lọc theo tên sách, tác giả hoặc thể loại.</small></p></div>
                <div><span>02</span><p><strong>Gửi yêu cầu mượn</strong><small>Thêm sách vào giỏ và theo dõi trạng thái xử lý.</small></p></div>
                <div><span>03</span><p><strong>Luôn cập nhật</strong><small>Thông báo cá nhân được gửi khi có thay đổi về phiếu mượn.</small></p></div>
              </div>
              <RouterLink
                :to="{ name: 'books' }"
                class="home-guide-link"
              >
                Đến danh mục sách <i
                  class="bi bi-arrow-right"
                  aria-hidden="true"
                />
              </RouterLink>
            </section>
          </div>
        </div>
      </template>
    </div>
  </main>
  <Teleport to="body">
    <Transition name="recommendation-drawer">
      <div
        v-if="aiFeaturesEnabled && recommendationPanelOpen"
        class="recommendation-backdrop"
        @click.self="closeRecommendations"
        @keydown="handleRecommendationKeydown"
      >
        <aside
          class="recommendation-drawer"
          role="dialog"
          aria-modal="true"
          aria-labelledby="recommendation-title"
        >
          <header class="recommendation-drawer-header">
            <div>
              <span class="recommendation-kicker"><i
                class="bi bi-water"
                aria-hidden="true"
              /> Gợi ý cá nhân</span>
              <h2 id="recommendation-title">
                Sách dành cho bạn
              </h2>
              <p>Tính khi đăng nhập, giữ nguyên trong phiên; thay đổi kệ và đánh giá có hiệu lực ở lần đăng nhập sau.</p>
            </div>
            <button
              type="button"
              class="recommendation-close"
              aria-label="Đóng gợi ý"
              @click="closeRecommendations"
            >
              <i
                class="bi bi-x-lg"
                aria-hidden="true"
              />
            </button>
          </header>
          <div class="recommendation-drawer-body">
            <div
              v-if="recommendationsLoading"
              class="recommendation-state"
              role="status"
            >
              <span
                class="spinner-border spinner-border-sm text-info"
                aria-hidden="true"
              /> Đang chọn sách phù hợp...
            </div>
            <div
              v-else-if="recommendationsError"
              class="recommendation-state recommendation-error"
              role="alert"
            >
              <i
                class="bi bi-exclamation-circle"
                aria-hidden="true"
              />
              <span>{{ recommendationsError }}</span>
              <button
                type="button"
                class="btn btn-sm btn-outline-info"
                @click="openRecommendations"
              >
                Thử lại
              </button>
            </div>
            <div
              v-else-if="homeBooks.recommended.length"
              class="recommendation-book-list"
            >
              <article
                v-for="book in homeBooks.recommended"
                :key="book._id"
                class="recommendation-book-card"
              >
                <BookCard
                  :book="book"
                  @add-to-cart="handleAddToCart"
                  @add-to-shelf="handleQuickAction('shelf')"
                />
              </article>
            </div>
            <div
              v-else
              class="recommendation-state recommendation-empty"
            >
              <i
                class="bi bi-book-half"
                aria-hidden="true"
              />
              <strong>Chưa có sách phù hợp để gợi ý</strong>
              <span>Hãy khám phá sách, mượn và đánh giá để nhận gợi ý cá nhân hơn.</span>
            </div>
          </div>
        </aside>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.home-page { min-height: 100%; background: #041426; color: #e6f4fb; }
.home-search-section { position: relative; display: grid; min-height: clamp(23rem, 42vw, 31rem); place-items: center; overflow: visible; padding: clamp(2.75rem, 5.5vw, 4.75rem) 0 clamp(2.35rem, 4vw, 3.5rem); isolation: isolate; background: #03172a; }
.home-search-section::before,
.home-search-section::after { position: absolute; z-index: -1; content: ''; inset: 0; pointer-events: none; }
.home-search-section::before { background-image: linear-gradient(180deg, rgb(2 13 25 / 34%), rgb(2 13 25 / 20%) 46%, #041426 100%), url('@/assets/images/ocean-home-search.png'); background-position: center 44%; background-size: cover; }
.home-search-section::after { background: radial-gradient(ellipse at 50% 44%, rgb(4 20 38 / 14%), rgb(4 20 38 / 48%) 72%); }
.home-search-content { position: relative; max-width: 62rem; text-align: center; }
.home-search-eyebrow,
.home-section-eyebrow { display: inline-flex; align-items: center; color: #6de7ef; font-size: .76rem; font-weight: 800; letter-spacing: .12em; text-transform: uppercase; }
.home-search-eyebrow { margin-bottom: .85rem; padding: .38rem .7rem; border: 1px solid rgb(91 212 230 / 24%); border-radius: 999px; background: rgb(3 26 45 / 60%); backdrop-filter: blur(8px); }
.home-search-content h1 { margin: 0 auto .8rem; color: #f5fbff; font-size: clamp(2rem, 4.3vw, 3.45rem); font-weight: 800; letter-spacing: -.045em; line-height: 1.08; text-shadow: 0 .25rem 2rem rgb(0 9 20 / 55%); }
.home-search-content h1 span { color: #6ce4ed; }
.home-search-description { max-width: 40rem; margin: 0 auto 1.3rem; color: #d0e4ef; font-size: clamp(.92rem, 1.3vw, 1.02rem); line-height: 1.6; text-shadow: 0 2px 12px rgb(0 9 20 / 70%); }
.home-search-form { display: flex; align-items: stretch; gap: .6rem; max-width: 46rem; margin: 0 auto; padding: .35rem; border: 1px solid rgb(66 215 232 / 56%); border-radius: .9rem; background: rgb(3 19 34 / 88%); box-shadow: 0 0 0 .2rem rgb(44 204 224 / 10%), 0 1rem 2.5rem rgb(0 8 20 / 35%); backdrop-filter: blur(12px); }
.home-search-input-wrap { position: relative; flex: 1; min-width: 0; }
.home-search-icon { position: absolute; z-index: 1; top: 50%; left: 1rem; color: #59dce9; font-size: 1rem; pointer-events: none; transform: translateY(-50%); }
.home-search-input { min-height: 2.8rem; padding-left: 2.8rem; border: 0; border-radius: .65rem; background: transparent; color: #f3fbff; font-size: .94rem; text-align: left; box-shadow: none; }
.home-search-input::placeholder { color: #91aaba; }
.home-search-input:focus { background: transparent; color: #f3fbff; box-shadow: none; }
.home-search-input::-webkit-search-cancel-button { filter: invert(1); }
.home-search-form:has(.home-suggestions) { position: relative; z-index: 20; }
.home-search-input-wrap:has(.home-suggestions) { z-index: 12; }
.home-search-input-wrap:has(.home-suggestions) .home-search-input { border-radius: .65rem .65rem 0 0; }
.home-search-button { min-width: 8.5rem; border: 0; border-radius: .65rem; background: linear-gradient(105deg, #21cabb, #29c3e9); color: #03253a; font-weight: 800; }
.home-search-button:hover { background: linear-gradient(105deg, #45e0cc, #5ed7f2); color: #03253a; }
.home-recommendation-trigger { position: absolute; z-index: 2; right: max(1.5rem, calc((100vw - 1200px) / 2)); bottom: 1.25rem; display: inline-flex; align-items: center; justify-content: center; gap: .5rem; margin: 0; padding: .55rem 1rem; border: 1px solid rgb(90 220 234 / 48%); border-radius: 999px; background: rgb(5 35 55 / 88%); color: #a8f3f6; font-weight: 700; box-shadow: 0 .4rem 1.2rem rgb(0 8 20 / 20%); transition: background .2s ease, transform .2s ease, border-color .2s ease; }
.home-recommendation-trigger:hover { border-color: #6de7ef; background: rgb(12 66 83 / 92%); transform: translateY(-1px); }
.home-recommendation-trigger i { color: #62e3ec; }
.home-semantic-toggle { display: inline-flex; align-items: center; gap: .45rem; margin: .65rem auto 0; color: #b7d4e0; font-size: .88rem; cursor: pointer; }
.home-semantic-toggle input { accent-color: #30cad5; }
.home-semantic-toggle i { color: #69e1ec; }
.home-quick-categories { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: .5rem; margin-top: 1rem; }
.home-quick-label,
.home-quick-categories button { display: inline-flex; align-items: center; gap: .35rem; min-height: 2rem; padding: .3rem .7rem; border: 1px solid rgb(119 177 202 / 20%); border-radius: 999px; background: rgb(4 25 43 / 72%); color: #c7dbe7; font-size: .78rem; backdrop-filter: blur(8px); }
.home-quick-label { color: #66dfe9; }
.home-quick-categories button { cursor: pointer; transition: border-color .18s ease, color .18s ease, background .18s ease; }
.home-quick-categories button:hover { border-color: #36cddd; background: rgb(11 70 91 / 76%); color: #fff; }
.home-category-section { padding-bottom: .75rem; }
.home-content-heading { display: flex; align-items: end; justify-content: space-between; gap: .8rem; margin-bottom: .9rem; }
.home-section-eyebrow { margin-bottom: .4rem; font-size: .68rem; }
.home-section-title { color: #f4fbff; font-size: clamp(1.25rem, 2vw, 1.55rem); font-weight: 800; letter-spacing: -.025em; }
.home-section-description { color: #9eb5c5; font-size: .9rem; }
.home-section-note { display: inline-flex; align-items: center; gap: .45rem; color: #a9c4d2; font-size: .8rem; }
.home-section-note i { color: #62dce8; }
.home-view-all { display: inline-flex; align-items: center; gap: .45rem; color: #5edce9; font-size: .86rem; text-decoration: none; white-space: nowrap; }
.home-view-all:hover { color: #a5f3fc; }
.home-new-arrivals-grid { display: grid; min-height: 22rem; grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr); gap: .8rem; }
.home-featured-book { display: grid; min-width: 0; grid-template-columns: minmax(8rem, .65fr) minmax(0, 1fr); gap: 1rem; padding: .9rem; }
.home-featured-cover-wrap { position: relative; min-width: 0; overflow: hidden; border: 1px solid rgb(119 177 202 / 20%); border-radius: .85rem; background: #0b263d; }
.home-featured-cover-wrap > a { display: grid; height: 100%; min-height: 19rem; place-items: center; }
.home-featured-cover { width: 100%; height: 100%; max-height: 24rem; object-fit: contain; }
.home-featured-label { position: absolute; top: .7rem; left: .7rem; display: inline-flex; align-items: center; gap: .35rem; padding: .3rem .55rem; border: 1px solid rgb(93 224 231 / 30%); border-radius: 999px; background: rgb(4 28 44 / 88%); color: #7ce8ec; font-size: .7rem; font-weight: 750; }
.home-cover-fallback { display: grid; width: 100%; height: 100%; min-height: 9rem; place-items: center; background: linear-gradient(145deg, #10354a, #09233a); color: #6bdde8; font-size: 2rem; }
.home-featured-copy { display: flex; min-width: 0; flex-direction: column; align-items: flex-start; justify-content: center; padding: .5rem .4rem .5rem 0; }
.home-category-pill { display: inline-flex; max-width: 100%; overflow: hidden; padding: .25rem .55rem; border: 1px solid rgb(68 207 219 / 24%); border-radius: 999px; background: rgb(20 117 139 / 15%); color: #78e5ec; font-size: .68rem; font-weight: 700; text-overflow: ellipsis; white-space: nowrap; }
.home-featured-copy h3 { margin: .5rem 0 .2rem; font-size: clamp(1.05rem, 1.55vw, 1.35rem); font-weight: 800; line-height: 1.3; }
.home-featured-copy h3 a,
.home-new-book-title,
.home-popular-title { color: #f1f8fc; text-decoration: none; }
.home-featured-copy h3 a:hover,
.home-new-book-title:hover,
.home-popular-title:hover { color: #63e0e9; }
.home-featured-author { margin: 0 0 .6rem; color: #8faebe; font-size: .82rem; }
.home-featured-description { display: -webkit-box; overflow: hidden; margin: 0; color: #b3c8d4; font-size: .78rem; line-height: 1.55; -webkit-box-orient: vertical; -webkit-line-clamp: 3; }
.home-featured-rating { display: flex; align-items: center; gap: .35rem; margin-top: .85rem; color: #f6c85f; font-size: .82rem; }
.home-featured-rating span { color: #9eb4c3; }
.home-featured-actions { display: flex; flex-wrap: wrap; gap: .55rem; margin-top: auto; padding-top: 1rem; }
.home-primary-action { border: 0; border-radius: .65rem; background: linear-gradient(105deg, #21cabb, #29c3e9); color: #03253a; font-weight: 800; }
.home-primary-action:hover { background: #68e3e6; color: #03253a; }
.home-secondary-action { border: 1px solid rgb(119 177 202 / 30%); border-radius: .65rem; color: #d6eaf2; }
.home-secondary-action:hover { border-color: #4bd1df; color: #6ce4ed; }
.home-new-book-grid { display: grid; min-width: 0; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-rows: repeat(2, minmax(0, 1fr)); gap: .65rem; }
.home-new-book-card { display: flex; min-width: 0; min-height: 0; gap: .6rem; padding: .55rem; }
.home-new-book-cover-wrap { display: block; width: 38%; min-width: 5.3rem; overflow: hidden; border-radius: .6rem; background: #0c263d; }
.home-new-book-cover-wrap img { display: block; width: 100%; height: 100%; min-height: 7.8rem; object-fit: cover; }
.home-new-book-copy { display: flex; min-width: 0; flex: 1; flex-direction: column; align-items: flex-start; gap: .45rem; }
.home-new-book-title { display: -webkit-box; overflow: hidden; font-size: .88rem; font-weight: 750; line-height: 1.4; -webkit-box-orient: vertical; -webkit-line-clamp: 3; }
.home-new-book-author { overflow: hidden; max-width: 100%; color: #9eb4c3; font-size: .74rem; text-overflow: ellipsis; white-space: nowrap; }
.home-new-book-meta { display: flex; align-items: center; gap: .3rem; margin-top: auto; color: #f4c55c; font-size: .72rem; }
.home-new-book-meta span { color: #718d9e; }
.home-new-book-meta :last-child { color: #8ecdb6; }
.home-popular-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .65rem; }
.home-popular-card { position: relative; display: flex; min-width: 0; min-height: 8.5rem; gap: .7rem; padding: .65rem; }
.home-popular-rank { position: absolute; z-index: 1; top: .55rem; left: .55rem; display: grid; width: 1.75rem; height: 1.75rem; place-items: center; border: 1px solid rgb(255 215 112 / 35%); border-radius: .55rem; background: #19384a; color: #ffdc7d; font-size: .72rem; font-weight: 800; }
.home-popular-cover-wrap { display: block; width: 4.5rem; flex: 0 0 4.5rem; overflow: hidden; border: 1px solid rgb(119 177 202 / 18%); border-radius: .65rem; background: #0c263d; }
.home-popular-cover-wrap img { display: block; width: 100%; height: 100%; min-height: 7rem; object-fit: cover; }
.home-popular-copy { display: flex; min-width: 0; flex: 1; flex-direction: column; align-items: flex-start; gap: .35rem; }
.home-popular-title { display: -webkit-box; overflow: hidden; font-size: .84rem; font-weight: 750; line-height: 1.35; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.home-popular-author { overflow: hidden; max-width: 100%; color: #9eb4c3; font-size: .73rem; text-overflow: ellipsis; white-space: nowrap; }
.home-popular-stats { display: flex; width: 100%; justify-content: space-between; gap: .4rem; margin-top: auto; color: #a9bfce; font-size: .7rem; }
.home-popular-stats span:first-child { color: #f4c55c; white-space: nowrap; }
.home-popular-stock { display: flex; width: 100%; align-items: center; gap: .45rem; color: #8fd7b6; font-size: .68rem; white-space: nowrap; }
.home-popular-stock > span:last-child { overflow: hidden; text-overflow: ellipsis; }
.home-popular-stock .is-unavailable { color: #ff9da8; }
.home-stock-track { height: .22rem; flex: 1; overflow: hidden; border-radius: 1rem; background: #1b3d50; }
.home-stock-track > span { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, #24c6b5, #57e0d4); }
.home-top-rated-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .75rem; }
.home-top-rated-card :deep(.book-card) { display: grid; min-height: 10rem; grid-template-columns: minmax(5rem, .36fr) minmax(0, 1fr); border-color: rgb(119 177 202 / 18%); border-radius: .8rem; background: #081d31; box-shadow: 0 .35rem 1rem rgb(0 8 20 / 18%); }
.home-top-rated-card :deep(.book-card-cover-wrap) { min-height: 10rem; background: #0c263d; }
.home-top-rated-card :deep(.book-card-cover) { height: 100%; min-height: 10rem; aspect-ratio: auto; object-fit: cover; }
.home-top-rated-card :deep(.book-card-content) { position: relative; padding: .65rem .65rem 2.25rem; }
.home-top-rated-card :deep(.book-availability) { position: absolute; right: .65rem; bottom: .6rem; }
.home-top-rated-card :deep(.book-card-title) { min-height: auto; font-size: .84rem; }
.home-top-rated-card :deep(.book-card-author) { margin: .25rem 0 .45rem; font-size: .72rem; }
.home-top-rated-card :deep(.book-card-title) { color: #e8f4fa; }
.home-top-rated-card :deep(.book-card-title:hover) { color: #61dce8; }
.home-top-rated-card :deep(.book-card-author),
.home-top-rated-card :deep(.rating-stars-count) { color: #9eb4c3; }
.home-top-rated-card :deep(.rating-stars-value) { color: #e8f4fa; }
.home-top-rated-card :deep(.book-card-action) { border-color: rgb(119 177 202 / 22%); background: #09253b; color: #67dfe9; }
.home-top-rated-card :deep(.book-card-action:hover) { background: #16aabd; color: #03172a; }
.home-category-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: .85rem; }
.home-category-card { position: relative; display: flex; min-height: 9.5rem; align-items: flex-start; gap: .9rem; padding: 1.15rem; overflow: hidden; border: 1px solid rgb(105 164 190 / 17%); border-radius: .9rem; background: linear-gradient(145deg, #0a2135, #071a2d); color: #e8f4fa; text-align: left; cursor: pointer; transition: border-color .2s ease, transform .2s ease, box-shadow .2s ease; }
.home-category-card::after { position: absolute; right: -2rem; bottom: -3rem; width: 7rem; height: 7rem; border-radius: 50%; background: rgb(23 184 205 / 7%); content: ''; transition: transform .2s ease; }
.home-category-card:hover,
.home-category-card:focus-visible { border-color: rgb(61 209 225 / 58%); box-shadow: 0 .75rem 2rem rgb(0 8 20 / 28%); transform: translateY(-3px); }
.home-category-card:hover::after { transform: scale(1.4); }
.home-category-icon { display: grid; width: 2.65rem; height: 2.65rem; flex: 0 0 2.65rem; place-items: center; border: 1px solid rgb(74 214 229 / 20%); border-radius: .75rem; background: linear-gradient(145deg, rgb(22 192 210 / 18%), rgb(20 65 92 / 48%)); color: #64e1eb; font-size: 1.2rem; }
.home-category-copy { display: grid; gap: .45rem; min-width: 0; padding-top: .1rem; }
.home-category-copy strong { color: #f0f8fc; font-size: .95rem; line-height: 1.35; }
.home-category-copy > span { color: #9eb4c3; font-size: .78rem; line-height: 1.5; }
.home-category-arrow { position: absolute; right: 1rem; bottom: .9rem; color: #55d8e6; font-size: .9rem; }
.home-category-empty { color: #9eb4c3; }
.recommendation-backdrop { position: fixed; z-index: 1200; inset: 0; display: flex; justify-content: flex-end; background: rgb(0 8 18 / 62%); backdrop-filter: blur(3px); }
.recommendation-drawer { display: flex; width: min(34rem, 100%); height: 100%; flex-direction: column; border-left: 1px solid rgb(91 212 230 / 22%); background: linear-gradient(165deg, #09243a, #041426 75%); color: #e6f4fb; box-shadow: -1rem 0 3rem rgb(0 6 15 / 42%); }
.recommendation-drawer-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem; padding: 1.5rem; border-bottom: 1px solid rgb(119 177 202 / 18%); }
.recommendation-kicker { display: inline-flex; align-items: center; gap: .4rem; color: #62dce8; font-size: .72rem; font-weight: 800; letter-spacing: .12em; text-transform: uppercase; }
.recommendation-drawer-header h2 { margin: .5rem 0 .35rem; color: #f3fbff; font-size: 1.45rem; font-weight: 800; }
.recommendation-drawer-header p { margin: 0; color: #a8bfce; font-size: .88rem; line-height: 1.5; }
.recommendation-close { display: grid; width: 2.4rem; height: 2.4rem; flex: 0 0 2.4rem; place-items: center; border: 1px solid rgb(119 177 202 / 26%); border-radius: 50%; background: #0b2b42; color: #c9e1eb; }
.recommendation-close:hover { border-color: #52d6e4; color: #fff; }
.recommendation-drawer-body { flex: 1; overflow-y: auto; padding: 1rem 1.25rem 1.5rem; }
.recommendation-book-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem; }
.recommendation-book-card :deep(.book-card) { height: 100%; border-color: rgb(119 177 202 / 20%); background: #081d31; }
.recommendation-book-card :deep(.book-card-title) { color: #e8f4fa; }
.recommendation-book-card :deep(.book-card-title:hover) { color: #61dce8; }
.recommendation-book-card :deep(.book-card-author),
.recommendation-book-card :deep(.rating-stars-count) { color: #a9bfce; }
.recommendation-book-card :deep(.rating-stars-value) { color: #e8f4fa; }
.recommendation-book-card :deep(.book-card-cover-wrap),
.recommendation-book-card :deep(.book-card-cover-fallback) { background: #0c263d; }
.recommendation-book-card :deep(.book-card-cover-fallback) { color: #b9cfdb; }
.recommendation-book-card :deep(.book-card-cover-link) { text-decoration: none; }
.recommendation-state { display: flex; min-height: 12rem; flex-direction: column; align-items: center; justify-content: center; gap: .75rem; color: #b8cfdb; text-align: center; }
.recommendation-empty > i { color: #59dce9; font-size: 2rem; }
.recommendation-empty strong { color: #edf8fc; }
.recommendation-error { color: #ffc4c4; }
.recommendation-drawer-enter-active, .recommendation-drawer-leave-active { transition: opacity .22s ease; }
.recommendation-drawer-enter-active .recommendation-drawer, .recommendation-drawer-leave-active .recommendation-drawer { transition: transform .25s ease; }
.recommendation-drawer-enter-from, .recommendation-drawer-leave-to { opacity: 0; }
.recommendation-drawer-enter-from .recommendation-drawer, .recommendation-drawer-leave-to .recommendation-drawer { transform: translateX(100%); }
.home-surface { border: 1px solid rgb(105 164 190 / 17%); background: linear-gradient(145deg, #081d31, #06182a); box-shadow: 0 .75rem 2rem rgb(0 8 20 / 18%); }
.home-forum-section h2 { color: #edf7fb; }
.home-forum-section :deep(.thread-item) { border-color: rgb(119 177 202 / 18%) !important; background: #091f33 !important; color: #d5e8f1; }
.home-forum-section :deep(.thread-link) { color: #edf7fb !important; }
.home-forum-section :deep(.thread-link:hover) { color: #65dfe9 !important; }
.home-forum-section :deep(.thread-preview),
.home-forum-section :deep(.thread-meta) { color: #a9bfce !important; }
.home-forum-section :deep(.category-badge),
.home-forum-section :deep(.thread-item .bg-light) { border-color: rgb(119 177 202 / 18%) !important; background: #10334a !important; color: #c7dbe7 !important; }
.home-guide-section { display: flex; flex-direction: column; gap: 1rem; padding: 1.2rem; }
.home-guide-heading { display: flex; align-items: center; gap: .75rem; }
.home-guide-icon { display: grid; width: 2.5rem; height: 2.5rem; flex: 0 0 2.5rem; place-items: center; border: 1px solid rgb(74 214 229 / 20%); border-radius: .75rem; background: rgb(22 192 210 / 12%); color: #64e1eb; }
.home-guide-heading h2 { margin: 0; color: #edf7fb; font-size: 1.05rem; font-weight: 750; }
.home-guide-steps { display: grid; gap: .25rem; }
.home-guide-steps > div { display: flex; align-items: flex-start; gap: .75rem; padding: .65rem 0; border-bottom: 1px solid rgb(119 177 202 / 12%); }
.home-guide-steps > div:last-child { border-bottom: 0; }
.home-guide-steps > div > span { color: #55dbe7; font-size: .72rem; font-weight: 800; }
.home-guide-steps p { display: grid; gap: .2rem; margin: 0; }
.home-guide-steps strong { color: #e7f4f9; font-size: .82rem; }
.home-guide-steps small { color: #9eb4c3; font-size: .75rem; line-height: 1.4; }
.home-guide-link { display: inline-flex; align-items: center; gap: .45rem; margin-top: auto; color: #5edce9; font-size: .82rem; font-weight: 700; text-decoration: none; }
.home-guide-link:hover { color: #a5f3fc; }
.home-loading .placeholder { background-color: #14344e; }
.home-category-skeleton { display: grid; min-height: 8rem; place-items: center; padding: .75rem; border: 1px solid rgb(105 164 190 / 17%); border-radius: .9rem; background: #0a2135; }
.home-suggestions { position: absolute; z-index: 20; top: calc(100% + .25rem); right: 0; left: 0; max-height: 20rem; overflow-y: auto; border: 1px solid rgb(105 164 190 / 25%); border-radius: 0 0 .75rem .75rem; background: #071c30; box-shadow: 0 .75rem 2rem rgb(0 8 20 / 40%); text-align: left; }
.home-suggestions > .list-group-item { border-color: rgb(119 177 202 / 14%); background: #071c30; color: #a9bfce !important; }
.home-suggestion { display: flex; flex-direction: column; gap: .15rem; border-color: rgb(119 177 202 / 14%); background: #071c30; color: #e3f2f8; }
.home-suggestion-title { font-weight: 650; }
.home-suggestion-author { color: #9eb4c3; font-size: .875rem; }
.home-suggestion.active { border-color: #148caa; background: #0d4660; color: white; }
.home-suggestion.active .home-suggestion-author { color: #c8eaf1; }
.search-history-header { display: flex; align-items: center; justify-content: space-between; gap: .5rem; padding: .45rem .85rem; font-size: .76rem; font-weight: 700; color: #8ec5d6 !important; }
.search-history-clear { border: 0; background: transparent; color: #ff9b9b; font-size: .74rem; font-weight: 600; cursor: pointer; padding: .1rem .25rem; }
.search-history-clear:hover { text-decoration: underline; }
.search-history-row { display: flex; flex-direction: row; align-items: center; justify-content: space-between; gap: .5rem; padding: .5rem .85rem; cursor: pointer; }
.search-history-row:hover { background: #0d364f; color: #f1fbff; }
.search-history-text { display: inline-flex; align-items: center; gap: .55rem; min-width: 0; overflow: hidden; }
.search-history-text span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.search-history-text i { color: #61dce8; flex-shrink: 0; font-size: .85rem; }
.search-history-remove { display: inline-flex; align-items: center; justify-content: center; width: 1.65rem; height: 1.65rem; flex-shrink: 0; border: 0; border-radius: 50%; background: transparent; color: #8da9bb; cursor: pointer; }
.search-history-remove:hover { background: rgb(255 255 255 / 12%); color: #fff; }

@media (max-width: 991.98px) {
  .home-new-arrivals-grid { grid-template-columns: 1fr; }
  .home-featured-book { min-height: 18rem; }
  .home-featured-cover-wrap > a { min-height: 16.5rem; }
  .home-new-book-grid { min-height: 15rem; }
  .home-popular-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .home-top-rated-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .home-category-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 575.98px) {
  .home-search-section { min-height: 25.5rem; padding: 2.5rem 0 2.65rem; }
  .home-recommendation-trigger { right: 1rem; bottom: .7rem; padding: .42rem .7rem; font-size: .82rem; }
  .home-search-section::before { background-position: 54% center; }
  .home-search-content h1 { font-size: clamp(1.8rem, 8vw, 2.55rem); }
  .home-search-description { max-width: 30rem; margin-bottom: 1rem; font-size: .88rem; }
  .home-search-form { flex-direction: column; gap: .35rem; padding: .35rem; }
  .home-search-input { min-height: 2.65rem; }
  .home-search-button { min-height: 2.65rem; width: 100%; }
  .recommendation-book-list { grid-template-columns: 1fr; }
  .recommendation-drawer-header { padding: 1.2rem 1rem; }
  .recommendation-drawer-body { padding: .85rem; }
  .home-quick-categories { gap: .4rem; }
  .home-quick-label,
  .home-quick-categories button { font-size: .72rem; }
  .home-content-heading { align-items: flex-start; flex-direction: column; }
  .home-category-grid { grid-template-columns: 1fr; gap: .65rem; }
  .home-category-card { min-height: 7rem; padding: .9rem; }
  .home-featured-book { min-height: 16.5rem; grid-template-columns: minmax(5rem, .5fr) minmax(0, 1fr); gap: .65rem; padding: .65rem; }
  .home-featured-cover-wrap > a { min-height: 15rem; }
  .home-featured-description { -webkit-line-clamp: 3; }
  .home-featured-actions .btn { padding: .4rem .55rem; font-size: .78rem; }
  .home-new-book-grid { grid-template-columns: 1fr; grid-template-rows: auto; }
  .home-new-book-card { min-height: 8rem; }
  .home-new-book-cover-wrap { width: 5.5rem; flex: 0 0 5.5rem; }
  .home-new-book-cover-wrap img { min-height: 7rem; }
  .home-popular-grid,
  .home-top-rated-grid { grid-template-columns: 1fr; }
  .home-popular-card { min-height: 7.8rem; }
  .home-content-heading { align-items: flex-start; }
  .home-section-note { padding-top: .35rem; font-size: .72rem; }
}

@media (prefers-reduced-motion: reduce) {
  .home-category-card,
  .home-category-card::after,
  .home-quick-categories button { transition: none; }
}
</style>
