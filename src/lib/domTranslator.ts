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

function normalizeDigits(str: string): string {
  return str
    .replace(/[०-९]/g, (d) => String('०१२३४५६७८९'.indexOf(d)))
    .replace(/[૦-૯]/g, (d) => String('૦૧૨૩૪૫૬૭૮૯'.indexOf(d)))
    .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
}

function devanagariToHinglish(text: string): string {
  const consonants: Record<string, string> = {
    'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'ng',
    'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'ny',
    'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n',
    'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
    'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm',
    'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh',
    'ष': 'sh', 'स': 's', 'ह': 'h', 'क़': 'q', 'ख़': 'kh',
    'ग़': 'gh', 'ज़': 'z', 'ड़': 'r', 'ढ़': 'rh', 'फ़': 'f',
  };
  const vowels: Record<string, string> = {
    'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo',
    'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au',
  };
  const matras: Record<string, string> = {
    'ा': 'a', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo',
    'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au',
    'ं': 'n', 'ँ': 'n', 'ः': 'h', '्': '',
  };

  let out = '';
  const chars = Array.from(text);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const next = chars[i + 1];

    if (vowels[ch] !== undefined) {
      out += vowels[ch];
    } else if (consonants[ch] !== undefined) {
      out += consonants[ch];
      if (next === '्') {
        i++; // skip halant
      } else if (next && matras[next] !== undefined) {
        out += matras[next];
        i++;
      } else if (next && (consonants[next] !== undefined || vowels[next] !== undefined)) {
        out += 'a';
      }
    } else if (matras[ch] !== undefined) {
      out += matras[ch];
    } else if (ch === '।') {
      out += '.';
    } else {
      out += ch;
    }
  }
  return out;
}

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'TEXTAREA', 'INPUT', 'SELECT', 'SVG']);

const originalTextMap = new WeakMap<Text, string>();
const lastWrittenMap = new WeakMap<Text, string>();
const memoryCache = new Map<string, Map<string, string>>();
const inflightRequests = new Map<string, Promise<string>>();
let isApplyingTranslations = false;

function getLangCache(lang: string): Map<string, string> {
  let cache = memoryCache.get(lang);
  if (!cache) {
    cache = new Map<string, string>();
    try {
      const raw = localStorage.getItem(`wastify_tr_cache_v2_${lang}`);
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
    const entries = Array.from(cache.entries()).slice(-2000);
    localStorage.setItem(`wastify_tr_cache_v2_${lang}`, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // ignore storage quota errors
  }
}

function shouldSkipText(trimmed: string): boolean {
  if (!trimmed || trimmed.length < 2) return true;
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

  // Build larger batches (~3500 chars, max 50 items) so the entire page translates in 1-2 parallel requests
  const chunks: string[][] = [];
  let currentChunk: string[] = [];
  let currentLen = 0;

  for (const item of missing) {
    const singleLine = item.replace(/\s*\n\s*/g, ' ');
    if ((currentLen + singleLine.length + 8 > 3500 || currentChunk.length >= 50) && currentChunk.length > 0) {
      chunks.push(currentChunk);
      currentChunk = [item];
      currentLen = singleLine.length + 8;
    } else {
      currentChunk.push(item);
      currentLen += singleLine.length + 8;
    }
  }
  if (currentChunk.length > 0) chunks.push(currentChunk);

  await Promise.all(
    chunks.map(async (chunk) => {
      const numberedLines = chunk
        .map((item, idx) => `[${idx}] ${item.replace(/\s*\n\s*/g, ' ')}`)
        .join('\n');
      const cacheKey = `${targetLang}:${numberedLines}`;

      let reqPromise = inflightRequests.get(cacheKey);
      if (!reqPromise) {
        reqPromise = (async () => {
          const controller = new AbortController();
          const timeoutId = window.setTimeout(() => controller.abort(), 4500);
          try {
            // Primary: Google Translate free endpoint
            const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=${encodeURIComponent(
              targetLang
            )}&dt=t&q=${encodeURIComponent(numberedLines)}`;
            const res = await fetch(url, { signal: controller.signal });
            if (res.ok) {
              const data = (await res.json()) as Array<Array<[string, string]>>;
              const segments = data?.[0];
              if (Array.isArray(segments)) {
                return segments.map((s) => s[0] ?? '').join('');
              }
            }
          } catch {
            // Primary blocked (e.g. Brave Shields / AdBlocker) -> try Lingva fallback
            try {
              const lingvaUrl = `https://lingva.ml/api/v1/en/${encodeURIComponent(
                targetLang
              )}/${encodeURIComponent(numberedLines)}`;
              const res2 = await fetch(lingvaUrl);
              if (res2.ok) {
                const data2 = (await res2.json()) as { translation?: string };
                if (data2?.translation) return data2.translation;
              }
            } catch {
              // ignore fallback error
            }
          } finally {
            window.clearTimeout(timeoutId);
            inflightRequests.delete(cacheKey);
          }
          return '';
        })();
        inflightRequests.set(cacheKey, reqPromise);
      }

      const translatedText = await reqPromise;
      if (!translatedText) return;

      const lines = translatedText.split('\n');
      const matchedIndices = new Set<number>();
      for (const line of lines) {
        const normalizedLine = normalizeDigits(line);
        const match = normalizedLine.match(/^\s*\[\s*(\d+)\s*\]\s*(.+)$/);
        if (match) {
          const idx = Number(match[1]);
          const tr = match[2].trim();
          const orig = chunk[idx];
          if (orig && tr) {
            matchedIndices.add(idx);
            cache.set(orig, tr);
            result.set(orig, tr);
          }
        }
      }

      // Retry any unmatched items in this chunk (e.g., if a line marker was altered in Marathi)
      const unmatched = chunk.filter((_, idx) => !matchedIndices.has(idx)).slice(0, 15);
      if (unmatched.length > 0) {
        await Promise.all(
          unmatched.map(async (orig) => {
            try {
              const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=${encodeURIComponent(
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
              // ignore individual retry errors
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
  isApplyingTranslations = true;
  try {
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
  } finally {
    isApplyingTranslations = false;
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

  isApplyingTranslations = true;
  try {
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
  } finally {
    isApplyingTranslations = false;
  }
}

export function isOurTranslationMutation(textNode: Text): boolean {
  if (isApplyingTranslations) return true;
  const last = lastWrittenMap.get(textNode);
  return last !== undefined && textNode.nodeValue === last;
}

export function isTranslatingDomNow(): boolean {
  return isApplyingTranslations;
}
