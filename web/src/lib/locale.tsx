"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { translateForLocale, setActiveLocale } from "./locale-string";
export type Locale = "en" | "ru";
const STORAGE_KEY = "sexualsync:locale";

type LocaleContextValue = { locale: Locale; setLocale: (locale: Locale) => void; t: (source: string, params?: Record<string, string | number>) => string };
const LocaleContext = createContext<LocaleContextValue>({ locale: "en", setLocale: () => {}, t: (source) => source });

// This fork is English only. The Russian dictionaries stay in the tree, unused, because deleting
// them would conflict with every change merged from the fork they come from.
function detectLocale(): Locale {
  return "en";
}

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>("en");
  setActiveLocale(locale);
  useEffect(() => { queueMicrotask(() => setLocaleState(detectLocale())); }, []);
  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try { localStorage.setItem(STORAGE_KEY, next); } catch {}
  }, []);
  useEffect(() => { document.documentElement.lang = locale; }, [locale]);
  const t = useCallback((source: string, params?: Record<string, string | number>) => translateForLocale(source, locale, params), [locale]);
  const value = useMemo(() => ({ locale, setLocale, t }), [locale, setLocale, t]);
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale() { return useContext(LocaleContext); }
