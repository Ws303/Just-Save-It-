import { useCallback, useEffect, useState } from "react";
import {
  loadLanguage,
  saveLanguage,
  subscribeLanguage,
  getCachedLanguage,
  pickMobileLang,
  translate,
  type AppLanguage,
} from "./i18n";

export function useI18n(): {
  lang: AppLanguage;
  setLang: (next: AppLanguage) => Promise<void>;
  t: (key: string, vars?: Record<string, string | number>) => string;
  tr: (th: string, en: string) => string;
} {
  const [lang, setLangState] = useState<AppLanguage>(getCachedLanguage);

  useEffect(() => {
    void loadLanguage().then(setLangState).catch(() => {});
    return subscribeLanguage(setLangState);
  }, []);

  const setLang = useCallback(async (next: AppLanguage) => {
    setLangState(next);
    await saveLanguage(next);
  }, []);

  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) => translate(lang, key, vars),
    [lang],
  );

  const tr = useCallback(
    (th: string, en: string) => pickMobileLang(lang, th, en),
    [lang],
  );

  return { lang, setLang, t, tr };
}
