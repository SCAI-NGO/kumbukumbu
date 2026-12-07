// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useVaults } from "../api/notes";
import { errorText } from "../api/error-text";
import { noteUrl } from "../api/paths";
import { usePublishEnabled } from "../api/publications";
import { checkSkillUpdates, shareSkill, useSkills, type SkillView } from "../api/skills";
import { FormError, inputClass, secondaryButtonClass } from "../components/form";
import { searchItems, type DataItem } from "../components/list/items";
import { formatLocale } from "../i18n/i18n";
import { StatusPill } from "../components/list/ListRow";
import { ago } from "../note/AgentBanner";
import { kindBadgeClass } from "../routes/accessList";
import NoSkillsAccess from "./NoSkillsAccess";
import ReviewDialog from "./ReviewDialog";
import { ConfirmShare, SkillLinkReveal } from "./Shared";
import TargetDialog from "./TargetDialog";
import ZipButton from "./ZipButton";

/** A skill as a searchable item: its name, its first sentence, and its description and folder to search as well. */
type Item = DataItem & { skill: SkillView };

const keyOf = (s: SkillView) => `${s.location}/${s.path ?? s.name}`;

/** The description's first sentence, the row's meta: up to the first full stop, question or exclamation mark before a space. */
export const firstSentence = (text: string) => text.trim().match(/^[\s\S]*?[.!?](?=\s|$)/)?.[0] ?? text.trim();

function origin(t: TFunction, s: SkillView): string[] {
  return [
    s.path ? t("skills.installed.fromPath", { path: s.path }) : t("skills.installed.builtIn"),
    ...(s.lastEditor ? [t("skills.installed.lastChangedBy", { name: s.lastEditor })] : []),
    ...(s.byOther ? [t("skills.installed.anotherUser")] : []),
    // The server names a source only where the copy's sealed origin agrees; a claim nothing backs is only a claim.
    ...(s.source ? [t("skills.installed.fromSource", { source: s.source })] : s.sourceUnverified ? [t("skills.installed.unverified")] : []),
    ...(s.shared ? [t("skills.installed.sharedByLink")] : []),
  ];
}

const groups = ["system", "vaults"] as const;

// A ghost button at its own width (spec §10.2): the page's tool, not the thing to do now.
const ghostClass = "min-h-9 rounded-[8px] border border-line px-3 text-[0.875rem] font-medium text-text hover:bg-surface-2 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent";

/** Renders again every half minute, so "checked … ago" moves on. */
function useTick() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 30_000);
    return () => clearInterval(timer);
  }, []);
}

/**
 * The skills she sees (UX package spec §11.11): a search, when updates were last checked, and the skills as System and
 * From your vaults, a row each that opens in place. The text of a skill is never shown here, and a description only as
 * plain text.
 */
