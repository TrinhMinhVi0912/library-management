import { computed, ref } from 'vue';

const STORAGE_KEY = 'library-user-theme';
const theme = ref('dark');

function applyTheme(value) {
  theme.value = value === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme.value;
  document.documentElement.style.colorScheme = theme.value;
  try {
    localStorage.setItem(STORAGE_KEY, theme.value);
  } catch {
    // Keep the current selection for this session when storage is unavailable.
  }
}

export function initializeTheme() {
  let savedTheme = 'dark';
  try {
    savedTheme = localStorage.getItem(STORAGE_KEY) || 'dark';
  } catch {
    // Fall back to the existing dark appearance.
  }
  applyTheme(savedTheme);
}

export function useThemeStore() {
  const isLight = computed(() => theme.value === 'light');

  function toggleTheme() {
    applyTheme(isLight.value ? 'dark' : 'light');
  }

  return { theme, isLight, toggleTheme };
}
