// SPDX-License-Identifier: AGPL-3.0-or-later
// Adapted from chatsundere (apps/user-client/src/components/chat/markdown/MarkdownContent.tsx)
import { BookOpen, Check, ChevronRight, Copy, CornerDownRight, Download, ExternalLink, FileText, Info, Lightbulb, MessageCircle, OctagonAlert, Pencil, Quote, TriangleAlert, type LucideIcon } from "lucide-react";
import { createContext, memo, useContext, useEffect, useId, useMemo, useRef, useState, type ComponentPropsWithoutRef, type MouseEvent, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import ReactMarkdown, { defaultUrlTransform, type Components, type ExtraProps } from "react-markdown";
import { Link, type LinkProps } from "react-router-dom";
import { useHoverPreview } from "./HoverPreview";
import remarkGfm from "remark-gfm";
import { useAttachmentBlob, useAttachmentUrl, useCitationNotes, useLinks, useNote } from "../api/notes";
import SvgDrawing from "../reader/SvgDrawing";
import { fileKindOf, fileUrl, inVault, isAttachment, namesKnownFormat, titleOf, vaultOf, viewUrl, type LightboxState, type NoteAt } from "../api/paths";
import { BlockFailed, RenderBoundary } from "../components/AppError";
import { fileKindIcon } from "../components/fileKindIcon";
import { download } from "../data/exportUrl";
import { useErrorTextFor } from "../discreet/errorText";
import SourceMark from "../external/SourceMark";
import { i18n } from "../i18n/i18n";
import ChartEmbed, { CsvChartEmbed } from "./blocks/ChartEmbed";
import { isCsvPath } from "../attachments/csvPreview";
import { remarkChartComments, remarkChartEmbeds } from "./blocks/chartBlock";
import { rehypeTableFoot, remarkTableFormats } from "./blocks/remarkTableFormats";
import TableSourceLine from "./blocks/TableSourceLine";
import { remarkHideBlockIds } from "../reader/blockIds";
import { drawing } from "../reader/diagramSize";
import MermaidDiagram from "../reader/MermaidDiagram";
import TagChip from "../tags/TagChip";
import { remarkTags } from "../tags/tags";
import NotePythonBlock from "../python/NotePythonBlock";
import KeptOutput from "../python/KeptOutput";
import OutputOnlyCode from "../python/OutputOnlyCode";
import { remarkPythonOutput } from "../python/remarkPythonOutput";
import { remarkShiftHeadings } from "../manuscript/manuscript";
import { usePrinting } from "../print/printing";
import { useDarkScheme } from "../theme/dark";
import { useNoteHref } from "../shell/openInPane";
import { useInWindow } from "../windows/context";
import { useDeviceState } from "../queries/deviceState";
import { useRunner } from "../queries/fakeRunner";
import { NoteBaseBlock, readQuery, useNoteQuery } from "../queries/noteQuery";
import QueryEmbed from "../queries/QueryEmbed";
import AmbiguousLinkDialog from "./AmbiguousLinkDialog";
import { blockSource, findBlock } from "./blocks";
import { remarkCallouts, type CalloutKind } from "./callouts";
import { remarkFind } from "./findInNote";
import { maskComments, remarkMaskedComments } from "./comments";
import { remarkHighlights } from "./highlights";
import { isZoteroUrl, remarkCitations, zoteroUrl } from "./citations";
import type { MenuItem } from "../components/Menu";
import { PointMenu, type MenuPoint } from "../components/PointMenu";
import { showToast } from "../components/Toast";
import { useOffline } from "../offline/mode";
import { useOpenNote } from "../shell/openInPane";
import { section } from "./outline";
import { HeadingActions, headingRoom, quietActions, useCopyResult, useReadActions } from "./ReadActions";
import { languageOfFence, type CodeLanguage } from "./fenceLanguage";
import { embedSize, type EmbedSize } from "./embedSize";
import { remarkFoldSections, useFolds } from "./sectionFolds";

/** The press that folds or opens a section of the note shown. */
type Folds = { toggle(key: string): void };
import { OtherToolBlock, otherToolOf, remarkTemplater } from "./otherTools";
import ViewTable from "./ViewTable";
import { prepareMath, remarkRestoreDollars } from "./prepareMath";
import { splitFrontmatter } from "./properties";
import { embedHeading, isExternalUrl, remarkWikiLinks, subpathBlock, subpathHeading, type LinkView } from "./wikiLinks";

/** The blocks an agent changed: their 1-based source lines (or all of them), and the key that wrote them. */
export interface Highlight {
  lines: Set<number> | "all";
  writer: string;
}

interface MdBlock {
  type: string;
  lang?: string | null;
  meta?: string | null;
  children?: MdBlock[];
  position?: { start: { line: number }; end: { line: number } };
  data?: { hProperties?: Record<string, unknown> };
}

/** Marks each block (each item, in a list) with a changed source line; index.css tints them and names the writer. */
function remarkChanged({ highlight }: { highlight: Highlight | null }) {
  return (tree: MdBlock) => {
    if (!highlight) return;
    const touched = (node: MdBlock) => {
      if (highlight.lines === "all") return true;
      const { start, end } = node.position ?? { start: { line: 0 }, end: { line: -1 } };
      for (let line = start.line; line <= end.line; line++) if (highlight.lines.has(line)) return true;
      return false;
    };
    for (const block of tree.children ?? []) {
      for (const node of block.type === "list" ? (block.children ?? []) : [block]) {
        if (touched(node)) node.data = { ...node.data, hProperties: { ...node.data?.hProperties, dataChanged: true, dataWriter: highlight.writer } };
      }
    }
  };
}

/** Numbers the note's top-level ```base blocks as the engine counts them (`RunRequest.block`). */
function remarkBaseOrder() {
  return (tree: MdBlock) => {
    let n = 0;
    for (const node of tree.children ?? []) if (node.type === "code" && node.lang === "base") node.data = { ...node.data, hProperties: { ...node.data?.hProperties, dataBase: n++ } };
  };
}

/**
 * Numbers the note's python blocks in reading order, 1 the first: Keep output names a block's figures by it, and its
 * kept output (remarkPythonOutput, right after it) gets the same number. ` ```python output ` marks the block as one
 * whose readers want the output (ADR 0106).
 */
function remarkPythonOrder() {
  return (tree: MdBlock) => {
    let n = 0;
    const walk = (node: MdBlock) => {
      if (node.type === "code" && (node.lang === "python" || node.lang === "py")) {
        const outputOnly = (node.meta ?? "").split(/\s+/).includes("output");
        node.data = { ...node.data, hProperties: { ...node.data?.hProperties, dataPython: ++n, ...(outputOnly ? { dataOutputOnly: true } : {}) } };
      }
      if (node.type === "pythonOutput") node.data = { ...node.data, hProperties: { ...node.data?.hProperties, dataBlock: n } };
      for (const child of node.children ?? []) walk(child);
    };
    walk(tree);
  };
}

/** Numbers the note's Mermaid blocks in reading order: the first few draw by themselves. */
function remarkDiagramOrder() {
  return (tree: MdBlock) => {
    let n = 0;
    const walk = (node: MdBlock) => {
      if (node.type === "code" && node.lang === "mermaid") node.data = { ...node.data, hProperties: { ...node.data?.hProperties, dataDiagram: n++ } };
      for (const child of node.children ?? []) walk(child);
    };
    walk(tree);
  };
}

type HastNode = NonNullable<ExtraProps["node"]>;
type HastChild = HastNode["children"][number];

/** The text of a node without its nested lists: a task's accessible name, a code block's source. */
function textOf(node: HastChild): string {
  if (node.type === "text") return node.value;
  if (node.type !== "element" || node.tagName === "ul" || node.tagName === "ol") return "";
  return node.children.map(textOf).join("");
}

function isTaskItem(node: HastNode | undefined) {
  const className = node?.properties.className;
  return Array.isArray(className) && className.includes("task-list-item");
}

/** The item's checkbox as remark-gfm made it: directly in the item (tight list) or in its first paragraph. */
function taskChecked(node: HastNode): boolean {
  const input = (n: HastChild): HastChild | undefined =>
    n.type !== "element" ? undefined : n.tagName === "input" ? n : n.tagName === "p" ? n.children.map(input).find(Boolean) : undefined;
  const found = node.children.map(input).find(Boolean);
  return found?.type === "element" && !!found.properties.checked;
}

interface Props {
  source: string;
  /**
   * The character `source`'s comments are masked with (maskComments, on the whole note before its frontmatter was
   * split off), null if it has none; left out, `source` is read as a whole note and masked here.
   */
  mask?: string | null;
  /** The API's links of this note; until they are in, wiki links show as plain text. */
  links: LinkView[] | undefined;
  /** While a tick is being saved, the next waits: it would be written on top of a version the app doesn't know. */
  tasksDisabled: boolean;
  onToggleTask(line: number): void;
  /** A comment's Resolve or Reopen, with its first line (teamwork design §1.2); without it (a note that can't be written
   * from here) a comment shows neither. Waits while a tick does (`tasksDisabled`). */
  onResolveComment?(line: number): void;
  /** A tap on a link to a note that doesn't exist yet, with its target as written; without it (the console, which never
   * writes) such a link is only marked missing. */
  onCreateMissing?(target: string): void;
  /** Agent highlights while "Show" is on, else null. */
  highlight?: Highlight | null;
  /** Find in the note: matches are marked, `current` (0-based) as the current one. */
  find?: { query: string; current: number } | null;
  /** The note shown. With it, notes embedded on a line of their own (`![[plan]]`) show their text; without it
   * (inside an embedded note: one level deep) every embed stays a link. */
  path?: string;
  /** Inside an embedded note: its blocks carry no `data-line`, which names lines of the note shown. */
  nested?: boolean;
  /** Inside a checkpoint: where a note or attachment it holds is opened. Its links stay in it, an embed stays a
   * link, and a note it lacks cannot be created. Without it, the note is today's. */
  checkpointLink?: (path: string) => string;
  /** Shown right before the rule at a line of the note (1-based), if it gives something: never in an embedded note. */
  ruleNotice?: (line: number) => ReactNode;
  /** Mermaid blocks stay their code, in the note and in the notes it embeds (the console's peek). */
  diagramsAsCode?: boolean;
  /** Tags only name themselves, as in a checkpoint, in the note and the notes it embeds: no search to open (the console's
   * peek, whose window lies over the shell that would search). */
  tagsStill?: boolean;
  /** Every heading this many levels lower (at most to 6): a chapter under a manuscript's title (ADR 0131). */
  shiftHeadings?: number;
}

// The components below must keep their identity across renders: a new one would remount every block of that
// kind (a tapped checkbox, a focused link). So what changes with the note reaches them through this context.
const NoteContext = createContext<Omit<Props, "source" | "mask" | "highlight" | "find"> & { attachments: string[]; folds?: Folds | null }>({
  links: undefined,
  attachments: [],
  tasksDisabled: true,
  onToggleTask: () => {},
});

function TaskItem({ node, children, ...rest }: { node: HastNode; children: ReactNode } & ComponentPropsWithoutRef<"li">) {
  const { tasksDisabled, onToggleTask } = useContext(NoteContext);
  const checked = taskChecked(node);
  const line = node.position!.start.line;
  return (
    <li {...useLines(node)} className="k-task my-0.5 flex list-none items-start gap-1" {...rest}>
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        aria-label={node.children.map(textOf).join("").trim()}
        disabled={tasksDisabled}
        onClick={() => onToggleTask(line)}
        className="-my-2.5 -ml-2.5 flex size-11 flex-none items-center justify-center rounded-[8px] focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
      >
        <span className={`flex size-5 items-center justify-center rounded-[5px] border-[1.5px] ${checked ? "border-accent bg-accent text-on-accent" : "border-dim"}`}>
          {checked && <Check size={14} strokeWidth={3} aria-hidden />}
        </span>
      </button>
      <div className={`min-w-0 flex-1 [&>p]:my-0 ${checked ? "text-muted line-through decoration-dim" : ""}`}>{children}</div>
    </li>
  );
}

/**
 * An embedded note (`![[plan]]`, `![[plan#Goals]]`, `![[plan#^id]]`): its text (or the heading's section, or the
 * block) in a frame, with the way to open it. Its own embeds stay links (one level deep, so no cycle), and its tasks
 * don't tick from here.
 */
function EmbeddedNote({ path, heading, block }: { path: string; heading: string | null; block: string | null }) {
  const { t } = useTranslation();
  const note = useNote(path);
  const errorFor = useErrorTextFor(path);
  const links = useLinks(path, note.data?.version);
  const { onCreateMissing, diagramsAsCode, tagsStill } = useContext(NoteContext);
  const inWindow = useInWindow();
  const noteHref = useNoteHref();
  const body = useMemo(() => {
    if (!note.data) return null;
    const masked = maskComments(note.data.content);
    const { body } = splitFrontmatter(masked.source);
    // The block is found in the note as stored, whose lines the body keeps.
    const found = block === null ? null : findBlock(note.data.content, block);
    const shown = block !== null ? found && blockSource(body, found) : heading === null ? body : section(body, heading);
    return shown === null ? null : { source: shown, mask: masked.mask };
  }, [note.data, heading, block]);
  const subpath = block !== null ? `^${block}` : heading;
  const title = subpath ? `${titleOf(path)} › ${subpath}` : titleOf(path);
  // A query embedded shows its results, not its text (5.3); its `#View` pins one view (E5).
  const runner = useRunner();
  const noteQuery = useNoteQuery();
  const shape = useMemo(() => (note.data && runner && noteQuery ? readQuery(path, note.data.content) : null), [note.data, runner, noteQuery, path]);
  if (shape?.isQuery && noteQuery && block === null) {
    return <QueryEmbed path={path} view={heading} params={shape.params} own={noteQuery.own} onJump={noteQuery.onJump} onAdd={noteQuery.onAdd} content={note.data!.content} />;
  }

  return (
    <section aria-label={t("note.view.embedded", { title })} className="k-embed my-3 rounded-[10px] border border-line border-l-[3px] border-l-accent/60 bg-surface px-3.5 pt-1 pb-2">
      <Link
        to={noteHref(path)}
        replace={inWindow}
        data-note-path={path}
        className="-mx-1 flex min-h-11 items-center gap-1.5 rounded-[6px] px-1 font-mono text-[0.75em] text-accent-text focus-visible:outline-2 focus-visible:outline-accent"
      >
        <CornerDownRight size={14} aria-hidden className="flex-none" />
        <span className="truncate">{title}</span>
        <span className="sr-only">{t("note.view.openNote")}</span>
      </Link>
      {note.isPending && <p data-print-pending="" className="text-sm text-muted">{t("note.view.loading")}</p>}
      {note.isError && <p className="text-sm text-muted">{errorFor(note.error)}</p>}
      {note.data && body === null && (
        <p className="text-sm text-muted">{block !== null ? t("note.view.noBlock", { block }) : t("note.view.noHeading", { heading: heading ?? "" })}</p>
      )}
      {body !== null && (
        <MarkdownView source={body.source} mask={body.mask} links={links.data} tasksDisabled onToggleTask={() => {}} onCreateMissing={onCreateMissing} nested diagramsAsCode={diagramsAsCode} tagsStill={tagsStill} />
      )}
    </section>
  );
}

/** The line of embeds where the view stops embedding notes (L10-17): it says so above them, where notes are embedded. */
function EmbedsCapped({ lines, count, ...props }: { lines: ReturnType<typeof useLines>; count: number } & ComponentPropsWithoutRef<"div">) {
  const { t } = useTranslation();
  const { nested, checkpointLink, path } = useContext(NoteContext);
  return (
    <>
      {!nested && !checkpointLink && path && <p className="my-3 text-sm text-muted">{t("note.view.embedsCapped", { n: count })}</p>}
      <div {...lines} {...props} />
    </>
  );
}

const missingClass = "text-muted underline decoration-dim decoration-dashed underline-offset-[3px]";

/**
 * A link or embed to an attachment of the vault (`![[shot.png]]`, `[[report.pdf]]`): a chip with its kind's icon
 * and its name, never the bytes, which open in the lightbox with the note's other attachments to page through. In a
 * checkpoint, they open as the checkpoint held them (`checkpointLink`).
 */
function AttachmentChip({ path, embed = false, size = null }: { path: string; embed?: boolean; size?: EmbedSize | null }) {
  const { t } = useTranslation();
  const { attachments, checkpointLink, path: note } = useContext(NoteContext);
  const inWindow = useInWindow();
  const kind = fileKindOf(path);
  const Icon = fileKindIcon[kind];
  const name = titleOf(path);
  const content = (
    <>
      <Icon size={14} strokeWidth={2} aria-hidden className="flex-none" />
      <span className="min-w-0 truncate">{name}</span>
    </>
  );
  const chip = "inline-flex max-w-full items-center gap-1 rounded-[6px] border border-line bg-surface-2 px-1.5 align-bottom font-mono text-[0.85em]";
  const open = (
    <Link
      to={checkpointLink ? checkpointLink(path) : viewUrl(path)}
      replace={inWindow}
      state={{ paths: attachments, ...(note && !checkpointLink ? { note } : {}) } satisfies LightboxState}
      aria-label={t(kind === "pdf" ? "note.view.openPdf" : kind === "image" ? "note.view.openImage" : "note.view.openFile", { name })}
      className={`${chip} text-accent-text focus-visible:outline-2 focus-visible:outline-accent`}
    >
      {content}
    </Link>
  );
  // An embedded image of the note shown can unfold below its chip; inside an embedded note or a checkpoint it stays a chip.
  if (embed && kind === "image" && note && !checkpointLink) return <ImageEmbed note={note} path={path} chip={open} size={size} />;
  // A file has nothing to show, only to download: today's, straight from the chip; a checkpoint's from the lightbox.
  if (kind !== "file" || checkpointLink) return open;
  return (
    <span className="inline-flex max-w-full items-center gap-0.5 align-bottom">
      {open}
      <button
        type="button"
        aria-label={t("note.view.download", { name })}
        onClick={() => download(`${fileUrl(vaultOf(path), inVault(path))}?download=1`)}
        className="inline-flex size-6 flex-none items-center justify-center rounded-[6px] text-accent-text focus-visible:outline-2 focus-visible:outline-accent"
      >
        <Download size={14} strokeWidth={2} aria-hidden />
      </button>
    </span>
  );
}

/**
 * An embedded image's chip with an arrow that shows the picture below it, at most as wide as the text and 70 % of the
 * screen high; a tap on it opens the lightbox, as the chip does. Folded is the default, as pictures in a note's text
 * swamp it on a phone (attachments foundation design); this device remembers the choice per note and image, and
 * nothing is fetched until it is unfolded.
 */
function ImageEmbed({ note, path, chip, size }: { note: string; path: string; chip: ReactNode; size: EmbedSize | null }) {
  const { attachments } = useContext(NoteContext);
  const inWindow = useInWindow();
  // A size given asks for the picture to be seen (ADR 0115): unfolded until this device folds it.
  const [unfolded, setUnfolded] = useDeviceState(`image:${note}#${path}`, size !== null);
  // A print shows the picture, folded or not: paper has no arrow to unfold it.
  const shown = usePrinting((s) => unfolded || s.printing);
  const name = titleOf(path);
  return (
    <>
      <span className="inline-flex max-w-full items-center gap-0.5 align-bottom">
        {chip}
        <button
          type="button"
          aria-expanded={shown}
          aria-label={`${shown ? "Hide" : "Show"} the image ${name}${shown ? "" : " here"}`}
          onClick={() => setUnfolded(!unfolded)}
          className="inline-flex size-6 flex-none items-center justify-center rounded-[6px] text-accent-text focus-visible:outline-2 focus-visible:outline-accent"
        >
          <ChevronRight size={14} strokeWidth={2} aria-hidden className={`transition-transform ${shown ? "rotate-90" : ""}`} />
        </button>
      </span>
      {shown && (
        <Link to={viewUrl(path)} replace={inWindow} state={{ paths: attachments, note } satisfies LightboxState} className="my-2 block w-fit max-w-full focus-visible:outline-2 focus-visible:outline-accent">
          {size ? (
            <span data-size="" style={{ width: `${size.width}px`, height: size.height === null ? undefined : `${size.height}px` }} className="block max-w-full">
              <InlineImage path={path} name={name} sized />
            </span>
          ) : (
            <InlineImage path={path} name={name} />
          )}
        </Link>
      )}
    </>
  );
}

const inlineImageClass = "block h-auto max-h-[70vh] max-w-full rounded-[6px] border border-line";
// Inside its size's box (ADR 0115): as wide as the box, in proportion, never taller than the box where it has a height.
const sizedImageClass = "block size-full max-h-[70vh] rounded-[6px] border border-line object-contain object-left-top";

/** An SVG is drawn in the page (ADR 0095), any other image shown as one; `sized`, it fills the box its embed's size made. */
function InlineImage({ path, name, sized = false }: { path: string; name: string; sized?: boolean }) {
  return /\.svg$/i.test(path) ? <InlineSvg path={path} name={name} sized={sized} /> : <InlinePicture path={path} name={name} sized={sized} />;
}

function InlineSvg({ path, name, sized }: { path: string; name: string; sized: boolean }) {
  const blob = useAttachmentBlob(vaultOf(path), inVault(path));
  const [broken, setBroken] = useState(false);
  const { t } = useTranslation();
  if (blob === undefined) return <span className="text-sm text-muted">{t("note.inlineImage.loading")}</span>;
  if (blob === null || broken) return <span className="text-sm text-muted">{t("note.inlineImage.broken")}</span>;
  return <SvgDrawing blob={blob} name={name} className={sized ? sizedImageClass : inlineImageClass} onBroken={() => setBroken(true)} />;
}

function InlinePicture({ path, name, sized }: { path: string; name: string; sized: boolean }) {
  const url = useAttachmentUrl(vaultOf(path), inVault(path));
  const [broken, setBroken] = useState(false);
  const { t } = useTranslation();
  if (url === undefined) return <span data-print-pending="" className="text-sm text-muted">{t("note.inlineImage.loading")}</span>;
  if (url === null || broken) return <span className="text-sm text-muted">{t("note.inlineImage.broken")}</span>;
  return <img src={url} alt={name} decoding="async" onError={() => setBroken(true)} className={sized ? sizedImageClass : inlineImageClass} />;
}

/** Where a link to another note opens it: at the block or the heading its subpath names, else as usual. */
function noteAt(raw: string): NoteAt | undefined {
  const block = subpathBlock(raw);
  if (block) return { block };
  const heading = subpathHeading(raw);
  return heading ? { heading } : undefined;
}

/**
 * A link to another note, with its preview on hover or a long press (W4); one to an external note (`external`, its
 * source type) carries the source's mark after its text.
 */
function NoteLink({ path, preview, external, children, ...props }: LinkProps & { path: string; preview: boolean; external?: string | null }) {
  const { linkProps, card } = useHoverPreview(path);
  return (
    <>
      <Link
        {...props}
        {...(preview ? linkProps : {})}
        className={`text-accent-text underline decoration-accent/45 underline-offset-[3px]${external ? " link-external-note" : ""}`}
      >
        {children}
        {external && (
          <span className="ml-1 inline-flex align-[-0.15em]">
            <SourceMark type={external} size={12} />
          </span>
        )}
      </Link>
      {preview && card}
    </>
  );
}

function WikiLink({ index, embed, chart, children }: { index: number; embed: unknown; chart?: unknown; children: ReactNode }) {
  const { t } = useTranslation();
  const { links, onCreateMissing, path, checkpointLink } = useContext(NoteContext);
  const link = links?.[index];
  const [choosing, setChoosing] = useState(false);
  // From a window (the console's peek), the note takes the window's place in the history.
  const inWindow = useInWindow();
  // Into the pane the link is in (workspace spec §3), which Ctrl+Alt+click turns to the right one (`data-note-path`).
  const noteHref = useNoteHref();
  // A chart of a table (ADR 0091), of this note's too: it draws a table, never another embed, so there is no cycle.
  if (!checkpointLink && embed === "block" && typeof chart === "string" && link?.kind === "note" && path && link.path) {
    return (
      <RenderBoundary fallback={<BlockFailed />} retry={link.raw}>
        <ChartEmbed path={link.path} block={subpathBlock(link.raw)} settings={chart} own={link.path === path} />
      </RenderBoundary>
    );
  }
  // A chart of a CSV file (ADR 0112), drawn from the file.
  if (!checkpointLink && embed === "block" && typeof chart === "string" && link?.kind === "attachment" && link.path && isCsvPath(link.path) && path) {
    return (
      <RenderBoundary fallback={<BlockFailed />} retry={link.raw}>
        <CsvChartEmbed path={link.path} settings={chart} note={path} />
      </RenderBoundary>
    );
  }
  // Only a note, never this one, and only from the note shown (not from inside an embedded one).
  if (!checkpointLink && embed === "block" && link?.kind === "note" && path && link.path && link.path !== path) {
    return (
      <RenderBoundary fallback={<BlockFailed />} retry={link.raw}>
        <EmbeddedNote path={link.path} heading={embedHeading(link.raw)} block={subpathBlock(link.raw)} />
      </RenderBoundary>
    );
  }
  switch (link?.kind) {
    case "attachment":
      // Without a path: a file of a kind the vault doesn't keep (a .docx), named, not opened.
      return link.path ? <AttachmentChip path={link.path} embed={embed !== undefined} size={embed !== undefined ? embedSize(link.raw) : null} /> : <span className="text-text-body">{children}</span>;
    case undefined:
      return <span>{children}</span>;
    case "note": {
      return (
        <NoteLink
          to={checkpointLink ? checkpointLink(link.path!) : noteHref(link.path!)}
          path={link.path!}
          external={link.external}
          // A checkpoint's link leads to the note as it was; the preview would show it as it is today.
          preview={!checkpointLink}
          replace={inWindow}
          state={noteAt(link.raw)}
          {...(checkpointLink ? {} : { "data-note-path": link.path!, "data-note-at": JSON.stringify(noteAt(link.raw) ?? null) })}
        >
          {children}
        </NoteLink>
      );
    }
    case "not_found":
      // A checkpoint is read-only, and the note may well exist today: only say it isn't in this one.
      if (checkpointLink) {
        return (
          <span className="text-muted">
            {children}
            <span className="ml-1 rounded-[4px] bg-surface-2 px-1 font-mono text-[0.6875em] text-muted">{t("note.view.notInCheckpoint")}</span>
          </span>
        );
      }
      // A missing image or PDF looks the same, but is no note to create: it comes by upload. Nor is one where
      // nothing may be written (the console).
      if (namesKnownFormat(link.target) || !onCreateMissing) {
        return (
          <span className={missingClass}>
            {children}
            <span className="sr-only"> {t("note.view.missing")}</span>
          </span>
        );
      }
      return (
        <button
          type="button"
          aria-label={t("note.view.create", { target: link.target })}
          data-print="keep"
          onClick={() => onCreateMissing(link.target)}
          className={`text-left ${missingClass} focus-visible:outline-2 focus-visible:outline-accent`}
        >
          {children}
        </button>
      );
    case "ambiguous":
      return (
        <>
          <button
            type="button"
            aria-haspopup="dialog"
            data-print="keep"
            onClick={() => setChoosing(true)}
            className="text-left text-text-body underline decoration-dim decoration-dotted underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent"
          >
            {children}
            <span className="ml-1 rounded-[4px] bg-surface-2 px-1 font-mono text-[0.6875em] text-muted no-underline">{t("note.view.candidates", { count: link.candidates.length })}</span>
          </button>
          {choosing && (
            <AmbiguousLinkDialog
              target={link.target}
              candidates={link.candidates}
              hrefOf={(p) => (checkpointLink ? checkpointLink(p) : isAttachment(p) ? viewUrl(p) : noteHref(p))}
              stateOf={(p) => (isAttachment(p) ? undefined : noteAt(link.raw))}
              onClose={() => setChoosing(false)}
            />
          )}
        </>
      );
    default: {
      // A block of the note shown (`[[#^id]]`) is jumped to; a heading of this note (`self`) is named, not opened.
      const block = link?.kind === "self" ? subpathBlock(link.raw) : null;
      if (block && path && !checkpointLink) {
        return (
          <Link to={noteHref(path)} replace={inWindow} state={{ block } satisfies NoteAt} className="text-accent-text underline decoration-accent/45 underline-offset-[3px]">
            {children}
          </Link>
        );
      }
      return <span className="text-text-body">{children}</span>;
    }
  }
}

/** Templater's `<% … %>` (W13): named, never run. */
function TemplaterChip({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <code title={t("note.otherTools.templater")} data-templater="" className="rounded-[4px] border border-dashed border-line bg-surface-2 px-[0.3125rem] py-px font-mono text-[0.85em] text-muted">
      {children}
    </code>
  );
}

/** An inline `#tag` (`remarkTags`); in a checkpoint it only names the tag. */
function InlineTag({ tag }: { tag: string }) {
  const { checkpointLink, tagsStill } = useContext(NoteContext);
  return <TagChip tag={tag} still={!!checkpointLink || !!tagsStill} />;
}

/** react-markdown's own check, which drops schemes it doesn't know, and `zotero://select/` kept by name (ADR 0133, L10-11). */
const keepZotero = (url: string) => (isZoteroUrl(url) ? url : defaultUrlTransform(url));

/**
 * A key of a Pandoc citation (ADR 0133) as a chip: its menu lists the notes of the vault that stand for the work (asked
 * for when it opens), then Open in Zotero and Copy citation key.
 */
function CitationChip({ citeKey }: { citeKey: string }) {
  const { t } = useTranslation();
  const { path } = useContext(NoteContext);
  const [at, setAt] = useState<MenuPoint | null>(null);
  const offline = useOffline();
  const notes = useCitationNotes(path ? vaultOf(path) : null, citeKey, at !== null && !offline);
  const openNote = useOpenNote();
  const label = t("note.view.citation.chip", { key: citeKey });
  const found: MenuItem[] = (notes.data ?? []).map((p) => ({ label: titleOf(p), icon: FileText, group: "notes", onSelect: () => openNote(p) }));
  const items: MenuItem[] = [
    ...(found.length ? found : notes.data || offline || !path ? [{ label: t("note.view.citation.noNote"), icon: FileText, group: "notes", disabled: true, needsConnection: true, onSelect: () => {} }] : []),
    { label: t("note.view.citation.openInZotero"), icon: ExternalLink, group: "zotero", onSelect: () => window.location.assign(zoteroUrl(citeKey)) },
    {
      label: t("note.view.citation.copyKey"),
      icon: Copy,
      group: "zotero",
      onSelect: () => void navigator.clipboard.writeText(`@${citeKey}`).then(() => showToast(t("note.view.citation.copied", { key: citeKey }))),
    },
  ];
  return (
    <>
      <button
        type="button"
        // The key is the note's words: print and Word keep it, as `[@key]` with the note's brackets around it.
        data-print="keep"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setAt(at ? null : { left: box.left, top: box.top, bottom: box.bottom });
        }}
        className="inline-flex max-w-full items-center gap-1 rounded-full bg-surface-2 px-2 align-baseline font-mono text-[0.85em] text-accent-text focus-visible:outline-2 focus-visible:outline-accent"
      >
        <BookOpen size={12} aria-hidden className="shrink-0" />
        {`@${citeKey}`}
      </button>
      {at && <PointMenu label={label} items={items} at={at} onClose={() => setAt(null)} />}
    </>
  );
}

