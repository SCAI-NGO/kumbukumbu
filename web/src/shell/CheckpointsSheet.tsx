// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState, type FormEvent } from "react";
import { Trans, useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { errorText } from "../api/error-text";
import { useCheckpoints, useCreateCheckpoint, usePreviewCheckpoint, useRemoveCheckpoint, useRestoreCheckpoint, type CheckpointEntry, type RestorePreview } from "../api/history";
import { checkpointUrl, shownPath } from "../api/paths";
import { FormError, inputClass, labelClass, secondaryButtonClass } from "../components/form";
import { Sheet, timeText } from "../components/Sheet";
import { checkpointExportUrl } from "../data/exportUrl";
import { useExport } from "../data/useExport";
import { formatLocale, i18n } from "../i18n/i18n";
import { ago } from "../note/AgentBanner";
import { useEditor } from "../state/editor";
import { StepUpField, useStepUp } from "../twoFactor/stepUp";

/** As the server's rule: letters, digits, '.', '-' and '_', starting with a letter or digit, at most 64. */
const NAME = /^[\p{L}\p{N}][\p{L}\p{N}._-]{0,63}$/u;

const smallButton =
  "min-h-11 flex-1 rounded-[10px] border border-line px-3 text-sm font-medium text-accent-text disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent";
const dangerButton =
  "min-h-11 flex-1 rounded-[10px] bg-accent px-4 font-medium text-on-accent disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

type Step = { kind: "list" } | { kind: "restore"; checkpoint: CheckpointEntry } | { kind: "remove"; checkpoint: CheckpointEntry } | { kind: "export"; checkpoint: CheckpointEntry };

/**
 * The vault's named checkpoints: make one of the whole vault, restore one (after a preview of exactly what it
 * changes), remove one (for good). One dialog for every step, so the focus stays in it.
 */
export default function CheckpointsSheet({ vault, onClose }: { vault: string; onClose(): void }) {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>({ kind: "list" });
  const [done, setDone] = useState<string | null>(null);
  const back = () => setStep({ kind: "list" });

  if (step.kind === "restore") {
    return (
      <Sheet title={t("shell.checkpoints.restoreTitle", { name: step.checkpoint.name })} onClose={onClose} onBack={back} backLabel={t("shell.checkpoints.all")}>
        <RestoreStep
          vault={vault}
          checkpoint={step.checkpoint}
          onBack={back}
          onDone={(message) => {
            setDone(message);
            back();
          }}
        />
      </Sheet>
    );
  }
  if (step.kind === "export") {
    return (
      <Sheet title={t("shell.vaultMenu.exportTitle", { vault: step.checkpoint.name })} onClose={onClose} onBack={back} backLabel={t("shell.checkpoints.all")}>
        <ExportStep vault={vault} checkpoint={step.checkpoint} onBack={back} onDone={back} />
      </Sheet>
    );
  }
  if (step.kind === "remove") {
    return (
      <Sheet title={t("shell.checkpoints.removeTitle", { name: step.checkpoint.name })} onClose={onClose} onBack={back} backLabel={t("shell.checkpoints.all")}>
        <RemoveStep
          vault={vault}
          checkpoint={step.checkpoint}
          onBack={back}
          onDone={() => {
            setDone(t("shell.checkpoints.removed", { name: step.checkpoint.name }));
            back();
          }}
        />
      </Sheet>
    );
  }
  return (
    <Sheet title={t("shell.checkpoints.title")} onClose={onClose}>
      <ListStep
        vault={vault}
        onClose={onClose}
        done={done}
        onRestore={(checkpoint) => setStep({ kind: "restore", checkpoint })}
        onRemove={(checkpoint) => setStep({ kind: "remove", checkpoint })}
        onExport={(checkpoint) => setStep({ kind: "export", checkpoint })}
      />
    </Sheet>
  );
}

function ListStep({
  vault,
  onClose,
  done,
  onRestore,
  onRemove,
  onExport,
}: {
  vault: string;
  onClose(): void;
  done: string | null;
  onRestore(c: CheckpointEntry): void;
  onRemove(c: CheckpointEntry): void;
  onExport(c: CheckpointEntry): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const navigate = useNavigate();
  const checkpoints = useCheckpoints(vault);
  const create = useCreateCheckpoint(vault);
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const list = checkpoints.data?.checkpoints ?? [];
  const limit = Number(checkpoints.data?.limit ?? 0);
  const full = !!checkpoints.data && list.length >= limit;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setProblem(null);
    const wanted = name.trim();
    if (!NAME.test(wanted)) return setProblem(t("shell.checkpoints.badName"));
    if (list.some((c) => c.name === wanted)) return setProblem(t("shell.checkpoints.exists", { name: wanted }));
    create.mutate(wanted, { onSuccess: () => setName("") });
  };

  return (
    <>
      <p className="text-sm text-text-body">
        {t("shell.checkpoints.lead", { vault })}
      </p>
      {done && (
        <p role="status" className="rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-sm text-text">
          {done}
        </p>
      )}
      <form onSubmit={submit} className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-name`} className={labelClass}>
          {t("shell.checkpoints.new")}
        </label>
        <div className="flex gap-2">
          <input
            id={`${id}-name`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("shell.checkpoints.example")}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={64}
            disabled={full}
            className={`${inputClass} min-w-0 flex-1`}
          />
          <button type="submit" disabled={create.isPending || full || name.trim() === ""} className={`${secondaryButtonClass} flex-none`}>
            {t("shell.checkpoints.make")}
          </button>
        </div>
        {full && <p className="text-sm text-muted">{t("shell.checkpoints.full", { vault, n: limit.toLocaleString(formatLocale()) })}</p>}
        {problem && <FormError>{problem}</FormError>}
        {create.isError && <FormError>{errorText(create.error)}</FormError>}
      </form>
      {checkpoints.isPending && <p className="text-sm text-muted">{t("shell.checkpoints.loading")}</p>}
      {checkpoints.isError && <FormError>{errorText(checkpoints.error)}</FormError>}
      {checkpoints.data && (
        <p className="text-sm text-muted">
          {t("shell.checkpoints.of", { n: list.length.toLocaleString(formatLocale()), limit: limit.toLocaleString(formatLocale()) })}
        </p>
      )}
      {list.length > 0 && (
        <ul aria-label={t("shell.checkpoints.title")} className="flex flex-col gap-1.5">
          {list.map((c) => (
            <li key={c.name} className="flex flex-col gap-1.5 rounded-[12px] border border-line bg-surface-2 px-3.5 py-2.5">
              <div className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate font-mono font-medium text-text">{c.name}</span>
                <span className="flex-none text-[0.75rem] text-dim">{ago(c.createdAt)}</span>
              </div>
              <p className="text-sm text-muted">
                {c.scope} · {count(Number(c.notes), "note")}
                {Number(c.attachments ?? 0) > 0 && ` · ${count(Number(c.attachments), "file")}`} · {t("shell.checkpoints.madeBy", { when: timeText(c.createdAt), who: c.createdBy })}
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  aria-label={t("shell.archive.openName", { name: c.name })}
                  onClick={() => {
                    onClose();
                    useEditor.getState().setOverlay("none");
                    navigate(checkpointUrl(vault, c.name));
                  }}
                  className={smallButton}
                >
                  {t("common.open")}
                </button>
                <button type="button" aria-label={t("shell.checkpoints.exportName", { name: c.name })} onClick={() => onExport(c)} className={smallButton}>
                  {t("commands.vault.export")}
                </button>
              </div>
              <div className="flex gap-2">
                <button type="button" aria-label={t("shell.archive.restoreName", { name: c.name })} onClick={() => onRestore(c)} className={smallButton}>
                  {t("shell.checkpoints.restore")}
                </button>
                <button type="button" aria-label={t("shell.checkpoints.removeName", { name: c.name })} onClick={() => onRemove(c)} className={smallButton}>
                  {t("shell.checkpoints.remove")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const count = (n: number, noun: "note" | "file" | "link") => i18n.t(`shell.checkpoints.count.${noun}`, { count: n, n: n.toLocaleString(formatLocale()) });

/** What the preview says, file by file: what happens to it. */
function changeText(c: RestorePreview["changes"][number]) {
  const t = i18n.t;
  const lines = c.added !== null && c.removed !== null ? ` ${t("shell.checkpoints.change.lines", { added: c.added, removed: c.removed })}` : "";
  switch (c.kind) {
    case "changed":
      return c.fileKind === "image" || c.fileKind === "pdf" || c.fileKind === "file" ? t("shell.checkpoints.change.fileBack") : `${t("shell.checkpoints.change.text")}${lines}`;
    case "back":
      return t(c.fileKind === "folder" ? "shell.checkpoints.change.folderBack" : "shell.checkpoints.change.back");
    case "trash":
      return t(c.fileKind === "folder" ? "shell.checkpoints.change.folderTrash" : "shell.checkpoints.change.trash");
    default:
      return `${t("shell.checkpoints.change.moves", { from: c.from ? shownPath(c.from) : String(c.from) })}${lines}`;
  }
}

function RestoreStep({ vault, checkpoint, onBack, onDone }: { vault: string; checkpoint: CheckpointEntry; onBack(): void; onDone(message: string): void }) {
  const { t } = useTranslation();
  const preview = usePreviewCheckpoint(vault, checkpoint.name);
  const restore = useRestoreCheckpoint(vault, checkpoint.name);
  const data = preview.data;
  const changes = data?.changes ?? [];
  const rewritten = Number(data?.rewrittenLinks ?? 0);
  // Said as notes while only notes change, else as files (notes, images and PDFs alike).
  const noun = changes.every((c) => c.fileKind === "note" || !c.fileKind) ? "note" : "file";
  // The articles it leaves as they are, as only their source writes their text (external notes design §8).
  const skipped = data?.skipped ?? [];

  return (
    <>
      <p className="text-sm text-text-body">
        {t("shell.checkpoints.made", { when: timeText(checkpoint.createdAt), who: checkpoint.createdBy, scope: checkpoint.scope })}
      </p>
      {preview.isPending && <p className="text-sm text-muted">{t("shell.checkpoints.working")}</p>}
      {preview.isError && <FormError>{errorText(preview.error)}</FormError>}
      {data && changes.length === 0 && skipped.length === 0 && <p className="text-text-body">{t("shell.checkpoints.matches", { scope: data.scope })}</p>}
      {data && changes.length > 0 && (
        <>
          <div role="note" className="flex flex-col gap-2 rounded-[12px] border border-accent bg-surface-2 p-3 text-text-body">
            <p>
              <Trans i18nKey="shell.checkpoints.restoreLead" values={{ scope: data.scope }} components={{ strong: <strong className="text-text" /> }} />{" "}
              {t(noun === "note" ? "shell.checkpoints.notesChange" : "shell.checkpoints.filesChange", { count: changes.length, n: changes.length.toLocaleString(formatLocale()) })}
            </p>
            <ul aria-label={t("shell.checkpoints.whatChanges")} className="flex max-h-60 flex-col gap-1 overflow-y-auto">
              {changes.map((c) => (
                <li key={`${c.kind}-${c.path}`} className="text-sm">
                  <span className="font-mono text-[0.75rem] text-text">{shownPath(c.path)}</span> {changeText(c)}
                </li>
              ))}
            </ul>
            {rewritten > 0 && (
              <p className="text-sm">
                {t("shell.checkpoints.rewritten", { links: count(rewritten, "link"), notes: data.rewrittenIn.join(", ") })}
              </p>
            )}
            {data.broken.length > 0 && (
              <div className="text-sm">
                <p>{t("shell.checkpoints.broken", { count: data.broken.length })}</p>
                <ul className="mt-1 flex flex-col gap-0.5 font-mono text-[0.75rem]">
                  {data.broken.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
              </div>
            )}
            <p className="text-sm">
              {t("shell.checkpoints.nothingLost")}
            </p>
          </div>
          {restore.isError && <FormError>{errorText(restore.error)}</FormError>}
        </>
      )}
      {skipped.length > 0 && (
        <div className="text-sm text-text-body">
          <p>{t("shell.checkpoints.skipped", { count: skipped.length })}</p>
          <ul aria-label={t("shell.checkpoints.skippedList")} className="mt-1 flex flex-col gap-0.5 font-mono text-[0.75rem]">
            {skipped.map((path) => (
              <li key={path}>{path}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex gap-2.5">
        <button type="button" onClick={onBack} className={`${secondaryButtonClass} flex-1`}>
          {t("common.cancel")}
        </button>
        {data?.plan && (
          <button type="button" disabled={restore.isPending} onClick={() => restore.mutate(data.plan!, { onSuccess: (r) => onDone(sentence(r.message)) })} className={dangerButton}>
            {t("shell.checkpoints.restoreCount", { what: count(changes.length, noun) })}
          </button>
        )}
      </div>
    </>
  );
}

/** The server's lower-case message as a sentence. */
const sentence = (message: string) => message[0].toUpperCase() + message.slice(1) + ".";

/** The password first: the ZIP holds the checkpoint's notes as plain text, outside Kumbu²'s encryption. */
function ExportStep({ vault, checkpoint, onBack, onDone }: { vault: string; checkpoint: CheckpointEntry; onBack(): void; onDone(): void }) {
  const { t } = useTranslation();
  const stepUp = useStepUp();
  const exporting = useExport();
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (stepUp.filled && (await exporting.start(checkpointExportUrl(vault, checkpoint.name), stepUp.body))) onDone();
      }}
      className="flex flex-col gap-4"
    >
      <p className="text-text-body">{t("shell.checkpoints.zip")}</p>
      <StepUpField stepUp={stepUp} passwordLabel={t("shell.deleteVault.password")} />
      {exporting.error && <FormError>{exporting.error}</FormError>}
      <div className="flex gap-2.5">
        <button type="button" onClick={onBack} className={`${secondaryButtonClass} flex-1`}>
          {t("common.cancel")}
        </button>
        <button type="submit" disabled={!stepUp.filled || exporting.pending} className={dangerButton}>
          {t("shell.checkpoints.export")}
        </button>
      </div>
    </form>
  );
}

function RemoveStep({ vault, checkpoint, onBack, onDone }: { vault: string; checkpoint: CheckpointEntry; onBack(): void; onDone(): void }) {
  const { t } = useTranslation();
  const remove = useRemoveCheckpoint(vault);
  return (
    <>
      <p role="note" className="rounded-[12px] border border-accent bg-surface-2 p-3 text-text-body">
        <Trans i18nKey="shell.checkpoints.permanent" components={{ strong: <strong className="text-text" /> }} />
      </p>
      {remove.isError && <FormError>{errorText(remove.error)}</FormError>}
      <div className="flex gap-2.5">
        <button type="button" onClick={onBack} className={`${secondaryButtonClass} flex-1`}>
          {t("common.cancel")}
        </button>
        <button type="button" disabled={remove.isPending} onClick={() => remove.mutate(checkpoint.name, { onSuccess: onDone })} className={dangerButton}>
          {t("shell.checkpoints.removeForGood")}
        </button>
      </div>
    </>
  );
}
