// SPDX-License-Identifier: AGPL-3.0-or-later
import { ChevronDown, ChevronRight } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import {
  countsText,
  mergeActivity,
  revertChangeText,
  RevertRefused,
  revertSkipText,
  useActivity,
  useRevertChangeset,
  useRevertPreview,
  writerText,
  type ActivityFile,
  type ActivityRow,
} from "../api/activity";
import { errorText } from "../api/error-text";
import { fileInfoQuery, refusalOf, useVaults } from "../api/notes";
import { fileKindOf, folderOf, inVault, shownPath, viewUrl, type FileKind, type LightboxState } from "../api/paths";
import { fileKindIcon } from "../components/fileKindIcon";
import { FormError, secondaryButtonClass } from "../components/form";
import { Sheet, timeText } from "../components/Sheet";
import { ago } from "../note/AgentBanner";
import { useEditor } from "../state/editor";
import CompareVersions from "./CompareVersions";

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** "old.md → plan.md", or with the folders when it moved to another one. */
const renameText = (from: string, to: string) =>
  folderOf(from) === folderOf(to) ? `${nameOf(from)} → ${nameOf(to)}` : `${inVault(from)} → ${inVault(to)}`;

/** What the file is: the server's `fileKind`, else (an older server) its extension's. */
const kindOf = (f: ActivityFile): FileKind => (f.fileKind === "image" || f.fileKind === "pdf" || f.fileKind === "text" || f.fileKind === "file" || f.fileKind === "note" || f.fileKind === "folder" ? f.fileKind : fileKindOf(f.path));

/** A folder as its marker's folder, within the vault: "Drafts/". */
const folderText = (path: string) => inVault(shownPath(path));
/** A folder's change, `shell.activity.folder.<kind>`; a file's is `shell.activity.file.<kind>`. */
const folderKinds = ["added", "deleted", "renamed"] as const;
const fileKinds = ["added", "changed", "deleted", "renamed", "restored"] as const;

const spanText = (row: ActivityRow) => (row.from === row.to || timeText(row.from) === timeText(row.to) ? timeText(row.to) : `${timeText(row.from)} – ${timeText(row.to)}`);

/**
 * The vault's changesets, newest first: who, when and how many notes of each kind; a row opens into its notes, and a
 * note into a side-by-side comparison inside the same sheet; an image or PDF opens in the lightbox, at the version the
 * change left. A row with an id can be reverted, after a preview (teamwork design §2); `revert` opens that preview at
 * once, for the changeset with that id, and `onRevertClosed` is told when it closes. Says plainly that older changes
 * may be incomplete.
 */
