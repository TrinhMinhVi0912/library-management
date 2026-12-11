<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useToast } from 'vue-toastification';
import { createAdminAuthor, createAdminCategory } from '@/services/admin.service';

const props = defineProps({
  book: { type: Object, default: null },
  categories: { type: Array, default: () => [] },
  authors: { type: Array, default: () => [] },
  publishers: { type: Array, default: () => [] },
  saving: { type: Boolean, default: false },
  uploadingImage: { type: Boolean, default: false },
  uploadedCover: { type: Object, default: null },
});
const emit = defineEmits(['submit', 'cancel', 'author-created', 'category-created', 'upload-image', 'clear-uploaded-cover']);
const toast = useToast();

const imageFile = ref(null);
const imagePreview = ref('');
const authorPickerRef = ref(null);
const categoryPickerRef = ref(null);
const quickAuthorLoading = ref(false);
const quickCategoryLoading = ref(false);
const authorSearch = ref('');
const categorySearch = ref('');
const authorDropdownOpen = ref(false);
const categoryDropdownOpen = ref(false);
const form = reactive({
  title: '',
  isbn: '',
  authors: [],
  authorText: '',
  publisher: '',
  publishYear: '',
  price: 0,
  totalCopies: 0,
  categories: [],
  language: 'Tiếng Việt',
  pages: '',
  description: '',
  location: '',
});
let previewObjectUrl = '';

const title = computed(() => (props.book?._id ? 'Cập nhật sách' : 'Thêm sách'));

// Bản đồ tra cứu kết hợp danh mục hiện có + bản ghi đã populate sẵn trên sách (tránh mất tên khi đang tải)
const authorLookup = computed(() => {
  const map = new Map();
  for (const item of props.book?.authors || []) {
    if (item && typeof item === 'object' && item._id) map.set(String(item._id), item);
  }
  for (const item of props.authors || []) {
    if (item?._id) map.set(String(item._id), item);
  }
  return map;
});

const categoryLookup = computed(() => {
  const map = new Map();
  for (const item of props.book?.categories || []) {
    if (item && typeof item === 'object' && item._id) map.set(String(item._id), item);
  }
  for (const item of props.categories || []) {
    if (item?._id) map.set(String(item._id), item);
  }
  return map;
});

// Giữ đúng thứ tự người dùng đã chọn (tác giả chính -> đồng tác giả)
const selectedAuthors = computed(() => (form.authors || [])
  .map((id) => authorLookup.value.get(String(id)) || { _id: id, name: 'Tác giả đã chọn' }));

const selectedCategories = computed(() => (form.categories || [])
  .map((id) => categoryLookup.value.get(String(id)) || { _id: id, name: 'Thể loại đã chọn' }));

const autoAuthorPreview = computed(() => selectedAuthors.value.map((a) => a.name).join(', '));

const filteredAuthors = computed(() => filterOptions(props.authors, authorSearch.value, form.authors));
const filteredCategories = computed(() => filterOptions(props.categories, categorySearch.value, form.categories));

const canQuickCreateAuthor = computed(() => {
  const keyword = normalizeSearch(authorSearch.value.trim());
  if (!keyword) return false;
  return !props.authors.some((item) => normalizeSearch(item.name) === keyword);
});

const canQuickCreateCategory = computed(() => {
  const keyword = normalizeSearch(categorySearch.value.trim());
  if (!keyword) return false;
  return !props.categories.some((item) => normalizeSearch(item.name) === keyword);
});

watch(() => props.book, initializeForm, { immediate: true });
watch(() => props.uploadedCover, (cover) => {
  if (!cover?.url) return;
  clearPreviewUrl();
  imageFile.value = null;
  imagePreview.value = cover.url;
});

onMounted(() => {
  document.addEventListener('mousedown', handleOutsideClick);
  document.addEventListener('keydown', handleKeydown);
});

onBeforeUnmount(() => {
  clearPreviewUrl();
  document.removeEventListener('mousedown', handleOutsideClick);
  document.removeEventListener('keydown', handleKeydown);
});

function handleOutsideClick(event) {
  if (authorPickerRef.value && !authorPickerRef.value.contains(event.target)) {
    authorDropdownOpen.value = false;
  }
  if (categoryPickerRef.value && !categoryPickerRef.value.contains(event.target)) {
    categoryDropdownOpen.value = false;
  }
}

