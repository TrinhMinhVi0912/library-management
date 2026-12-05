<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useAuthStore } from '@/stores/auth.store';
import chatbotService from '@/services/chatbot.service';

const auth = useAuthStore();
const root = ref(null);
const scrollArea = ref(null);
const open = ref(false);
const draft = ref('');
const loading = ref(false);
const errorMessage = ref('');
const messages = ref([
  { role: 'assistant', text: 'Xin chào! Mình có thể giúp bạn tra cứu thông tin thư viện và giải đáp các câu hỏi thường gặp.' },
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
    const result = await chatbotService.sendMessage(message, history);
    messages.value.push({
      role: 'assistant',
      text: result?.answer || 'Mình chưa thể tạo câu trả lời lúc này.',
      provider: result?.provider || null,
    });
  } catch (error) {
    errorMessage.value = error.response?.data?.message || 'Không thể kết nối chatbot. Bạn vui lòng thử lại.';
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
        aria-label="Trợ lý thư viện"
      >
        <header class="chatbot-header">
          <div class="assistant-mark">
            ✦
          </div>
          <div>
            <strong>Trợ lý thư viện</strong>
            <span>{{ auth.isAuthenticated ? 'Hỗ trợ theo tài khoản của bạn' : 'Hỏi đáp thông tin thư viện' }}</span>
          </div>
          <button
            class="icon-button"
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
            Đang tìm thông tin…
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
            placeholder="Nhập câu hỏi của bạn…"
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
          Không gửi mật khẩu, mã xác minh hoặc thông tin nhạy cảm.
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
      <span>Hỏi thư viện</span>
    </button>
  </div>
</template>

<style scoped>
.chatbot-widget { position: fixed; z-index: 1100; right: 24px; bottom: 24px; font-family: inherit; color: #e8f7ff; }
.chatbot-launcher { display: flex; align-items: center; gap: 9px; min-height: 48px; padding: 0 18px; border: 1px solid #39d7e6; border-radius: 999px; background: linear-gradient(120deg, #087d9b, #12b9c8); box-shadow: 0 8px 30px #00bcd444; color: #001925; font-weight: 800; cursor: pointer; }
.chatbot-launcher span:first-child { font-size: 19px; }
.chatbot-panel { position: absolute; right: 0; bottom: 60px; display: flex; width: min(390px, calc(100vw - 28px)); height: min(620px, calc(100vh - 110px)); flex-direction: column; overflow: hidden; border: 1px solid #2b7288; border-radius: 18px; background: #071d2d; box-shadow: 0 18px 60px #0009; }
.chatbot-header { display: flex; align-items: center; gap: 11px; padding: 16px; border-bottom: 1px solid #194359; background: linear-gradient(120deg, #0c3347, #092337); }
.assistant-mark { display: grid; width: 38px; height: 38px; place-items: center; border-radius: 12px; background: #1bbdca; color: #04202d; font-size: 22px; }
.chatbot-header div:nth-child(2) { display: grid; gap: 3px; flex: 1; }
.chatbot-header strong { font-size: 15px; }
.chatbot-header span { color: #9fc5d8; font-size: 12px; }
.icon-button { border: 0; background: transparent; color: #b4d3e1; font-size: 24px; cursor: pointer; }
.chatbot-messages { display: flex; flex: 1; flex-direction: column; gap: 12px; overflow-y: auto; padding: 16px; }
.chat-message { max-width: 88%; padding: 11px 13px; border: 1px solid #204a60; border-radius: 14px 14px 14px 4px; background: #0d2a3e; color: #e7f5fc; line-height: 1.55; white-space: pre-wrap; }
.chat-message p { margin: 0; }
.chat-message--user { align-self: flex-end; border-color: #127e91; border-radius: 14px 14px 4px 14px; background: #0c5869; }
.chat-message small { display: block; margin-top: 8px; color: #78d9e2; font-size: 11px; }
.typing { color: #92b8c9; font-size: 13px; }
.chat-error { color: #ff9b9b; font-size: 13px; }
.chatbot-compose { display: flex; gap: 8px; padding: 12px; border-top: 1px solid #194359; }
.chatbot-compose input { min-width: 0; flex: 1; padding: 11px 12px; border: 1px solid #28566b; border-radius: 10px; outline: none; background: #041523; color: #f0fbff; }
.chatbot-compose input:focus { border-color: #27c7d6; }
.chatbot-compose button { padding: 0 15px; border: 0; border-radius: 10px; background: #17b6c5; color: #03212d; font-weight: 800; cursor: pointer; }
.chatbot-compose button:disabled { opacity: .5; cursor: default; }
.chatbot-note { margin: 0; padding: 0 14px 11px; color: #83aabd; font-size: 11px; text-align: center; }
.chat-panel-enter-active, .chat-panel-leave-active { transition: opacity .18s ease, transform .18s ease; }
.chat-panel-enter-from, .chat-panel-leave-to { opacity: 0; transform: translateY(8px) scale(.98); }
@media (max-width: 520px) { .chatbot-widget { right: 12px; bottom: 14px; } .chatbot-panel { position: fixed; right: 10px; bottom: 72px; width: calc(100vw - 20px); height: min(72vh, 620px); } }
@media (prefers-reduced-motion: reduce) { .chat-panel-enter-active, .chat-panel-leave-active { transition: none; } }
</style>
