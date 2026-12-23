import messages from './messages.en.json';
import english from './en.json';

export type Language = 'es' | 'en';
export const LANGUAGE_KEY = 'hexfortia:language';
const translations = new Map<string, string>(Object.entries({ ...english, ...messages }));
const listeners = new Set<() => void>();

export function preferredLanguage(saved: string | null, languages: readonly string[]): Language {
  if (saved === 'es' || saved === 'en') return saved;
  for (const tag of languages) {
    const code = tag.toLowerCase().split('-')[0];
    if (code === 'es' || code === 'en') return code;
  }
  return 'es';
}

function initialLanguage(): Language {
  if (typeof window === 'undefined') return 'es';
  let saved = null;
  try {
    saved = window.localStorage.getItem(LANGUAGE_KEY);
  } catch {
    /* Storage may be disabled. */
  }
  return preferredLanguage(
    saved,
    navigator.languages.length ? navigator.languages : [navigator.language],
  );
}
let language = initialLanguage();
export const getLanguage = () => language;
export const locale = () => (language === 'en' ? 'en-US' : 'es-ES');
export function subscribeLanguage(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function setLanguage(next: Language) {
  try {
    localStorage.setItem(LANGUAGE_KEY, next);
  } catch {
    /* The in-memory choice still applies. */
  }
  language = next;
  listeners.forEach((listener) => listener());
}

// Spanish is the source language. Only translate authored text, never interpolation values.
export function t(source: string | TemplateStringsArray, ...values: unknown[]): string {
  const key =
    typeof source === 'string'
      ? source
      : source.reduce((s, part, i) => s + '{' + (i - 1) + '}' + part);
  if (language === 'es') return interpolate(key, values);
  const normalized = key.trim().replace(/\s+/g, ' ');
  const translated = translations.get(normalized);
  return interpolate(
    translated === undefined ? key : key.replace(key.trim(), () => translated),
    values,
  );
}
function interpolate(pattern: string, values: unknown[]) {
  return values.length
    ? pattern.replace(/\{(\d+)\}/g, (_, i: string) => String(values[Number(i)]))
    : pattern;
}

export function playerName(name: string) {
  return name === 'Invitado' ? t(name) : name;
}

// The engine and existing replays store completed Spanish sentences. Keep the
// engine deterministic and translate those messages only when presenting them.
const patterns = Object.keys(messages)
  .sort((a, b) => b.length - a.length)
  .map((key) => ({ key, parts: key.split(/\{\d+\}/) }));

function sentence(text: string): string {
  if (translations.has(text)) return t(text);
  for (const { key, parts } of patterns) {
    if (text.endsWith('.') && !key.endsWith('.')) continue;
    if (!text.startsWith(parts[0]) || !text.endsWith(parts[parts.length - 1])) continue;
    let offset = parts[0].length;
    const values: string[] = [];
    for (let i = 1; i < parts.length; i++) {
      const end =
        i === parts.length - 1 ? text.length - parts[i].length : text.indexOf(parts[i], offset);
      if (end < offset) break;
      const value = text.slice(offset, end);
      values.push(key === '{0} vence · {1}' && i === 1 ? playerName(value) : t(value));
      offset = end + parts[i].length;
    }
    if (values.length === parts.length - 1) return t(key, ...values);
  }
  return text;
}

export function gameText(text: string): string {
  if (language === 'es' || !text) return text;
  if (translations.has(text)) return t(text);
  const suffix = / (Fortaleza: −\d+ HP|\d+ bajas?)\.$/.exec(text);
  if (suffix) {
    const count = parseInt(suffix[1], 10);
    return (
      sentence(text.slice(0, suffix.index)) +
      ' ' +
      (Number.isNaN(count)
        ? sentence(suffix[1] + '.')
        : count + (count === 1 ? ' casualty.' : ' casualties.'))
    );
  }
  const exact = sentence(text);
  if (exact !== text || !text.endsWith('.')) return exact;
  return sentence(text.slice(0, -1)) + '.';
}
