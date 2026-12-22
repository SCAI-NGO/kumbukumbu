// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useId, useState, type ReactNode } from "react";
import { CircleAlert, FileCheck, Hourglass, LoaderCircle, Pause } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { documentReason } from "../ai/documents/reasons";
import { errorText } from "../api/error-text";
import { FormError, secondaryButtonClass } from "../components/form";
import { showDriveDialog, useDriveDialog } from "../drives/files";
import { formatLocale } from "../i18n/i18n";
import { useOffline } from "../offline/mode";
import { useJobFiles, useJobs, useRetry, type Job } from "./api";

const number = (n: number) => n.toLocaleString(formatLocale());

const SECTIONS = ["needs", "running", "waiting", "paused"] as const;
/** What asks something of her comes first; what ended waits for her too, until it is cleared. */
const sectionOf = (j: Job): (typeof SECTIONS)[number] => (j.needsYou || j.state === "failed" || j.state === "done" ? "needs" : j.state);

const keyOf = (j: Job) => j.id ?? `${j.kind}:${j.vault}:${j.state === "failed"}`;

function StateIcon({ job }: { job: Job }) {
  const icon = "mt-0.5 flex-none";
  if (job.state === "failed") return <CircleAlert size={18} aria-hidden className={`${icon} text-warning`} />;
  if (job.state === "done") return <FileCheck size={18} aria-hidden className={`${icon} text-success`} />;
  if (job.state === "paused") return <Pause size={18} aria-hidden className={`${icon} text-muted`} />;
  if (job.state === "waiting") return <Hourglass size={18} aria-hidden className={`${icon} text-muted`} />;
  return <LoaderCircle size={18} aria-hidden className={`${icon} text-accent-text motion-safe:animate-spin`} />;
}

/** What the job does, by its kind; one this app doesn't know yet says only that it is a background job. */
function useKind() {
  const { t } = useTranslation();
  const kinds: Record<string, string> = {
    "semantic-search": t("jobs.kind.semanticSearch"),
    "pdf-text": t("jobs.kind.pdfText"),
    "drive-index": t("jobs.kind.driveIndex"),
    "re-encryption": t("jobs.kind.reEncryption"),
    "pdf-notes": t("jobs.kind.pdfNotes"),
  };
  return (job: Job) => kinds[job.kind] ?? t("jobs.kind.other");
}

/** Why the job waits, goes slowly or stopped, in a sentence. */
function useReason() {
  const { t } = useTranslation();
  return (job: Job): string | null => {
    // What pauses or stops an AI action has its own words.
    const document = job.kind === "pdf-notes" ? documentReason(job.state, job.reason, job.until) : null;
    if (document) return document;
    if (job.kind === "semantic-search" && job.state === "failed") return t("jobs.reason.failed", { n: number(job.left ?? 0) });
    switch (job.reason) {
      case "budget":
        return job.until
          ? t("jobs.reason.budget", { date: new Date(`${job.until}T00:00`).toLocaleDateString(formatLocale(), { day: "numeric", month: "long" }) })
          : null;
      case "rate":
        return t("jobs.reason.rate");
      case "provider-down":
        return t("jobs.reason.providerDown");
      case "key-refused":
        return t("jobs.reason.keyRefused");
      case "settling":
        return t("jobs.reason.settling");
      case "model-preparing":
        return t("jobs.reason.modelPreparing");
      case "sidecar-down":
        return t("jobs.reason.sidecarDown");
      case "next-check":
        return t("jobs.reason.nextCheck");
      case "retry":
        return t("jobs.reason.retry");
      case "unauthorised":
        return t("jobs.reason.unauthorised");
      case "out-of-space":
        return t("jobs.reason.outOfSpace");
      case undefined:
        return job.state === "waiting" ? t("jobs.reason.turn") : null;
      default:
        return null;
    }
  };
}

function Files({ job, id }: { job: Job; id: string }) {
  const { t } = useTranslation();
  const files = useJobFiles(job);
  if (files.isError) return <FormError>{errorText(files.error)}</FormError>;
  if (!files.data) return <p className="text-sm text-muted">{t("common.loading")}</p>;
  const { now, next, more } = files.data;
  if (now.length + next.length === 0) return <p className="text-sm text-muted">{t("jobs.page.queueEmpty")}</p>;
  return (
    <div id={id} className="text-sm">
      <ul className="flex flex-col">
        {now.map((f) => (
          <li key={f} className="border-t border-line py-1.5 break-words text-text">
            {f} <span className="text-muted">· {t("jobs.page.now")}</span>
          </li>
        ))}
        {next.map((f) => (
          <li key={f} className="border-t border-line py-1.5 break-words">
            {f}
          </li>
        ))}
      </ul>
      {more > 0 && <p className="border-t border-line pt-1.5 text-muted">{t("jobs.page.more", { n: number(more) })}</p>}
    </div>
  );
}

