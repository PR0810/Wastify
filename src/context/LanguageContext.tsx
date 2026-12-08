import { createContext, useContext, useState, useEffect, useRef, type ReactNode } from 'react';
import { TRANSLATIONS, SUPPORTED_LANGUAGES, type LanguageCode } from '@/lib/translations';
import {
  translateDomToLanguage,
  restoreOriginalDomText,
  isOurTranslationMutation,
  isTranslatingDomNow,
} from '@/lib/domTranslator';

interface LanguageContextType {
  language: LanguageCode;
  setLanguage: (lang: LanguageCode) => void;
  t: (key: string) => string;
  isTranslating: boolean;
}

const LanguageContext = createContext<LanguageContextType>({
  language: 'en',
  setLanguage: () => {},
  t: (key) => TRANSLATIONS.en[key] ?? key,
  isTranslating: false,
});

const STORAGE_KEY = 'wastify_language';

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<LanguageCode>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY) as LanguageCode | null;
      if (saved && SUPPORTED_LANGUAGES.some((l) => l.code === saved)) {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return 'en';
  });
  const [isTranslating, setIsTranslating] = useState(false);
  const timerRef = useRef<number | null>(null);
  const switchIdRef = useRef(0);

  const setLanguage = async (nextLang: LanguageCode) => {
    const switchId = ++switchIdRef.current;

    try {
      localStorage.setItem(STORAGE_KEY, nextLang);
    } catch {
      // ignore storage errors
    }

    if (nextLang === 'en' || nextLang === 'hinglish') {
      restoreOriginalDomText();
      setLanguageState(nextLang);
      setIsTranslating(false);
      return;
    }

    // Pre-fetch & apply DOM translations atomically with React language state
    // so t() labels and DOM text flip together in a single frame
    setIsTranslating(true);
    try {
      await translateDomToLanguage(nextLang);
      if (switchId !== switchIdRef.current) return;
      setLanguageState(nextLang);
    } finally {
      if (switchId === switchIdRef.current) {
        setIsTranslating(false);
      }
    }
  };

  useEffect(() => {
    document.documentElement.lang = language === 'hinglish' ? 'hi' : language;

    if (language === 'en' || language === 'hinglish') {
      restoreOriginalDomText();
      return;
    }

    let cancelled = false;
    // Ensure any newly rendered t() text or initial mount on reload is also translated
    const rafId = window.requestAnimationFrame(() => {
      if (!cancelled) {
        void translateDomToLanguage(language);
      }
    });

    // Watch for route changes, tab switches, modals, and async Supabase data
    const observer = new MutationObserver((mutations) => {
      if (isTranslatingDomNow()) return;

      const hasExternalChange = mutations.some((m) => {
        if (m.type === 'characterData' && m.target.nodeType === Node.TEXT_NODE) {
          return !isOurTranslationMutation(m.target as Text);
        }
        return m.addedNodes.length > 0;
      });

      if (!hasExternalChange) return;

      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        if (!cancelled) {
          void translateDomToLanguage(language);
        }
      }, 80);
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      if (timerRef.current) window.clearTimeout(timerRef.current);
      observer.disconnect();
    };
  }, [language]);

  const t = (key: string): string => {
    if (language === 'hinglish') {
      return TRANSLATIONS.hinglish?.[key] ?? TRANSLATIONS.en[key] ?? key;
    }
    return TRANSLATIONS.en[key] ?? key;
  };

  return (
    <LanguageContext.Provider value={{ language, setLanguage, t, isTranslating }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  return useContext(LanguageContext);
}
