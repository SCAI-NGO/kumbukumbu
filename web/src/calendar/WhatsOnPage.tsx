// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import { errorText } from "../api/error-text";
import { levelOf, mayChange, useVaults } from "../api/notes";
import { calendarUrl } from "../api/paths";
import { FormError } from "../components/form";
import type { DataItem } from "../components/list/items";
import { StatusPill } from "../components/list/ListRow";
import ListView from "../components/list/ListView";
import { useDiscreet } from "../discreet/state";
import { formatLocale } from "../i18n/i18n";
import NeedsConnection from "../offline/NeedsConnection";
import { useNoteHref } from "../shell/openInPane";
import { useEditor } from "../state/editor";
import { useInWindow } from "../windows/context";
import { agendaGroup, agendaHeading, agendaMeta, AGENDA, timeLabel, vaultBar } from "./agenda";
import { useWhatsOn, type EntryView, type WhatsOnView } from "./api";
import { cameFromHere, withCameFrom } from "./backLink";
import { useClosing } from "./ClosedToast";
import { addDays, dayHeading } from "./dates";
import { dayLevelOf, dayWord } from "./dayLevels";
import { closable, movable, StateWord } from "./EntryItem";
import LaterMenu, { useMoved, type Moved } from "./LaterMenu";
import { useDays } from "./preferences";
import TaskCheckbox from "./TaskCheckbox";
import WhatsOnTasks from "../tasks/WhatsOnTasks";
import WatchedSection from "../watch/WatchedSection";
import ProposalsWaiting from "../proposals/ProposalsWaiting";

/**
 * `/me/whats-on`, a tab of the Me window: what is on over every vault the session shows (spec §7.6), as an agenda
 * (UX package spec §11.12): grouped by day, Overdue first and only when there is any; a search and the tags as chips.
 * Each row with its time, its vault's bar and its folder, and ✓ and Later on an open to-do where she may write. At the
 * bottom, the dates that couldn't be read, if any.
 */
export default function WhatsOnPage() {
  const { t } = useTranslation();
  const shown = useDiscreet((s) => s.revealed);
  const whatsOn = useWhatsOn();
  // Afresh as the reveal starts or ends: the chips chosen and words typed may name what is hidden now.
  return (
    <NeedsConnection sentence={t("calendar.whatsOn.needsConnection")}>
      {whatsOn.isPending && <p className="text-sm text-muted">{t("calendar.loading")}</p>}
      {whatsOn.isError && <p className="text-text">{errorText(whatsOn.error)}</p>}
      {whatsOn.data && <WhatsOn key={shown ? "shown" : "hidden"} view={whatsOn.data} />}
    </NeedsConnection>
  );
}

function WhatsOn({ view }: { view: WhatsOnView }) {
  const { t } = useTranslation();
  const closing = useClosing();
  const moving = useMoved();
  const [problem, setProblem] = useState<string | null>(null);
  const noteHref = useNoteHref();
  const location = useLocation();
  // In What's on's window the note takes the window's place in the history.
  const inWindow = useInWindow();
  const vaults = useVaults();
  const days = useDays();
  const activeVault = useEditor((s) => s.activeVault);
  const say = (text: string | null) => {
    closing.setProblem(null);
    setProblem(text);
  };
  const onMoved = (moved: Moved) => {
    closing.dismiss();
    moving.onMoved(moved);
  };
  const done = (entry: EntryView) => {
    setProblem(null);
    moving.dismiss();
    closing.close(entry);
  };
  // What's on spans vaults of different roles; while the list is unknown the controls stay, the server refuses anyway.
  const writable = (entry: EntryView) => !vaults.data || mayChange(levelOf(vaults.data.find((v) => v.name === entry.vault)), entry.path);

  const rank = (entry: EntryView) => AGENDA.indexOf(agendaGroup(entry, view.today));
  const items: DataItem[] = [...view.items]
    .sort((a, b) => rank(a) - rank(b))
    .map((entry) => {
      const may = writable(entry);
      return {
        id: entry.path,
        title: entry.title,
        href: { to: noteHref(entry.path), replace: inWindow, state: withCameFrom(undefined, cameFromHere(location)) },
        lead: (
          <>
            {may && closable(entry) && <TaskCheckbox closed={false} title={entry.title} onChange={() => done(entry)} />}
            <span className="w-24 flex-none font-mono text-[0.8125rem] text-text-body">{timeLabel(entry, view.today)}</span>
            <span aria-hidden data-vault-bar className={`h-8 w-1 flex-none rounded-full ${vaultBar(entry.vault)}`} />
          </>
        ),
        detail: <StateLine entry={entry} />,
        meta: agendaMeta(entry),
        tags: entry.tags,
        searchText: entry.vault,
        group: agendaHeading(agendaGroup(entry, view.today)),
        badge:
          entry.kind === "task" || (may && movable(entry)) ? (
            <span className="flex flex-none items-center gap-1">
              {entry.kind === "task" && <StatusPill label={t("calendar.whatsOn.task")} tone="neutral" />}
              {may && movable(entry) && <LaterMenu entry={entry} onProblem={say} onMoved={onMoved} />}
            </span>
          ) : undefined,
      };
    });

  const tomorrow = dayWord(dayLevelOf(days, addDays(view.today, 1)));
  const groupHeading = (group: string) =>
    group === agendaHeading("Overdue") ? (
      <span className="text-danger">{group}</span>
    ) : group === agendaHeading("Tomorrow") && tomorrow ? (
      t("calendar.whatsOn.withLevel", { group, level: tomorrow })
    ) : (
      group
    );
  const calendarVault = activeVault ?? vaults.data?.[0]?.name ?? view.items[0]?.vault;
  const unread = view.couldntReadVaults[0];
  // `w-full`: under the window's flex column with auto margins a list without a width shrinks to nothing, a title one
  // character a line (#495).
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <ProposalsWaiting />
      {(problem ?? closing.problem) && <FormError>{problem ?? closing.problem}</FormError>}
      <ListView
        title={t("calendar.whatsOn.title")}
        things={t("calendar.whatsOn.things")}
        items={items}
        empty={t("calendar.whatsOn.empty")}
        groupHeading={groupHeading}
        action={
          <span className="flex flex-wrap items-center gap-3 text-[0.875rem]">
            <span className="text-text-body">{dayHeading(view.today)}</span>
            {calendarVault && (
              <Link to={calendarUrl(calendarVault)} replace className="inline-flex min-h-11 items-center rounded-[8px] border border-line px-3 font-medium text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent">
                {t("calendar.whatsOn.openCalendar")}
              </Link>
            )}
          </span>
        }
      />
      <WhatsOnTasks />
      <WatchedSection />
      {view.couldntRead > 0 && unread && (
        <p className="text-sm">
          <Link to={`${calendarUrl(unread)}#couldnt-read`} replace className="inline-flex min-h-12 items-center font-medium text-accent-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-accent">
            {t("calendar.whatsOn.couldntRead", { count: view.couldntRead, n: view.couldntRead.toLocaleString(formatLocale()) })}
          </Link>
        </p>
      )}
      {closing.toast}
      {moving.toast}
    </div>
  );
}

/** The state where it says more than the section does: overdue and for how long, until when, before its time. */
function StateLine({ entry }: { entry: EntryView }) {
  if (!entry.span) return null;
  return (
    <span className="flex flex-wrap items-center gap-x-2 text-sm">
      <StateWord entry={entry} />
    </span>
  );
}
