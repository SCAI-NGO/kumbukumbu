// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueries } from "@tanstack/react-query";
import { FileDown, Printer } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { findFolder, readNote, useLinks, useTree, type TreeFolder } from "../api/notes";
import { pathFromRoute } from "../api/paths";
import { useErrorTextFor } from "../discreet/errorText";
import { useGoneWithVaults } from "../discreet/state";
import MarkdownView from "../note/MarkdownView";
import { maskedBody } from "../note/comments";
import { exportWord } from "../print/exportWord";
import { printNote, SHOWN } from "../print/printing";
import { orderTree, useTreeOrder } from "../shell/treeOrder";
import { useCloseWindow } from "../windows/context";
import WindowFrame from "../windows/WindowFrame";
import { compileNoteOf, escapeTitle, MOST_NOTES, notesBelow, opensWithTitle, resolveCompile, treeEntries, type Entry } from "./manuscript";

const noop = () => {};
const none: never[] = [];

/** In print, a top-level chapter or part starts a new page; a part's chapters follow its heading. */
const pageBreak = (entry: Entry) => (entry.depth === 0 ? "print:break-before-page" : "");

/**
 * `/manuscript/:vault/*`, a window over the notes: the folder's notes as one document, rendered as Read mode renders
 * them, in a `compile:` list's order or the tree's (ADR 0131), with Print or save as PDF… in its bar.
 */
export default function ManuscriptPage() {
  const { t } = useTranslation();
  const { vault = "", "*": rest = "" } = useParams();
  const path = pathFromRoute(vault, rest).replace(/\/$/, "");
  const tree = useTree(vault);
  const [order] = useTreeOrder(vault);
  const folder = useMemo(() => {
    const found = tree.data && findFolder(tree.data.root, path);
    return found && orderTree(found, order);
  }, [tree.data, path, order]);
  const notes = useMemo(() => (folder ? notesBelow(folder) : []), [folder]);
  const tooMany = notes.length > MOST_NOTES;
  const reads = useQueries({
    queries: (tooMany ? [] : notes).map((n) => ({ queryKey: ["note", n.path], queryFn: () => readNote(n.path), refetchOnWindowFocus: false, refetchOnReconnect: false })),
  });
  const errorFor = useErrorTextFor(path);
  const loaded = reads.every((r) => r.data !== undefined);
  const failed = reads.find((r) => r.isError && r.data === undefined);
  const contents = new Map(notes.flatMap((n, i) => (reads[i]?.data ? [[n.path, reads[i].data.content] as const] : [])));
  const versions = new Map(notes.map((n, i) => [n.path, reads[i]?.data?.version ?? undefined]));
  // Worked out each render, which come seldom here: the notes' texts arrive as one array new every time.
  const compiled = folder && loaded ? compile(folder, contents) : null;

  const article = useRef<HTMLElement>(null);
  const gone = useGoneWithVaults(path);
  const close = useCloseWindow();
  useEffect(() => {
    if (gone) close();
  }, [gone, close]);
  if (gone) return <></>;

  const title = compiled?.title ?? path.slice(path.lastIndexOf("/") + 1);
  const print = compiled && compiled.entries.length > 0 && (
    <>
    <button
      type="button"
      onClick={() => void exportWord(title, article.current ?? undefined)}
      className="flex h-10 items-center gap-2 rounded-[10px] px-3 text-sm font-semibold text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
    >
      <FileDown size={18} aria-hidden />
      <span className="max-lg:sr-only">{t("manuscript.word")}</span>
    </button>
    <button
      type="button"
      onClick={() => void printNote(title, article.current ?? undefined)}
      className="flex h-10 items-center gap-2 rounded-[10px] px-3 text-sm font-semibold text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
    >
      <Printer size={18} aria-hidden />
      <span className="max-lg:sr-only">{t("manuscript.print")}</span>
    </button>
    </>
  );

  return (
    <WindowFrame kind="navigated" robust={false} title={t("manuscript.title")} heading={title} actions={print || undefined}>
      <div className="px-3 py-3 lg:px-6">
        <div className="mx-auto flex max-w-3xl flex-col gap-4">
          {tree.isError && <p className="text-text">{errorFor(tree.error)}</p>}
          {tree.data && !folder && <p className="text-text">{t("manuscript.noFolder")}</p>}
          {tooMany && <p className="text-text">{t("manuscript.tooMany", { count: notes.length, most: MOST_NOTES })}</p>}
          {failed && <p className="text-text">{errorFor(failed.error)}</p>}
          {folder && !tooMany && !failed && !compiled && <p className="text-sm text-muted">{t("manuscript.loading")}</p>}
          {compiled && (
            <>
              <p className="text-sm text-muted">{compiled.listed ? t("manuscript.orderListed") : t("manuscript.orderTree")}</p>
              {compiled.left > 0 && <p className="text-text">{t("manuscript.listTooLong", { most: MOST_NOTES })}</p>}
              {compiled.missing.length > 0 && (
                <p role="status" className="rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-sm text-text">
                  {t("manuscript.missing", { names: compiled.missing.join(", ") })}
                </p>
              )}
              {compiled.entries.length === 0 ? (
                <p className="text-text-body">{t("manuscript.empty")}</p>
              ) : (
                <article ref={article} {...{ [SHOWN]: "" }} aria-label={title} className="flex flex-col gap-6">
                  <MarkdownView source={`# ${escapeTitle(title)}`} mask={null} links={none} tasksDisabled onToggleTask={noop} tagsStill />
                  {compiled.entries.map((entry, i) =>
                    entry.kind === "part" ? (
                      <section key={`${entry.path}/`} className={pageBreak(entry)}>
                        <MarkdownView source={`# ${escapeTitle(entry.title)}`} mask={null} links={none} tasksDisabled onToggleTask={noop} tagsStill shiftHeadings={entry.depth + 1} />
                      </section>
                    ) : (
                      // A note may be listed twice: its place makes the key.
                      <Chapter key={`${i}:${entry.path}`} entry={entry} content={contents.get(entry.path) ?? ""} version={versions.get(entry.path)} />
                    ),
                  )}
                </article>
              )}
            </>
          )}
        </div>
      </div>
    </WindowFrame>
  );
}

/** The manuscript's title and entries: by the folder's compile note if it has one, else in the tree's order. */
function compile(folder: TreeFolder, contents: ReadonlyMap<string, string>) {
  const note = compileNoteOf(folder, contents);
  if (!note) return { title: folder.name, entries: treeEntries(folder), missing: [] as string[], left: 0, listed: false };
  const { chapters, missing, left } = resolveCompile(note.list, folder);
  return { title: note.title ?? folder.name, entries: chapters as Entry[], missing, left, listed: true };
}

/** One note of the manuscript: its name as its heading unless it opens with a title of its own, its headings shifted. */
function Chapter({ entry, content, version }: { entry: Entry; content: string; version: string | undefined }) {
  const { body, mask } = useMemo(() => maskedBody(content), [content]);
  const titled = useMemo(() => opensWithTitle(body), [body]);
  const links = useLinks(entry.path, version);
  const by = entry.depth + 1;
  return (
    <section className={pageBreak(entry)} data-chapter={entry.path}>
      {!titled && <MarkdownView source={`# ${escapeTitle(entry.title)}`} mask={null} links={none} tasksDisabled onToggleTask={noop} tagsStill shiftHeadings={by} />}
      <MarkdownView source={body} mask={mask} links={links.data} tasksDisabled onToggleTask={noop} path={entry.path} tagsStill shiftHeadings={by} />
    </section>
  );
}