export default function Installed() {
  const { t } = useTranslation();
  const id = useId();
  const skills = useSkills();
  const vaults = useVaults();
  const [acting, setActing] = useState<{ skill: SkillView; mode: "copy" | "move" } | null>(null);
  const queryClient = useQueryClient();
  const publishEnabled = usePublishEnabled();
  const [query, setQuery] = useState("");
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [asking, setAsking] = useState<SkillView | null>(null);
  // The new link, in this component's state alone: the mutation is reset once it is in, so no cache keeps it.
  const [revealed, setRevealed] = useState<{ name: string; link: string } | null>(null);
  const share = useMutation({
    mutationFn: (s: SkillView) => shareSkill(s.path!),
    onSuccess: ({ link }, s) => {
      setRevealed({ name: s.name, link });
      share.reset();
      void queryClient.invalidateQueries({ queryKey: ["skills"] });
    },
    onSettled: () => setAsking(null),
  });

  // What the last check found for each copy; the list itself tells of an update or an edited origin, only "gone" and
  // "publishing-off" are the check's alone (while publishing is off the list keeps a link copy's stored "available").
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [paused, setPaused] = useState<Set<string>>(new Set());
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<SkillView | null>(null);
  const check = useMutation({
    mutationFn: checkSkillUpdates,
    onSuccess: (states) => {
      setGone(new Set(states.filter((u) => u.state === "gone").map((u) => u.path)));
      setPaused(new Set(states.filter((u) => u.state === "publishing-off").map((u) => u.path)));
      setCheckedAt(new Date().toISOString());
      void queryClient.invalidateQueries({ queryKey: ["skills"] });
    },
  });
  // Asked once when the tab opens (never in the background).
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    check.mutate();
  }, [check]);
  useTick();

  if (revealed) return <SkillLinkReveal name={revealed.name} link={revealed.link} onDone={() => setRevealed(null)} />;
  if (skills.isPending) return <p className="text-text-body">{t("common.loading")}</p>;
  if (skills.isError) return <FormError>{errorText(skills.error)}</FormError>;
  const { withoutSkills } = skills.data;
  // Her own vaults: a member never shares (skills design §3.7).
  const own = new Set((vaults.data ?? []).filter((v) => v.owner == null).map((v) => v.name));
  const skillsVault = vaults.data?.find((v) => v.kind === "skills")?.name ?? "Skills";
  const mayShare = (s: SkillView) => publishEnabled === true && s.path != null && s.location !== "system" && own.has(s.location) && !s.shared;
  // Asked every time, with what goes out; a link of it withdrawn since it was last shared also costs the copies made from
  // that link their updates.
  const onShare = (s: SkillView) => setAsking(s);
  const isPaused = (s: SkillView) => s.path != null && paused.has(s.path);
  const isGone = (s: SkillView) => s.path != null && gone.has(s.path);
  const hasUpdate = (s: SkillView) => !s.originEdited && !isPaused(s) && s.update === "available";

  // The vault Skills first among the vaults, then the others as the server lists them.
  const rank = (s: SkillView) => (s.location === "system" ? 0 : s.location === skillsVault ? 1 : 2);
  const items: Item[] = [...skills.data.skills]
    .sort((a, b) => rank(a) - rank(b))
    .map((s) => ({ id: keyOf(s), title: s.name, meta: firstSentence(s.description), searchText: [s.description, s.path, s.location].join(" "), skill: s }));
  const found = searchItems(items, query);
  const q = query.trim();

  /** The row's state where it says something (spec §0.13): what to look at, the details inside. */
  const pills = (s: SkillView): ReactNode[] => [
    ...(s.originEdited ? [<StatusPill key="o" label={t("skills.installed.originEdited")} tone="neutral" />] : []),
    ...(hasUpdate(s) ? [<StatusPill key="u" label={t("skills.installed.updateAvailable")} tone="warn" />] : []),
    ...(!s.originEdited && !isPaused(s) && !hasUpdate(s) && isGone(s) ? [<StatusPill key="g" label={t("skills.installed.sourceGone")} tone="neutral" />] : []),
    ...(s.warnings.length > 0 ? [<StatusPill key="w" label={t("skills.installed.warnings", { count: s.warnings.length, n: s.warnings.length.toLocaleString(formatLocale()) })} tone="warn" />] : []),
  ];

  const detail = (s: SkillView) => (
    <>
      <p className="break-words whitespace-pre-wrap text-text-body">{s.description}</p>
      {s.warnings.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm text-text">
          {s.warnings.map((w) => (
            <li key={w} className="break-words">
              {w}
            </li>
          ))}
        </ul>
      )}
      {s.originEdited ? (
        <p className="text-sm text-text">{t("skills.installed.originEditedNoUpdates")}</p>
      ) : (
        isPaused(s) && <p className="text-sm text-text">{t("skills.installed.publishingOff")}</p>
      )}
      <p className="text-[0.8125rem] break-words text-muted">{origin(t, s).join(" · ")}</p>
      <div className="flex flex-wrap gap-2">
        {s.path != null && (
          <Link to={noteUrl(`${s.path}/SKILL.md`)} className={`${secondaryButtonClass} inline-flex items-center`}>
            {t("skills.installed.viewManifest")}
          </Link>
        )}
        <button type="button" onClick={() => setActing({ skill: s, mode: "copy" })} className={secondaryButtonClass}>
          {t("skills.installed.copyTo")}
        </button>
        {s.location !== "system" && s.canWrite && (
          <button type="button" onClick={() => setActing({ skill: s, mode: "move" })} className={secondaryButtonClass}>
            {t("skills.installed.moveTo")}
          </button>
        )}
        <ZipButton skill={s} />
        {hasUpdate(s) && s.path != null && s.canWrite && (
          <button type="button" onClick={() => setReviewing(s)} className={secondaryButtonClass}>
            {t("skills.installed.review")}
          </button>
        )}
        {mayShare(s) && (
          <button type="button" disabled={share.isPending} onClick={() => onShare(s)} className={secondaryButtonClass}>
            {t("skills.share.share")}
          </button>
        )}
      </div>
      {share.isError && share.variables?.path === s.path && <FormError>{errorText(share.error)}</FormError>}
    </>
  );

  const toggle = (key: string) =>
    setOpened((was) => {
      const next = new Set(was);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  return (
    <>
      <NoSkillsAccess names={withoutSkills} />
      <div className="flex flex-col gap-2">
        <input type="search" aria-label={t("skills.installed.search")} placeholder={t("skills.installed.search")} value={query} onChange={(e) => setQuery(e.target.value)} className={inputClass} />
        <div className="flex flex-wrap items-center justify-end gap-3">
          <span className="text-sm text-muted">{check.isPending ? t("skills.installed.checking") : checkedAt && t("skills.installed.checked", { ago: ago(checkedAt) })}</span>
          <button type="button" disabled={check.isPending} onClick={() => check.mutate()} className={ghostClass}>
            {t("skills.installed.check")}
          </button>
        </div>
      </div>
      {check.isError && <FormError>{errorText(check.error)}</FormError>}
      {items.length === 0 && <p className="text-text-body">{t("skills.installed.none")}</p>}
      {items.length > 0 && found.length === 0 && <p className="text-text-body">{t("skills.installed.noMatch", { query: q })}</p>}
      {groups.map((g) => {
        const list = found.filter((i) => (i.skill.location === "system") === (g === "system"));
        if (list.length === 0) return null;
        return (
          <section key={g} aria-labelledby={`${id}-${g}`} className="flex min-w-0 flex-col gap-1">
            <h2 id={`${id}-${g}`} className="text-[1.0625rem] font-medium text-text">
              {t(`skills.installed.groups.${g}.label`)}
            </h2>
            <p className="text-[0.8125rem] text-muted">{t(`skills.installed.groups.${g}.subtitle`)}</p>
            <ul className="m-0 list-none divide-y divide-line p-0">
              {list.map(({ id: key, skill: s, meta }, n) => {
                const isOpen = opened.has(key);
                return (
                  <li key={key} className="flex min-w-0 flex-col">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={isOpen ? `${id}-${g}-${n}` : undefined}
                      onClick={() => toggle(key)}
                      className="flex min-h-14 w-full items-center gap-3 rounded-[10px] px-3 py-2 text-left hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-mono text-[0.9375rem] text-text">{s.name}</span>
                        {meta && <span className="block truncate text-[0.8125rem] text-muted">{meta}</span>}
                      </span>
                      {pills(s)}
                      <span className={kindBadgeClass}>{s.location === "system" ? t("skills.installed.groups.system.label") : s.location}</span>
                      {isOpen ? <ChevronDown size={18} aria-hidden className="flex-none text-muted" /> : <ChevronRight size={18} aria-hidden className="flex-none text-muted" />}
                    </button>
                    {isOpen && (
                      <div id={`${id}-${g}-${n}`} className="flex min-w-0 flex-col gap-2 px-3 pt-1 pb-3">
                        {detail(s)}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {asking && (
        <ConfirmShare name={asking.name} anew={asking.withdrawnBefore === true} busy={share.isPending} onCancel={() => setAsking(null)} onShare={() => share.mutate(asking)} />
      )}
      {reviewing?.path && <ReviewDialog path={reviewing.path} name={reviewing.name} onClose={() => setReviewing(null)} />}
      {acting && <TargetDialog skill={acting.skill} mode={acting.mode} vaults={vaults.data} onClose={() => setActing(null)} />}
    </>
  );
}
