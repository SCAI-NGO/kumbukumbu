// SPDX-License-Identifier: AGPL-3.0-or-later
import { ChevronLeft, ChevronRight, Download, Ellipsis, File as FileIcon, FilePlus, FolderInput, History, Info, Link2, Trash2, X } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useAi, type AiLevel } from "../ai/api";
import DescribePanel from "../ai/DescribePanel";
import StartDialog from "../ai/documents/StartDialog";
import FileBee from "../ai/FileBee";
import { useCheckpointTree } from "../api/history";
import { driveItems, useDriveWrites } from "../drives/files";
import { fileKindOfEntry, findFolder, isDrive, useAttachmentUrl, useFileInfo, useFileMarks, useHistory, useMayChange, useTree, useVaults, type TreeFolder } from "../api/notes";
import { checkpointUrl, fileAtUrl, fileKindOf, folderOf, inVault, noteUrl, titleOf, viewUrl, type FileAt, type LightboxState } from "../api/paths";
import { noPreviewText } from "../components/fileKindIcon";
import { Menu, type MenuItem } from "../components/Menu";
import { download } from "../data/exportUrl";
import { sizeText, timeText } from "../components/Sheet";
import { topDialog, useDialog } from "../hooks/useDialog";
import { formatLocale } from "../i18n/i18n";
import { MAX_ATTACHMENT_BYTES } from "../upload/planUpload";
import { MAX_PIXELS, MAX_SIDE } from "../upload/shrinkImage";
import MoveDialog from "../shell/MoveDialog";
import DeleteFileDialog from "./DeleteFileDialog";
import { useZoomPan } from "./gestures";
import PdfPages, { type PdfStatus } from "./PdfPages";
import TextFile from "./TextFile";
import CsvFile from "./CsvFile";
import { isCsvPath } from "./csvPreview";
import { isTextPreviewPath, languageOf, MAX_TEXT_PREVIEW_BYTES } from "./textPreview";
import { notOnDevice, OPENS_ONLINE } from "../offline/source";
import { TOO_COMPLEX } from "../reader/inlineSvg";
import { useOpenedOnline } from "../offline/useOpenedOnline";
import { useWindows } from "../windows/store";
import { isNotebookPath } from "../jupyter/openNotebook";
import { zoteroNoteOf } from "../vaults/sourceFolders";
import { notebookErrorText, useOpenNotebook } from "../jupyter/useNotebook";

const HistorySheet = lazy(() => import("../note/HistorySheet"));

// The lightbox is black in every colour scheme, as a photo viewer is: its controls use these, the Kumbu scheme's
// text colours (theme/schemes.ts), which read on black; the dialogs it opens keep the scheme's own. Text over the
// picture sits on an opaque surface, so a light screenshot or a PDF page behind it can't wash it out.
const controlClass =
  "flex size-11 flex-none items-center justify-center rounded-[10px] bg-[#232328cc] text-[#d9d6cf] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-[#f0a848]";
const badgeClass = "rounded-[6px] bg-[#232328] px-2 py-0.5 font-mono text-[0.75rem] text-[#f0a848]";
const pillClass = "rounded-full bg-[#232328] px-2.5 py-0.5 text-[0.75rem] text-[#eceae4]";

/** The router state as the lightbox keeps it: `back` once it knows whether closing goes back to its opener. */
type State = LightboxState & { back?: boolean };

/** Without an order to page through: the attachments of the file's folder, as the tree (today's or a checkpoint's) lists them. */
function folderOrder(root: TreeFolder | undefined, vault: string, path: string): string[] | null {
  const folder = root && findFolder(root, folderOf(path));
  const paths = folder?.notes.filter((n) => fileKindOf(n.path, vault) !== "note").map((n) => n.path) ?? [];
  return paths.includes(path) ? paths : null;
}

