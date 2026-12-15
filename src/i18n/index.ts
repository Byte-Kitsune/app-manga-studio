/**
 * Minimal, dependency-free i18n.
 *
 * - English (`locales/en`) is the source of truth; its shape defines all message keys.
 * - Every other locale is typed as `Messages`, so a missing or extra key is a compile error.
 * - Messages support `{param}` placeholders and plural variants via `_one` / `_other`
 *   (and the other `Intl.PluralRules` categories) when a numeric `count` param is passed.
 *
 * Adding a language: copy `locales/en` to `locales/<code>`, translate, and register it in `LOCALES`.
 */
import { en } from './locales/en';
import { de } from './locales/de';

type Widen<T> = { [K in keyof T]: T[K] extends string ? string : Widen<T[K]> };

/** Shape of a complete translation. */
export type Messages = Widen<typeof en>;

type Leaves<T, P extends string = ''> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];

type StripPlural<K extends string> = K extends `${infer B}_${'zero' | 'one' | 'two' | 'few' | 'many' | 'other'}` ? B : K;

/** Every valid key, e.g. `settings.title`. Plural keys are addressed without their suffix. */
export type MessageKey = StripPlural<Leaves<typeof en>>;

export type Params = Record<string, string | number>;

export const LOCALES = {
  en: { label: 'English', messages: en },
  de: { label: 'Deutsch', messages: de },
} satisfies Record<string, { label: string; messages: Messages }>;

export type Locale = keyof typeof LOCALES;
export type LocaleSetting = Locale | 'auto';

let current: Locale = 'en';

export function detectLocale(): Locale {
  for (const lang of navigator.languages ?? [navigator.language]) {
    const code = lang.toLowerCase().split('-')[0];
    if (code in LOCALES) return code as Locale;
  }
  return 'en';
}

export function resolveLocale(setting: LocaleSetting): Locale {
  return setting === 'auto' ? detectLocale() : setting;
}

export function setLocale(locale: Locale): void {
  current = locale;
  if (typeof document !== 'undefined') document.documentElement.lang = locale;
}

export function getLocale(): Locale {
  return current;
}

function lookup(messages: Messages, path: string): string | undefined {
  let node: unknown = messages;
  for (const part of path.split('.')) {
    if (node === null || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

const pluralRules = new Map<Locale, Intl.PluralRules>();

function find(locale: Locale, key: string, count: number | undefined): string | undefined {
  const messages = LOCALES[locale].messages;
  if (typeof count === 'number') {
    let rules = pluralRules.get(locale);
    if (!rules) pluralRules.set(locale, (rules = new Intl.PluralRules(locale)));
    const plural = lookup(messages, `${key}_${rules.select(count)}`) ?? lookup(messages, `${key}_other`);
    if (plural !== undefined) return plural;
  }
  return lookup(messages, key);
}

/** Translates `key` in the current locale (falls back to English, then to the key itself). */
export function t(key: MessageKey, params?: Params): string {
  const count = typeof params?.count === 'number' ? params.count : undefined;
  const template = find(current, key, count) ?? find('en', key, count) ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (m: string, name: string) => (name in params ? String(params[name]) : m));
}
