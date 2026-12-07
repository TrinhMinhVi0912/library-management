<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useAuthStore } from '@/stores/auth.store';
import { sendChatMessage } from '@/services/chatbot.service';
import staffMascot from '@/assets/images/chatbot-staff.png';

const auth = useAuthStore();
const root = ref(null);
const panel = ref(null);
const launcher = ref(null);
const scrollArea = ref(null);
const open = ref(false);
const draft = ref('');
const loading = ref(false);
const errorMessage = ref('');
const launcherPosition = ref(null);
const panelPosition = ref(null);
const launcherDrag = ref(null);
const ignoreLauncherClick = ref(false);
const launcherStorageKey = 'library-chatbot-launcher-admin-v1';
const launcherStyle = computed(() => launcherPosition.value ? {
  left: `${launcherPosition.value.x}px`,
  top: `${launcherPosition.value.y}px`,
  right: 'auto',
  bottom: 'auto',
} : {});
const panelStyle = computed(() => panelPosition.value ? {
  left: `${panelPosition.value.x}px`,
  top: `${panelPosition.value.y}px`,
} : {});
const messages = ref([
  { role: 'assistant', text: 'Xin chào! Bạn có thể hỏi về quy trình thư viện hoặc số liệu tổng hợp theo quyền tài khoản.' },
]);

function closeWhenOutside(event) {
  if (open.value && root.value && !root.value.contains(event.target)) open.value = false;
}

watch(messages, async () => {
  await nextTick();
  if (scrollArea.value) scrollArea.value.scrollTop = scrollArea.value.scrollHeight;
}, { deep: true });

onMounted(() => {
  document.addEventListener('pointerdown', closeWhenOutside);
  try {
    const saved = JSON.parse(localStorage.getItem(launcherStorageKey) || 'null');
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) launcherPosition.value = clampLauncherPosition(saved);
  } catch { /* Ignore invalid local UI preferences. */ }
  window.addEventListener('resize', keepLauncherInViewport);
  window.addEventListener('resize', placePanel);
});
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', closeWhenOutside);
  window.removeEventListener('resize', keepLauncherInViewport);
  window.removeEventListener('resize', placePanel);
  stopLauncherDrag();
});

function clampLauncherPosition(position) {
  const bounds = launcher.value?.getBoundingClientRect();
  const width = bounds?.width || 150;
  const height = bounds?.height || 140;
  return {
    x: Math.min(Math.max(8, position.x), Math.max(8, window.innerWidth - width - 8)),
    y: Math.min(Math.max(8, position.y), Math.max(8, window.innerHeight - height - 8)),
  };
}

function keepLauncherInViewport() {
  if (launcherPosition.value) launcherPosition.value = clampLauncherPosition(launcherPosition.value);
}

async function togglePanel() {
  if (ignoreLauncherClick.value) {
    ignoreLauncherClick.value = false;
    return;
  }
  open.value = !open.value;
  if (open.value) {
    await nextTick();
    placePanel();
  }
}

function placePanel() {
  if (!open.value || !panel.value || !launcher.value) return;
  const panelBounds = panel.value.getBoundingClientRect();
  const launcherBounds = launcher.value.getBoundingClientRect();
  const margin = 10;
  const gap = 12;
  const x = Math.min(Math.max(margin, launcherBounds.right - panelBounds.width), window.innerWidth - panelBounds.width - margin);
  const above = launcherBounds.top - panelBounds.height - gap;
  const y = above >= margin
    ? above
    : Math.min(Math.max(margin, launcherBounds.bottom + gap), window.innerHeight - panelBounds.height - margin);
  panelPosition.value = { x, y };
}

function startLauncherDrag(event) {
  if (event.button !== 0) return;
  event.currentTarget.setPointerCapture(event.pointerId);
  const bounds = launcher.value.getBoundingClientRect();
  launcherDrag.value = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, originX: bounds.left, originY: bounds.top, moved: false };
  window.addEventListener('pointermove', moveLauncher);
  window.addEventListener('pointerup', stopLauncherDrag);
  window.addEventListener('pointercancel', stopLauncherDrag);
}