/**
 * An image or PDF full screen (attachments design, "Lightbox"), at `/view/:vault/<path>`; a CSV or TSV file as
 * a read-only table, a skill's text file as its text, any other file as a card with a download. It pages through
 * the paths of its router state (a folder's attachments from the tree, a note's from its chips), else the file's
 * folder: swipe, the arrow keys or the side buttons. Top: close, the name, info, a menu; bottom: download, move,
 * copy a link to paste into a note, delete. Escape, or a swipe down on an image, closes it. It is a window: opened in
 * the app it lies over what it was opened from (a note, the graph), dimmed behind it, and closing goes back there.
 * Where the server offers AI actions, the bee describes an image in a panel beside it (`FileBee`, `DescribePanel`)
 * and makes notes of a PDF (`StartDialog`).
 *
 * With `?version=` (from the history or the activity) it shows that earlier version, with `?checkpoint=` the file as
 * that checkpoint held it: read only, so only the download is left of the actions.
 */
export default function Lightbox() {
  const { t } = useTranslation();
  const { vault = "", "*": rest = "" } = useParams();
  const path = `/${vault}/${rest}`;
  const location = useLocation();
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const version = search.get("version") ?? undefined;
  const checkpoint = search.get("checkpoint") ?? undefined;
  const source = useMemo<FileAt>(() => (checkpoint ? { checkpoint } : version ? { version } : {}), [checkpoint, version]);
  const readOnly = !!(checkpoint || version);
  // Only the file as it is now: an older version or a checkpoint's is no copy to keep.
  useOpenedOnline(vault, path, !readOnly);
  // A Zotero item's PDF is its note's (Zotero items design §3.3): it goes where the note goes, never on its own.
  const itemNote = zoteroNoteOf(path);
  // Below `write` the file is looked at, linked to and its history read, never moved or deleted (collab design §12).
  const writes = useMayChange(path) && itemNote === null;
  const state = location.state as State | null;
  const note = state?.note;
  const given = state?.paths?.includes(path) ? state.paths : null;
  // An earlier version is shown on its own; a checkpoint's file pages through its folder as the checkpoint held it.
  const tree = useTree(given || readOnly ? null : vault);
  const checkpointTree = useCheckpointTree(vault, checkpoint ?? "", !!checkpoint);
  const paths = given ?? (version ? null : folderOrder((checkpoint ? checkpointTree.data : tree.data)?.root, vault, path)) ?? [path];
  // Opened from within the app, closing goes back there; opened from outside (a bookmark), to the vaults, or to
  // the checkpoint.
  const back = state?.back ?? location.key !== "default";
  const info = useFileInfo(path, !readOnly);
  const history = useHistory(path, !!version);
  const shownVersion = version ? history.data?.find((v) => v.version === version) : undefined;
  const checkpointRoot = checkpoint ? checkpointTree.data?.root : undefined;
  const checkpointFile = checkpointRoot && findFolder(checkpointRoot, folderOf(path))?.notes.find((n) => n.path === path);
  // The server's kind once it is known (it knows which vault holds skills), until then the path's.
  const served = readOnly ? (shownVersion ?? checkpointFile) : info.data;
  const kind = served ? fileKindOfEntry(served) : fileKindOf(path, vault);
  // An image is drawn only once its stored size is known to be within the bound the upload keeps (a file over 15 MB
  // was kept without it): the browser would decode whatever its header declares.
  const sized = served && "width" in served && served.width != null && served.height != null ? { width: Number(served.width), height: Number(served.height) } : null;
  const undrawable = !!sized && (sized.width * sized.height > MAX_PIXELS || sized.width > MAX_SIDE || sized.height > MAX_SIDE);
  // A file in a common text format (YAML, JSON, TOML, code, a log) is read as its text, up to a bound a screen can
  // take: so not before its size is known.
  // A drive's file shows as an image or a PDF, streamed through the server; any other is a download, never rendered
  // (WebDAV drives design §6.1: against stored XSS, no other file type of a drive is drawn in the page).
  const driveVault = useVaults().data?.find((v) => v.name === vault);
  const drive = isDrive(driveVault);
  const driveMarked = !!useFileMarks(drive ? path : null).sentence;
  // Notes made from a PDF go into its own vault: not on a drive, and not where she only reads.
  const noted = useMayChange(path, true) && !drive;
  const driveWrites = useDriveWrites(driveVault) && !driveMarked;
  const textPreview = kind === "file" && isTextPreviewPath(path) && !drive;
  const waiting = (kind === "image" || textPreview) && !served && (readOnly ? (version ? history.isPending : checkpointTree.isPending) : info.isPending);
  const name = titleOf(path);

  const [showInfo, setShowInfo] = useState(false);
  const [dialog, setDialog] = useState<"move" | "delete" | "history" | "notes" | null>(null);
  // Counts restores from the history: each shows the file anew, as it is now.
  const [restores, setRestores] = useState(0);
  const [copy, setCopy] = useState<"copied" | "failed" | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pdf, setPdf] = useState<PdfStatus | null>(null);
  // A Jupyter notebook is opened as a note beside it (ADR 0114), by whoever may write there, as it is now.
  const opening = useOpenNotebook();
  const notebook = kind === "file" && isNotebookPath(path) && writes && !readOnly;

  // The AI actions on the file (understanding documents design §1), where the server offers them; the run of one ends with
  // its panel, or as another file is shown. `n` tells it from one asked for again.
  const ai = useAi().data;
  const [describing, setDescribing] = useState<{ path: string; level: AiLevel; n: number } | null>(null);

  // What is shown of one file starts afresh with the next.
  useEffect(() => {
    setZoom(1);
    setPdf(null);
    setCopy(null);
    setDescribing(null);
  }, [path, source]);

  const at = paths.indexOf(path);
  const previous = at > 0 ? paths[at - 1] : undefined;
  const next = at >= 0 && at < paths.length - 1 ? paths[at + 1] : undefined;

  const show = useCallback(
    (to: string, order = paths) => navigate(viewUrl(to, source), { replace: true, state: { paths: order, back, ...(note ? { note } : {}) } satisfies State }),
    [navigate, paths, back, source, note],
  );
  const close = useCallback(
    () => (back ? navigate(-1) : navigate(checkpoint ? checkpointUrl(vault, checkpoint) : "/", { replace: true })),
    [back, navigate, checkpoint, vault],
  );
  // A dialog over whatever the shell shows (the graph's included): it answers Escape and keeps Tab, focus starts on
  // Close and goes back to the opener. With a result beside the image, Escape closes that first: it isn't kept anywhere.
  const frame = useDialog<HTMLDivElement>(() => (describing ? setDescribing(null) : close()), undefined, { onOutside: close });
  // Over the app it was opened in, the app shows dimmed through; reached from outside (a deep link, the gallery), the
  // shell behind it is only the vault list, and black hides it.
  const over = useWindows((s) => s.inApp);
  const swipe = useCallback(
    (to: "next" | "previous" | "close") => {
      if (to === "close") return close();
      const target = to === "next" ? next : previous;
      if (target) show(target);
    },
    [close, next, previous, show],
  );

  // The arrows belong to a dialog opened over the lightbox while one is open, and to a field being typed in; Escape is
  // the lightbox's dialog's (`useDialog`).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (topDialog() !== frame.current || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      // In the panel they select text and scroll a wide table; paging on would throw the description away.
      if (e.target instanceof Element && e.target.closest("[data-keeps-arrows]")) return;
      if (e.key === "ArrowLeft" && previous) show(previous);
      else if (e.key === "ArrowRight" && next) show(next);
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [frame, show, previous, next]);

  // A link as a note would hold it: an image embedded, a PDF or a file linked.
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(kind === "image" ? `![[${name}]]` : `[[${name}]]`);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  };

  const fileHref = fileAtUrl(vault, inVault(path), source);
  // Downloaded by a button: a link would put the file's path, vault and all, under a middle click or a long press.
  const downloadUrl = `${fileHref}${fileHref.includes("?") ? "&" : "?"}download=1`;
  // Deleted only at the version shown, so not before it is known.
  // Today's info only for today's file: read only, the cache may still hold it (the query is shared), but it isn't
  // what is shown.
  const live = readOnly ? undefined : info.data;
  const current = live?.version;
  const described = current && describing?.path === path ? { ...describing, version: current } : null;
  // Offline, the copy shows the file; anything else asks the server (offline mode design §3).
  const actions: MenuItem[] = [
    { label: t("attachments.download"), icon: Download, onSelect: () => download(downloadUrl), needsConnection: true },
    ...(readOnly
      ? []
      : [
          ...(notebook ? [{ label: t("jupyter.openAsNote"), icon: FilePlus, onSelect: () => opening.mutate(path), disabled: opening.isPending, needsConnection: true }] : []),
          ...(writes ? [{ label: t("attachments.lightbox.renameOrMove"), icon: FolderInput, onSelect: () => setDialog("move"), needsConnection: true }] : []),
          ...(kind === "text" ? [] : [{ label: t("attachments.lightbox.copyLink"), icon: Link2, onSelect: () => void copyLink() }]),
          ...(drive ? driveItems(path, driveWrites) : [{ label: t("attachments.lightbox.history"), icon: History, onSelect: () => setDialog("history"), needsConnection: true }]),
          ...(writes ? [{ label: t("common.delete"), icon: Trash2, onSelect: () => setDialog("delete"), disabled: !current, needsConnection: true }] : []),
        ]),
  ];

  const width = live?.width;
  const height = live?.height;
  const extent = kind === "pdf" ? (pdf ? t("attachments.lightbox.pages", { count: pdf.pages, n: pdf.pages.toLocaleString(formatLocale()) }) : null) : width && height ? `${width} × ${height}` : null;
  // What is known of the state shown: today's from its info, an earlier one from the history, a checkpoint's from its tree.
  const facts = live
    ? { size: live.size, date: live.lastWriteAt, writer: live.lastWriter }
    : shownVersion
      ? { size: shownVersion.size, date: shownVersion.writtenAt, writer: shownVersion.writer }
      : checkpointFile
        ? { size: checkpointFile.size, date: checkpointFile.writtenAt ?? undefined, writer: undefined }
        : null;
  const readOnlyText = checkpoint
    ? t("attachments.lightbox.checkpoint", { checkpoint })
    : version
      ? shownVersion
        ? t("attachments.lightbox.versionOf", { time: timeText(shownVersion.writtenAt) })
        : t("attachments.lightbox.earlierVersion")
      : null;
  const stageKey = `${path}\n${checkpoint ?? ""}\n${version ?? ""}\n${restores}`;
  // A CSV or TSV file is looked into as a table, up to the bound the server keeps text files at; past it, or when its
  // bytes aren't text, it is a file like any other.
  const csv = (kind === "file" || kind === "text") && isCsvPath(path) && !drive;
  const csvTooLarge = csv && !!facts && Number(facts.size) > MAX_ATTACHMENT_BYTES;
  const textTooLarge = textPreview && !!facts && Number(facts.size) > MAX_TEXT_PREVIEW_BYTES;
  const fileCard = (note?: string) => <FileCard name={name} size={facts ? Number(facts.size) : undefined} note={note} onDownload={() => download(downloadUrl)} />;
  const notebookCard = (
    <FileCard name={name} size={facts ? Number(facts.size) : undefined} note={t("jupyter.hint")} onDownload={() => download(downloadUrl)}>
      <button
        type="button"
        onClick={() => opening.mutate(path)}
        disabled={opening.isPending}
        className="mt-1 flex min-h-11 items-center gap-2 rounded-[10px] bg-[#f0a848] px-4 font-medium text-[#1a1a1e] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f0a848]"
      >
        <FilePlus size={18} aria-hidden />
        {opening.isPending ? t("jupyter.opening") : t("jupyter.openAsNote")}
      </button>
      {opening.isError && (
        <p role="alert" className="text-[0.8125rem] text-[#eceae4]">
          {notebookErrorText(opening.error)}
        </p>
      )}
    </FileCard>
  );

  return (
    <div
      ref={frame}
      role="dialog"
      aria-modal="true"
      aria-label={name}
      className={`fixed inset-0 z-50 flex flex-col overflow-hidden sm:landscape:flex-row lg:flex-row text-[#eceae4] ${over ? "bg-black/85 backdrop-blur-sm" : "bg-black"}`}
    >
      {/* The viewer, its controls in it, gives way to a panel beside it; the same element with or without one, so the picture keeps its zoom. */}
      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
        {csvTooLarge ? (
          fileCard(t("attachments.lightbox.tooLargeToPreview"))
        ) : csv ? (
          <CsvFile key={stageKey} vault={vault} path={inVault(path)} at={source} name={name} fallback={fileCard()} />
        ) : textTooLarge ? (
          fileCard(t("attachments.lightbox.tooLargeToPreview"))
        ) : textPreview && !waiting ? (
          <TextFile key={stageKey} vault={vault} path={inVault(path)} at={source} language={languageOf(path)} fallback={fileCard()} />
        ) : notebook ? (
          notebookCard
        ) : (kind === "file" && !waiting) || (kind === "image" && undrawable) ? (
          fileCard(kind === "image" ? t("attachments.lightbox.tooLargeToDraw", { width: sized!.width, height: sized!.height }) : undefined)
        ) : waiting ? (
          <p className="absolute inset-x-6 top-1/2 -translate-y-1/2 text-center text-[#a09d96]">{t("attachments.loading")}</p>
        ) : kind === "text" ? (
          <TextFile key={stageKey} vault={vault} path={inVault(path)} at={source} language={languageOf(path)} />
        ) : kind === "pdf" ? (
          <PdfPages key={stageKey} vault={vault} path={inVault(path)} at={source} onStatus={setPdf} onSwipe={swipe} />
        ) : (
          <ImageStage key={stageKey} vault={vault} path={path} at={source} name={name} onSwipe={swipe} onZoom={setZoom} />
        )}

        <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-col gap-2 bg-gradient-to-b from-black/80 to-transparent px-2 pt-[max(8px,env(safe-area-inset-top))] pb-6">
          <div className="pointer-events-auto flex items-center gap-2">
            <button type="button" data-autofocus aria-label={t("common.close")} onClick={close} className={controlClass}>
              <X size={20} aria-hidden />
            </button>
            <h1 className="min-w-0 flex-1 truncate text-[0.9375rem] font-medium" title={path}>
              {name}
            </h1>
            {ai && ((kind === "image" && !undrawable) || (kind === "pdf" && noted)) && !readOnly && (
              <FileBee path={path} kind={kind} info={ai} ready={!!current && ((kind === "image" && !undrawable) || !!pdf)} className={controlClass} onNotes={() => setDialog("notes")} onDescribe={(level) => setDescribing((d) => ({ path, level, n: (d?.n ?? 0) + 1 }))} />
            )}
            <button type="button" aria-label={t("attachments.lightbox.info")} aria-expanded={showInfo} onClick={() => setShowInfo(!showInfo)} className={controlClass}>
              <Info size={20} aria-hidden />
            </button>
            <Menu label={t("attachments.lightbox.actionsFor", { name })} items={actions} placement="below" className={controlClass}>
              <Ellipsis size={20} aria-hidden />
            </Menu>
          </div>
          <div className="flex items-start justify-between gap-2">
            {readOnlyText ? (
              <p className={`${badgeClass} min-w-0 [overflow-wrap:anywhere]`}>{readOnlyText}</p>
            ) : itemNote ? (
              <p className={`${pillClass} pointer-events-auto min-w-0 [overflow-wrap:anywhere]`}>
                <Trans
                  i18nKey="external.zotero.item.pdfFrom"
                  values={{ note: titleOf(itemNote) }}
                  components={{ note: <Link to={noteUrl(itemNote)} className="underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-[#f0a848]" /> }}
                />
              </p>
            ) : (
              <span />
            )}
            {kind === "pdf" && pdf ? (
              <span className={badgeClass}>
                {t("attachments.lightbox.page", { page: pdf.page, pages: pdf.pages })}
                {pdf.zoom > 1 && ` · ${t("attachments.lightbox.zoom", { value: Math.round(pdf.zoom * 100) })}`}
              </span>
            ) : (
              zoom > 1.01 && <span className={badgeClass}>{t("attachments.lightbox.zoom", { value: Math.round(zoom * 100) })}</span>
            )}
          </div>
          {showInfo && (
            <div className="pointer-events-auto ml-auto w-full max-w-xs rounded-[12px] bg-[#1a1a1e] p-3 text-[0.8125rem]">
              <dl aria-label={t("attachments.lightbox.info")} className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                <InfoRow label={t("attachments.folder")}>{folderOf(path).slice(1).split("/").join(" / ")}</InfoRow>
                {extent && <InfoRow label={t(kind === "pdf" ? "attachments.lightbox.pages" : "attachments.lightbox.dimensions")}>{extent}</InfoRow>}
                {facts && (
                  <>
                    <InfoRow label={t("attachments.lightbox.size")}>{sizeText(Number(facts.size))}</InfoRow>
                    {facts.date && <InfoRow label={t("attachments.lightbox.date")}>{timeText(facts.date)}</InfoRow>}
                    {facts.writer && <InfoRow label={t("attachments.lightbox.writer")}>{facts.writer}</InfoRow>}
                  </>
                )}
                {!readOnly && info.isError && <dd className="col-span-2 text-[#a09d96]">{t("attachments.lightbox.restFailed")}</dd>}
              </dl>
              {(kind === "pdf" || kind === "image") && facts && Number(facts.size) > MAX_ATTACHMENT_BYTES && (
                <p className="mt-2 text-[#a09d96]">{t("attachments.lightbox.large")}</p>
              )}
            </div>
          )}
        </div>

        {previous && (
          <button type="button" aria-label={t("attachments.lightbox.previous")} onClick={() => show(previous)} className={`${controlClass} absolute top-1/2 left-2 hidden -translate-y-1/2 sm:flex`}>
            <ChevronLeft size={22} aria-hidden />
          </button>
        )}
        {next && (
          <button type="button" aria-label={t("attachments.lightbox.next")} onClick={() => show(next)} className={`${controlClass} absolute top-1/2 right-2 hidden -translate-y-1/2 sm:flex`}>
            <ChevronRight size={22} aria-hidden />
          </button>
        )}

        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center gap-1.5 bg-gradient-to-t from-black/80 to-transparent px-2 pt-6 pb-[max(10px,env(safe-area-inset-bottom))]">
          {copy && (
            <p role="status" className={pillClass}>
              {t(copy === "copied" ? "attachments.lightbox.copied" : "attachments.lightbox.copyFailed")}
            </p>
          )}
          {/* Which file of the ones paged through; a PDF's page counter is the badge at the top. */}
          {paths.length > 1 && at >= 0 && (
            <p className={pillClass}>
              {t("attachments.lightbox.fileOf", { at: at + 1, total: paths.length })}
            </p>
          )}
          <div className="pointer-events-auto flex gap-2">
            <button type="button" aria-label={t("attachments.download")} onClick={() => download(downloadUrl)} className={controlClass}>
              <Download size={20} aria-hidden />
            </button>
            {!readOnly && (
              <>
                {writes && (
                  <button type="button" aria-label={t("attachments.lightbox.renameOrMove")} onClick={() => setDialog("move")} className={controlClass}>
                    <FolderInput size={20} aria-hidden />
                  </button>
                )}
                {kind !== "text" && (
                  <button type="button" aria-label={t("attachments.lightbox.copyLink")} onClick={() => void copyLink()} className={controlClass}>
                    <Link2 size={20} aria-hidden />
                  </button>
                )}
                {writes && (
                  <button type="button" aria-label={t("common.delete")} disabled={!current} onClick={() => setDialog("delete")} className={controlClass}>
                    <Trash2 size={20} aria-hidden />
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {described && (
        <DescribePanel key={described.n} path={path} version={described.version} note={note ?? null} level={described.level} onClose={() => setDescribing(null)} onInserted={close} />
      )}

      {dialog === "move" && writes && (
        <MoveDialog
          subject={{ kind: "attachment", path }}
          onClose={() => setDialog(null)}
          onMoved={(to) => show(to, paths.map((p) => (p === path ? to : p)))}
        />
      )}
      {dialog === "history" && (
        <Suspense fallback={null}>
          <HistorySheet
            path={path}
            onClose={() => setDialog(null)}
            onRestored={() => {
              setDialog(null);
              setRestores((n) => n + 1);
            }}
          />
        </Suspense>
      )}
      {dialog === "notes" && ai && current && pdf && <StartDialog path={path} version={current} pages={pdf.pages} info={ai} onClose={() => setDialog(null)} />}
      {dialog === "delete" && current && writes && (
        <DeleteFileDialog
          path={path}
          version={current}
          onClose={() => setDialog(null)}
          onDeleted={() => {
            setDialog(null);
            const rest = paths.filter((p) => p !== path);
            const then = next ?? previous;
            if (then) show(then, rest);
            else close();
          }}
        />
      )}
    </div>
  );
}

function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-[#a09d96]">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

/** A file of no kind Kumbu² shows (decision 5 of the files spec), or an image too large to draw: its icon, name and
 * size, and the download. */
function FileCard({ name, size, note = noPreviewText, onDownload, children }: { name: string; size?: number; note?: string; onDownload(): void; children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <section aria-label={name} className="absolute inset-x-6 top-1/2 mx-auto flex max-w-xs -translate-y-1/2 flex-col items-center gap-2 text-center">
      <FileIcon size={48} strokeWidth={1.5} aria-hidden className="text-[#a09d96]" />
      <p className="max-w-full text-[0.9375rem] font-medium [overflow-wrap:anywhere]">{name}</p>
      {size !== undefined && <p className="text-[0.8125rem] text-[#a09d96]">{sizeText(size)}</p>}
      <p className="text-[0.8125rem] text-[#a09d96]">{note}</p>
      {children}
      <button
        type="button"
        onClick={onDownload}
        className="mt-1 flex min-h-11 items-center gap-2 rounded-[10px] bg-[#232328] px-4 text-[#d9d6cf] focus-visible:outline-2 focus-visible:outline-[#f0a848]"
      >
        <Download size={18} aria-hidden />
        {t("attachments.download")}
      </button>
    </section>
  );
}

/**
 * An image, fitted to the screen: pinch, wheel and double tap zoom it, a finger or the mouse moves it while zoomed,
 * and without zoom a swipe pages or closes (`useZoomPan`).
 */
function ImageStage({
  vault,
  path,
  at,
  name,
  onSwipe,
  onZoom,
}: {
  vault: string;
  path: string;
  at: FileAt;
  name: string;
  onSwipe(to: "next" | "previous" | "close"): void;
  onZoom(scale: number): void;
}) {
  const { t } = useTranslation();
  const url = useAttachmentUrl(vault, inVault(path), at.version, at.checkpoint);
  const stage = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [broken, setBroken] = useState(false);
  const { view, offset, handlers } = useZoomPan(stage, natural, onSwipe);
  const zoomed = useRef(onZoom);
  zoomed.current = onZoom;

  useEffect(() => zoomed.current(view.scale), [view.scale]);

  return (
    <div ref={stage} data-testid="image-stage" className="absolute inset-0 touch-none overflow-hidden select-none" {...handlers}>
      {url === null || broken ? (
        <p role="alert" className="absolute inset-x-6 top-1/2 -translate-y-1/2 text-center text-[#d9d6cf]">
          {notOnDevice(path) ? OPENS_ONLINE : t("attachments.lightbox.imageFailed")}
        </p>
      ) : url === undefined ? (
        <p className="absolute inset-x-6 top-1/2 -translate-y-1/2 text-center text-[#a09d96]">{t("attachments.loading")}</p>
      ) : url === TOO_COMPLEX ? (
        <p className="absolute inset-x-6 top-1/2 -translate-y-1/2 text-center text-[#d9d6cf]">{t("note.inlineImage.tooComplex")}</p>
      ) : (
        <img
          src={url}
          alt={name}
          draggable={false}
          onLoad={(e) => setNatural({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
          onError={() => setBroken(true)}
          className="absolute inset-0 size-full object-contain [-webkit-touch-callout:none]"
          style={{
            transform: `translate(${view.x + offset.x}px, ${view.y + offset.y}px) scale(${view.scale})`,
            opacity: 1 - Math.min(0.5, offset.y / 400),
          }}
        />
      )}
    </div>
  );
}
