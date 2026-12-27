// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { errorText } from "../../api/error-text";
import { useTree } from "../../api/notes";
import { folderOf, inVault, noteUrl, titleOf, vaultOf, viewUrl } from "../../api/paths";
import { FormError, dangerButtonClass, inputClass, labelClass, secondaryButtonClass } from "../../components/form";
import { useGoneWithVaults } from "../../discreet/state";
import { useDialog } from "../../hooks/useDialog";
import { formatLocale } from "../../i18n/i18n";
import MarkdownView from "../../note/MarkdownView";
import NeedsConnection from "../../offline/NeedsConnection";
import { askIfUntold } from "../../outside/store";
import { allFolders, folderLabel } from "../../shell/MoveDialog";
import { withoutSourceFolders, zoteroNoteOf } from "../../vaults/sourceFolders";
import { useCloseWindow } from "../../windows/context";
import WindowFrame from "../../windows/WindowFrame";
import { Bee } from "../Bee";
import { accentButtonClass, tabClass } from "../RunParts";
import { documentReason } from "./reasons";
import { folderFrom, isGone, saveDocument, useDocument, useDropDocument, useResumeDocument, type DocumentDraft, type DocumentForm, type DocumentJob } from "./api";

const noop = () => {};
const linkButtonClass = `${secondaryButtonClass} inline-flex items-center`;

/** `/documents/:id`, a window over the notes: how far the notes from a PDF are, then their draft to save or discard. */
export default function DocumentPage() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const document = useDocument(id);
  const job = isGone(document.error) ? undefined : document.data;
  // The address names no vault: once hers is hidden again, nothing of it stays on screen.
  const gone = useGoneWithVaults(job?.path ?? null);
  const close = useCloseWindow();
  useEffect(() => {
    if (gone) close();
  }, [gone, close]);

  if (gone) return <></>;
  return (
    <WindowFrame kind="navigated" robust={false} title={t("ai.documents.page.title")} heading={job && titleOf(job.path)}>
      <NeedsConnection sentence={t("ai.documents.page.needsConnection")}>
        <div className="flex min-h-full flex-col gap-4 px-4 py-4">
          {document.isPending && <p className="text-sm text-muted">{t("ai.documents.page.loading")}</p>}
          {/* Only without a job to show: a poll that failed is asked again. */}
          {document.isError && !job && <p className="text-text">{errorText(document.error)}</p>}
          {job && <Job key={job.id} job={job} onClose={close} />}
        </div>
      </NeedsConnection>
    </WindowFrame>
  );
}

