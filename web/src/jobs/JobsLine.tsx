// SPDX-License-Identifier: AGPL-3.0-or-later
import { CircleAlert, LoaderCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { formatLocale } from "../i18n/i18n";
import { useOffline } from "../offline/mode";
import { useJobs, type Job } from "./api";

const runs = (j: Job) => j.state === "running";

/**
 * What the sidebar says of the background jobs (background jobs design §5): how many need her, but for files that
 * couldn't be indexed (a file a provider refuses for good would stand here for ever), else how many run; null
 * for none, and while the server can't be asked. One that waits isn't being worked on, and a paused one would stand there for
 * weeks, with nothing she can do.
 */
export function useJobsNotice(): { needs: boolean; count: number } | null {
  const offline = useOffline();
  const asked = useJobs({ enabled: !offline, busy: 5_000, idle: 60_000, isBusy: runs });
  const jobs = offline || asked.isError ? [] : (asked.data ?? []);
  const needs = jobs.filter((j) => j.needsYou && !(j.kind === "semantic-search" && j.state === "failed")).length;
  const count = needs || jobs.filter(runs).length;
  return count > 0 ? { needs: needs > 0, count } : null;
}

/** The sidebar's line to the jobs, only while there is something to say. */
export function JobsLine({ className, onClick }: { className: string; onClick(): void }) {
  const { t } = useTranslation();
  const notice = useJobsNotice();
  if (!notice) return null;
  const n = notice.count.toLocaleString(formatLocale());
  return (
    <Link to="/me/jobs" onClick={onClick} className={className}>
      {notice.needs ? <CircleAlert size={16} aria-hidden className="flex-none text-warning" /> : <LoaderCircle size={16} aria-hidden className="flex-none text-muted motion-safe:animate-spin" />}
      <span className="flex-1">{notice.needs ? t("jobs.side.needs", { count: notice.count, n }) : t("jobs.side.working")}</span>
      {!notice.needs && <span className="text-[0.8125rem] tabular-nums text-muted">{n}</span>}
    </Link>
  );
}

/** The same on the closed header of the drawer's section that holds the line: a dot, in words for a screen reader. */
export function JobsDot() {
  const { t } = useTranslation();
  const notice = useJobsNotice();
  if (!notice) return null;
  return (
    <span className="inline-flex items-center">
      <span aria-hidden className={`size-2 rounded-full ${notice.needs ? "bg-warning" : "bg-accent"}`} />
      <span className="sr-only">{notice.needs ? t("jobs.side.needs", { count: notice.count, n: notice.count.toLocaleString(formatLocale()) }) : t("jobs.side.working")}</span>
    </span>
  );
}