function JobCard({ job }: { job: Job }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const id = useId();
  const kind = useKind()(job);
  const reason = useReason()(job);
  const retry = useRetry();
  const { left, total } = job;
  const failed = job.state === "failed";
  const counted = !failed && job.state !== "done" && left !== null;
  const done = total === null || left === null ? null : total - left;
  // Files behind the job, except where it has none, or is about one file it already names.
  const files = !job.path && job.kind !== "re-encryption" && !(job.kind === "drive-index" && job.state !== "running");
  const actions: ReactNode[] = [];
  if (job.kind === "semantic-search" && failed && job.needsYou)
    actions.push(
      <button key="retry" type="button" disabled={retry.isPending} onClick={() => retry.mutate(job.vault)} className={secondaryButtonClass}>
        {t("jobs.page.retry")}
      </button>,
    );
  if (job.kind === "drive-index" && failed)
    actions.push(
      <button key="drive" type="button" onClick={() => showDriveDialog({ kind: "settings", vault: job.vault })} className={secondaryButtonClass}>
        {t("jobs.page.driveSettings")}
      </button>,
    );
  if (job.reason === "key-refused" && job.needsYou)
    actions.push(
      <Link key="key" to="/settings/services/semantic-search" className={`${secondaryButtonClass} inline-flex items-center`}>
        {t("jobs.page.keySettings")}
      </Link>,
    );
  if (job.result)
    actions.push(
      <Link key="result" to={job.result.url} className={`${secondaryButtonClass} inline-flex items-center`}>
        {t(job.result.kind === "draft" ? "jobs.page.review" : job.result.kind === "job" ? "common.open" : "jobs.page.openNote")}
      </Link>,
    );
  return (
    <li className={`flex flex-col gap-2 rounded-[12px] border bg-surface p-3 ${failed ? "border-warning" : "border-line"}`}>
      <div className="flex items-start gap-2.5">
        <StateIcon job={job} />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-text">{kind}</p>
          <p className="text-sm break-words text-text-body">{job.path ? `${job.path} · ${job.vault}` : job.vault}</p>
        </div>
        {counted && (
          <p className="flex-none text-sm tabular-nums text-text">
            {job.kind === "pdf-notes" && done !== null
              ? t("jobs.page.pages", { done: number(done), total: number(total!) })
              : job.kind === "drive-index" && done !== null
                ? t("jobs.page.of", { done: number(done), total: number(total!) })
                : t("jobs.page.left", { n: number(left) })}
          </p>
        )}
      </div>
      {counted && done !== null && total! > 0 && (
        <div role="progressbar" aria-label={`${kind}, ${job.vault}`} aria-valuemin={0} aria-valuemax={total!} aria-valuenow={done} className="h-1.5 overflow-hidden rounded-full bg-surface-2">
          <div className={`h-full rounded-full motion-safe:transition-[width] ${job.state === "running" ? "bg-accent" : "bg-muted"}`} style={{ width: `${(done / total!) * 100}%` }} />
        </div>
      )}
      {reason && <p className="text-sm text-text-body">{reason}</p>}
      {retry.isError && <FormError>{errorText(retry.error)}</FormError>}
      {(actions.length > 0 || files) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {actions}
          {files && (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={open ? id : undefined}
              onClick={() => setOpen(!open)}
              className="min-h-11 text-sm text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent"
            >
              {open ? t("jobs.page.hide") : failed ? t("jobs.page.showFailed") : t("jobs.page.showQueue")}
            </button>
          )}
        </div>
      )}
      {open && files && <Files job={job} id={id} />}
    </li>
  );
}

/** `/me/jobs`, a tab of the Me window: what the server is still doing for her vaults, and why something waits (background jobs design §5). */
export default function JobsPage() {
  const { t } = useTranslation();
  const offline = useOffline();
  const jobs = useJobs({ enabled: !offline, busy: 2_000, idle: 15_000 });
  // The drive's settings closed, the password in them may be right now.
  const { refetch } = jobs;
  const dialog = useDriveDialog((s) => s.open !== null);
  useEffect(() => {
    if (dialog) return () => void refetch();
  }, [dialog, refetch]);
  if (offline) return <p className="text-muted">{t("jobs.page.offline")}</p>;
  if (jobs.isError && !jobs.data) return <FormError>{errorText(jobs.error)}</FormError>;
  if (!jobs.data) return <p className="text-muted">{t("common.loading")}</p>;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[0.8125rem] text-muted">{t("jobs.page.intro")}</p>
      {jobs.isError && <FormError>{errorText(jobs.error)}</FormError>}
      {jobs.data.length === 0 && !jobs.isError && (
        <div className="py-8 text-center">
          <p className="font-medium text-text">{t("jobs.page.emptyTitle")}</p>
          <p className="text-muted">{t("jobs.page.empty")}</p>
        </div>
      )}
      {SECTIONS.map((section) => {
        const shown = jobs.data.filter((j) => sectionOf(j) === section);
        if (shown.length === 0) return null;
        return (
          <section key={section} aria-label={t(`jobs.section.${section}`)} className="flex flex-col gap-2">
            <h3 className="text-sm font-medium text-muted">{t(`jobs.section.${section}`)}</h3>
            <ul className="flex flex-col gap-2">
              {shown.map((j) => (
                <JobCard key={keyOf(j)} job={j} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
