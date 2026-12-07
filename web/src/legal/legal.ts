// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api } from "../api/client";
import type { components } from "../api/schema";

export type Legal = components["schemas"]["LegalView"];

/**
 * The imprint and the privacy statement in the language shown (ADR 0092): in the browser's before signing in, in the
 * chosen one after. Null while the operator shows none (`KUMBU_LEGAL`, the server answers 404) or the server can't be
 * asked: then no link leads to them. Asked once per language; the texts change only with the operator's files.
 */
export function useLegal(): Legal | null | undefined {
  const { i18n } = useTranslation();
  const language = i18n.language;
  return useQuery({
    queryKey: ["legal", language],
    queryFn: async (): Promise<Legal | null> => {
      const { data } = await api.GET("/api/legal", { params: { query: { lang: language } } });
      return data ?? null;
    },
    staleTime: Infinity,
    retry: false,
  }).data;
}
