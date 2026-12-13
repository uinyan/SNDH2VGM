import {en, type Label} from './locales/en';
import {ja} from './locales/ja';

const dictionaries = {en,ja};
type Language = keyof typeof dictionaries;
const storageKey = 'sndh2vgm.language';
const supported = (code: string | null) => code === 'en' || code === 'ja' ? code : undefined;

function initialLanguage(): Language {
  const requested = supported(new URLSearchParams(location.search).get('lang'));
  if (requested) return requested;
  try {
    const saved = supported(localStorage.getItem(storageKey));
    if (saved) return saved;
  } catch { /* Storage may be unavailable. */ }
  for (const code of [...(navigator.languages ?? []),navigator.language]) {
    const match = supported(code?.toLowerCase().split('-')[0] ?? null);
    if (match) return match;
  }
  return 'en';
}

let language = initialLanguage();
export const copy = () => dictionaries[language];

export function localize(refresh: () => void) {
  const labels = document.querySelectorAll<HTMLElement>('[data-i18n]');
  const accessibleNames = document.querySelectorAll<HTMLElement>('[data-i18n-aria]');
  const placeholders = document.querySelectorAll<HTMLInputElement>('[data-i18n-placeholder]');
  const buttons = document.querySelectorAll<HTMLButtonElement>('[data-language]');
  function apply() {
    const {ui,title,description} = copy();
    document.documentElement.lang = language;
    document.title = title;
    document.querySelector<HTMLMetaElement>('meta[name="description"]')!.content = description;
    for (const el of labels) el.textContent = ui[el.dataset.i18n as Label];
    for (const el of accessibleNames) el.setAttribute('aria-label',ui[el.dataset.i18nAria as Label]);
    for (const el of placeholders) el.placeholder = ui[el.dataset.i18nPlaceholder as Label];
    for (const button of buttons) button.setAttribute('aria-pressed',String(button.dataset.language === language));
    refresh();
  }
  for (const button of buttons) button.onclick = () => {
    const chosen = supported(button.dataset.language ?? null);
    if (!chosen) return;
    try { localStorage.setItem(storageKey,chosen); } catch { /* In-memory choice still works. */ }
    const url = new URL(location.href);
    if (url.searchParams.has('lang') && url.searchParams.get('lang') !== chosen) {
      url.searchParams.set('lang',chosen);
      try { history.replaceState(history.state,'',url); } catch { /* The page can still switch. */ }
    }
    if (language !== chosen) {
      language = chosen;
      apply();
    }
  };
  apply();
}
