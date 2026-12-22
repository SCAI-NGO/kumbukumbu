// SPDX-License-Identifier: AGPL-3.0-or-later
import { TextSelect } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSelected, type RangeAt } from "./run";

/** Says that a run started here works on the selected text alone; nothing without a selection (deepened AI actions spec §1). */
export function OnSelection({ path, on }: { path: string; on?: RangeAt | null }) {
  const { t } = useTranslation();
  const selected = useSelected(path);
  if (on === null || !(on ?? selected)) return null;
  return (
    <p className="flex items-center gap-2 text-sm text-text-body">
      <TextSelect size={16} strokeWidth={1.8} aria-hidden className="flex-none text-accent-text" />
      {t("ai.run.onSelection")}
    </p>
  );
}