/**
 * Each view's footnote ids start with its own prefix (an embedded note's `fn-1` is not the note's), and a jump looks
 * for its target inside the view's own root.
 */
const FootnoteContext = createContext<{ prefix: string; root: RefObject<HTMLDivElement | null> }>({ prefix: "user-content-", root: { current: null } });

// The heading of the footnotes always gets this id from remark-rehype, whatever the prefix.
const footnoteLabel = "footnote-label";

/**
 * A link. A footnote's reference and its way back scroll to their target within the note's scroller and leave the
 * address alone: the browser would scroll the window, and the router would see a new location. Other fragment
 * links (`[x](#goals)`) stay as they were.
 */
function Anchor({ href, footnote, children, ...props }: ComponentPropsWithoutRef<"a"> & { footnote: boolean }) {
  const { prefix, root } = useContext(FootnoteContext);
  const jump = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    // remark-rehype writes a footnote's href and its target's id from the same encoded label.
    const id = href!.slice(1);
    const target = [...(root.current?.querySelectorAll<HTMLElement>("[id]") ?? [])].find((e) => e.id === id);
    if (!target) return;
    target.scrollIntoView({ block: "center" });
    // The focus goes along, so a keyboard or screen reader carries on from there; a definition's item takes it as the h1 does.
    if (!target.matches("a[href], button, [tabindex]")) {
      target.tabIndex = -1;
      target.classList.add("focus:outline-none");
    }
    target.focus({ preventScroll: true });
  };
  const describedBy = props["aria-describedby"] === footnoteLabel ? prefix + footnoteLabel : props["aria-describedby"];
  // A link urlTransform refused (an unknown scheme, zotero: but select) leads nowhere: its text, not a link that does nothing.
  if (!href) return <span>{children}</span>;
  return (
    <a
      href={href}
      {...props}
      aria-describedby={describedBy}
      // Zotero opens itself; a new tab would stay blank.
      {...(isExternalUrl(href) && !isZoteroUrl(href) ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      {...(href?.startsWith("#") ? { onClick: jump } : {})}
      className={footnote ? "px-0.5 text-accent-text no-underline" : "text-accent-text underline decoration-accent/45 underline-offset-[3px]"}
    >
      {children}
    </a>
  );
}

/** The footnotes' heading, with the view's own id; other headings have no id. */
function useHeadingId(id: string | undefined) {
  const { prefix } = useContext(FootnoteContext);
  return id === footnoteLabel ? prefix + footnoteLabel : id;
}

/** A block's source line for jumps and scroll targets; none inside an embedded note, whose lines are its own. */
function useLine(node: HastNode | undefined) {
  const { nested } = useContext(NoteContext);
  return nested ? undefined : node?.position?.start.line;
}

/** A block's first and last source lines as its `data-line` and `data-line-end`, which a click is mapped back by (`clickToSource`). */
function useLines(node: HastNode | undefined) {
  const line = useLine(node);
  return line === undefined ? {} : { "data-line": line, "data-line-end": node!.position!.end.line };
}

/**
 * A heading; in the note shown, with its copy buttons at the right of its row (read view actions spec). Its name stays its
 * text: the buttons' labels are no part of it.
 */
function Heading({ as: Tag, node, className, children, ...props }: { as: "h1" | "h2" | "h3" | "h4" | "h5" | "h6"; node: HastNode | undefined } & ComponentPropsWithoutRef<"h2">) {
  const lines = useLines(node);
  const line = useLine(node);
  const actions = useReadActions();
  const id = useId();
  if (!actions || line === undefined || !node) {
    return (
      <Tag {...lines} className={className} {...props}>
        {children}
      </Tag>
    );
  }
  const name = node.children.map(textOf).join("").trim();
  const fold = typeof node.properties.dataFold === "string" ? node.properties.dataFold : null;
  return (
    <Tag {...lines} className={`${className} ${headingRoom}`} aria-labelledby={id} {...props}>
      {fold !== null && <FoldCaret fold={fold} folded={node.properties.dataFolded !== undefined} name={name} />}
      <span id={id}>{children}</span>
      <HeadingActions line={line} name={name} />
    </Tag>
  );
}

/** A heading's caret in the margin at its left (W7): folds its section, quiet until hovered unless folded. */
function FoldCaret({ fold, folded, name }: { fold: string; folded: boolean; name: string }) {
  const { t } = useTranslation();
  const { folds } = useContext(NoteContext);
  if (!folds) return null;
  return (
    // On a phone the heading's buttons are a row above its text (headingRoom): the caret stays beside the text's first line.
    <span
      className={`absolute top-1/2 -left-[1.3125rem] flex -translate-y-1/2 font-sans normal-case tracking-normal max-sm:top-[calc(2rem+0.5lh)] print:hidden ${folded ? "" : quietActions}`}
    >
      <button
        type="button"
        aria-label={t(folded ? "note.fold.unfold" : "note.fold.fold", { name })}
        title={t(folded ? "note.fold.unfold" : "note.fold.fold", { name })}
        aria-expanded={!folded}
        onClick={() => folds.toggle(fold)}
        className="flex size-5 items-center justify-center rounded-[5px] text-dim hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
      >
        <ChevronRight size={15} strokeWidth={2} aria-hidden className={`transition-transform ${folded ? "" : "rotate-90"}`} />
      </button>
    </span>
  );
}

/** A folded section (`remarkFoldSections`): hidden but in the page; on paper, shown, as paper has no caret. */
function FoldedSection(props: ComponentPropsWithoutRef<"div">) {
  const printing = usePrinting((s) => s.printing);
  return <div {...props} hidden={!printing} />;
}

const calloutIcons: Record<CalloutKind, LucideIcon> = { note: Pencil, tip: Lightbulb, info: Info, warning: TriangleAlert, danger: OctagonAlert, quote: Quote };

// Tokens only: the kinds differ by icon and title first; warnings and dangers also take the accent.
const calloutBox: Record<CalloutKind, string> = {
  note: "border-l-dim bg-surface",
  tip: "border-l-dim bg-surface",
  info: "border-l-dim bg-surface",
  warning: "border-l-accent bg-surface",
  danger: "border-l-accent bg-accent/10",
  quote: "border-l-muted bg-surface italic",
};
const calloutClass = (kind: CalloutKind) => `k-callout my-3 rounded-[10px] border border-l-[3px] border-line px-3.5 py-2.5 text-text-body [&>p]:my-1.5 ${calloutBox[kind]}`;
const kindOf = (node: HastNode | undefined, key: "dataCallout" | "dataCalloutTitle") => (node?.properties[key] as CalloutKind | undefined) ?? "note";

function CalloutTitle({ node, foldable, children }: { node: HastNode | undefined; foldable: boolean; children: ReactNode }) {
  const kind = kindOf(node, "dataCalloutTitle");
  const comment = node?.properties.dataComment as "open" | "resolved" | undefined;
  const Icon = comment ? MessageCircle : calloutIcons[kind];
  const accent = kind === "warning" || kind === "danger";
  return (
    <>
      <Icon size={17} strokeWidth={2} aria-hidden className={`flex-none ${accent ? "text-accent-text" : "text-muted"}`} />
      <span className="min-w-0 flex-1 font-semibold not-italic text-text">{children}</span>
      {comment && <ResolveComment line={Number(node!.properties.dataCommentLine)} resolved={comment === "resolved"} />}
      {foldable && <ChevronRight size={16} aria-hidden className="k-fold flex-none text-dim transition-transform" />}
    </>
  );
}

/** A comment's Resolve (or Reopen), at the right of its title, where the note may be written: it rewrites the one line,
 * as a task's tick does. In a fold's title, the tap doesn't also unfold it. */
function ResolveComment({ line, resolved }: { line: number; resolved: boolean }) {
  const { t } = useTranslation();
  const { onResolveComment, tasksDisabled, nested } = useContext(NoteContext);
  if (!onResolveComment || nested || !Number.isFinite(line)) return null;
  return (
    <button
      type="button"
      disabled={tasksDisabled}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onResolveComment(line);
      }}
      className="-my-1 min-h-9 flex-none rounded-[8px] border border-line px-2.5 text-[0.8125rem] font-medium not-italic text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
    >
      {t(resolved ? "note.comment.reopen" : "note.comment.resolve")}
    </button>
  );
}