function handleKeydown(event) {
  if (event.key === 'Escape') {
    authorDropdownOpen.value = false;
    categoryDropdownOpen.value = false;
  }
}

function normalizeSearch(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLocaleLowerCase('vi');
}

function dedupeIds(list) {
  const seen = new Set();
  const result = [];
  for (const raw of list || []) {
    const id = String(typeof raw === 'object' ? raw?._id || '' : raw || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

function filterOptions(options, query, selectedIds = []) {
  const normalizedQuery = normalizeSearch(query.trim());
  const selectedSet = new Set(selectedIds.map(String));
  const matched = normalizedQuery
    ? options.filter((option) => normalizeSearch(option.name).includes(normalizedQuery))
    : options;

  // Đưa các mục chưa chọn lên cùng nhóm hoặc giữ thứ tự bảng chữ cái rõ ràng, giới hạn hiển thị mượt
  return [...matched]
    .sort((first, second) => {
      const firstSelected = selectedSet.has(String(first._id)) ? 0 : 1;
      const secondSelected = selectedSet.has(String(second._id)) ? 0 : 1;
      if (!normalizedQuery && firstSelected !== secondSelected) return firstSelected - secondSelected;
      return first.name.localeCompare(second.name, 'vi');
    })
    .slice(0, 60);
}

function toggleSelection(field, id) {
  const key = String(id);
  const current = (form[field] || []).map(String);
  form[field] = current.includes(key)
    ? current.filter((selectedId) => selectedId !== key)
    : [...current, key];
}

function clearSelection(field) {
  form[field] = [];
}

function moveAuthor(index, delta) {
  const targetIndex = index + delta;
  if (targetIndex < 0 || targetIndex >= form.authors.length) return;
  const next = [...form.authors];
  const [moved] = next.splice(index, 1);
  next.splice(targetIndex, 0, moved);
  form.authors = next;
}

function initializeForm() {
  const book = props.book || {};
  const initialAuthorIds = dedupeIds(book.authors);
  const initialCategoryIds = dedupeIds(book.categories);

  // Nếu authorText hiện tại trùng với danh sách tên đồng tác giả đã lưu -> để trống để tự động đồng bộ khi sửa
  const initialAutoAuthorText = (book.authors || [])
    .map((item) => (typeof item === 'object' ? item?.name : ''))
    .filter(Boolean)
    .join(', ');
  const rawAuthorText = String(book.authorText || '').trim();
  const customAuthorText = rawAuthorText && rawAuthorText !== initialAutoAuthorText ? rawAuthorText : '';

  Object.assign(form, {
    title: book.title || '',
    isbn: book.isbn || '',
    authors: initialAuthorIds,
    authorText: customAuthorText,
    publisher: typeof book.publisher === 'object' ? book.publisher?._id || '' : book.publisher || '',
    publishYear: book.publishYear || '',
    price: book.price ?? 0,
    totalCopies: book.totalCopies ?? 0,
    categories: initialCategoryIds,
    language: book.language || 'Tiếng Việt',
    pages: book.pages || '',
    description: book.description || '',
    location: book.location || '',
  });
  authorSearch.value = '';
  categorySearch.value = '';
  authorDropdownOpen.value = false;
  categoryDropdownOpen.value = false;
  imageFile.value = null;
  clearPreviewUrl();
  imagePreview.value = book.cover?.url || '';
}

function clearPreviewUrl() {
  if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
  previewObjectUrl = '';
}

function handleImage(event) {
  const [file] = event.target.files || [];
  if (!file) return;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    toast.error('Chỉ hỗ trợ ảnh JPG, PNG hoặc WEBP.');
    event.target.value = '';
    return;
  }
  if (file.size > 2 * 1024 * 1024) {
    toast.error('Ảnh bìa không được vượt quá 2MB.');
    event.target.value = '';
    return;
  }
  clearPreviewUrl();
  imageFile.value = file;
  emit('clear-uploaded-cover');
  previewObjectUrl = URL.createObjectURL(file);
  imagePreview.value = previewObjectUrl;
}

async function quickAddAuthor(explicitName) {
  const name = String(explicitName ?? authorSearch.value).trim();
  if (!name || quickAuthorLoading.value) return;
  quickAuthorLoading.value = true;
  try {
    const author = await createAdminAuthor({ name });
    emit('author-created', author);
    if (author?._id && !form.authors.includes(String(author._id))) {
      form.authors = [...form.authors, String(author._id)];
    }
    authorSearch.value = '';
    toast.success(`Đã tạo và chọn tác giả "${author?.name || name}".`);
  } catch (error) {
    toast.error(error.response?.data?.message || 'Không thể tạo tác giả mới.');
  } finally {
    quickAuthorLoading.value = false;
  }
}

async function quickAddCategory(explicitName) {
  const name = String(explicitName ?? categorySearch.value).trim();
  if (!name || quickCategoryLoading.value) return;
  quickCategoryLoading.value = true;
  try {
    const category = await createAdminCategory({ name });
    emit('category-created', category);
    if (category?._id && !form.categories.includes(String(category._id))) {
      form.categories = [...form.categories, String(category._id)];
    }
    categorySearch.value = '';
    toast.success(`Đã tạo và chọn thể loại "${category?.name || name}".`);
  } catch (error) {
    toast.error(error.response?.data?.message || 'Không thể tạo thể loại mới.');
  } finally {
    quickCategoryLoading.value = false;
  }
}

function submitForm() {
  const payload = {
    ...form,
    authors: dedupeIds(form.authors),
    categories: dedupeIds(form.categories),
    authorText: form.authorText.trim(),
    publishYear: form.publishYear ? Number(form.publishYear) : null,
    pages: form.pages ? Number(form.pages) : null,
    price: Number(form.price) || 0,
    totalCopies: Number(form.totalCopies) || 0,
    publisher: form.publisher || null,
    status: props.book?.status || 'active',
  };
  emit('submit', { payload, imageFile: imageFile.value });
}
</script>

<template>
  <section class="book-form surface-card">
    <header class="form-heading">
      <div>
        <span class="eyebrow">Kho sách</span>
        <h2 id="book-form-title">
          {{ title }}
        </h2>
      </div>
      <button
        class="icon-close"
        type="button"
        aria-label="Quay lại danh sách sách"
        @click="emit('cancel')"
      >
        <i class="bi bi-x-lg" />
      </button>
    </header>
    <form @submit.prevent="submitForm">
      <div class="form-layout">
        <div class="cover-field">
          <span class="field-label">Ảnh bìa</span>
          <div class="cover-preview">
            <img
              v-if="imagePreview"
              :src="imagePreview"
              alt="Xem trước ảnh bìa sách"
            >
            <i
              v-else
              class="bi bi-image"
              aria-hidden="true"
            />
          </div>
          <label
            class="btn btn-outline-primary btn-sm"
            for="book-cover"
          >Chọn ảnh bìa</label>
          <input
            id="book-cover"
            class="visually-hidden"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            @change="handleImage"
          >
          <small>JPG, PNG hoặc WEBP · tối đa 2MB</small>
          <button
            v-if="imageFile"
            class="btn btn-outline-secondary btn-sm"
            type="button"
            :disabled="uploadingImage || saving"
            @click="emit('upload-image', imageFile)"
          >
            <span
              v-if="uploadingImage"
              class="spinner-border spinner-border-sm me-1"
              aria-hidden="true"
            />{{ uploadingImage ? 'Đang tải ảnh…' : uploadedCover ? 'Tải ảnh khác lên' : 'Tải ảnh lên Cloudinary' }}
          </button>
          <small
            v-if="uploadedCover"
            class="text-success"
            role="status"
          >Ảnh đã tải lên. Nhấn lưu sách để gắn ảnh vào dữ liệu.</small>
        </div>

        <div class="fields-grid">
          <label class="form-field span-two">
            <span>Tên sách <b>*</b></span>
            <input
              v-model.trim="form.title"
              class="form-control"
              maxlength="255"
              required
            >
          </label>

          <label class="form-field">
            <span>Mã ISBN</span>
            <input
              v-model.trim="form.isbn"
              class="form-control"
              maxlength="30"
            >
          </label>

          <label class="form-field">
            <span>Năm xuất bản</span>
            <input
              v-model="form.publishYear"
              class="form-control"
              type="number"
              min="1000"
              :max="new Date().getFullYear() + 1"
            >
          </label>

          <!-- Bộ chọn Đồng tác giả -->
          <div
            ref="authorPickerRef"
            class="form-field span-two multi-picker"
          >
            <div class="picker-header">
              <span>
                Tác giả / Đồng tác giả
                <span
                  v-if="selectedAuthors.length"
                  class="count-pill"
                >{{ selectedAuthors.length }}</span>
              </span>
              <button
                v-if="selectedAuthors.length > 1"
                type="button"
                class="clear-link"
                @click="clearSelection('authors')"
              >
                Bỏ chọn tất cả
              </button>
            </div>

            <div
              v-if="selectedAuthors.length"
              class="selected-options"
              aria-label="Danh sách tác giả đã chọn"
            >
              <span
                v-for="(author, index) in selectedAuthors"
                :key="author._id"
                class="selected-option selected-option--author"
              >
                <span
                  v-if="selectedAuthors.length > 1"
                  class="order-index"
                  :title="index === 0 ? 'Tác giả chính' : `Đồng tác giả ${index + 1}`"
                >{{ index + 1 }}</span>
                <span class="chip-label">{{ author.name }}</span>
                <button
                  v-if="selectedAuthors.length > 1 && index > 0"
                  type="button"
                  class="chip-move"
                  :title="`Đưa ${author.name} lên trước`"
                  :aria-label="`Đưa ${author.name} lên trước`"
                  @click="moveAuthor(index, -1)"
                >
                  <i
                    class="bi bi-arrow-left-short"
                    aria-hidden="true"
                  />
                </button>
                <button
                  type="button"
                  class="chip-remove"
                  :aria-label="`Bỏ tác giả ${author.name}`"
                  @click="toggleSelection('authors', author._id)"
                >
                  <i
                    class="bi bi-x"
                    aria-hidden="true"
                  />
                </button>
              </span>
            </div>

            <div class="picker-control">
              <div class="picker-input-wrap">
                <i
                  class="bi bi-search picker-search-icon"
                  aria-hidden="true"
                />
                <input
                  v-model="authorSearch"
                  class="form-control picker-input"
                  type="search"
                  autocomplete="off"
                  placeholder="Click để chọn hoặc gõ tìm / thêm nhanh tác giả..."
                  aria-label="Tìm và chọn tác giả"
                  @focus="authorDropdownOpen = true"
                  @input="authorDropdownOpen = true"
                  @keydown.enter.prevent="canQuickCreateAuthor ? quickAddAuthor() : null"
                >
                <button
                  type="button"
                  class="picker-toggle"
                  :aria-expanded="authorDropdownOpen"
                  aria-label="Mở hoặc đóng danh sách tác giả"
                  @click="authorDropdownOpen = !authorDropdownOpen"
                >
                  <i
                    class="bi"
                    :class="authorDropdownOpen ? 'bi-chevron-up' : 'bi-chevron-down'"
                    aria-hidden="true"
                  />
                </button>
              </div>

              <div
                v-if="authorDropdownOpen"
                class="picker-dropdown"
                role="listbox"
                aria-label="Danh sách tác giả"
                aria-multiselectable="true"
              >
                <div class="picker-dropdown__scroll">
                  <button
                    v-for="author in filteredAuthors"
                    :key="author._id"
                    class="picker-option"
                    :class="{ 'is-selected': form.authors.includes(String(author._id)) }"
                    type="button"
                    role="option"
                    :aria-selected="form.authors.includes(String(author._id))"
                    @click="toggleSelection('authors', author._id)"
                  >
                    <span class="picker-option__check">
                      <i
                        class="bi"
                        :class="form.authors.includes(String(author._id)) ? 'bi-check-square-fill' : 'bi-square'"
                        aria-hidden="true"
                      />
                      <span>{{ author.name }}</span>
                    </span>
                    <small
                      v-if="form.authors.includes(String(author._id))"
                      class="selected-tag"
                    >
                      #{{ form.authors.indexOf(String(author._id)) + 1 }}
                    </small>
                  </button>
                  <div
                    v-if="!filteredAuthors.length"
                    class="search-empty"
                  >
                    Không tìm thấy tác giả phù hợp.
                  </div>
                </div>

                <div
                  v-if="canQuickCreateAuthor"
                  class="picker-dropdown__footer"
                >
                  <button
                    type="button"
                    class="btn btn-outline-primary btn-sm w-100"
                    :disabled="quickAuthorLoading"
                    @click="quickAddAuthor()"
                  >
                    <span
                      v-if="quickAuthorLoading"
                      class="spinner-border spinner-border-sm me-1"
                      aria-hidden="true"
                    />
                    <i
                      v-else
                      class="bi bi-plus-circle me-1"
                      aria-hidden="true"
                    />
                    Thêm tác giả mới "{{ authorSearch.trim() }}"
                  </button>
                </div>
              </div>
            </div>

            <div class="author-text-box">
              <input
                v-model.trim="form.authorText"
                class="form-control form-control-sm"
                maxlength="255"
                :placeholder="autoAuthorPreview ? `Tên hiển thị tùy chỉnh (để trống sẽ tự động dùng: ${autoAuthorPreview})` : 'Tên tác giả hiển thị (nếu chưa có trong danh mục)'"
                aria-label="Tên tác giả hiển thị tùy chỉnh"
              >
              <small class="field-hint">
                Có thể chọn nhiều đồng tác giả cùng lúc; hệ thống tự ghép tên hiển thị theo thứ tự chọn nếu bạn để trống ô trên.
              </small>
            </div>
          </div>

          <!-- Bộ chọn Nhiều thể loại -->
          <div
            ref="categoryPickerRef"
            class="form-field span-two multi-picker"
          >
            <div class="picker-header">
              <span>
                Thể loại
                <span
                  v-if="selectedCategories.length"
                  class="count-pill count-pill--teal"
                >{{ selectedCategories.length }}</span>
              </span>
              <button
                v-if="selectedCategories.length > 1"
                type="button"
                class="clear-link"
                @click="clearSelection('categories')"
              >
                Bỏ chọn tất cả
              </button>
            </div>

            <div
              v-if="selectedCategories.length"
              class="selected-options"
              aria-label="Danh sách thể loại đã chọn"
            >
              <span
                v-for="category in selectedCategories"
                :key="category._id"
                class="selected-option selected-option--category"
              >
                <span class="chip-label">{{ category.name }}</span>
                <button
                  type="button"
                  class="chip-remove"
                  :aria-label="`Bỏ thể loại ${category.name}`"
                  @click="toggleSelection('categories', category._id)"
                >
                  <i
                    class="bi bi-x"
                    aria-hidden="true"
                  />
                </button>
              </span>
            </div>

            <div class="picker-control">
              <div class="picker-input-wrap">
                <i
                  class="bi bi-search picker-search-icon"
                  aria-hidden="true"
                />
                <input
                  v-model="categorySearch"
                  class="form-control picker-input"
                  type="search"
                  autocomplete="off"
                  placeholder="Click để chọn nhiều thể loại hoặc gõ tìm / tạo thể loại mới..."
                  aria-label="Tìm và chọn thể loại"
                  @focus="categoryDropdownOpen = true"
                  @input="categoryDropdownOpen = true"
                  @keydown.enter.prevent="canQuickCreateCategory ? quickAddCategory() : null"
                >
                <button
                  type="button"
                  class="picker-toggle"
                  :aria-expanded="categoryDropdownOpen"
                  aria-label="Mở hoặc đóng danh sách thể loại"
                  @click="categoryDropdownOpen = !categoryDropdownOpen"
                >
                  <i
                    class="bi"
                    :class="categoryDropdownOpen ? 'bi-chevron-up' : 'bi-chevron-down'"
                    aria-hidden="true"
                  />
                </button>
              </div>

              <div
                v-if="categoryDropdownOpen"
                class="picker-dropdown"
                role="listbox"
                aria-label="Danh sách thể loại"
                aria-multiselectable="true"
              >
                <div class="picker-dropdown__scroll">
                  <button
                    v-for="category in filteredCategories"
                    :key="category._id"
                    class="picker-option"
                    :class="{ 'is-selected': form.categories.includes(String(category._id)) }"
                    type="button"
                    role="option"
                    :aria-selected="form.categories.includes(String(category._id))"
                    @click="toggleSelection('categories', category._id)"
                  >
                    <span class="picker-option__check">
                      <i
                        class="bi"
                        :class="form.categories.includes(String(category._id)) ? 'bi-check-square-fill' : 'bi-square'"
                        aria-hidden="true"
                      />
                      <span>{{ category.name }}</span>
                    </span>
                  </button>
                  <div
                    v-if="!filteredCategories.length"
                    class="search-empty"
                  >
                    Không tìm thấy thể loại phù hợp.
                  </div>
                </div>

                <div
                  v-if="canQuickCreateCategory"
                  class="picker-dropdown__footer"
                >
                  <button
                    type="button"
                    class="btn btn-outline-primary btn-sm w-100"
                    :disabled="quickCategoryLoading"
                    @click="quickAddCategory()"
                  >
                    <span
                      v-if="quickCategoryLoading"
                      class="spinner-border spinner-border-sm me-1"
                      aria-hidden="true"
                    />
                    <i
                      v-else
                      class="bi bi-plus-circle me-1"
                      aria-hidden="true"
                    />
                    Tạo thể loại mới "{{ categorySearch.trim() }}"
                  </button>
                </div>
              </div>
            </div>
          </div>

          <label class="form-field">
            <span>Nhà xuất bản</span>
            <select
              v-model="form.publisher"
              class="form-select"
            >
              <option value="">Chưa chọn</option>
              <option
                v-for="publisher in publishers"
                :key="publisher._id"
                :value="publisher._id"
              >{{ publisher.name }}</option>
            </select>
          </label>

          <label class="form-field">
            <span>Ngôn ngữ</span>
            <input
              v-model.trim="form.language"
              class="form-control"
              maxlength="50"
            >
          </label>

          <label class="form-field">
            <span>Đơn giá (VND)</span>
            <input
              v-model="form.price"
              class="form-control"
              type="number"
              min="0"
              step="1000"
            >
          </label>

          <label class="form-field">
            <span>Tổng số bản</span>
            <input
              v-model="form.totalCopies"
              class="form-control"
              type="number"
              min="0"
              step="1"
            >
          </label>

          <label class="form-field">
            <span>Số trang</span>
            <input
              v-model="form.pages"
              class="form-control"
              type="number"
              min="1"
              step="1"
            >
          </label>

          <label class="form-field">
            <span>Vị trí kệ</span>
            <input
              v-model.trim="form.location"
              class="form-control"
              maxlength="100"
            >
          </label>

          <label class="form-field span-two">
            <span>Mô tả</span>
            <textarea
              v-model.trim="form.description"
              class="form-control"
              rows="4"
              maxlength="5000"
            />
          </label>
        </div>
      </div>

      <footer class="form-actions">
        <button
          class="btn btn-outline-secondary"
          type="button"
          :disabled="saving"
          @click="emit('cancel')"
        >
          Hủy
        </button>
        <button
          class="btn btn-primary"
          type="submit"
          :disabled="saving"
        >
          <span
            v-if="saving"
            class="spinner-border spinner-border-sm me-1"
            aria-hidden="true"
          />{{ book?._id ? 'Lưu thay đổi' : 'Tạo sách' }}
        </button>
      </footer>
    </form>
  </section>
</template>

<style scoped lang="scss">
.book-form { width: 100%; padding: 1.5rem; }
.form-heading { display: flex; align-items: flex-start; justify-content: space-between; margin-bottom: 1.25rem; }
.form-heading h2 { margin: .2rem 0 0; font-size: 1.2rem; }
.eyebrow { color: #6b7280; font-size: .75rem; }
.icon-close { width: 2.25rem; height: 2.25rem; border: 0; border-radius: .5rem; background: #f3f4f6; }
.form-layout { display: grid; grid-template-columns: 200px 1fr; align-items: start; gap: 1.25rem; }
.cover-field { display: grid; justify-items: start; gap: .6rem; }
.field-label { font-size: .85rem; font-weight: 600; }
.cover-preview { display: grid; width: 180px; aspect-ratio: 3 / 4; place-items: center; overflow: hidden; border: 1px dashed #cbd5e1; border-radius: .75rem; background: #f8fafc; color: #94a3b8; font-size: 2rem; }
.cover-preview img { width: 100%; height: 100%; object-fit: cover; }
.cover-field small { color: #6b7280; font-size: .7rem; }

.fields-grid { display: grid; grid-template-columns: 1fr 1fr; gap: .9rem; }
.form-field { display: grid; align-content: start; gap: .38rem; font-size: .82rem; }
.form-field b { color: #dc2626; }
.span-two { grid-column: span 2; }
.form-actions { display: flex; justify-content: flex-end; gap: .5rem; margin-top: 1.25rem; }

/* Multi-select picker (Đồng tác giả & Nhiều thể loại) */
.multi-picker {
  padding: 0.75rem 0.85rem;
  border: 1px solid #e2e8f0;
  border-radius: 0.65rem;
  background: #f8fafc;
}

.picker-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  font-weight: 600;
  color: #1e293b;
}

.count-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 1.35rem;
  height: 1.35rem;
  margin-left: 0.35rem;
  padding: 0 0.4rem;
  border-radius: 999px;
  background: #dbeafe;
  color: #1d4ed8;
  font-size: 0.72rem;
  font-weight: 700;
}

.count-pill--teal {
  background: #ccfbf1;
  color: #0f766e;
}

.clear-link {
  padding: 0;
  border: 0;
  background: transparent;
  color: #dc2626;
  font-size: 0.75rem;
  font-weight: 600;
  cursor: pointer;
}

.clear-link:hover {
  text-decoration: underline;
}

.selected-options {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.selected-option {
  display: inline-flex;
  align-items: center;
  gap: 0.28rem;
  max-width: 100%;
  padding: 0.22rem 0.35rem 0.22rem 0.55rem;
  border-radius: 999px;
  font-size: 0.78rem;
  font-weight: 500;
}

.selected-option--author {
  border: 1px solid #93c5fd;
  background: #eff6ff;
  color: #1d4ed8;
}

.selected-option--category {
  border: 1px solid #5eead4;
  background: #f0fdfa;
  color: #0f766e;
}

.order-index {
  display: inline-grid;
  width: 1.15rem;
  height: 1.15rem;
  place-items: center;
  border-radius: 50%;
  background: #2563eb;
  color: #ffffff;
  font-size: 0.68rem;
  font-weight: 700;
}

.chip-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chip-move,
.chip-remove {
  display: inline-grid;
  width: 1.2rem;
  height: 1.2rem;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.chip-move:hover,
.chip-remove:hover {
  background: rgb(15 23 42 / 10%);
}

.picker-control {
  position: relative;
}

.picker-input-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

.picker-search-icon {
  position: absolute;
  left: 0.75rem;
  color: #94a3b8;
  pointer-events: none;
}

.picker-input {
  padding-left: 2.15rem;
  padding-right: 2.25rem;
  background-color: #ffffff;
}

.picker-toggle {
  position: absolute;
  right: 0.35rem;
  display: grid;
  width: 1.85rem;
  height: 1.85rem;
  place-items: center;
  border: 0;
  border-radius: 0.35rem;
  background: transparent;
  color: #64748b;
  cursor: pointer;
}

.picker-toggle:hover {
  background: #f1f5f9;
  color: #0f172a;
}

.picker-dropdown {
  position: absolute;
  z-index: 30;
  top: calc(100% + 0.3rem);
  right: 0;
  left: 0;
  overflow: hidden;
  border: 1px solid #cbd5e1;
  border-radius: 0.6rem;
  background: #ffffff;
  box-shadow: 0 12px 28px rgb(15 23 42 / 14%);
}

.picker-dropdown__scroll {
  display: grid;
  max-height: 230px;
  overflow-y: auto;
}

.picker-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.52rem 0.75rem;
  border: 0;
  border-bottom: 1px solid #f1f5f9;
  background: #ffffff;
  color: #1e293b;
  font-size: 0.84rem;
  text-align: left;
  cursor: pointer;
}

.picker-option:last-of-type {
  border-bottom: 0;
}

.picker-option:hover {
  background: #f8fafc;
}

.picker-option.is-selected {
  background: #eff6ff;
  color: #1d4ed8;
  font-weight: 600;
}

.picker-option__check {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
}

.selected-tag {
  padding: 0.1rem 0.42rem;
  border-radius: 999px;
  background: #dbeafe;
  color: #1d4ed8;
  font-size: 0.7rem;
  font-weight: 700;
}

.picker-dropdown__footer {
  padding: 0.55rem;
  border-top: 1px solid #e2e8f0;
  background: #f8fafc;
}

.search-empty {
  padding: 0.75rem;
  color: #64748b;
  font-size: 0.8rem;
  text-align: center;
}

.author-text-box {
  display: grid;
  gap: 0.25rem;
  margin-top: 0.2rem;
}

.field-hint {
  color: #64748b;
  font-size: 0.73rem;
}

@media (max-width: 700px) {
  .book-form { padding: 1rem; }
  .form-layout { grid-template-columns: 1fr; }
  .cover-field { grid-template-columns: auto 1fr; align-items: center; }
  .cover-field .field-label, .cover-field small { grid-column: 1 / -1; }
  .cover-preview { width: 100px; }
  .fields-grid { grid-template-columns: 1fr; }
  .span-two { grid-column: auto; }
}
</style>
