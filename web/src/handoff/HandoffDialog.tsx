// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { titleOf } from "../api/paths";
import { dangerGhostButtonClass, FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { useErrorTextFor } from "../discreet/errorText";
import { useGoneWithVaults } from "../discreet/state";
import { useDialog } from "../hooks/useDialog";
import { formatLocale } from "../i18n/i18n";
import { ago } from "../note/AgentBanner";
import { useHandoff, useHandoffAction, type HandoffView } from "./api";
import { closeHandoff, useHandoffDialog } from "./store";

/** The open hand-off dialog, if any: rendered once by the shell, opened from anywhere with `openHandoff`. */
export default function HandoffDialogHost() {
  const { path, suggestion } = useHandoffDialog();
  const gone = useGoneWithVaults(path);
  // A note of a vault hidden again goes with it: the dialog names it.
  if (!path || gone) return null;
  return <HandoffDialog key={path} path={path} suggestion={suggestion} />;
}

function HandoffDialog({ path, suggestion }: { path: string; suggestion?: string }) {
  const { t } = useTranslation();
  const handoff = useHandoff(path);
  const errorTextOf = useErrorTextFor(path);
  if (handoff.isPending) return null;
  if (handoff.isError)
    return (
      <Frame title={titleOf(path)} onClose={closeHandoff}>
        <FormError>{errorTextOf(handoff.error)}</FormError>
        <div className="flex gap-2.5">
          <button type="button" onClick={closeHandoff} className={`${secondaryButtonClass} flex-1`}>
            {t("common.close")}
          </button>
        </div>
      </Frame>
    );
  return <HandoffForm path={path} view={handoff.data} suggestion={suggestion} />;
}

/**
 * Hand to agent… (ADR 0100): what the agent is to do with the note, and where the hand-off stands. A note without one
 * gets its task (`suggestion` filled in); an open one shows who asked and since when, its task to change or Withdraw;
 * a done one who did it, on which day, and what, to Clear or Hand off again. Read-only, it only shows.
 */
function HandoffForm({ path, view, suggestion }: { path: string; view: HandoffView; suggestion?: string }) {
  const { t } = useTranslation();
  const id = useId();
  const action = useHandoffAction();
  const errorTextOf = useErrorTextFor(path);
  const [task, setTask] = useState(view.task ?? suggestion ?? "");
  const [problem, setProblem] = useState<ReactNode>(null);
  const state = !view.task ? "none" : view.done ? "done" : "open";
  const trimmed = task.trim();
  // An open hand-off saves only a changed task; a done one is handed off again as it is, or changed.
  const ready = trimmed.length > 0 && (state !== "open" || trimmed !== view.task);

  const run = async (request: Parameters<typeof action.mutateAsync>[0]) => {
    setProblem(null);
    try {
      await action.mutateAsync(request);
      closeHandoff();
    } catch (err) {
      setProblem(errorTextOf(err));
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready && view.canWrite) void run({ kind: "set", path, task: trimmed });
  };

  return (
    <Frame title={t(state === "none" ? "handoff.title" : state === "open" ? "handoff.titleOpen" : "handoff.titleDone")} note={titleOf(path)} onClose={closeHandoff} onSubmit={submit}>
      {state !== "none" && <Status view={view} />}
      {view.canWrite ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-task`} className={labelClass}>
            {t("handoff.task")}
          </label>
          <textarea
            id={`${id}-task`}
            data-autofocus
            value={task}
            onChange={(e) => setTask(e.target.value)}
            rows={4}
            maxLength={4000}
            aria-describedby={`${id}-hint`}
            className={`${inputClass} h-auto py-2`}
          />
          <span id={`${id}-hint`} className="text-sm text-muted">
            {t(state === "none" || view.requestedBy?.own ? "handoff.hint" : "handoff.hintOthers")}
          </span>
        </div>
      ) : (
        <p className="text-text-body">{t("handoff.readOnly")}</p>
      )}
      {problem && <FormError>{problem}</FormError>}
      {view.canWrite && state !== "none" && (
        <button type="button" disabled={action.isPending} onClick={() => void run({ kind: "remove", path })} className={`${dangerGhostButtonClass} self-start`}>
          {t(state === "open" ? "handoff.withdraw" : "handoff.clear")}
        </button>
      )}
      <div className="flex gap-2.5">
        <button type="button" onClick={closeHandoff} className={`${secondaryButtonClass} flex-1`}>
          {t(view.canWrite ? "common.cancel" : "common.close")}
        </button>
        {view.canWrite && (
          <button type="submit" disabled={action.isPending || !ready} className={`${primaryButtonClass} flex-1`}>
            {t(state === "none" ? "handoff.hand" : state === "open" ? "handoff.save" : "handoff.again")}
          </button>
        )}
      </div>
    </Frame>
  );
}

/** Who asked and since when; for a done one also who did it, on which day, and what it says it did. The person herself is
 * "you"; her agents and devices, and others in a shared vault, by the names the server gives them. A task someone else
 * set or changed isn't hers though she wrote its line last (ADR 0157): it says so, without "you". */
function Status({ view }: { view: HandoffView }) {
  const { t } = useTranslation();
  const day = view.done && /^\d{4}-\d{2}-\d{2}$/.test(view.done) ? new Intl.DateTimeFormat(formatLocale(), { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${view.done}T00:00:00Z`)) : view.done;
  const asked = view.requestedBy;
  const did = view.doneBy;
  return (
    <div role="status" className="flex flex-col gap-2 rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-sm text-text-body">
      <p>
        {!asked
          ? t("handoff.askedByUnknown")
          : asked.kind === "self"
            ? asked.own
              ? t("handoff.askedByYou", { when: ago(asked.at) })
              : t("handoff.askedByOthers")
            : t("handoff.askedBy", { who: asked.display, when: ago(asked.at) })}
        {!view.done && <> {t("handoff.waiting")}</>}
      </p>
      {view.done && (
        <p className="font-medium text-text">
          {did && did.kind !== "self" ? t("handoff.doneBy", { who: did.display, day }) : t(did ? "handoff.doneByYou" : "handoff.done", { day })}
        </p>
      )}
      {view.reply && <p className="border-l-2 border-accent pl-2 whitespace-pre-wrap text-text">{view.reply}</p>}
    </div>
  );
}

function Frame({ title, note, onClose, onSubmit, children }: { title: string; note?: string; onClose(): void; onSubmit?(e: FormEvent): void; children: ReactNode }) {
  const id = useId();
  const dialog = useDialog<HTMLFormElement>(onClose);
  return (
    <div className="absolute inset-0 z-40 flex items-end justify-center bg-black/55 p-3 sm:items-center">
      <form
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onSubmit={onSubmit ?? ((e) => e.preventDefault())}
        className="k-sheet flex max-h-[90dvh] w-full max-w-md flex-col gap-4 overflow-y-auto rounded-[16px] border border-line bg-surface p-[1.125rem] pb-[max(18px,env(safe-area-inset-bottom))]"
      >
        <div>
          <h2 id={`${id}-title`} className="text-[1.25rem] font-bold break-words text-text">
            {title}
          </h2>
          {note && <p className="truncate text-sm text-muted">{note}</p>}
        </div>
        {children}
      </form>
    </div>
  );
}