function moveLauncher(event) {
  const drag = launcherDrag.value;
  if (!drag || event.pointerId !== drag.pointerId) return;
  const dx = event.clientX - drag.startX;
  const dy = event.clientY - drag.startY;
  if (!drag.moved && Math.hypot(dx, dy) < 5) return;
  drag.moved = true;
  launcherPosition.value = clampLauncherPosition({ x: drag.originX + dx, y: drag.originY + dy });
  if (open.value) placePanel();
}

function stopLauncherDrag() {
  if (!launcherDrag.value) return;
  const moved = launcherDrag.value.moved;
  launcherDrag.value = null;
  window.removeEventListener('pointermove', moveLauncher);
  window.removeEventListener('pointerup', stopLauncherDrag);
  window.removeEventListener('pointercancel', stopLauncherDrag);
  if (!moved) return;
  ignoreLauncherClick.value = true;
  setTimeout(() => { ignoreLauncherClick.value = false; }, 0);
  try { localStorage.setItem(launcherStorageKey, JSON.stringify(launcherPosition.value)); } catch { /* Storage is optional. */ }
}

async function send() {
  const message = draft.value.trim();
  if (!message || loading.value) return;
  const history = messages.value
    .filter((item) => item.role === 'user' || item.role === 'assistant')
    .slice(-6)
    .map(({ role, text }) => ({ role, text }));
  messages.value.push({ role: 'user', text: message });
  draft.value = '';
  loading.value = true;
  errorMessage.value = '';
  try {
    const result = await sendChatMessage(message, history);
    messages.value.push({ role: 'assistant', text: result?.answer || 'Mình chưa thể tạo câu trả lời lúc này.', provider: result?.provider || null });
  } catch (error) {
    errorMessage.value = error.response?.data?.message || 'Không thể kết nối chatbot. Vui lòng thử lại.';
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div
    ref="root"
    class="chatbot-widget"
  >
    <Transition name="chat-panel">
      <section
        v-if="open"
        ref="panel"
        class="chatbot-panel"
        :style="panelStyle"
        aria-label="Trợ lý quản trị thư viện"
      >
        <header class="chatbot-header">
          <div class="assistant-mark">
            <img
              :src="staffMascot"
              alt="Linh vật máy tính của trợ lý nhân viên thư viện"
            >
          </div>
          <div class="heading-copy">
            <strong>Trợ lý thư viện</strong>
            <span>{{ auth.user?.role === 'admin' ? 'Chế độ quản trị viên' : 'Chế độ nhân viên' }}</span>
          </div>
          <button
            type="button"
            aria-label="Đóng chatbot"
            @pointerdown.stop
            @click="open = false"
          >
            ×
          </button>
        </header>
        <div
          ref="scrollArea"
          class="chatbot-messages"
          aria-live="polite"
        >
          <article
            v-for="(item, index) in messages"
            :key="index"
            class="chat-message"
            :class="`chat-message--${item.role}`"
          >
            <p>{{ item.text }}</p>
          </article>
          <div
            v-if="loading"
            class="chat-message chat-message--assistant typing"
          >
            Đang tra cứu dữ liệu…
          </div>
          <p
            v-if="errorMessage"
            class="chat-error"
          >
            {{ errorMessage }}
          </p>
        </div>
        <form
          class="chatbot-compose"
          @submit.prevent="send"
        >
          <input
            v-model="draft"
            maxlength="2000"
            placeholder="Hỏi về số liệu hoặc nghiệp vụ…"
            aria-label="Câu hỏi gửi đến chatbot"
          >
          <button
            type="submit"
            :disabled="loading || !draft.trim()"
          >
            Gửi
          </button>
        </form>
        <p class="chatbot-note">
          Chỉ cung cấp số liệu tổng hợp; không gửi thông tin đăng nhập.
        </p>
      </section>
    </Transition>
    <button
      ref="launcher"
      class="chatbot-launcher"
      type="button"
      :style="launcherStyle"
      :aria-expanded="open"
      aria-label="Mở trợ lý thư viện"
      @click="togglePanel"
      @pointerdown="startLauncherDrag"
    >
      <img
        :src="staffMascot"
        alt=""
        aria-hidden="true"
      >
      <span>Trợ lý thư viện</span>
    </button>
  </div>
</template>

<style scoped>
.chatbot-widget { position: fixed; z-index: 1100; right: 24px; bottom: 24px; color: #12345a; }
.chatbot-launcher { position: fixed; z-index: 1100; right: 24px; bottom: 24px; display: flex; flex-direction: column; align-items: center; gap: 0; padding: 0; border: 0; border-radius: 12px; outline: none; background: transparent; box-shadow: none; color: #12345a; font-size: 12px; font-weight: 700; line-height: 1.3; cursor: grab; touch-action: none; user-select: none; }
.chatbot-launcher:active { cursor: grabbing; }
.chatbot-launcher:focus-visible { outline: 2px solid #2563eb; outline-offset: 4px; }
.chatbot-launcher img { width: 112px; height: 112px; object-fit: cover; object-position: center 28%; pointer-events: none; user-select: none; }
.chatbot-panel { position: fixed; z-index: 1101; right: 24px; bottom: 160px; display: flex; width: min(390px, calc(100vw - 28px)); height: min(620px, calc(100vh - 110px)); flex-direction: column; overflow: hidden; border: 1px solid #bfd6f8; border-radius: 16px; background: #f8fbff; box-shadow: 0 18px 55px #12345a33; }
.chatbot-header { display: flex; align-items: center; gap: 11px; padding: 15px; border-bottom: 1px solid #d6e5fa; background: #eaf3ff; }
.assistant-mark { display: grid; width: 42px; height: 42px; flex: 0 0 42px; place-items: center; overflow: hidden; border-radius: 12px; background: #d5e7ff; }
.assistant-mark img { width: 100%; height: 100%; object-fit: cover; object-position: center 28%; }
.heading-copy { display: grid; gap: 3px; flex: 1; }
.chatbot-header strong { font-size: 15px; }
.chatbot-header span { color: #58749a; font-size: 12px; }
.chatbot-header button { border: 0; background: transparent; color: #4b6484; font-size: 24px; cursor: pointer; }
.chatbot-messages { display: flex; flex: 1; flex-direction: column; gap: 12px; overflow-y: auto; padding: 15px; }
.chat-message { max-width: 88%; padding: 11px 13px; border: 1px solid #d8e4f3; border-radius: 14px 14px 14px 4px; background: #fff; color: #193858; line-height: 1.55; white-space: pre-wrap; box-shadow: 0 2px 7px #25466b0b; }
.chat-message p { margin: 0; }
.chat-message--user { align-self: flex-end; border-color: #c2d8ff; border-radius: 14px 14px 4px 14px; background: #e8f1ff; }
.chat-message small { display: block; margin-top: 8px; color: #1d4ed8; font-size: 11px; }
.typing { color: #647b99; font-size: 13px; }
.chat-error { color: #c53030; font-size: 13px; }
.chatbot-compose { display: flex; gap: 8px; padding: 12px; border-top: 1px solid #d6e5fa; }
.chatbot-compose input { min-width: 0; flex: 1; padding: 11px 12px; border: 1px solid #c6d7ed; border-radius: 10px; outline: none; background: #fff; color: #15304e; }
.chatbot-compose input:focus { border-color: #3b82f6; }
.chatbot-compose button { padding: 0 15px; border: 0; border-radius: 10px; background: #2563eb; color: #fff; font-weight: 800; cursor: pointer; }
.chatbot-compose button:disabled { opacity: .5; cursor: default; }
.chatbot-note { margin: 0; padding: 0 12px 10px; color: #7185a0; font-size: 11px; text-align: center; }
.chat-panel-enter-active, .chat-panel-leave-active { transition: opacity .18s ease, transform .18s ease; }
.chat-panel-enter-from, .chat-panel-leave-to { opacity: 0; transform: translateY(8px) scale(.98); }
@media (max-width: 520px) { .chatbot-widget { right: 12px; bottom: 14px; } .chatbot-launcher { right: 12px; bottom: 14px; } .chatbot-launcher img { width: 96px; height: 96px; } .chatbot-panel { width: calc(100vw - 20px); height: min(72vh, 620px); } }
@media (prefers-reduced-motion: reduce) { .chat-panel-enter-active, .chat-panel-leave-active { transition: none; } }
</style>