export default function ActivitySheet({
  vault,
  onClose,
  onOpenTrash,
  revert = null,
  onRevertClosed,
}: {
  vault: string;
  onClose(): void;
  onOpenTrash(): void;
  revert?: string | null;
  onRevertClosed?(): void;
}) {
  const { t } = useTranslation();
  const activity = useActivity(vault);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [chosen, setChosen] = useState<ActivityFile | null>(null);
  const [reverting, setReverting] = useState<string | null>(revert);
  const [reverted, setReverted] = useState<string | null>(null);
  const items = mergeActivity(activity.data?.pages ?? []);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // Disabled, with the reason, while the vault is read-only for her; while the list is unknown the server decides.
  const vaults = useVaults();
  const refusal = vaults.data ? refusalOf(vaults.data.find((v) => v.name === vault), `/${vault}`) : null;

  const choose = async (f: ActivityFile) => {
    // An attachment's state is looked at full screen; one deleted in the change has none left to show. A version of a
    // file in the trash is served too (the session's own trash).
    if (kindOf(f) === "note" || f.kind === "deleted" || f.version === null) return setChosen(f);
    // The change left the file as it is now: today's lightbox, with its actions, rather than a read-only one.
    let now: string | undefined;
    if (!f.trashed) now = await queryClient.fetchQuery({ ...fileInfoQuery(f.path), staleTime: 0 }).then((i) => i.version, () => undefined);
    onClose();
    useEditor.getState().setOverlay("none");
    navigate(viewUrl(f.path, now === f.version ? {} : { version: f.version }), { state: { paths: [f.path] } satisfies LightboxState });
  };

  if (reverting) {
    const back = () => {
      setReverting(null);
      onRevertClosed?.();
    };
    return (
      <Sheet title={t("shell.activity.revert.title")} onClose={onClose} onBack={back} backLabel={t("shell.activity.all")}>
        <RevertStep
          vault={vault}
          id={reverting}
          refusal={refusal}
          onBack={back}
          onDone={(message) => {
            setReverted(message);
            back();
          }}
        />
      </Sheet>
    );
  }

  // One dialog for both steps, so the focus stays in it on the way to a note and back.
  if (chosen) {
    return (
      <Sheet title={nameOf(chosen.path)} onClose={onClose} onBack={() => setChosen(null)} backLabel={t("shell.activity.all")}>
        <p className="truncate font-mono text-[0.75rem] text-dim">{chosen.path}</p>
        {chosen.kind === "deleted" ? (
          <>
            <p className="text-sm text-text-body">{t("shell.activity.deleted")}</p>
            <button type="button" onClick={onOpenTrash} className={`${secondaryButtonClass} self-start`}>
              {t("shell.activity.openTrash")}
            </button>
          </>
        ) : (
          <CompareVersions path={chosen.path} kind={kindOf(chosen)} version={chosen.version} before={chosen.before} trashed={chosen.trashed} beforeLost={chosen.beforeLost} />
        )}
      </Sheet>
    );
  }

  const key = (row: ActivityRow, i: number) => `${i}-${row.id ?? ""}-${row.to}`;
  const toggle = (k: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (!next.delete(k)) next.add(k);
      return next;
    });

  return (
    <Sheet title={t("shell.activity.title")} onClose={onClose}>
      {reverted && (
        <p role="status" className="text-sm text-text-body">
          {reverted}
        </p>
      )}
      {activity.isPending && <p className="text-sm text-muted">{t("shell.activity.loading")}</p>}
      {activity.isError && <FormError>{errorText(activity.error)}</FormError>}
      {activity.data && items.length === 0 && <p className="text-sm text-muted">{t("shell.activity.none")}</p>}
      {items.length > 0 && (
        <ul aria-label={t("shell.activity.changes")} className="flex flex-col gap-1.5">
          {items.map((item, i) => {
            if (item.type === "event") {
              return (
                <li key={`${i}-event-${item.at}`} data-event-kind={item.event.kind} className="rounded-[12px] border border-line bg-surface-2 px-3.5 py-2">
                  <span className="flex w-full items-baseline gap-2">
                    <span className="min-w-0 flex-1 text-text">{item.event.text}</span>
                    <span className="flex-none text-[0.75rem] text-dim">{ago(item.event.at)}</span>
                  </span>
                  <span className="text-sm text-muted">{timeText(item.event.at)}</span>
                </li>
              );
            }
            const { row } = item;
            const k = key(row, i);
            const expanded = open.has(k);
            const Chevron = expanded ? ChevronDown : ChevronRight;
            return (
              <li key={k} className="rounded-[12px] border border-line bg-surface-2">
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => toggle(k)}
                  className="flex min-h-12 w-full items-start gap-2 px-3.5 py-2 text-left focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex w-full items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate font-medium text-text">
                        {writerText(row)}
                        {row.restore && ` · ${t("shell.activity.restore")}`}
                      </span>
                      <span className="flex-none text-[0.75rem] text-dim">{ago(row.to)}</span>
                    </span>
                    <span className="text-sm text-muted">{spanText(row)}</span>
                    <span className="text-sm text-text-body">{countsText(row.files)}</span>
                  </span>
                  <Chevron size={18} aria-hidden className="mt-1 flex-none text-dim" />
                </button>
                {expanded && (
                  <>
                    <ul aria-label={t("shell.dock.files")} className="flex flex-col border-t border-line py-1">
                      {row.files.map((f, j) => {
                        const Icon = fileKindIcon[kindOf(f)];
                        if (kindOf(f) === "folder") {
                          const moved = f.kind === "renamed" && f.from ? `${folderText(f.from)} → ${folderText(f.to ?? f.path)}` : folderText(f.path);
                          return (
                            <li key={`${j}-${f.path}`} data-file-kind="folder" className="flex min-h-11 items-center gap-2 px-3.5 py-1.5">
                              <Icon size={16} strokeWidth={1.8} aria-hidden className="flex-none text-dim" />
                              <span className="min-w-0 flex-1 truncate text-text">{moved}</span>
                              <span className="flex-none font-mono text-[0.6875rem] text-dim">{(folderKinds as readonly string[]).includes(f.kind) ? t(`shell.activity.folder.${f.kind as (typeof folderKinds)[number]}`) : f.kind}</span>
                            </li>
                          );
                        }
                        return (
                          <li key={`${j}-${f.path}`} data-file-kind={kindOf(f)}>
                            <button
                              type="button"
                              onClick={() => void choose(f)}
                              className="flex min-h-11 w-full items-center gap-2 px-3.5 py-1.5 text-left focus-visible:outline-2 focus-visible:outline-accent"
                            >
                              <Icon size={16} strokeWidth={1.8} aria-hidden className="flex-none text-dim" />
                              <span className="min-w-0 flex-1 truncate text-text">{f.kind === "renamed" && f.from ? renameText(f.from, f.to ?? f.path) : inVault(f.path)}</span>
                              <span className="flex-none font-mono text-[0.6875rem] text-dim">
                                {(fileKinds as readonly string[]).includes(f.kind) ? t(`shell.activity.file.${f.kind as (typeof fileKinds)[number]}`) : f.kind}
                                {f.trashed && f.kind !== "deleted" ? ` · ${t("shell.activity.inTrash")}` : ""}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                    {row.id && (
                      <div className="flex flex-col gap-1 px-3.5 pt-1.5 pb-2.5">
                        <button
                          type="button"
                          disabled={refusal !== null}
                          aria-describedby={refusal ? `revert-why-${i}` : undefined}
                          onClick={() => setReverting(row.id!)}
                          className={`${secondaryButtonClass} self-start`}
                        >
                          {t("shell.activity.revert.open")}
                        </button>
                        {refusal && (
                          <span id={`revert-why-${i}`} className="text-sm text-muted">
                            {refusal}
                          </span>
                        )}
                      </div>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {activity.hasNextPage && (
        <button type="button" disabled={activity.isFetchingNextPage} onClick={() => void activity.fetchNextPage()} className={`${secondaryButtonClass} self-center`}>
          {t("shell.activity.more")}
        </button>
      )}
      <p className="text-sm text-muted">{t("shell.activity.incomplete")}</p>
    </Sheet>
  );
}

/**
 * The revert of one changeset: what goes back and how, what is left as it is and why (and who changed it), then all of
 * it in one step. A refused revert (something changed since the preview) says what and shows the preview again.
 */
function RevertStep({ vault, id, refusal, onBack, onDone }: { vault: string; id: string; refusal: string | null; onBack(): void; onDone(message: string): void }) {
  const { t } = useTranslation();
  const preview = useRevertPreview(vault, id, refusal === null);
  const revert = useRevertChangeset(vault, id);
  const [problem, setProblem] = useState<string | null>(null);
  const data = preview.data;
  const changes = data?.changes ?? [];
  const skipped = data?.skipped ?? [];
  const pathText = (path: string) => inVault(shownPath(path));

  const run = () => {
    if (!data?.plan) return;
    setProblem(null);
    revert.mutate(data.plan, {
      onSuccess: (r) => onDone(t("shell.activity.revert.done", { count: Number(r.reverted) })),
      onError: (err) =>
        setProblem(
          err instanceof RevertRefused
            ? err.changed.length > 0
              ? t("shell.activity.revert.changedSince", { files: err.changed.map(pathText).join(", ") })
              : t("shell.activity.revert.expired")
            : errorText(err),
        ),
    });
  };

  return (
    <>
      {refusal && <p className="text-sm text-text-body">{refusal}</p>}
      {!refusal && preview.isPending && <p className="text-sm text-muted">{t("shell.activity.revert.working")}</p>}
      {preview.isError && <FormError>{errorText(preview.error)}</FormError>}
      {problem && <FormError>{problem}</FormError>}
      {data && changes.length === 0 && <p className="text-text-body">{t("shell.activity.revert.nothing")}</p>}
      {data && changes.length > 0 && (
        <div role="note" className="flex flex-col gap-2 rounded-[12px] border border-accent bg-surface-2 p-3 text-text-body">
          <p>{t("shell.activity.revert.lead")}</p>
          <ul aria-label={t("shell.activity.revert.changes")} className="flex max-h-60 flex-col gap-1 overflow-y-auto">
            {changes.map((c) => (
              <li key={`${c.kind}-${c.path}`} className="text-sm">
                <span className="font-mono text-[0.75rem] text-text">{pathText(c.path)}</span> {revertChangeText(c)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {skipped.length > 0 && (
        <section className="flex flex-col gap-1">
          <h3 className="text-sm font-medium text-text">{t("shell.activity.revert.stays")}</h3>
          <ul aria-label={t("shell.activity.revert.stays")} className="flex max-h-60 flex-col gap-1 overflow-y-auto">
            {skipped.map((s) => (
              <li key={`${s.reason}-${s.path}`} className="text-sm text-text-body">
                <span className="font-mono text-[0.75rem] text-text">{pathText(s.path)}</span> {revertSkipText(s)}
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="flex gap-2.5">
        <button type="button" onClick={onBack} className={`${secondaryButtonClass} flex-1`}>
          {t("common.cancel")}
        </button>
        {data?.plan && (
          <button
            type="button"
            disabled={revert.isPending || preview.isFetching}
            onClick={run}
            className="min-h-11 flex-1 rounded-[10px] bg-accent px-4 font-medium text-on-accent disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {t("shell.activity.revert.apply", { count: changes.length })}
          </button>
        )}
      </div>
    </>
  );
}
