// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, useState } from "react";
import Thumbnail from "../attachments/Thumbnail";
import { HttpError } from "../api/client";
import { errorText } from "../api/error-text";
import { useHistory, useNoteVersion } from "../api/notes";
import { useNoteNow } from "../api/activity";
import { fileKindOf, isAttachment, titleOf, vaultOf, type FileKind } from "../api/paths";
import { noPreviewText } from "../components/fileKindIcon";
import { FormError } from "../components/form";
import { lineDiff, type DiffLine } from "../note/lineDiff";

export type CompareMode = "before" | "now";

type Props = {
  path: string;
  /** The state the change left; null for a note deleted in it. */
  version: string | null;
  /** The state before the change; null when there was none or it is no longer kept (`beforeLost`). */
  before: string | null;
  /** The note is in the trash now: there is no "now" to compare with. */
  trashed: boolean;
  beforeLost: boolean;
  /** Which comparison shows first (search in earlier versions starts against now). */
  initial?: CompareMode;
  /** What the version is called above its column: "After this change" in the activity, "This version" from search. */
  versionLabel?: string;
  /** What the server says it is, where the caller has it; else the path tells. */
  kind?: FileKind;
  /** Only the first comparison, without the switch: a published copy against now has no "version before". */
  fixed?: boolean;
};

const tabClass = (on: boolean) =>
  `min-h-11 flex-1 rounded-[10px] px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-accent ${on ? "bg-accent text-on-accent" : "text-text-body"}`;

function ModeSwitch({ mode, onMode }: { mode: CompareMode; onMode(mode: CompareMode): void }) {
  return (
    <div role="group" aria-label="Compare" className="flex gap-1 rounded-[12px] border border-line p-1">
      <button type="button" aria-pressed={mode === "before"} onClick={() => onMode("before")} className={tabClass(mode === "before")}>
        Against the version before
      </button>
      <button type="button" aria-pressed={mode === "now"} onClick={() => onMode("now")} className={tabClass(mode === "now")}>
        Against now
      </button>
    </div>
  );
}

/**
 * Two versions of a note side by side (stacked on a phone), switchable between "against the version before" and
 * "against now". Removed lines are marked on the left, added ones on the right, in the agent highlights' colours.
 * Two versions of an image or PDF are shown as they are (a PDF's first page), without a computed difference.
 */
export default function CompareVersions(props: Props) {
  return (props.kind ? props.kind !== "note" : isAttachment(props.path)) ? <CompareFileVersions {...props} /> : <CompareNoteVersions {...props} />;
}