/** A fenced block's `code` in the language named; `remarkChanged`'s marks sit on it, as `pre` is a bare wrapper. */
function fencedCode(pre: HastNode | undefined, language: string) {
  const elements = pre?.children.filter((c) => c.type === "element") ?? [];
  const [code] = elements;
  if (elements.length !== 1 || code.type !== "element" || code.tagName !== "code") return null;
  return [code.properties.className].flat().includes(`language-${language}`) ? code : null;
}
const mermaidCode = (pre: HastNode | undefined) => fencedCode(pre, "mermaid");

/** The language a `language-…` class names, as remark writes a fence's info string. */
const languageClass = (className: string | string[] | undefined) =>
  [className].flat().find((c) => typeof c === "string" && c.startsWith("language-"))?.slice("language-".length) ?? null;

/** The language of a fenced block's `pre`, if its fence names one. */
function fencedLanguage(pre: HastNode | undefined) {
  const [code] = pre?.children.filter((c) => c.type === "element") ?? [];
  return code?.type === "element" && code.tagName === "code" ? languageClass(code.properties.className as string[] | undefined) : null;
}

type Highlighter = typeof import("../attachments/textHighlight");
let highlighter: Highlighter | null = null;
let highlighterLoading: Promise<Highlighter> | null = null;

/** A fenced block's code in its language's colours, once the highlighter is loaded; its plain text until then (or if it fails). */
function Highlighted({ code, language }: { code: string; language: CodeLanguage }) {
  const [loaded, setLoaded] = useState(highlighter);
  useEffect(() => {
    if (loaded) return;
    let live = true;
    highlighterLoading ??= import("../attachments/textHighlight").then((m) => (highlighter = m));
    highlighterLoading.then(
      (m) => live && setLoaded(m),
      () => (highlighterLoading = null),
    );
    return () => {
      live = false;
    };
  }, [loaded]);
  const pieces = useMemo(() => loaded?.highlightText(code, language) ?? null, [loaded, code, language]);
  if (!pieces) return code;
  return pieces.map((p, i) => (p.classes ? <span key={i} className={p.classes}>{p.text}</span> : p.text));
}

