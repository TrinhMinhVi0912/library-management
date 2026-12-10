<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '@/stores/auth.store';
import forumService from '@/services/forum.service';
import ThreadList from '@/components/forum/ThreadList.vue';
import EmptyState from '@/components/common/EmptyState.vue';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();

const category = ref(null);
const categoryLoading = ref(true);

const threads = ref([]);
const threadsLoading = ref(true);
const loadingMore = ref(false);
const loadMoreError = ref(false);
const loadMoreSentinel = ref(null);
const meta = ref({ page: 1, limit: 10, total: 0, totalPages: 1 });
const hasMoreThreads = computed(() => meta.value.page < meta.value.totalPages);
let threadsObserver = null;
let threadRequestVersion = 0;

const currentSort = ref(route.query.sort || 'active');
const searchQuery = ref(route.query.q || '');
const inputSearch = ref(route.query.q || '');

async function fetchCategoryAndThreads() {
  categoryLoading.value = true;
  try {
    const categories = await forumService.getCategories();
    const slugOrId = String(route.params.slug);
    const matched = categories.find((c) => c.slug === slugOrId || c._id === slugOrId);

    if (!matched) {
      category.value = null;
      categoryLoading.value = false;
      return;
    }

    category.value = matched;
    categoryLoading.value = false;
    await fetchThreads();
  } catch (err) {
    console.error('Lỗi khi tải chuyên mục:', err);
    category.value = null;
    categoryLoading.value = false;
  }
}

async function fetchThreads({ append = false, retry = false } = {}) {
  if (!category.value) return;

  if (append) {
    if (loadingMore.value || threadsLoading.value || !hasMoreThreads.value || (loadMoreError.value && !retry)) return;
    loadingMore.value = true;
    loadMoreError.value = false;
  } else {
    threadRequestVersion += 1;
    threadsLoading.value = true;
    loadingMore.value = false;
    loadMoreError.value = false;
  }

  const requestVersion = threadRequestVersion;
  const requestedPage = append ? meta.value.page + 1 : 1;
  try {
    const params = {
      category: category.value._id,
      page: requestedPage,
      limit: 10,
      sort: currentSort.value,
      q: searchQuery.value.trim() || undefined,
    };
    const res = await forumService.getThreads(params);
    if (requestVersion !== threadRequestVersion) return;
    const nextThreads = res.threads || [];
    if (append) {
      const knownIds = new Set(threads.value.map((thread) => String(thread._id)));
      threads.value.push(...nextThreads.filter((thread) => !knownIds.has(String(thread._id))));
    } else {
      threads.value = nextThreads;
    }
    meta.value = res.meta || { page: requestedPage, limit: 10, total: 0, totalPages: 1 };
    loadMoreError.value = false;
  } catch (err) {
    if (requestVersion !== threadRequestVersion) return;
    console.error('Lỗi khi tải chủ đề của chuyên mục:', err);
    if (append) loadMoreError.value = true;
    else {
      threads.value = [];
      meta.value = { page: 1, limit: 10, total: 0, totalPages: 1 };
    }
  } finally {
    if (requestVersion === threadRequestVersion) {
      if (append) loadingMore.value = false;
      else threadsLoading.value = false;
    }
  }
}

function handleTabChange(tab) {
  if (currentSort.value === tab) return;
  currentSort.value = tab;
  syncQuery();
  fetchThreads();
}

function handleSearch() {
  searchQuery.value = inputSearch.value.trim();
  syncQuery();
  fetchThreads();
}

function handleClearSearch() {
  inputSearch.value = '';
  searchQuery.value = '';
  syncQuery();
  fetchThreads();
}

function syncQuery() {
  const query = {};
  if (currentSort.value && currentSort.value !== 'active') query.sort = currentSort.value;
  if (searchQuery.value) query.q = searchQuery.value;

  router.replace({ query });
}

function handleCreateThread() {
  const catId = category.value?._id;
  if (!authStore.isAuthenticated) {
    const redirect = catId ? `/forum/new?category=${catId}` : '/forum/new';
    router.push({
      name: 'login',
      query: { redirect },
    });
    return;
  }

  router.push({
    name: 'forum-new',
    query: catId ? { category: catId } : {},
  });
}

watch(
  () => route.params.slug,
  () => {
    fetchCategoryAndThreads();
  }
);

