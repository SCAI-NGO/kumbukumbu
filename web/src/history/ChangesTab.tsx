// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { errorText } from "../api/error-text";
import { useVaults } from "../api/notes";
import { FormError } from "../components/form";
import ListView from "../components/list/ListView";
import type { FlagName } from "../flags/api";
import { useRecent } from "../recent/api";
import { changeItems, FlagFilterRow } from "../recent/rows";
import { useNoteHref } from "../shell/openInPane";

/** As many as Recent changes asks for at most; the list pages through them 50 at a time. */
const LIMIT = 500;
/** The words are sent once typing pauses, not for every key. */
const TYPING_MS = 250;

/**
 * The History hub's Changes tab (UX package spec §4): the vault's notes and files by their last change, newest first,
 * under time headers as in Recent changes (§7); searched by the server, narrowed by flag. A note opens as the note, a
 * file in the lightbox, either in the window's place.
 */
export default function ChangesTab() {
  const { t } = useTranslation();
  const vault = useParams().vault!;
  const vaults = useVaults();
  const [typed, setTyped] = useState("");
  const [words, setWords] = useState("");
  const [flag, setFlag] = useState<FlagName | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setWords(typed), TYPING_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  // Recent changes spans the vaults the session shows: every one but this is switched off.
  const skip = (vaults.data ?? []).map((v) => v.name).filter((name) => name !== vault);
  const recent = useRecent({ words, flag, skip, limit: LIMIT });
  const navigate = useNavigate();
  const noteHref = useNoteHref();
  const rows = vaults.data ? (recent.data?.items ?? []).filter((i) => i.vault === vault) : [];
  const items = changeItems(rows, { href: noteHref, go: (to, state) => void navigate(to, { replace: true, state }), vaultChip: false, t });
  return (
    <div className="flex flex-col gap-3">
      <FlagFilterRow flag={flag} onFlag={setFlag} />
      {recent.isError && <FormError>{errorText(recent.error)}</FormError>}
      {recent.isPending && <p className="text-sm text-muted">{t("history.changes.loading")}</p>}
      {recent.data && <ListView title={t("history.tabs.changes")} things={t("history.changes.things")} items={items} empty={t("history.changes.empty")} search={{ value: typed, onChange: setTyped }} />}
    </div>
  );
}