/** A code block's Copy, at its top right, quiet as a heading's buttons; not on paper. */
function CopyCode({ code }: { code: string }) {
  const { t } = useTranslation();
  const copied = useCopyResult();
  const Icon = copied.icon(Copy);
  return (
    <span className={`absolute top-1.5 right-1.5 print:hidden ${quietActions}`}>
      <button
        type="button"
        aria-label={t("note.code.copy")}
        title={t("note.code.copy")}
        onClick={() => copied.copy(code)}
        className={`flex size-8 items-center justify-center rounded-[8px] bg-surface hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-accent ${copied.done ? "text-accent-text" : "text-muted"}`}
      >
        <Icon size={16} strokeWidth={1.9} aria-hidden />
      </button>
      {copied.said}
    </span>
  );
}

const AUTO_DIAGRAMS = 10;

/** The diagrams of a note, its embedded notes' included, that draw by themselves. */
const DiagramSlots = createContext<Set<string> | null>(null);

function Mermaid({ source, order }: { source: string; order: number }) {
  const slots = useContext(DiagramSlots)!;
  const key = useContext(FootnoteContext).prefix + order;
  const small = useMemo(() => drawing(source) === "itself", [source]);
  // Claimed while rendering, in reading order; a key claims once, so rendering again changes nothing.
  const auto = small && (slots.has(key) || (slots.size < AUTO_DIAGRAMS && !!slots.add(key)));
  useEffect(() => {
    if (!auto) return;
    slots.add(key);
    return () => void slots.delete(key);
  }, [auto, key, slots]);
  return <MermaidDiagram source={source} dark={useDarkScheme()} auto={auto} printing={usePrinting((s) => s.printing)} />;
}

