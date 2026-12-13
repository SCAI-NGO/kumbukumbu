// SPDX-License-Identifier: AGPL-3.0-or-later
import { ArrowLeftRight, BotMessageSquare, Columns2, FastForward, FolderInput, Glasses, LoaderCircle, Maximize2, RefreshCw, Square, Trash2, Variable, Volume2, X } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { HandoffState } from "../handoff/store";
import { NEEDS_CONNECTION } from "../offline/mode";

const buttonClass =
  "flex size-11 flex-none items-center justify-center rounded-[8px] text-muted hover:text-text disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent";

/**
 * The open note's own few actions, in a slim row above the lines about it, in Read and Write mode alike: only what is
 * done to the note you see, not a second menu. Rename and Delete only where the note may be changed (`onRename` null
 * while the note is being named from its heading). From 1280 px on, the left pane's bar has Split view (`split`); in
 * the split view each pane's bar names its note (`title`, dimmed in the pane that isn't focused) and has ✕ (`onClose`),
 * the left one's Swap panes too (`onSwap`), which leaves the focus with the note it is on (`data-keeps-pane-focus`);
 * the reading glasses mark the live preview of the note the other pane writes (`preview`). With `needsConnection`
 * Rename and Delete stay, dimmed, with the reason as their title; with `renameNeedsConnection` (offline, where the copy
 * can trash but not move) Rename alone; with `movesNeedConnection` (offline, an article, external notes design §6) both,
 * with that sentence as their title. `query`: a query note's indicator (queries spec G1), first in the row.
 * `runAll`: Run all Python blocks, while the note shows blocks that can run (Python read mode spec §4), first of the
 * note's actions; dimmed while it goes. `runStale`: Run out-of-date blocks, beside it while any kept output of the note
 * is out of date (kept output and runs spec §3). `variables`: the note's Python variables panel, beside it (Python session tools
 * spec §4), pressed while open.
 * `readAloud`: Read aloud, where voice is offered, in Read mode (voice spec,
 * decision 8); while it reads, the same button is Stop reading, with the reading control's stop icon.
 * `zen`: Zen mode, in Read mode (zen mode spec): the note alone, full screen.
 * `handoff`: Hand to agent (ADR 0100), where the note may be changed, in the accent
 * colour while the note waits for the agent or the agent is done with it. `bee`: in its place where the server offers AI
 * actions, the bee menu with Hand to agent… in it (AI actions spec §2).
 */
