/**
 * The labels Pagefind's own interface shows, in the page's language, for a
 * store project's search (ADR-053), which draws its form in place of
 * Pagefind's and so does not get the translation Pagefind picks from
 * `<html lang>`.
 *
 * `pagefind-labels.json` holds the strings of Pagefind's translations the
 * form uses, taken from @pagefind/default-ui 1.5.2 (MIT License, Copyright
 * (c) 2022 CloudCannon), which bundles them without exporting them. Take
 * them again when Pagefind is upgraded.
 */
import labels from './pagefind-labels.json' with { type: 'json' };

export type PagefindLabels = Readonly<Record<string, string>>;

const byLanguage: Readonly<Record<string, PagefindLabels>> = labels;

/** The labels for a language tag, chosen as Pagefind chooses them. */
export function pagefindLabels(lang: string): PagefindLabels {
  let locale: Intl.Locale | undefined;
  try {
    locale = new Intl.Locale(lang);
  } catch {
    locale = undefined;
  }
  const language = locale?.language.toLowerCase();
  const script = locale?.script?.toLowerCase();
  const region = locale?.region?.toLowerCase();
  const candidates = language
    ? [
        script && region ? `${language}-${script}-${region}` : undefined,
        region ? `${language}-${region}` : undefined,
        language,
      ]
    : [];
  for (const candidate of candidates) {
    const found = candidate === undefined ? undefined : byLanguage[candidate];
    if (found) {
      return found;
    }
  }
  return byLanguage.en ?? {};
}