const components: Components = {
  // Obsidian callouts (callouts.ts): a box, foldable ones as <details>.
  aside: ({ node, children, ...props }) =>
    node?.properties.dataCallout ? (
      <aside {...useLines(node)} {...props} className={calloutClass(kindOf(node, "dataCallout"))}>
        {children}
      </aside>
    ) : (
      <aside {...props}>{children}</aside>
    ),
  details: ({ node, children, ...props }) => (
    <details {...useLines(node)} {...props} className={`${calloutClass(kindOf(node, "dataCallout"))} [&[open]_.k-fold]:rotate-90`}>
      {children}
    </details>
  ),
  summary: ({ node, children, ...props }) => (
    <summary {...props} className="-my-1.5 flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-[6px] focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
      <CalloutTitle node={node} foldable>
        {children}
      </CalloutTitle>
    </summary>
  ),
  h1: ({ node, ...props }) => <Heading as="h1" node={node} tabIndex={-1} className="mt-6 mb-3 text-[1.75em] leading-tight font-bold text-text first:mt-0 focus:outline-none" {...props} />,
  h2: ({ node, ...props }) => (
    <Heading as="h2" node={node} className="mt-7 mb-2.5 font-mono text-[0.75em] leading-[1.4] font-semibold tracking-[0.08em] text-accent-text uppercase first:mt-0" {...props} id={useHeadingId(props.id)} />
  ),
  h3: ({ node, ...props }) => <Heading as="h3" node={node} className="mt-5 mb-2 text-[1.0625em] font-bold text-text" {...props} />,
  h4: ({ node, ...props }) => <Heading as="h4" node={node} className="mt-4 mb-1.5 text-[1em] font-bold text-text" {...props} />,
  h5: ({ node, ...props }) => <Heading as="h5" node={node} className="mt-4 mb-1.5 text-[0.9375em] font-bold text-text-body" {...props} />,
  h6: ({ node, ...props }) => <Heading as="h6" node={node} className="mt-4 mb-1.5 text-[0.875em] font-semibold text-muted" {...props} />,
  // Find's matches take the accent, `==highlights==` (highlights.ts) a highlighter's yellow. dataFind is a number
  // from 0, so test for presence.
  mark: ({ node, ...props }) =>
    node?.properties.dataFind !== undefined ? (
      <mark className={`rounded-[3px] ${node.properties.dataCurrent ? "bg-accent text-on-accent" : "bg-accent/30 text-text"}`} {...props} />
    ) : (
      <mark className="rounded-[3px] bg-highlight px-0.5 text-text" {...props} />
    ),
  p: ({ node, children, ...props }) =>
    node?.properties.dataCalloutTitle ? (
      <p {...props} className="flex items-center gap-2">
        <CalloutTitle node={node} foldable={false}>
          {children}
        </CalloutTitle>
      </p>
    ) : (
      <p {...useLines(node)} className="my-3" {...props}>
        {children}
      </p>
    ),
  // Only tasks: no bullets. A mix keeps the disc for ordinary items; the tasks (`k-task`) give theirs up and move
  // left so their checkbox stands where a bullet would, with their text close to the ordinary items'.
  ul: ({ node, className, ...props }) => {
    const items = node?.children.filter((c) => c.type === "element" && c.tagName === "li") ?? [];
    const onlyTasks = !!className?.includes("contains-task-list") && items.every((li) => li.type === "element" && isTaskItem(li));
    const mixed = !!className?.includes("contains-task-list") && !onlyTasks;
    return (
      <ul
        className={`my-3 ${onlyTasks ? "list-none pl-1" : "list-disc pl-6"} ${mixed ? "[&>.k-task]:-ml-[1.375rem] [&>.k-task>div]:-ml-3" : ""}`}
        {...props}
      />
    );
  },
  ol: ({ node: _, ...props }) => <ol className="my-3 list-decimal pl-6" {...props} />,
  li: ({ node, children, className: __, ...props }) =>
    node && isTaskItem(node) ? (
      <TaskItem node={node} {...props}>
        {children}
      </TaskItem>
    ) : <li {...useLines(node)} className="my-1 marker:text-dim" {...props}>{children}</li>,
  // The task's checkbox is the button of its item, above.
  input: ({ node: _, type, ...props }) => (type === "checkbox" ? null : <input type={type} {...props} />),
  blockquote: ({ node, ...props }) => <blockquote {...useLines(node)} className="my-3 border-l-[3px] border-accent pl-3.5 text-text-body [&>p]:my-1" {...props} />,
  pre: ({ node, ...props }) => {
    const { diagramsAsCode, nested } = useContext(NoteContext);
    const code = diagramsAsCode ? null : mermaidCode(node);
    const lines = useLines(node);
    // A base block of the note shown runs, once the app has a runner; inside an embedded note it stays its code.
    const runner = useRunner();
    const noteQuery = useNoteQuery();
    const base = fencedCode(node, "base");
    if (base && runner && noteQuery && !nested && base.properties.dataBase !== undefined) {
      return (
        <div {...lines}>
          <RenderBoundary fallback={<BlockFailed />} retry={textOf(base)}>
            <NoteBaseBlock index={Number(base.properties.dataBase)} offset={node?.position?.start.offset ?? null} />
          </RenderBoundary>
        </div>
      );
    }
    // A python block of the note shown runs on Run (preview spec §3.1); inside an embedded note, a presentation or a
    // checkpoint (no note shown around it) it stays its code.
    const python = fencedCode(node, "python") ?? fencedCode(node, "py");
    if (python && runner && noteQuery && !nested && python.properties.dataPython !== undefined) {
      return (
        <div {...lines} data-changed={python.properties.dataChanged} data-writer={python.properties.dataWriter}>
          <RenderBoundary fallback={<BlockFailed />} retry={textOf(python)}>
            <NotePythonBlock
              code={textOf(python).replace(/\n$/, "")}
              notePath={noteQuery.path}
              number={Number(python.properties.dataPython)}
              start={node?.position?.start.offset ?? 0}
              end={node?.position?.end.offset ?? 0}
              canWrite={noteQuery.onWriteAt !== undefined}
              kept={python.properties.dataKept !== undefined}
              outputOnly={python.properties.dataOutputOnly !== undefined}
            />
          </RenderBoundary>
        </div>
      );
    }
    // Output only (ADR 0106) where the block doesn't run: its code folded, one click away.
    if (python && python.properties.dataOutputOnly !== undefined) return <OutputOnlyCode lines={lines} code={textOf(python)} kept={python.properties.dataKept !== undefined} />;
    if (code) {
      return (
        <div {...lines} data-diagram data-changed={code.properties.dataChanged} data-writer={code.properties.dataWriter}>
          <RenderBoundary fallback={<BlockFailed />} retry={textOf(code)}>
            <Mermaid source={textOf(code).replace(/\n$/, "")} order={Number(code.properties.dataDiagram ?? 0)} />
          </RenderBoundary>
        </div>
      );
    }
    const tool = otherToolOf(fencedLanguage(node));
    if (tool) return <OtherToolBlock lines={lines} tool={tool} source={textOf(node!).replace(/\n$/, "")} />;
    // A python block that doesn't run here (an embedded note, a presentation) still joins its kept output.
    const kept = python?.properties.dataKept !== undefined;
    return (
      <div className={`group/actions relative ${kept ? "mt-3" : "my-3"}`}>
        <pre
          {...lines}
          className={`${kept ? "rounded-t-[10px]" : "rounded-[10px]"} overflow-x-auto border border-line bg-surface py-3 pr-11 pl-3.5 font-mono text-[0.78125em] leading-[1.6] text-text-body [&>code]:bg-transparent [&>code]:p-0`}
          {...props}
        />
        {node && <CopyCode code={textOf(node).replace(/\n$/, "")} />}
      </div>
    );
  },
  // A fenced block's code is highlighted by its language (W2); inline code has none.
  code: ({ node, className, children, ...props }) => {
    const language = languageOfFence(languageClass(className));
    return language && node ? (
      <code className={className} {...props}>
        <Highlighted code={textOf(node)} language={language} />
      </code>
    ) : (
      <code className={className ?? "rounded-[4px] bg-surface-2 px-[0.3125rem] py-px font-mono text-[0.85em]"} {...props}>
        {children}
      </code>
    );
  },
  strong: ({ node: _, ...props }) => <strong className="font-bold text-text" {...props} />,
  hr: ({ node }) => {
    const line = useLine(node);
    const { ruleNotice } = useContext(NoteContext);
    return (
      <>
        {line !== undefined && ruleNotice?.(line)}
        <hr className="my-6 border-line" />
      </>
    );
  },
  table: ({ node, ...props }) => {
    const { path, nested } = useContext(NoteContext);
    // A table fed from a named source has its Update from source below it, in the note shown only.
    const fed = !nested && node?.properties.dataSource !== undefined && node.position?.start.offset !== undefined;
    return (
      <div {...useLines(node)} className="my-3">
        <ViewTable node={node} path={path} line={useLine(node)} className="border-collapse text-[0.9375em] [&_td]:border [&_td]:border-line [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-line [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_tfoot_td]:border-t-2 [&_tfoot_td]:font-semibold" {...props} />
        {fed && <TableSourceLine offset={node!.position!.start.offset!} />}
      </div>
    );
  },
  // react-markdown's default urlTransform already drops dangerous protocols (javascript: and the like).
  // A link within the page (a footnote, its way back, or any other `#` link) scrolls there and leaves the URL alone:
  // a hash in the address bar would leave the router's location, and in a discreet note show the real path again.
  a: ({ node, children, ...props }) => (
    <Anchor footnote={node?.properties.dataFootnoteRef !== undefined || node?.properties.dataFootnoteBackref !== undefined} {...props}>
      {children}
    </Anchor>
  ),
  // The footnotes remark-gfm gathers at the end; their "Footnotes" heading is only for screen readers (sr-only).
  section: ({ node, ...props }) =>
    node?.properties.dataFootnotes !== undefined ? (
      <section {...props} className="mt-8 border-t border-line pt-3 text-[0.875em] text-muted [&_li]:my-0.5 [&_p]:my-1" />
    ) : (
      <section {...props} />
    ),
  // No image is fetched: a note's `![](url)` would tell a third party who reads it, and when. One of the vault's
  // own (`![](/Screenshots/shot.png)`) is an attachment chip instead (`remarkWikiLinks`).
  // A line of embeds (`remarkWikiLinks`) and a display of maths.
  // Keep output's output, framed under its block (remarkPythonOutput).
  div: ({ node, ...props }) => {
    const lines = useLines(node);
    const { nested } = useContext(NoteContext);
    if (node?.properties.dataFoldedSection !== undefined) return <FoldedSection data-folded-section="" {...props} />;
    return node?.properties.dataPythonOutput !== undefined ? (
      <KeptOutput
        lines={lines}
        compare={!nested}
        ran={typeof node.properties.dataRan === "string" ? node.properties.dataRan : null}
        marker={typeof node.properties.dataMarker === "string" ? node.properties.dataMarker : null}
        codeNow={typeof node.properties.dataCodeNow === "string" ? node.properties.dataCodeNow : null}
        block={node.properties.dataBlock === undefined ? null : Number(node.properties.dataBlock)}
      >
        {props.children}
      </KeptOutput>
    ) : node?.properties.dataEmbedsCapped !== undefined ? (
      <EmbedsCapped lines={lines} count={Number(node.properties.dataEmbedsCapped)} {...props} />
    ) : (
      <div {...lines} {...props} />
    );
  },
  img: ({ alt }) => <span className="rounded-[4px] bg-surface-2 px-1.5 font-mono text-[0.85em] text-muted">{alt ? i18n.t("note.view.imageAlt", { alt }) : i18n.t("note.view.image")}</span>,
  span: ({ node, children, ...props }) => {
    const index = node?.properties.dataWikiLink;
    const tag = node?.properties.dataTag;
    if (typeof tag === "string") return <InlineTag tag={tag} />;
    const citeKey = node?.properties.dataCitationKey;
    if (typeof citeKey === "string") return <CitationChip citeKey={citeKey} />;
    if (node?.properties.dataTemplater !== undefined) return <TemplaterChip>{children}</TemplaterChip>;
    return typeof index === "number" ? (
      <WikiLink index={index} embed={node?.properties.dataEmbed} chart={node?.properties.dataChart}>
        {children}
      </WikiLink>
    ) : (
      <span {...props}>{children}</span>
    );
  },
};

