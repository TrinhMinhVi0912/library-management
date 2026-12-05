<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useAuthStore } from '@/stores/auth.store';
import { sendChatMessage } from '@/services/chatbot.service';

const auth = useAuthStore();
const root = ref(null);
const scrollArea = ref(null);
const open = ref(false);
const draft = ref('');
const loading = ref(false);
const errorMessage = ref('');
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

onMounted(() => document.addEventListener('pointerdown', closeWhenOutside));
onBeforeUnmount(() => document.removeEventListener('pointerdown', closeWhenOutside));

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
        class="chatbot-panel"
        aria-label="Trợ lý quản trị thư viện"
      >
        <header class="chatbot-header">
          <div class="assistant-mark">
            ✦
          </div>
          <div class="heading-copy">
            <strong>Trợ lý thư viện</strong>
            <span>{{ auth.user?.role === 'admin' ? 'Chế độ quản trị viên' : 'Chế độ nhân viên' }}</span>
          </div>
          <button
            type="button"
            aria-label="Đóng chatbot"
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
      class="chatbot-launcher"
      type="button"
      :aria-expanded="open"
      aria-label="Mở trợ lý thư viện"
      @click="open = !open"
    >
      <span aria-hidden="true">✦</span>
      <span>Trợ lý</span>
    </button>
  </div>
</template>

<style scoped>
.chatbot-widget { position: fixed; z-index: 1100; right: 24px; bottom: 24px; color: #12345a; }
.chatbot-launcher { display: flex; align-items: center; gap: 9px; min-height: 46px; padding: 0 17px; border: 1px solid #2563eb; border-radius: 999px; background: linear-gradient(120deg, #2563eb, #1684e8); box-shadow: 0 8px 26px #1d4ed844; color: #fff; font-weight: 800; cursor: pointer; }
.chatbot-launcher span:first-child { font-size: 19px; }
.chatbot-panel { position: absolute; right: 0; bottom: 58px; display: flex; width: min(390px, calc(100vw - 28px)); height: min(620px, calc(100vh - 110px)); flex-direction: column; overflow: hidden; border: 1px solid #bfd6f8; border-radius: 16px; background: #f8fbff; box-shadow: 0 18px 55px #12345a33; }
.chatbot-header { display: flex; align-items: center; gap: 11px; padding: 15px; border-bottom: 1px solid #d6e5fa; background: #eaf3ff; }
.assistant-mark { display: grid; width: 38px; height: 38px; place-items: center; border-radius: 12px; background: #d5e7ff; color: #1d4ed8; font-size: 22px; }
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
@media (max-width: 520px) { .chatbot-widget { right: 12px; bottom: 14px; } .chatbot-panel { position: fixed; right: 10px; bottom: 70px; width: calc(100vw - 20px); height: min(72vh, 620px); } }
@media (prefers-reduced-motion: reduce) { .chat-panel-enter-active, .chat-panel-leave-active { transition: none; } }
</style>
