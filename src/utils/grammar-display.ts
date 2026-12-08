/**
 * Single source of truth for German grammar display logic (noun declension,
 * verb conjugation metadata, adjective declension).
 *
 * Pure TypeScript with zero Vue/DOM/Node dependencies so it is shared directly
 * between the app and admin Vue components (`src/components/*.vue`,
 * `packages/shared/src/components/*.vue`) and
 * Cloudflare Pages SSR (`src/seo/renderer.ts`).
 */

import type {
  AdjEndingsTable,
  AdjectiveWord,
  CaseRow,
  NounWord,
  VerbWord,
} from "../../types/word.js";

export type Gender = "M" | "F" | "N";
export type CaseKey = "nom" | "acc" | "dat" | "gen";
export type AdjDeclType = "strong" | "weak" | "mixed";
export type AdjGender = "masc" | "fem" | "neut" | "plural";

export const SINGULAR_ARTICLES: Record<Gender, CaseRow> = {
  M: { nom: "der", acc: "den", dat: "dem", gen: "des" },
  F: { nom: "die", acc: "die", dat: "der", gen: "der" },
  N: { nom: "das", acc: "das", dat: "dem", gen: "des" },
};

export const PLURAL_ARTICLES: CaseRow = {
  nom: "die",
  acc: "die",
  dat: "den",
  gen: "der",
};

export const VERB_CLASS_LABELS: Record<string, string> = {
  weak: "schwach",
  strong: "stark",
  mixed: "gemischt",
  irregular: "unregelm\u00E4\u00DFig",
};

export const VERB_PERSONS = [
  { key: "ich", label: "ich" },
  { key: "du", label: "du" },
  { key: "er", label: "er / sie / es" },
  { key: "wir", label: "wir" },
  { key: "ihr", label: "ihr" },
  { key: "sie", label: "sie / Sie" },
] as const;

// -------------------------------------------------------------
// Noun Declension
// -------------------------------------------------------------

export function getSingularArticles(gender: string | null | undefined): CaseRow {
  if (gender === "M" || gender === "F" || gender === "N") {
    return SINGULAR_ARTICLES[gender];
  }
  return SINGULAR_ARTICLES.M;
}

export function nounHasSingular(word: Pick<NounWord, "case_forms">): boolean {
  const s = word.case_forms?.singular;
  return !!s && Object.values(s).some(Boolean);
}

export function nounHasPlural(word: Pick<NounWord, "case_forms">): boolean {
  const p = word.case_forms?.plural;
  return !!p && Object.values(p).some(Boolean);
}

export function isNounNDeclension(word: Pick<NounWord, "gender" | "case_forms">): boolean {
  if (word.gender !== "M") return false;
  const s = word.case_forms?.singular;
  if (!s?.nom || !s?.acc) return false;
  return s.acc !== s.nom && s.acc === s.dat && s.acc === s.gen;
}

export function getNounCaseForms(
  word: Pick<NounWord, "case_forms" | "case_forms_alt">,
  num: "singular" | "plural",
  caseKey: CaseKey,
): string[] {
  const primary = word.case_forms?.[num]?.[caseKey];
  const alts = word.case_forms_alt?.[num]?.[caseKey] ?? [];
  return [primary, ...alts].filter((v): v is string => Boolean(v));
}

// -------------------------------------------------------------
// Verb Conjugation Metadata
// -------------------------------------------------------------

export function getVerbAuxLabel(auxiliary: VerbWord["auxiliary"] | string | null | undefined): string {
  if (auxiliary === "both") return "sein/haben";
  return auxiliary || "";
}

export function getVerbReflexiveLabel(reflexive: VerbWord["reflexive"] | string | null | undefined): string {
  if (reflexive === "mandatory") return "sich";
  if (reflexive === "optional") return "sich (opt.)";
  return "";
}

export function getVerbClassLabel(conjugationClass: string | null | undefined): string {
  if (!conjugationClass) return "";
  return VERB_CLASS_LABELS[conjugationClass] || conjugationClass;
}

export function getVerbZuInfinitive(word: Pick<VerbWord, "word" | "separable" | "prefix">): string {
  if (!word.separable || !word.prefix) return "";
  return `${word.prefix}zu${word.word.slice(word.prefix.length)}`;
}

// -------------------------------------------------------------
// Adjective Declension
// -------------------------------------------------------------

export function getAdjectiveStem(word: { word: string; declension_stem?: string | null }): string {
  return word.declension_stem || word.word;
}

export function getAdjectiveForm(
  word: {
    word: string;
    declension_stem?: string | null;
    declension_regular?: boolean;
    declension?: AdjectiveWord["declension"];
  },
  endings: AdjEndingsTable,
  type: AdjDeclType,
  gender: AdjGender,
  caseKey: CaseKey,
): string {
  if (word.declension_regular) {
    const ending = endings[type]?.[gender]?.[caseKey] ?? "";
    return getAdjectiveStem(word) + ending;
  }
  return word.declension?.[type]?.[gender]?.[caseKey] || "\u2014";
}
