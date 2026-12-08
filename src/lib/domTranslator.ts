import type { LanguageCode } from '@/lib/translations';

const GOOGLE_LANG_MAP: Partial<Record<LanguageCode, string>> = {
  hi: 'hi',
  mr: 'mr',
  gu: 'gu',
  bn: 'bn',
  ta: 'ta',
  te: 'te',
  pa: 'pa',
  es: 'es',
};

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'TEXTAREA', 'INPUT', 'SELECT', 'SVG']);

// Track original English text and last translation written per Text node
const originalTextMap = new WeakMap<Text, string>();
const lastWrittenMap = new WeakMap<Text, string>();
const memoryCache = new Map<string, Map<string, string>>();
const inflightRequests = new Map<string, Promise<string>>();

function getLangCache(lang: string): Map<string, string> {
  let cache = memoryCache.get(lang);
  if (!cache) {
    cache = new Map<string, string>();
    try {
      const raw = localStorage.getItem(`wastify_tr_cache_${lang}`);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, string>;
        for (const [k, v] of Object.entries(parsed)) {
          cache.set(k, v);
        }
      }
    } catch {
      // ignore storage errors
    }
    memoryCache.set(lang, cache);
  }
  return cache;
}

function persistLangCache(lang: string, cache: Map<string, string>) {
  try {
    const entries = Array.from(cache.entries()).slice(-1500);
    localStorage.setItem(`wastify_tr_cache_${lang}`, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // ignore storage quota errors
  }
}

function shouldSkipText(trimmed: string): boolean {
  if (!trimmed || trimmed.length < 2) return true;
  // Skip pure numbers, percentages, symbols, emojis, coordinates, URLs, emails
  if (/^[\d\s.,:%+\-*/°•→←↑↓!?@#₹$€£()[\]{}|/\\]+$/.test(trimmed)) return true;
  if (/^https?:\/\//i.test(trimmed)) return true;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return true;
  return false;
}

function isInsideSkippedElement(node: Node): boolean {
  let el: HTMLElement | null = node.parentElement;
  while (el) {
    if (SKIP_TAGS.has(el.tagName)) return true;
    if (el.hasAttribute('data-no-translate')) return true;
    if (el.classList.contains('leaflet-container')) return true;
    el = el.parentElement;
  }
  return false;
}

async function fetchBatchTranslations(texts: string[], targetLang: string): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const cache = getLangCache(targetLang);
  const missing: string[] = [];

  for (const text of texts) {
    const cached = cache.get(text);
    if (cached) {
      result.set(text, cached);
    } else if (!missing.includes(text)) {
      missing.push(text);
    }
  }

  if (missing.length === 0) return result;

  // Chunk into batches under ~1500 chars
  const chunks: string[][] = [];
  let currentChunk: string[] = [];
  let currentLen = 0;

  for (const item of missing) {
    if (currentLen + item.length + 10 > 1500 && currentChunk.length > 0) {
      chunks.push(currentChunk);
      currentChunk = [item];
      currentLen = item.length;
    } else {
      currentChunk.push(item);
      currentLen += item.length + 10;
    }
  }
  if (currentChunk.length > 0) chunks.push(currentChunk);

  const SEPARATOR = '\n###WASTIFY_SEP###\n';

  await Promise.all(
    chunks.map(async (chunk) => {
      const joined = chunk.join(SEPARATOR);
      const cacheKey = `${targetLang}:${joined}`;

      let reqPromise = inflightRequests.get(cacheKey);
      if (!reqPromise) {
        reqPromise = (async () => {
          try {
            const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(
              targetLang
            )}&dt=t&q=${encodeURIComponent(joined)}`;
            const res = await fetch(url);
            if (!res.ok) return '';
            const data = (await res.json()) as Array<Array<[string, string]>>;
            const segments = data?.[0];
            if (!Array.isArray(segments)) return '';
            return segments.map((s) => s[0] ?? '').join('');
          } catch {
            return '';
          } finally {
            inflightRequests.delete(cacheKey);
          }
        })();
        inflightRequests.set(cacheKey, reqPromise);
      }

      const translatedJoined = await reqPromise;
      if (!translatedJoined) return;

      const parts = translatedJoined.split(/\s*###\s*WASTIFY_SEP\s*###\s*/i);
      if (parts.length === chunk.length) {
        chunk.forEach((orig, idx) => {
          const tr = (parts[idx] ?? '').trim();
          if (tr) {
            cache.set(orig, tr);
            result.set(orig, tr);
          }
        });
      } else {
        // Fallback: translate individually if separator was altered
        await Promise.all(
          chunk.map(async (orig) => {
            try {
              const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(
                targetLang
              )}&dt=t&q=${encodeURIComponent(orig)}`;
              const res = await fetch(url);
              if (!res.ok) return;
              const data = (await res.json()) as Array<Array<[string, string]>>;
              const tr = (data?.[0]?.map((s) => s[0] ?? '').join('') ?? '').trim();
              if (tr) {
                cache.set(orig, tr);
                result.set(orig, tr);
              }
            } catch {
              // ignore network errors
            }
          })
        );
      }
    })
  );

  persistLangCache(targetLang, cache);
  return result;
}

export function restoreOriginalDomText() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const textNode = node as Text;
    const orig = originalTextMap.get(textNode);
    if (orig !== undefined && textNode.nodeValue !== orig) {
      lastWrittenMap.set(textNode, orig);
      textNode.nodeValue = orig;
    }
  }
}

export async function translateDomToLanguage(lang: LanguageCode) {
  if (lang === 'en' || lang === 'hinglish') {
    restoreOriginalDomText();
    return;
  }

  const targetLang = GOOGLE_LANG_MAP[lang];
  if (!targetLang) return;

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nodesToTranslate: { node: Text; orig: string; trimmed: string; leading: string; trailing: string }[] = [];
  const uniqueStrings: string[] = [];

  let current: Node | null;
  while ((current = walker.nextNode())) {
    const textNode = current as Text;
    if (isInsideSkippedElement(textNode)) continue;

    const currentVal = textNode.nodeValue ?? '';
    const lastWritten = lastWrittenMap.get(textNode);

    // If React or code changed the node text since we last wrote it, update originalTextMap
    let orig = originalTextMap.get(textNode);
    if (orig === undefined || (lastWritten !== undefined && currentVal !== lastWritten)) {
      orig = currentVal;
      originalTextMap.set(textNode, orig);
    }

    const trimmed = orig.trim();
    if (shouldSkipText(trimmed)) continue;

    const leadingMatch = orig.match(/^\s*/);
    const trailingMatch = orig.match(/\s*$/);
    const leading = leadingMatch ? leadingMatch[0] : '';
    const trailing = trailingMatch ? trailingMatch[0] : '';

    nodesToTranslate.push({ node: textNode, orig, trimmed, leading, trailing });
    if (!uniqueStrings.includes(trimmed)) {
      uniqueStrings.push(trimmed);
    }
  }

  if (uniqueStrings.length === 0) return;

  const translations = await fetchBatchTranslations(uniqueStrings, targetLang);

  for (const item of nodesToTranslate) {
    const tr = translations.get(item.trimmed);
    if (tr) {
      const nextVal = `${item.leading}${tr}${item.trailing}`;
      if (item.node.nodeValue !== nextVal) {
        lastWrittenMap.set(item.node, nextVal);
        item.node.nodeValue = nextVal;
      }
    }
  }
}

export function isOurTranslationMutation(textNode: Text): boolean {
  const last = lastWrittenMap.get(textNode);
  return last !== undefined && textNode.nodeValue === last;
}
