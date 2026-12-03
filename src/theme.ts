export type AppThemeId = 'cyber-blue' | 'emerald-neon' | 'gemu-violet' | 'amber-dark';

export interface AppThemeOption {
  id: AppThemeId;
  name: string;
  subtitle: string;
  swatchPrimary: string;
  swatchSecondary: string;
  tagline: string;
}

export const APP_THEMES: AppThemeOption[] = [
  {
    id: 'cyber-blue',
    name: 'Cyber Blue (RC Zone)',
    subtitle: 'Biru elektrik & ungu neon khas arena gaming',
    swatchPrimary: '#0ea5e9',
    swatchSecondary: '#8b5cf6',
    tagline: 'Play More · Have Fun',
  },
  {
    id: 'emerald-neon',
    name: 'Emerald Neon (RC Zone)',
    subtitle: 'Hijau emerald & cyan futuristik',
    swatchPrimary: '#10b981',
    swatchSecondary: '#06b6d4',
    tagline: 'Main Seru · Bayar Mudah',
  },
  {
    id: 'gemu-violet',
    name: 'Violet & Crimson',
    subtitle: 'Kartu ungu solid dengan indikator billing tegas',
    swatchPrimary: '#7c3aed',
    swatchSecondary: '#ef4444',
    tagline: 'Inventory & Arena Billing',
  },
  {
    id: 'amber-dark',
    name: 'Carbon Amber',
    subtitle: 'Hitam karbon elegan dengan aksen emas hangat',
    swatchPrimary: '#f59e0b',
    swatchSecondary: '#fb923c',
    tagline: 'Pro Billing System',
  },
];

const THEME_STORAGE_KEY = 'rc_dashboard_theme_v1';

export function getSavedTheme(): AppThemeId {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw && APP_THEMES.some((t) => t.id === raw)) {
      return raw as AppThemeId;
    }
  } catch {
    // ignore storage errors
  }
  return 'cyber-blue';
}

export function applyAppTheme(themeId: AppThemeId): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, themeId);
  } catch {
    // ignore storage errors
  }
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', themeId);
  }
}
