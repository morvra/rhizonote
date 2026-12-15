// Selectable app fonts. Webfonts load from Google Fonts on demand;
// the stack falls back to local fonts while loading or offline.
export interface FontOption {
  id: string;
  label: string;
  stack: string;
  googleFamily?: string; // css2 family param, e.g. 'Noto+Sans+JP:wght@400;500;700'
}

const FALLBACK = '"Hiragino Sans", "Yu Gothic", system-ui, -apple-system, sans-serif';

export const FONT_OPTIONS: FontOption[] = [
  { id: 'noto', label: 'Noto Sans JP', stack: `"Noto Sans JP", ${FALLBACK}`, googleFamily: 'Noto+Sans+JP:wght@400;500;700' },
  { id: 'line-seed', label: 'LINE Seed JP', stack: `"LINE Seed JP", "Noto Sans JP", ${FALLBACK}`, googleFamily: 'LINE+Seed+JP:wght@400;700;800' },
  { id: 'plex', label: 'IBM Plex Sans JP', stack: `"IBM Plex Sans JP", "Noto Sans JP", ${FALLBACK}`, googleFamily: 'IBM+Plex+Sans+JP:wght@400;500;700' },
  { id: 'mplus2', label: 'M PLUS 2', stack: `"M PLUS 2", "Noto Sans JP", ${FALLBACK}`, googleFamily: 'M+PLUS+2:wght@400;500;700' },
  { id: 'zen-kaku', label: 'Zen Kaku Gothic New', stack: `"Zen Kaku Gothic New", "Noto Sans JP", ${FALLBACK}`, googleFamily: 'Zen+Kaku+Gothic+New:wght@400;500;700' },
  { id: 'system', label: 'System', stack: FALLBACK },
];

export const DEFAULT_FONT_ID = 'noto';

export const applyFont = (id: string) => {
  const opt = FONT_OPTIONS.find(f => f.id === id) || FONT_OPTIONS[0];
  document.documentElement.style.setProperty('--app-font', opt.stack);
  if (opt.googleFamily) {
    const linkId = `rhizonote-font-${opt.id}`;
    if (!document.getElementById(linkId)) {
      const link = document.createElement('link');
      link.id = linkId;
      link.rel = 'stylesheet';
      link.href = `https://fonts.googleapis.com/css2?family=${opt.googleFamily}&display=swap`;
      document.head.appendChild(link);
    }
  }
};
