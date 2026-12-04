// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { writerText } from "../api/activity";
import { errorText } from "../api/error-text";
import { fileKindOfEntry, useVaults } from "../api/notes";
import { viewUrl, type LightboxState } from "../api/paths";
import { fileKindIcon } from "../components/fileKindIcon";
import { FormError } from "../components/form";
import type { DataItem } from "../components/list/items";
import ListView from "../components/list/ListView";
import FlagChips from "../flags/FlagChips";
import { ago } from "../note/AgentBanner";
import { useRecent } from "../recent/api";
import { useNoteHref } from "../shell/openInPane";
import type { FlagFilter } from "../shell/treeFilter";

/** As many as Recent changes asks for at most; the list pages through them 50 at a time. */
const LIMIT = 500;
/** The words are sent once typing pauses, not for every key. */
const TYPING_MS = 250;

/**
 * The History hub's Changes tab (UX package spec §4): the vault's notes and files by their last change, newest first,
 * with where they lie, who wrote them last and when; searched by the server, narrowed by flag. A note opens as the
 * note, a file in the lightbox, either in the window's place.
 */
export default function ChangesTab() {
  const vault = useParams().vault!;
  const vaults = useVaults();
  const [typed, setTyped] = useState("");
  const [words, setWords] = useState("");
  const [flag, setFlag] = useState<FlagFilter | null>(null);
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
  const attachments = rows.filter((i) => fileKindOfEntry(i) !== "note").map((i) => i.path);

  const items: DataItem[] = rows.map((item) => {
    const note = fileKindOfEntry(item) === "note";
    return {
      id: item.path,
      icon: fileKindIcon[fileKindOfEntry(item)],
      title: item.title,
      meta: `${item.folder} · ${writerText(item)} · ${ago(item.writtenAt)}`,
      primaryAction: {
        label: "Open",
        onSelect: () =>
          note ? navigate(noteHref(item.path), { replace: true }) : navigate(viewUrl(item.path), { replace: true, state: { paths: attachments } satisfies LightboxState }),
      },
    };
  });
  return (
    <div className="flex flex-col gap-3">
      <FlagChips flag={flag} onFlag={setFlag} />
      {recent.isError && <FormError>{errorText(recent.error)}</FormError>}
      {recent.isPending && <p className="text-sm text-muted">Loading …</p>}
      {recent.data && <ListView title="Changes" things="changes" items={items} empty="Nothing changed here yet." search={{ value: typed, onChange: setTyped }} />}
    </div>
  );
}