watch(
  () => route.query,
  (newQuery) => {
    const nextSort = newQuery.sort || 'active';
    const nextQuery = newQuery.q || '';
    const filtersChanged = nextSort !== currentSort.value || nextQuery !== searchQuery.value;
    currentSort.value = nextSort;
    searchQuery.value = nextQuery;
    inputSearch.value = newQuery.q || '';
    if (filtersChanged) fetchThreads();
  }
);

watch(loadMoreSentinel, (sentinel) => {
  threadsObserver?.disconnect();
  if (!sentinel || typeof IntersectionObserver === 'undefined') return;
  threadsObserver = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting) fetchThreads({ append: true });
  }, { rootMargin: '160px 0px' });
  threadsObserver.observe(sentinel);
}, { flush: 'post' });

onMounted(() => {
  fetchCategoryAndThreads();
});

onBeforeUnmount(() => threadsObserver?.disconnect());
</script>

<template>
  <div class="forum-category-page py-4">
    <div class="container">
      <!-- Breadcrumb navigation -->
      <nav
        aria-label="Đường dẫn trang"
        class="mb-3"
      >
        <ol class="breadcrumb fs-xs text-muted mb-0">
          <li class="breadcrumb-item">
            <RouterLink
              :to="{ name: 'forum' }"
              class="text-decoration-none text-secondary"
            >
              Diễn đàn
            </RouterLink>
          </li>
          <li
            class="breadcrumb-item active text-dark fw-medium"
            aria-current="page"
          >
            {{ category?.name || 'Chuyên mục' }}
          </li>
        </ol>
      </nav>

      <!-- Category Not Found State -->
      <div
        v-if="!categoryLoading && !category"
        class="card border rounded-3 p-5 bg-white shadow-sm text-center"
      >
        <EmptyState
          title="Không tìm thấy chuyên mục"
          description="Chuyên mục diễn đàn bạn đang tìm không tồn tại hoặc đã bị xóa."
          icon="bi-exclamation-triangle"
          action-label="Quay lại Diễn đàn"
          @action="router.push({ name: 'forum' })"
        />
      </div>

      <template v-else>
        <!-- Category Banner Header -->
        <header class="card border rounded-3 p-4 bg-white shadow-sm mb-4">
          <div class="d-flex flex-column flex-md-row align-items-md-center justify-content-between gap-3">
            <div>
              <div class="d-inline-flex align-items-center gap-1.5 px-2.5 py-1 rounded bg-primary-subtle text-primary fs-xs mb-2">
                <i
                  class="bi bi-tag-fill"
                  aria-hidden="true"
                />
                <span>Chuyên mục thảo luận</span>
              </div>
              <h1 class="h3 fw-bold text-dark mb-1">
                {{ category?.name || 'Đang tải chuyên mục...' }}
              </h1>
              <p class="text-secondary fs-sm mb-0">
                {{ category?.description || 'Tham gia thảo luận cùng các bạn đọc khác trong chuyên mục này.' }}
              </p>
            </div>

            <div>
              <button
                type="button"
                class="btn btn-primary d-inline-flex align-items-center gap-2 text-nowrap"
                @click="handleCreateThread"
              >
                <i
                  class="bi bi-pencil-square"
                  aria-hidden="true"
                />
                <span>Tạo chủ đề mới</span>
              </button>
            </div>
          </div>
        </header>

        <!-- Main Content Area -->
        <main>
          <!-- Toolbar: Sort Tabs + Search Input -->
          <div class="card border rounded-3 p-3 bg-white shadow-sm mb-3">
            <div class="d-flex flex-column flex-md-row align-items-md-center justify-content-between gap-3">
              <!-- Tabs -->
              <div
                class="nav nav-pills forum-tabs gap-1"
                role="tablist"
              >
                <button
                  type="button"
                  class="nav-link fs-sm py-1.5 px-3"
                  :class="{ active: currentSort === 'active' }"
                  @click="handleTabChange('active')"
                >
                  <i
                    class="bi bi-fire me-1"
                    aria-hidden="true"
                  />
                  <span>Sôi nổi</span>
                </button>

                <button
                  type="button"
                  class="nav-link fs-sm py-1.5 px-3"
                  :class="{ active: currentSort === 'latest' }"
                  @click="handleTabChange('latest')"
                >
                  <i
                    class="bi bi-clock-history me-1"
                    aria-hidden="true"
                  />
                  <span>Mới nhất</span>
                </button>

                <button
                  type="button"
                  class="nav-link fs-sm py-1.5 px-3"
                  :class="{ active: currentSort === 'popular' }"
                  @click="handleTabChange('popular')"
                >
                  <i
                    class="bi bi-heart me-1"
                    aria-hidden="true"
                  />
                  <span>Nhiều thích</span>
                </button>

                <button
                  type="button"
                  class="nav-link fs-sm py-1.5 px-3"
                  :class="{ active: currentSort === 'views' }"
                  @click="handleTabChange('views')"
                >
                  <i
                    class="bi bi-eye me-1"
                    aria-hidden="true"
                  />
                  <span>Xem nhiều</span>
                </button>
              </div>

              <!-- Search inside category -->
              <div class="search-box">
                <div class="input-group input-group-sm">
                  <span class="input-group-text bg-light border-end-0 text-muted">
                    <i
                      class="bi bi-search"
                      aria-hidden="true"
                    />
                  </span>
                  <input
                    v-model="inputSearch"
                    type="search"
                    class="form-control border-start-0 bg-light"
                    placeholder="Tìm trong chuyên mục..."
                    aria-label="Tìm kiếm trong chuyên mục này"
                    @keyup.enter="handleSearch"
                  >
                  <button
                    v-if="inputSearch"
                    type="button"
                    class="btn btn-light border border-start-0"
                    aria-label="Xóa tìm kiếm"
                    @click="handleClearSearch"
                  >
                    <i class="bi bi-x" />
                  </button>
                </div>
              </div>
            </div>

            <!-- Active search filter warning/notice -->
            <div
              v-if="searchQuery"
              class="mt-2 pt-2 border-top d-flex align-items-center justify-content-between fs-xs text-muted"
            >
              <span>Kết quả tìm kiếm cho từ khóa: <strong>"{{ searchQuery }}"</strong></span>
              <button
                type="button"
                class="btn btn-link btn-sm text-secondary p-0 fs-xs text-decoration-none"
                @click="handleClearSearch"
              >
                Xóa bộ lọc
              </button>
            </div>
          </div>

          <!-- Thread List Component -->
          <ThreadList
            :threads="threads"
            :loading="threadsLoading"
            :show-category="false"
            empty-title="Chưa có chủ đề nào trong chuyên mục này"
            empty-description="Hãy là người đầu tiên chia sẻ và mở đầu cuộc trò chuyện!"
            empty-action-label="Tạo chủ đề ngay"
            @empty-action="handleCreateThread"
          />

          <div
            ref="loadMoreSentinel"
            class="forum-load-more d-flex justify-content-center align-items-center mt-4 py-3"
            aria-live="polite"
          >
            <span
              v-if="loadingMore"
              class="text-muted small"
            >
              <span
                class="spinner-border spinner-border-sm me-2"
                aria-hidden="true"
              />Đang tải thêm bài viết…
            </span>
            <button
              v-else-if="hasMoreThreads"
              type="button"
              class="btn btn-outline-primary btn-sm"
              :disabled="loadingMore"
              @click="fetchThreads({ append: true, retry: true })"
            >
              {{ loadMoreError ? 'Thử tải lại' : 'Tải thêm bài viết' }}
            </button>
            <span
              v-else-if="!hasMoreThreads && threads.length"
              class="text-muted small"
            >
              Bạn đã xem hết bài viết.
            </span>
          </div>
        </main>
      </template>
    </div>
  </div>
