import { computed, ref } from 'vue';
import oceanHomeSearchDark from '@/assets/images/ocean-home-search.png';
import oceanHomeSearchLight from '@/assets/images/ocean-home-search-light.png';
import oceanBookLoginDark from '@/assets/images/ocean-book-login.png';
import oceanBookLoginLight from '@/assets/images/ocean-book-login-light.png';

const STORAGE_KEY = 'library-user-theme';
const THEME_TRANSITION_MS = 380;
const theme = ref('dark');
let fallbackTimer = null;
let preloadedThemeImages = false;

function preloadThemeImages() {
  if (preloadedThemeImages || typeof window === 'undefined' || typeof Image === 'undefined') return;
  preloadedThemeImages = true;

  const schedule = window.requestIdleCallback || ((cb) => window.setTimeout(cb, 250));
  schedule(() => {
    for (const src of [
      oceanHomeSearchDark,
      oceanHomeSearchLight,
      oceanBookLoginDark,
      oceanBookLoginLight,
    ]) {
      const img = new Image();
      img.decoding = 'async';
      img.src = src;
      if (typeof img.decode === 'function') {
        img.decode().catch(() => {});
      }
    }
  });
}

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

function getTransitionOrigin(event) {
  if (typeof window === 'undefined') return { x: 0, y: 0 };
  if (event && Number.isFinite(event.clientX) && Number.isFinite(event.clientY) && (event.clientX > 0 || event.clientY > 0)) {
    return { x: event.clientX, y: event.clientY };
  }
  const rect = event?.currentTarget?.getBoundingClientRect?.();
  if (rect) {
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }
  return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
}

function switchThemeSmoothly(nextTheme, event) {
  const root = document.documentElement;
  const prefersReducedMotion = typeof window !== 'undefined'
    && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

  if (fallbackTimer) {
    window.clearTimeout(fallbackTimer);
    fallbackTimer = null;
  }

  root.classList.remove('theme-transitioning', 'theme-switching');

  // Nếu người dùng giảm chuyển động: đổi tức thì không chớp
  if (prefersReducedMotion) {
    root.classList.add('theme-switching');
    applyTheme(nextTheme);
    void root.offsetHeight;
    window.requestAnimationFrame(() => {
      root.classList.remove('theme-switching');
    });
    return;
  }

  // Dùng View Transitions API với hiệu ứng lan tỏa hình tròn từ vị trí nút bấm
  if (typeof document.startViewTransition === 'function') {
    const { x, y } = getTransitionOrigin(event);
    const endRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    );

    root.classList.add('theme-switching');
    try {
      const transition = document.startViewTransition(() => {
        applyTheme(nextTheme);
      });
      transition.ready.then(() => {
        root.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${endRadius}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 680,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            pseudoElement: '::view-transition-new(root)',
          }
        );
      }).catch(() => {});
      transition.finished.finally(() => {
        root.classList.remove('theme-switching');
      });
      return;
    } catch {
      root.classList.remove('theme-switching');
    }
  }

  // Fallback cho trình duyệt chưa hỗ trợ View Transitions: đồng bộ 1 tốc độ chuyển màu duy nhất
  root.classList.add('theme-transitioning');
  applyTheme(nextTheme);
  fallbackTimer = window.setTimeout(() => {
    root.classList.remove('theme-transitioning');
    fallbackTimer = null;
  }, THEME_TRANSITION_MS);
}

export function initializeTheme() {
  let savedTheme = 'dark';
  try {
    savedTheme = localStorage.getItem(STORAGE_KEY) || 'dark';
  } catch {
    // Fall back to the existing dark appearance.
  }
  applyTheme(savedTheme);
  preloadThemeImages();
}

export function useThemeStore() {
  const isLight = computed(() => theme.value === 'light');

  function toggleTheme(event) {
    switchThemeSmoothly(isLight.value ? 'dark' : 'light', event);
  }

  return { theme, isLight, toggleTheme };
}
