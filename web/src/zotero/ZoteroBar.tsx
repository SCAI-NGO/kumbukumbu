// SPDX-License-Identifier: AGPL-3.0-or-later
import { useContext, useState } from "react";
import { useTranslation } from "react-i18next";
import { HttpError } from "../api/client";
import { errorText } from "../api/error-text";
import { atLeast, useLevel } from "../api/notes";
import { vaultOf } from "../api/paths";
import SourceMark from "../external/SourceMark";
import { barButtonClass } from "../note/ChangedElsewhere";
import { NEEDS_CONNECTION, useOffline } from "../offline/mode";
import { PaneSide, useOpenNote } from "../shell/openInPane";
import { useWriteAbout } from "../wikipedia/api";
import { zoteroAddress } from "./address";
import { useRemoveZoteroBlock, useUpdateZoteroItem, useZoteroAccount, type ZoteroBlockState, type ZoteroState } from "./api";

/** Zotero away or failing (502) says so in the server's own sentence; everything else as the app says it. */
const sentence = (error: unknown) => (error instanceof HttpError && error.status === 502 && error.message ? error.message : errorText(error));

/**
 * Above a Zotero item, in place of the edit tools (Zotero items design §7.2): the Z and whose library its text is from;
 * Open in Zotero always, from the note's own address until the state says otherwise, and to Zotero only; Update for
 * the home's person, Update my annotations for another contributor whose key reaches her block, or for everyone else
 * the line that says who can (§5), as the server says she may (`state`, asked once as the item opens). Each block whose
 * person left says it isn't updated any more; her own blocks can be taken out with write, anyone's with maintain, each
 * named by its library item. Write about this, always. Offline the bar shows what it knows, and what needs Zotero or a write says it needs a
 * connection. `hint`: she typed into the item, which isn't edited here.
 */
export default function ZoteroBar({
  path,
  state,
  address,
  hint,
}: {
  path: string;
  state: ZoteroState | undefined;
  /** The note's own `zotero` address from its frontmatter: Open in Zotero stands before the state is in, and without it. */
  address: unknown;
  hint: boolean;
}) {
  const { t } = useTranslation();
  const offline = useOffline();
  const update = useUpdateZoteroItem(path);
  const remove = useRemoveZoteroBlock(path);
  // Taking a block out writes the note: her own with write, anyone's with maintain (§5), while the server offers Zotero
  // (`KUMBU_ZOTERO`).
  const level = useLevel(vaultOf(path));
  const offered = useZoteroAccount().data?.offered === true;
  const mayRemove = (block: ZoteroBlockState) => offered && atLeast(level, block.mine ? "write" : "maintain");
  const writeAbout = useWriteAbout();
  const openNote = useOpenNote();
  const side = useContext(PaneSide) ?? "left";
  const [said, setSaid] = useState<string | null>(null);

  const open = zoteroAddress(state?.url) ?? zoteroAddress(address);
  const mayUpdateMine = !!state && !state.mayUpdateHome && state.blocks.some((b) => b.mine && b.mayUpdate);
  const runUpdate = () => {
    setSaid(null);
    update.mutate(undefined, {
      onSuccess: (outcomes) => setSaid(outcomes[0]?.refusal ?? t(outcomes[0]?.unchanged ? "external.zotero.item.upToDate" : "external.zotero.item.updated")),
      onError: (error) => setSaid(sentence(error)),
    });
  };
  const removeBlock = (block: ZoteroBlockState) => {
    setSaid(null);
    remove.mutate(block, {
      onSuccess: () => setSaid(t(block.mine ? "external.zotero.item.removed" : "external.zotero.item.removedTheirs")),
      onError: (error) => setSaid(errorText(error)),
    });
  };
  const write = () => {
    setSaid(null);
    writeAbout.mutate(path, {
      onSuccess: (created) => openNote(created, { side, mode: "write" }),
      onError: (error) => setSaid(errorText(error)),
    });
  };
  const offlineProps = (pending: boolean) => ({ disabled: offline || pending, title: offline ? NEEDS_CONNECTION : undefined, className: `${barButtonClass} disabled:opacity-40` });
  const writeButton = (
    <button type="button" onClick={write} {...offlineProps(writeAbout.isPending)}>
      {t("external.zotero.item.writeAbout")}
    </button>
  );
  // The blocks whose person left and those she may take out, each with what there is to say of it.
  const blocks = (state?.blocks ?? []).filter((block) => block.frozen || mayRemove(block));

  return (
    <section aria-label={t("external.zotero.item.label")} className="flex flex-none flex-col border-b border-line bg-surface pr-1.5 pl-4 text-[0.8125rem] text-muted print:hidden">
      <div className="flex min-h-11 flex-wrap items-center gap-x-1.5">
        <SourceMark type="zotero" hidden />
        <span className="font-medium text-kind-source">{t("external.zotero.item.lead")}</span>
        {/* One line as it is read: the space before the dot stays in the text, where the gap alone would drop it. */}
        {state?.home && <span>{` · ${t("external.zotero.item.from", { home: state.home })}`}</span>}
      </div>
      {blocks.map((block) => (
        <div key={`${block.library}/${block.key}`} className="flex min-h-11 flex-wrap items-center gap-x-1">
          <p className="text-text-body">{block.frozen ? t("external.zotero.item.frozen", { heading: block.heading }) : block.heading}</p>
          {mayRemove(block) && (
            <button type="button" onClick={() => removeBlock(block)} {...offlineProps(remove.isPending)}>
              {t(block.mine ? "external.zotero.item.removeMine" : "external.zotero.item.removeTheirs")}
            </button>
          )}
        </div>
      ))}
      {state && !state.mayUpdateHome && !mayUpdateMine && <p className="py-1 text-text-body">{t("external.zotero.item.onlyAccess")}</p>}
      {said && (
        <p role="status" className="py-1 text-text-body">
          {said}
        </p>
      )}
      {hint && (
        <p role="status" className="flex flex-wrap items-center gap-x-1 text-text-body">
          {t("external.zotero.item.notEdited")}
          {writeButton}
        </p>
      )}
      <div className="flex min-h-11 flex-wrap items-center gap-x-1">
        {(state?.mayUpdateHome || mayUpdateMine) && (
          <button type="button" onClick={runUpdate} {...offlineProps(update.isPending)}>
            {t(state?.mayUpdateHome ? "external.zotero.item.update" : "external.zotero.item.updateMine")}
          </button>
        )}
        {!hint && writeButton}
        {open && (
          <a href={open} target="_blank" rel="noopener noreferrer" className={`${barButtonClass} inline-flex items-center`}>
            {t("external.zotero.item.open")}
            <span aria-hidden> ↗</span>
          </a>
        )}
      </div>
      {offline && <p className="pb-2 text-text-body">{t("offline.needsConnection")}</p>}
    </section>
  );
}
