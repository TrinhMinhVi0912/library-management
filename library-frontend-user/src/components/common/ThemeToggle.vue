<script setup>
import { useThemeStore } from '@/stores/theme.store';

defineProps({
  showLabel: { type: Boolean, default: true },
});

const { isLight, toggleTheme } = useThemeStore();
</script>

<template>
  <button
    class="theme-toggle"
    type="button"
    :aria-pressed="isLight"
    :aria-label="isLight ? 'Chuyển sang giao diện tối' : 'Chuyển sang giao diện sáng'"
    :title="isLight ? 'Chuyển sang giao diện tối' : 'Chuyển sang giao diện sáng'"
    @click="toggleTheme($event)"
  >
    <i
      :class="isLight ? 'bi bi-moon-stars-fill' : 'bi bi-sun-fill'"
      aria-hidden="true"
    />
    <span v-if="showLabel">{{ isLight ? 'Chế độ tối' : 'Chế độ sáng' }}</span>
  </button>
</template>

<style scoped>
.theme-toggle {
  display: inline-flex;
  min-height: 2.4rem;
  align-items: center;
  justify-content: center;
  gap: .45rem;
  padding: .45rem .75rem;
  border: 1px solid rgb(116 190 213 / 32%);
  border-radius: 999px;
  background: rgb(8 34 54 / 88%);
  color: #d9f4fb;
  font-size: .82rem;
  font-weight: 700;
  line-height: 1;
  cursor: pointer;
  transition: background-color 160ms ease, border-color 160ms ease, color 160ms ease, transform 160ms ease;
}

.theme-toggle:hover {
  transform: translateY(-1px);
  border-color: #60cfe3;
  background: #123d5a;
}

.theme-toggle i { color: #7be1f2; }

:global(html[data-theme='light']) .theme-toggle {
  border-color: var(--reader-border, #c5daf2);
  background: var(--reader-surface, #ffffff);
  color: var(--reader-text, #183653);
}

:global(html[data-theme='light']) .theme-toggle:hover {
  border-color: var(--reader-accent-indigo-border, #c7d2fe);
  background: var(--reader-accent-indigo-soft, #eef2ff);
  color: var(--reader-accent-indigo, #4f46e5);
}

:global(html[data-theme='light']) .theme-toggle i {
  color: var(--reader-accent-indigo, #4f46e5);
}

@media (prefers-reduced-motion: reduce) {
  .theme-toggle { transition: none; }
}
</style>