</template>

<style scoped>
.forum-category-page {
  min-height: 100vh;
  background: radial-gradient(ellipse at 50% 0%, rgb(13 61 83 / 24%), transparent 42%), #041321;
  color: #d5e8f1;
}

.forum-category-page :deep(.breadcrumb-item),
.forum-category-page :deep(.breadcrumb-item.active) { color: #aac1ce !important; }
.forum-category-page :deep(.breadcrumb-item a) { color: #61dce8 !important; }
.forum-category-page :deep(.breadcrumb-item + .breadcrumb-item::before) { color: #648194; }
.forum-category-page :deep(.card) {
  border-color: rgb(111 190 215 / 25%) !important;
  background: #0c293f !important;
  color: #e0eff6;
  box-shadow: 0 0.5rem 1.5rem rgb(0 8 20 / 22%) !important;
}
.forum-category-page h1 { color: #f2f9fc !important; }
.forum-category-page .text-secondary,
.forum-category-page .text-muted { color: #b0c7d4 !important; }
.forum-category-page .bg-primary-subtle { border: 1px solid rgb(91 223 234 / 24%); background: #16405a !important; color: #8cecf1 !important; }
.forum-category-page .forum-tabs .nav-link { color: #c0d6e1; }
.forum-category-page .forum-tabs .nav-link:hover { background: #16405a; color: #f1fbff; }
.forum-category-page .forum-tabs .nav-link.active { background: #087f96; color: #fff; }
.forum-category-page .input-group-text,
.forum-category-page .form-control { border-color: rgb(111 190 215 / 30%); background: #092238 !important; color: #effaff; }
.forum-category-page .input-group-text { border-color: rgb(111 190 215 / 30%); background: #12364e !important; }
.forum-category-page .input-group-text { color: #60dce8 !important; }
.forum-category-page .form-control::placeholder { color: #a6bfcd; }
.forum-category-page .btn-light { border-color: rgb(111 190 215 / 30%); background: #16405a; color: #e0eff6; }
.forum-category-page .btn-primary { border-color: #0b91a4; background: #0b91a4; color: #fff; }
.forum-category-page .btn-primary:hover { border-color: #16adbf; background: #16adbf; }
.forum-category-page .btn-outline-primary { border-color: #2aa8bd; color: #75e3ed; }
.forum-category-page .btn-outline-primary:hover { border-color: #43d0dc; background: #154258; color: #e6fdff; }
.forum-category-page :deep(.thread-item) { border-color: rgb(111 190 215 / 25%) !important; background: linear-gradient(135deg, #0e2e45, #0b263b) !important; color: #e0eff6; box-shadow: 0 6px 18px rgb(0 8 20 / 20%); }
.forum-category-page :deep(.thread-item:hover) { border-color: rgb(63 211 224 / 52%) !important; }
.forum-category-page :deep(.thread-link) { color: #edf7fb !important; }
.forum-category-page :deep(.thread-link:hover) { color: #65dfe9 !important; }
.forum-category-page :deep(.thread-preview),
.forum-category-page :deep(.thread-meta) { color: #b4cbd7 !important; }
.forum-category-page :deep(.thread-item .thread-author-name) { color: #e0eff6 !important; }
.forum-category-page :deep(.thread-item .thread-meta .text-muted) { color: #a3bfce !important; }
.forum-category-page :deep(.thread-item .category-badge),
.forum-category-page :deep(.thread-item .associated-book-pill) { border-color: rgb(111 190 215 / 28%) !important; background: #16405a !important; color: #d9edf5 !important; }
.forum-category-page :deep(.thread-item .badge.bg-light) { border: 1px solid rgb(111 190 215 / 25%) !important; background: #16405a !important; color: #d7eaf2 !important; }
.forum-category-page :deep(.thread-item .associated-book-pill strong),
.forum-category-page :deep(.thread-item .associated-book-pill .text-secondary) { color: #d0e4ed !important; }
.forum-category-page :deep(.avatar-fallback) { border-color: rgb(111 190 215 / 28%) !important; background: #16405a !important; color: #87eaf0 !important; }
.forum-category-page :deep(.placeholder) { background-color: #1b4058 !important; }
.forum-category-page :deep(.empty-state h2) { color: #edf7fb !important; }
.forum-category-page :deep(.empty-state-icon) { color: #61dce8 !important; }
.forum-category-page :deep(.page-link) { border-color: rgb(111 190 215 / 25%); background: #0c293f; color: #d0e4ed; }
.forum-category-page :deep(.page-item.active .page-link) { border-color: #20bfd0; background: #0d8299; color: #fff; }
.forum-category-page :deep(.page-item.disabled .page-link) { background: #092238; color: #8aa4b3; }

.fs-xs {
  font-size: 0.75rem;
}

.fs-sm {
  font-size: 0.875rem;
}

.forum-tabs .nav-link {
  color: #b9cfdb;
  border-radius: 0.375rem;
  transition: all 140ms ease;
}

.forum-tabs .nav-link:hover {
  background-color: #10334a;
  color: #edf7fb;
}

.forum-tabs .nav-link.active {
  background-color: #0d8299;
  color: #ffffff;
}

.search-box {
  min-width: 220px;
}

@media (max-width: 575.98px) {
  .forum-category-page > .container { padding-right: 1rem; padding-left: 1rem; }
  .forum-category-page header .btn { width: 100%; justify-content: center; }
  .forum-category-page .search-box { width: 100%; }
}
</style>

