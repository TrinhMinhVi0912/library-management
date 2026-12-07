<script setup>
import { computed, onMounted, watch } from 'vue';
import { useRoute } from 'vue-router';
import AppFooter from '@/components/common/AppFooter.vue';
import AppNavbar from '@/components/common/AppNavbar.vue';
import RealtimeToast from '@/components/common/RealtimeToast.vue';
import ChatbotWidget from '@/components/common/ChatbotWidget.vue';
import ThemeToggle from '@/components/common/ThemeToggle.vue';
import { useAuthStore } from '@/stores/auth.store';
import { useCartStore } from '@/stores/cart.store';
import { useNotificationStore } from '@/stores/notification.store';

const auth = useAuthStore();
const cartStore = useCartStore();
const notificationStore = useNotificationStore();
const currentRoute = useRoute();
const aiFeaturesEnabled = import.meta.env.VITE_AI_FEATURES_ENABLED === 'true';
const isAuthRoute = computed(() => ['login', 'register', 'forgot-password', 'reset-password'].includes(currentRoute.name));

onMounted(async () => {
  if (!auth.initialized) {
    await auth.restoreSession();
  }
  if (auth.isAuthenticated && auth.role === 'reader') {
    cartStore.fetchCart();
    notificationStore.initSocket(auth.accessToken, () => auth.refresh());
    notificationStore.sync();
  }
});

watch(
  () => auth.isAuthenticated,
  (isAuth) => {
    if (isAuth && auth.role === 'reader') {
      cartStore.fetchCart();
      notificationStore.initSocket(auth.accessToken, () => auth.refresh());
      notificationStore.sync();
    } else {
      cartStore.clearCart();
      notificationStore.disconnectSocket();
    }
  }
);
</script>

<template>
  <div
    class="public-layout"
    :class="{ 'public-layout--auth': isAuthRoute }"
  >
    <div
      v-if="isAuthRoute"
      class="auth-page-actions"
    >
      <RouterLink
        :to="{ name: 'home' }"
        class="auth-home-link"
        aria-label="Quay về trang chủ"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
        >
          <path d="M19 12H5m0 0 7 7m-7-7 7-7" />
        </svg>
        <span>Về trang chủ</span>
      </RouterLink>
      <ThemeToggle />
    </div>
    <AppNavbar
      v-if="!isAuthRoute"
      :cart-count="cartStore.count"
    />
    <main
      id="main-content"
      class="public-main"
    >
      <RouterView v-slot="{ Component, route }">
        <Transition
          name="page-fade"
          mode="out-in"
        >
          <component
            :is="Component"
            :key="route.path"
          />
        </Transition>
      </RouterView>
    </main>
    <AppFooter v-if="!isAuthRoute" />
    <RealtimeToast />
    <ChatbotWidget v-if="aiFeaturesEnabled && !isAuthRoute" />
  </div>
</template>

<style scoped>
.public-layout {
  display: flex;
  min-height: 100vh;
  flex-direction: column;
  background: #041321;
}

.public-layout--auth,
.public-layout--auth .public-main {
  background-color: #03172a;
}

.public-layout--auth .public-main {
  display: flex;
}

.public-layout--auth .public-main :deep(.auth-page--ocean) {
  flex: 1 0 auto;
  min-height: 100vh;
}

.auth-page-actions {
  position: fixed;
  z-index: 20;
  top: 1.25rem;
  left: max(1.25rem, calc((100vw - 84rem) / 2));
  display: flex;
  align-items: center;
  gap: .6rem;
}

.auth-home-link {
  display: inline-flex;
  min-height: 2.75rem;
  align-items: center;
  gap: .55rem;
  padding: .55rem .9rem;
  border: 1px solid rgb(83 208 226 / 35%);
  border-radius: 999px;
  background: rgb(4 29 48 / 82%);
  color: #d9f7fb;
  font-size: .9rem;
  font-weight: 650;
  text-decoration: none;
  backdrop-filter: blur(12px);
  transition: background-color 160ms ease, border-color 160ms ease, transform 160ms ease;
}

.auth-home-link:hover {
  transform: translateY(-1px);
  border-color: #37d3df;
  background: rgb(8 56 75 / 94%);
  color: #fff;
}

.auth-home-link:focus-visible {
  outline: 3px solid rgb(78 224 236 / 55%);
  outline-offset: 3px;
}

.auth-home-link svg {
  width: 1.1rem;
  height: 1.1rem;
  stroke: currentColor;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 1.8;
}

.public-main {
  flex: 1;
  background-color: #041321;
}

.page-fade-enter-active,
.page-fade-leave-active {
  transition: opacity 220ms cubic-bezier(0.22, 1, 0.36, 1), transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
}

.page-fade-enter-from {
  opacity: 0;
  transform: translateY(8px);
}

.page-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

@media (prefers-reduced-motion: reduce) {
  .page-fade-enter-active,
  .page-fade-leave-active {
    transition-duration: 0.01ms;
  }
}

@media (max-width: 600px) {
  .auth-page-actions {
    top: .75rem;
    left: .75rem;
  }

  .auth-home-link {
    min-height: 2.5rem;
    padding: .45rem .75rem;
    font-size: .82rem;
  }
}
</style>