function Job({ job, onClose }: { job: DocumentJob; onClose(): void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const resume = useResumeDocument(job.id);
  const goOn = () => resume.mutate(undefined, { onError: (e) => askIfUntold(e, "pdf", goOn) && resume.reset() });
  const drop = useDropDocument(job.id);
  const [asking, setAsking] = useState(false);
  const [missing, setMissing] = useState(0);
  const total = job.last - job.first + 1;
  const date = (iso: string) => new Date(iso).toLocaleDateString(formatLocale(), { day: "numeric", month: "long" });

  const end = () =>
    drop.mutate(undefined, {
      onSuccess: () => {
        onClose();
        queryClient.removeQueries({ queryKey: ["document", job.id] });
      },
    });

  // What was pressed goes with the state it belonged to: the focus moves to what is there instead.
  const title = useRef<HTMLHeadingElement>(null);
  const { state } = job;
  useEffect(() => {
    if (window.document.activeElement === window.document.body) title.current?.focus();
  }, [state]);

  const goingOn = job.state === "waiting" || job.state === "running";
  const heading = {
    waiting: t("ai.documents.page.waiting"),
    running: t("ai.documents.page.running", { read: job.read, total }),
    paused: t("ai.documents.page.paused", { read: job.read, total }),
    failed: t("ai.documents.page.failed"),
    done: t("ai.documents.page.ready"),
    saved: t("ai.documents.page.saved"),
  }[job.state];
  // A refused "Go on" is about a job that was still paused.
  const shownError = (job.state === "paused" ? resume.error : null) ?? (asking ? null : drop.error);
  const reason = documentReason(job.state, job.reason, job.until);

  return (
    <>
      <div className="flex flex-col gap-1">
        <h3 ref={title} tabIndex={-1} className="flex items-center gap-2 text-xl font-bold text-text outline-none">
          {goingOn && <Bee size={24} flying={job.state === "running"} />}
          <span aria-live="polite">{heading}</span>
        </h3>
        <p className="text-sm text-text-body">
          <Link to={viewUrl(job.path)} replace className="text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent">
            {titleOf(job.path)}
          </Link>
          {" · "}
          {total === 1 ? t("ai.documents.page.onePage", { page: job.first }) : t("ai.documents.page.pages", { first: job.first, last: job.last })}
          {" · "}
          {t(`ai.levels.${job.level}`)}
        </p>
      </div>

      {(goingOn || job.state === "paused") && (
        <div role="progressbar" aria-label={t("ai.documents.page.progress")} aria-valuemin={0} aria-valuemax={total} aria-valuenow={job.read} className="h-2 flex-none overflow-hidden rounded-full bg-surface-2">
          <div className="h-full bg-accent motion-safe:transition-[width]" style={{ width: `${(job.read / total) * 100}%` }} />
        </div>
      )}
      {goingOn && (
        <p className="text-text-body">
          {t("ai.documents.page.leave")}{" "}
          <Link to="/me/jobs" replace className="text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent">
            {t("me.window.jobs")}
          </Link>
        </p>
      )}
      {job.state === "paused" && (
        <p className="text-text">
          {reason} {t("ai.documents.page.keptUntil", { date: date(job.expiresAt) })}
        </p>
      )}
      {job.state === "failed" && <p className="text-text">{reason}</p>}
      {job.state === "saved" && missing > 0 && <p className="text-text">{t("ai.documents.page.missing", { n: missing })}</p>}

      {job.state === "done" && job.draft && <Draft job={job} draft={job.draft} until={date(job.expiresAt)} onSaved={setMissing} onDiscard={() => setAsking(true)} />}
      {shownError && <FormError>{errorText(shownError)}</FormError>}
      {job.state !== "done" && (
        <div className="flex flex-wrap gap-2">
          {job.state === "saved" && job.result && (
            <Link to={noteUrl(job.result)} replace className={`${accentButtonClass} inline-flex items-center`}>
              {t("ai.documents.page.open")}
            </Link>
          )}
          {job.state === "paused" && (
            <button type="button" disabled={resume.isPending} onClick={goOn} className={accentButtonClass}>
              {t("ai.documents.page.goOn")}
            </button>
          )}
          {(goingOn || job.state === "paused") && (
            <button type="button" disabled={drop.isPending} onClick={() => (job.read > 0 ? setAsking(true) : end())} className={secondaryButtonClass}>
              {t("common.cancel")}
            </button>
          )}
          {job.state === "failed" && (
            <>
              {job.reason !== "gone" && (
                <Link to={viewUrl(job.path)} replace className={linkButtonClass}>
                  {t("ai.documents.page.openPdf")}
                </Link>
              )}
              <button type="button" disabled={drop.isPending} onClick={end} className={secondaryButtonClass}>
                {t("ai.documents.page.remove")}
              </button>
            </>
          )}
        </div>
      )}

      {asking && <AskDiscard error={drop.error} pending={drop.isPending} onDiscard={end} onClose={() => setAsking(false)} />}
    </>
  );
}

/** The draft as it would be saved: one note, or a folder with a note per chapter; where to; then it is saved or thrown away. */
function Draft({ job, draft, until, onSaved, onDiscard }: { job: DocumentJob; draft: DocumentDraft; until: string; onSaved(missing: number): void; onDiscard(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const queryClient = useQueryClient();
  const vault = vaultOf(job.path);
  const tree = useTree(vault);
  // A saving that stopped halfway goes on where it began.
  const { begun } = draft;
  const [chosenForm, setForm] = useState<DocumentForm>(draft.folder && job.last - job.first + 1 > folderFrom ? "folder" : "note");
  const [chosenFolder, setFolder] = useState(folderOf(zoteroNoteOf(job.path) ?? job.path));
  const form = begun?.form ?? (draft.note ? chosenForm : "folder");
  const folder = begun ? (begun.folder ? `/${vault}/${begun.folder}` : `/${vault}`) : chosenFolder;
  const [shown, setShown] = useState(0);
  const [saving, setSaving] = useState<{ done: number; total: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const busy = draft.saving || !!saving;
  // Disabled while it saved, the button lost the focus: it is there again to try once more.
  const saveButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!busy && problem && window.document.activeElement === window.document.body) saveButton.current?.focus();
  }, [busy, problem]);

  const notes = form === "folder" ? draft.folder! : [draft.note!];
  const note = notes[Math.min(shown, notes.length - 1)];
  const folders = tree.data ? allFolders(withoutSourceFolders(tree.data.root)).map((f) => f.path) : [];
  const list = new Intl.ListFormat(formatLocale());

  const save = async () => {
    setProblem(null);
    setSaving({ done: 0, total: 0 });
    try {
      const { path, missing } = await saveDocument(job.id, form, inVault(folder), (done, total) => setSaving({ done, total }));
      onSaved(missing);
      queryClient.setQueryData<DocumentJob>(["document", job.id], (was) => was && { ...was, state: "saved", draft: null, result: path });
    } catch (e) {
      setProblem(errorText(e));
    }
    // Also what was written before it stopped is there now.
    for (const queryKey of [["tree", vault], ["vaults"], ["links"], ["jobs"]]) void queryClient.invalidateQueries({ queryKey });
    await queryClient.invalidateQueries({ queryKey: ["document", job.id] });
    setSaving(null);
  };

  const tab = (value: DocumentForm, label: string) => (
    <button
      type="button"
      aria-pressed={form === value}
      disabled={!!begun || busy}
      onClick={() => {
        setForm(value);
        setShown(0);
      }}
      className={`${tabClass(form === value)} disabled:opacity-60`}
    >
      {label}
    </button>
  );

  return (
    <>
      <p className="text-text-body">
        {begun && !busy ? t("ai.documents.page.begun") : t("ai.documents.page.look")} {t("ai.documents.page.keptUntil", { date: until })}
      </p>
      {draft.unread.length > 0 && <p className="text-text">{t("ai.documents.page.unread", { pages: list.format(draft.unread.map(String)) })}</p>}
      <div className="flex flex-wrap items-end gap-3">
        {draft.folder && draft.note && (
          <div role="group" aria-label={t("ai.documents.page.saveAs")} className="flex w-full gap-1 rounded-[10px] border border-line p-1 sm:w-auto">
            {tab("note", t("ai.documents.page.oneNote"))}
            {tab("folder", t("ai.documents.page.perChapter", { n: draft.folder.length }))}
          </div>
        )}
        <div className="flex min-w-48 flex-1 flex-col gap-1.5">
          <label htmlFor={`${id}-folder`} className={labelClass}>
            {t("shell.move.folder")}
          </label>
          <select id={`${id}-folder`} value={folder} disabled={!!begun || busy} onChange={(e) => setFolder(e.target.value)} className={inputClass}>
            {(folders.includes(folder) ? folders : [folder, ...folders]).map((path) => (
              <option key={path} value={path}>
                {folderLabel(path)}
              </option>
            ))}
          </select>
        </div>
      </div>
      {draft.pictures > 0 && <p className="text-sm text-text-body">{t("ai.documents.page.pictures", { n: draft.pictures })}</p>}
      {problem && <FormError>{problem}</FormError>}
      <div className="flex flex-wrap items-center gap-2">
        <button ref={saveButton} type="button" disabled={busy} onClick={() => void save()} className={accentButtonClass}>
          {t("ai.documents.page.save")}
        </button>
        <button type="button" disabled={busy} onClick={onDiscard} className={secondaryButtonClass}>
          {t("ai.result.discard")}
        </button>
        <span role="status" className="text-sm text-text-body">
          {saving && saving.total > 0 ? t("ai.documents.page.saving", { done: saving.done, total: saving.total }) : busy && t("drives.files.edit.saving")}
        </span>
      </div>
      <div className={`flex flex-1 flex-col gap-3 ${notes.length > 1 ? "lg:flex-row" : ""}`}>
        {notes.length > 1 && (
          <ul aria-label={t("ai.documents.page.notes")} className="flex max-h-40 flex-none flex-col gap-0.5 overflow-y-auto lg:sticky lg:top-4 lg:max-h-[70dvh] lg:w-56 lg:self-start">
            {notes.map((n, i) => (
              <li key={n.name}>
                <button
                  type="button"
                  aria-current={n === note}
                  onClick={() => setShown(i)}
                  className={`min-h-9 w-full rounded-[8px] px-2 py-1 text-left text-sm [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-accent ${n === note ? "bg-raised font-medium text-text" : "text-text-body hover:bg-surface-2"}`}
                >
                  {n.name}
                </button>
              </li>
            ))}
          </ul>
        )}
        <section key={note.name} aria-label={note.name} className="min-w-0 flex-1 rounded-[12px] border border-line bg-bg px-4 py-3">
          <MarkdownView source={note.text} links={undefined} tasksDisabled onToggleTask={noop} onCreateMissing={noop} tagsStill />
        </section>
      </div>
    </>
  );
}

function AskDiscard({ error, pending, onDiscard, onClose }: { error: unknown; pending: boolean; onDiscard(): void; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onClose);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-3 sm:items-center">
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} className="k-sheet flex w-full max-w-md flex-col gap-3 rounded-[16px] border border-line bg-surface p-[1.125rem]">
        <h2 id={`${id}-title`} className="text-[1.25rem] font-bold text-text">
          {t("ai.documents.page.ask.title")}
        </h2>
        <p className="text-text-body">{t("ai.documents.page.ask.text")}</p>
        {!!error && <FormError>{errorText(error)}</FormError>}
        <div className="mt-1 flex gap-2.5">
          <button type="button" data-autofocus onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
            {t("ai.documents.page.ask.keep")}
          </button>
          <button type="button" disabled={pending} onClick={onDiscard} className={`${dangerButtonClass} flex-1`}>
            {t("ai.result.discard")}
          </button>
        </div>
      </div>
    </div>
  );
}
