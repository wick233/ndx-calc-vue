import { computed, onMounted, onUnmounted, ref } from 'vue';

export const THEME_KEY = 'qd_theme';

export function resolveTheme() {
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'dark' || attr === 'light') return attr;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyTheme(next) {
  if (next !== 'dark' && next !== 'light') return resolveTheme();
  document.documentElement.setAttribute('data-theme', next);
  try { localStorage.setItem(THEME_KEY, next); } catch { /* ignore */ }
  return next;
}

export function useTheme() {
  const theme = ref(typeof document === 'undefined' ? 'light' : resolveTheme());
  let mediaQuery = null;

  function sync() {
    theme.value = resolveTheme();
  }

  function toggleTheme() {
    theme.value = applyTheme(theme.value === 'dark' ? 'light' : 'dark');
  }

  onMounted(() => {
    sync();
    mediaQuery = window.matchMedia?.('(prefers-color-scheme: dark)') ?? null;
    mediaQuery?.addEventListener?.('change', sync);
  });

  onUnmounted(() => {
    mediaQuery?.removeEventListener?.('change', sync);
  });

  const toggleLabel = computed(() => (theme.value === 'dark' ? '切换浅色' : '切换深色'));

  return { theme, toggleLabel, toggleTheme };
}