type MathPlugins = typeof import("./math");
let mathLoading: Promise<MathPlugins> | null = null;
let mathLoaded: MathPlugins | null = null;

/** KaTeX and its plugins once a note with maths asks for them; until then (and if they fail to load) maths stays text. */
function useMath(wanted: boolean): MathPlugins | null {
  const [math, setMath] = useState(mathLoaded);
  useEffect(() => {
    if (!wanted || math) return;
    let live = true;
    mathLoading ??= import("./math").then((m) => (mathLoaded = m));
    mathLoading.then(
      (m) => live && setMath(m),
      () => (mathLoading = null),
    );
    return () => {
      live = false;
    };
  }, [wanted, math]);
  return wanted ? (math ?? mathLoaded) : null;
}

function MarkdownViewBase({ source: given, mask: givenMask, links, tasksDisabled, onToggleTask, onResolveComment, onCreateMissing, highlight = null, find = null, path, nested = false, checkpointLink, ruleNotice, diagramsAsCode = false, tagsStill = false, shiftHeadings = 0 }: Props) {
  const { t } = useTranslation();
  const query = find?.query ?? "";
  const current = find?.current ?? 0;
  // Comments masked as the server's fair copy reads them, so the view hides exactly what the copy leaves out.
  const { source, mask } = useMemo(() => (givenMask === undefined ? maskComments(given) : { source: given, mask: givenMask }), [given, givenMask]);
  const prepared = useMemo(() => prepareMath(source), [source]);
  const math = useMath(prepared.maths);
  // Sections fold in the note shown only (W7), the one view with the read actions around it.
  const foldsOn = !!useReadActions() && !!path && !nested && !checkpointLink;
  const noteFolds = useFolds(foldsOn ? path : undefined);
  const folded = foldsOn ? noteFolds.folded : null;
  const folds = useMemo(() => (foldsOn ? { toggle: noteFolds.toggle } : null), [foldsOn, noteFolds.toggle]);
  const remarkPlugins = useMemo(
    () =>
      [
        remarkGfm,
        [remarkShiftHeadings, { by: shiftHeadings }],
        // Before the wiki links, which show raw HTML as text: a table's settings comment shows nothing, and its formulas
        // show their values.
        remarkTableFormats,
        remarkChartComments,
        // The prepared source keeps the original's offsets and lines, so positions, links and tags hold.
        ...(math ? [math.remarkMath, [remarkRestoreDollars, { original: source }]] : []),
        // Before the tags, which would take the mask for a tag's character.
        [remarkMaskedComments, { mask }],
        // Before the wiki links, which show raw HTML as text: Keep output's end marker shows nothing.
        remarkPythonOutput,
        remarkCallouts,
        // Before the tags and links, which would find theirs in a Templater command.
        remarkTemplater,
        remarkTags,
        [remarkWikiLinks, { links: links ?? [] }],
        // After the wiki links and tags, whose text it leaves alone (`[[@smith2024]]` is a link to a note).
        remarkCitations,
        remarkChartEmbeds,
        remarkHideBlockIds,
        remarkHighlights,
        [remarkFind, { query, current }],
        // Before the agent's highlights, which land on the `div` a display gets.
        ...(math ? [math.remarkDisplayParagraph, math.remarkMathBlocks] : []),
        remarkDiagramOrder,
        remarkBaseOrder,
        remarkPythonOrder,
        [remarkChanged, { highlight }],
        // Last: the blocks it hides are numbered and marked already.
        [remarkFoldSections, { folded }],
      ] as const,
    [links, highlight, query, current, math, math ? source : null, mask, folded, shiftHeadings],
  );
  // The note's attachments in the order it names them, each once: what the lightbox pages through from a chip.
  const attachments = useMemo(() => [...new Set((links ?? []).flatMap((l) => (l.kind === "attachment" && l.path ? [l.path] : [])))], [links]);
  const context = useMemo(
    () => ({ links, attachments, tasksDisabled, onToggleTask, onResolveComment, onCreateMissing, path, nested, checkpointLink, ruleNotice, diagramsAsCode, tagsStill, folds }),
    [links, attachments, tasksDisabled, onToggleTask, onResolveComment, onCreateMissing, path, nested, checkpointLink, ruleNotice, diagramsAsCode, tagsStill, folds],
  );

  // Every view, an embedded note's and History's too, gets ids of its own: the same note shown twice repeats none.
  // useId's colons (":r0:") are no characters for an id in a URL fragment.
  const prefix = `user-content-${useId().toLowerCase().replace(/[^a-z0-9-]/g, "")}-`;
  const root = useRef<HTMLDivElement>(null);
  const footnotes = useMemo(() => ({ prefix, root }), [prefix]);
  // The back link's arrow in text presentation: no colour emoji.
  const rehypeOptions = useMemo(
    () => ({
      clobberPrefix: prefix,
      footnoteBackContent: "↩︎",
      footnoteLabel: t("note.view.footnotes"),
      footnoteBackLabel: (reference: number, rereference: number) => t("note.view.footnoteBack", { n: `${reference + 1}${rereference > 1 ? `-${rereference}` : ""}` }),
    }),
    [prefix, t],
  );
  const rehypePlugins = useMemo(() => [...(math?.rehypePlugins ?? []), rehypeTableFoot], [math]);
  // An embedded note's diagrams count with the note's.
  const outer = useContext(DiagramSlots);
  const slots = useMemo(() => outer ?? new Set<string>(), [outer]);

  return (
    <DiagramSlots.Provider value={slots}>
      <NoteContext.Provider value={context}>
        <FootnoteContext.Provider value={footnotes}>
          <div ref={root} data-note-view className="text-(length:--reader-size) leading-[1.6] break-words text-text-body">
            <ReactMarkdown remarkPlugins={remarkPlugins as never} rehypePlugins={rehypePlugins as never} remarkRehypeOptions={rehypeOptions} components={components} urlTransform={keepZotero}>
              {math ? prepared.source : source}
            </ReactMarkdown>
          </div>
        </FootnoteContext.Provider>
      </NoteContext.Provider>
    </DiagramSlots.Provider>
  );
}

/** A note's Markdown, rendered: GFM, wiki links as the API resolved them, tasks that tick on their source line. */
const MarkdownView = memo(MarkdownViewBase);
export default MarkdownView;