export default function NoteBar({
  onRename,
  onDelete,
  title = null,
  dim = false,
  preview = false,
  split = null,
  onClose = null,
  onSwap = null,
  needsConnection = false,
  renameNeedsConnection = false,
  movesNeedConnection = null,
  query = null,
  runAll = null,
  runStale = null,
  variables = null,
  readAloud = null,
  zen = null,
  handoff = null,
  bee = null,
}: {
  onRename: (() => void) | null;
  onDelete: (() => void) | null;
  title?: string | null;
  dim?: boolean;
  preview?: boolean;
  split?: { on: boolean; toggle(): void } | null;
  onClose?: (() => void) | null;
  onSwap?: (() => void) | null;
  needsConnection?: boolean;
  renameNeedsConnection?: boolean;
  movesNeedConnection?: string | null;
  query?: ReactNode;
  runAll?: { going: boolean; run(): void } | null;
  runStale?: { going: boolean; run(): void } | null;
  variables?: { open: boolean; toggle(): void } | null;
  readAloud?: { reading: boolean; toggle(): void } | null;
  zen?: (() => void) | null;
  handoff?: { state: HandoffState; open(): void } | null;
  bee?: ReactNode;
}) {
  const { t } = useTranslation();
  const renameDimmed = needsConnection || renameNeedsConnection || movesNeedConnection !== null;
  const deleteDimmed = needsConnection || movesNeedConnection !== null;
  const reason = movesNeedConnection ?? NEEDS_CONNECTION;
  const handoffLabel = t(handoff?.state === "open" ? "shell.noteBar.handoffOpen" : handoff?.state === "done" ? "shell.noteBar.handoffDone" : "commands.note.handoff");
  return (
    <div role="group" aria-label={t("shell.noteBar.label")} className="flex min-h-11 flex-none items-center justify-end gap-1 border-b border-line bg-bg px-1.5">
      {query && <div className={title === null ? "mr-auto pl-1.5" : "flex-none pl-1.5"}>{query}</div>}
      {preview && title !== null && (
        <span role="img" aria-label={t("shell.noteBar.preview", { title })} title={t("shell.noteBar.preview", { title })} className="flex flex-none items-center pl-2 text-accent-text">
          <Glasses size={19} strokeWidth={1.8} aria-hidden />
        </span>
      )}
      {title !== null && <span className={`min-w-0 flex-1 truncate px-2 text-sm font-medium ${dim ? "text-dim" : "text-text"}`}>{title}</span>}
      {readAloud && (
        <button
          type="button"
          aria-label={t(readAloud.reading ? "voice.reading.stop" : "voice.reading.read")}
          title={t(readAloud.reading ? "voice.reading.stop" : "voice.reading.read")}
          onClick={readAloud.toggle}
          className={`${buttonClass} ${readAloud.reading ? "text-accent-text" : ""}`}
        >
          {readAloud.reading ? <Square size={17} strokeWidth={1.9} aria-hidden /> : <Volume2 size={19} strokeWidth={1.8} aria-hidden />}
        </button>
      )}
      {zen && (
        <button type="button" aria-label={t("shell.zen.label")} title={t("shell.zen.label")} onClick={zen} className={buttonClass}>
          <Maximize2 size={19} strokeWidth={1.8} aria-hidden />
        </button>
      )}
      {runStale && (
        <button
          type="button"
          aria-label={t("commands.note.run-python-stale")}
          title={t("commands.note.run-python-stale")}
          disabled={runStale.going}
          onClick={runStale.run}
          className={`${buttonClass} text-accent-text`}
        >
          <RefreshCw size={19} strokeWidth={1.8} aria-hidden />
        </button>
      )}
      {runAll && (
        <button
          type="button"
          aria-label={t("commands.note.run-python")}
          title={t(runAll.going ? "shell.noteBar.runningAll" : "commands.note.run-python")}
          disabled={runAll.going}
          onClick={runAll.run}
          className={buttonClass}
        >
          {runAll.going ? <LoaderCircle size={19} strokeWidth={1.8} aria-hidden className="animate-spin" /> : <FastForward size={19} strokeWidth={1.8} aria-hidden />}
        </button>
      )}
      {variables && (
        <button
          type="button"
          aria-label={t("python.variables.label")}
          title={t("python.variables.label")}
          aria-pressed={variables.open}
          onClick={variables.toggle}
          className={`${buttonClass} ${variables.open ? "text-accent-text" : ""}`}
        >
          <Variable size={19} strokeWidth={1.8} aria-hidden />
        </button>
      )}
      {bee}
      {handoff && !bee && (
        <button
          type="button"
          aria-label={handoffLabel}
          title={needsConnection ? NEEDS_CONNECTION : handoffLabel}
          disabled={needsConnection}
          onClick={handoff.open}
          className={`${buttonClass} ${handoff.state === "none" ? "" : "text-accent-text"}`}
        >
          <BotMessageSquare size={19} strokeWidth={1.8} aria-hidden />
        </button>
      )}
      {onRename && (
        <button type="button" aria-label={t("shell.noteBar.rename")} title={renameDimmed ? reason : t("shell.noteBar.rename")} disabled={renameDimmed} onClick={onRename} className={buttonClass}>
          <FolderInput size={19} strokeWidth={1.8} aria-hidden />
        </button>
      )}
      {onDelete && (
        <button type="button" aria-label={t("commands.file.trash")} title={deleteDimmed ? reason : t("commands.file.trash")} disabled={deleteDimmed} onClick={onDelete} className={buttonClass}>
          <Trash2 size={19} strokeWidth={1.8} aria-hidden />
        </button>
      )}
      {split && (
        <button
          type="button"
          aria-label={t("shell.noteBar.split")}
          title={t("shell.noteBar.split")}
          aria-pressed={split.on}
          onClick={split.toggle}
          className={`${buttonClass} ${split.on ? "text-accent-text" : ""}`}
        >
          <Columns2 size={19} strokeWidth={1.8} aria-hidden />
        </button>
      )}
      {onSwap && (
        <button type="button" aria-label={t("shell.noteBar.swap")} title={t("shell.noteBar.swap")} data-keeps-pane-focus onClick={onSwap} className={buttonClass}>
          <ArrowLeftRight size={19} strokeWidth={1.8} aria-hidden />
        </button>
      )}
      {onClose && (
        <button type="button" aria-label={t("shell.noteBar.closePane")} title={t("shell.noteBar.closePane")} onClick={onClose} className={buttonClass}>
          <X size={19} strokeWidth={1.8} aria-hidden />
        </button>
      )}
    </div>
  );
}