function CompareNoteVersions({ path, version, before, trashed, beforeLost, initial = "before", versionLabel = "After this change", fixed = false }: Props) {
  const [mode, setMode] = useState<CompareMode>(initial);
  const againstNow = mode === "now";
  const left = useNoteVersion(path, againstNow ? version : before);
  const right = useNoteVersion(path, againstNow ? null : version);
  const now = useNoteNow(path, againstNow && !trashed);
  const rightText = againstNow ? now.data?.content : right.data?.content;
  const gone = againstNow && (trashed || (now.error instanceof HttpError && now.error.status === 404));

  // Every column either shows lines or says why not: never "Loading" for a version nobody will fetch.
  const notKept = "This version is no longer kept";
  // A published copy's version that the history no longer holds answers 404; elsewhere the version was just listed.
  const unread = (q: { error: unknown }) => (fixed && q.error instanceof HttpError && q.error.status === 404 ? notKept : q.error ? "This version couldn't be read" : null);
  const leftMissing = againstNow
    ? version === null
      ? notKept
      : unread(left)
    : before === null
      ? beforeLost
        ? "Earlier versions are no longer kept"
        : "Added in this change"
      : unread(left);
  const rightMissing = againstNow ? (gone ? "This note is in the trash now" : unread(now)) : version === null ? notKept : unread(right);
  const diff = useMemo(() => {
    if (rightText === undefined || gone) return null;
    // Added: every line is new. Otherwise there is nothing to compare with, so the text shows as it is.
    if (leftMissing) return leftMissing === "Added in this change" ? lineDiff("", rightText) : lineDiff(rightText, rightText);
    return left.data ? lineDiff(left.data.content, rightText) : null;
  }, [left.data, rightText, leftMissing, gone]);
  // Without a left side, the right one shows its text as it is; without a right side, the left one does.
  const leftOnly = useMemo(() => (rightMissing && left.data ? lineDiff(left.data.content, left.data.content) : null), [rightMissing, left.data]);
  const unchanged = !againstNow && before !== null && before === version;
  const error = [left.error, againstNow ? (gone ? null : now.error) : right.error].find((e) => e && !(e instanceof HttpError && e.status === 404));
  const labels = againstNow ? [versionLabel, "Now"] : ["Before", versionLabel];

  return (
    <>
      {!fixed && <ModeSwitch mode={mode} onMode={setMode} />}
      {error && <FormError>{errorText(error)}</FormError>}
      {unchanged && <p className="text-sm text-text-body">The text didn't change in this change.</p>}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Column label={labels[0]} message={leftMissing} lines={leftOnly ?? diff?.filter((l) => l.kind !== "added")} />
        <Column label={labels[1]} message={rightMissing} lines={diff?.filter((l) => l.kind !== "removed")} />
      </div>
    </>
  );
}

const lineClass = {
  same: "text-muted",
  removed: "bg-surface-2 text-text before:content-['−_'] before:text-dim",
  added: "bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] text-text before:content-['+_'] before:text-accent-text",
};

function Column({ label, message, lines }: { label: string; message: string | null; lines: DiffLine[] | undefined }) {
  return (
    <section className="flex min-w-0 flex-col gap-1">
      <h3 className="font-mono text-[0.6875rem] tracking-[0.08em] text-dim uppercase">{label}</h3>
      {message ? (
        <p className="rounded-[10px] border border-dashed border-line px-3 py-2 text-sm text-muted">{message}</p>
      ) : lines ? (
        <ol aria-label={label} className="overflow-auto rounded-[10px] border border-line bg-bg py-2 font-mono text-[0.8125rem] leading-[1.6]">
          {lines.map((line, i) => (
            <li key={i} data-kind={line.kind} className={`min-h-[1.6em] px-3 whitespace-pre-wrap ${lineClass[line.kind]}`}>
              <span>{line.text}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted">Loading …</p>
      )}
    </section>
  );
}

function CompareFileVersions({ path, version, before, trashed, beforeLost, initial = "before", versionLabel = "After this change", kind }: Props) {
  const [mode, setMode] = useState<CompareMode>(initial);
  const notKept = "This version is no longer kept";
  const sides: FileSide[] =
    mode === "now"
      ? [
          { label: versionLabel, version, message: version === null ? notKept : null },
          { label: "Now", version: null, message: trashed ? "This file is in the trash now" : null },
        ]
      : [
          { label: "Before", version: before, message: before === null ? (beforeLost ? "Earlier versions are no longer kept" : "Added in this change") : null },
          { label: versionLabel, version, message: version === null ? notKept : null },
        ];
  // The versions' sizes, from the file's history: until it is in, nothing is fetched, as a side may be a large file.
  const pictured = (kind ?? fileKindOf(path)) !== "file";
  const history = useHistory(path, pictured);
  const sized = sides.map((side) => {
    const entry = history.data?.find((e) => (side.version === null ? e.current : e.version === side.version));
    return entry ? { ...side, size: Number(entry.size) } : side;
  });
  return (
    <>
      <ModeSwitch mode={mode} onMode={setMode} />
      {mode === "before" && before !== null && before === version && <p className="text-sm text-text-body">The file didn't change in this change.</p>}
      {pictured && history.isPending ? <p className="text-sm text-muted">Loading …</p> : <CompareFiles path={path} sides={sized} kind={kind} />}
    </>
  );
}

/**
 * One side of a comparison of files: its version (null: the file as it is now), or why there is none to show; and its
 * size, where known, so that one larger than 15 MB isn't fetched for its picture.
 */
export type FileSide = { label: string; version: string | null; message?: string | null; size?: number };

/**
 * Versions of an image or PDF side by side (stacked on a phone), each whole in its box; a PDF shows its first page. A
 * file of kind `file` has no picture to compare, so one line says so, as the lightbox does.
 */
export function CompareFiles({ path, sides, kind = fileKindOf(path) }: { path: string; sides: FileSide[]; kind?: FileKind }) {
  if (kind === "file") return <p className="rounded-[10px] border border-dashed border-line px-3 py-2 text-sm text-muted">{noPreviewText}</p>;
  return (
    <div className={`grid grid-cols-1 gap-2 ${sides.length > 1 ? "sm:grid-cols-2" : ""}`}>
      {sides.map((side) => (
        <section key={side.label} className="flex min-w-0 flex-col gap-1">
          <h3 className="font-mono text-[0.6875rem] tracking-[0.08em] text-dim uppercase">{side.label}</h3>
          {side.message ? (
            <p className="rounded-[10px] border border-dashed border-line px-3 py-2 text-sm text-muted">{side.message}</p>
          ) : (
            <div className="relative aspect-[4/3] overflow-hidden rounded-[10px] border border-line bg-bg">
              <Thumbnail
                vault={vaultOf(path)}
                path={path}
                kind={kind}
                at={side.version === null ? {} : { version: side.version }}
                size={side.size}
                fit="contain"
                alt={`${titleOf(path)}, ${side.label}`}
              />
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
