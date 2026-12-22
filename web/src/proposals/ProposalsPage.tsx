// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { ChevronLeft } from "lucide-react";
import { useMemo, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { driveErrorText } from "../api/drives";
import { HttpError } from "../api/client";
import { errorText, isNotFound } from "../api/error-text";
import { storageText } from "../api/storage";
import { dangerButtonClass, FormError, primaryButtonClass, secondaryButtonClass } from "../components/form";
import type { DataItem } from "../components/list/items";
import ListView from "../components/list/ListView";
import { timeText } from "../components/Sheet";
import { download } from "../data/exportUrl";
import { dateText } from "../drives/files";
import { lineDiff } from "../note/lineDiff";
import { visible } from "../note/visible";
import NeedsConnection from "../offline/NeedsConnection";
import { DiffColumn } from "../shell/CompareVersions";
import { vaultPageUrl } from "../vaults/open";
import { languageNamer } from "../wikipedia/LanguagePicker";
import { proposalsKey, useApprove, useProposal, useProposals, useNextProposal, useReject, proposalFileUrl, type Proposal, type ProposalDrive, type ProposalNote, type ProposalSummary } from "./api";

const DAY = 86_400_000;
const linkClass = "text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent";

/**
 * `/me/proposals`, a tab of the Me window: what agents want to change in shared vaults and skills, waiting for the person
 * (ADR 0171); `/me/proposals/<id>`, where the agent's answer links, one of them for review.
 */
export default function ProposalsPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  return <NeedsConnection sentence={t("proposals.needsConnection")}>{id ? <Review id={id} /> : <ProposalList />}</NeedsConnection>;
}

/** "expires in 6 days" (UX review, finding 8): a proposal that vanishes unannounced surprises. */
function expiresText(t: TFunction, expiresAt: string) {
  const left = new Date(expiresAt).getTime() - Date.now();
  return left < DAY ? t("proposals.list.expiresToday") : t("proposals.list.expires", { count: Math.floor(left / DAY) });
}

/** What a change of a drive's file does, in two words. */
const actionText = (t: TFunction, action: string) =>
  action === "delete" ? t("proposals.review.drive.delete") : action === "create" ? t("proposals.review.drive.create") : t("proposals.review.drive.replace");

function ProposalList() {
  const { t } = useTranslation();
  const proposals = useProposals();
  const items: DataItem[] = [...(proposals.data?.proposals ?? [])]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((p: ProposalSummary) => ({
      id: p.id,
      title: p.agent,
      href: { to: `/me/proposals/${encodeURIComponent(p.id)}` },
      detail: <span className="font-mono text-[0.8125rem] break-all text-text-body">{p.paths.join(", ")}</span>,
      meta: [p.vault, p.drive && actionText(t, p.drive), expiresText(t, p.expiresAt)].filter(Boolean).join(" · "),
      searchText: p.paths.join(" "),
    }));
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      {proposals.isError && <FormError>{errorText(proposals.error)}</FormError>}
      <ListView title={t("proposals.list.title")} things={t("proposals.list.things")} items={items} empty={proposals.data ? t("proposals.list.empty") : ""} />
    </div>
  );
}

function BackToList() {
  const { t } = useTranslation();
  return (
    <Link to="/me/proposals" replace className="inline-flex min-h-11 items-center gap-1 self-start text-sm font-medium text-accent-text focus-visible:outline-2 focus-visible:outline-accent">
      <ChevronLeft aria-hidden size={18} />
      {t("proposals.review.back")}
    </Link>
  );
}

function Review({ id }: { id: string }) {
  const { t } = useTranslation();
  const proposal = useProposal(id);
  const gone = proposal.isError && isNotFound(proposal.error);
  // Approved already, its answer lost: the server says what is known of it.
  const approved = proposal.error instanceof HttpError && proposal.error.status === 409;
  // Set where the page led on here by itself, so that she doesn't take this one for the one she just decided.
  const next = (useLocation().state as { next?: boolean } | null)?.next;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <BackToList />
      {proposal.isPending && <p className="text-sm text-muted">{t("proposals.loading")}</p>}
      {next && !proposal.isError && (
        <p role="status" className="text-sm text-text">
          {t("proposals.review.drive.next")}
        </p>
      )}
      {proposal.isError && <FormError>{gone ? t("proposals.review.gone") : errorText(proposal.error)}</FormError>}
      {proposal.data && <Proposed key={id} proposal={proposal.data} gone={gone || approved} />}
    </div>
  );
}

/** What a proposal shows and would write, but for its revision. */
const contentOf = ({ notes, drive }: Proposal) =>
  JSON.stringify([notes.map((n) => [n.path, n.version, n.after]), drive && [drive.action, drive.name, drive.before, drive.after, drive.sha256, drive.size, drive.modified]]);
const shownOf = (proposal: Proposal) => `${proposal.revision} ${contentOf(proposal)}`;

/**
 * The notes as before / after (UX review, finding 5: never "incoming / current"), each with the links out of Kumbu² its
 * new text adds, then Reject and Approve…, which asks once more inline, naming the vault, the count and the agent
 * (finding 9). One proposal at a time: there is no approving all. A change of a drive's file has no notes and no vault
 * to trust; decided, it leads on to the next one waiting (writing to drives design §5).
 */
function Proposed({ proposal, gone }: { proposal: Proposal; gone: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const approve = useApprove(proposal);
  const reject = useReject(proposal.id);
  // The agent may write on, or a note change, while the page is open, and it is read again when she comes back: then what
  // she was asked no longer holds, and she is told so for as long as she stays here.
  const shown = shownOf(proposal);
  const [seen, setSeen] = useState(shown);
  const [asked, setAsked] = useState<string | null>(null);
  const confirming = asked === shown;
  const queryClient = useQueryClient();
  // An approval that wasn't made raises the revision too; the proposal has been read again by now.
  const refused = () => {
    const now = queryClient.getQueryData<Proposal>([...proposalsKey, "one", proposal.id]);
    if (now && contentOf(now) === contentOf(proposal) && seen === shown) setSeen(shownOf(now));
    setAsked(null);
  };
  const drive = proposal.drive ?? null;
  const nextProposal = useNextProposal(proposal.id);
  const blocked = gone || (drive ? drive.blocked !== null : proposal.notes.some((n) => n.blocked !== null));
  const busy = approve.isPending || reject.isPending;
  const done = async () => {
    const next = drive && (await nextProposal());
    if (next) navigate(`/me/proposals/${encodeURIComponent(next)}`, { replace: true, state: { next: true } });
    else navigate("/me/proposals", { replace: true });
  };
  const error = approve.error ?? reject.error;
  const changed = seen !== shown && !busy && !gone;
  return (
    <>
      <h2 className="text-lg font-semibold text-text">{t("proposals.review.title", { agent: proposal.agent, vault: proposal.vault })}</h2>
      {drive ? (
        <DriveChange id={proposal.id} change={drive} />
      ) : (
        <p className="text-sm text-text-body">
          <Trans
            i18nKey="proposals.review.trustHint"
            components={{ tab: <Link to={vaultPageUrl(proposal.vault, "agents")} className={linkClass} /> }}
          />
        </p>
      )}
      {proposal.notes.map((note) => (
        <NoteChange key={note.path} note={note} agent={proposal.agent} />
      ))}
      {changed && (
        <p role="status" className="rounded-[10px] border border-warning px-3 py-2 text-sm font-semibold text-text">
          {t("proposals.review.changed")}
        </p>
      )}
      {error && <FormError>{drive ? driveErrorText(error) : errorText(error)}</FormError>}
      {confirming ? (
        <div role="group" aria-label={t("proposals.review.approve")} className="flex flex-col gap-3 rounded-[12px] border border-line bg-surface-2 p-4">
          <p className="break-words text-text">
            {drive ? confirmText(t, drive, proposal.vault) : t("proposals.review.confirm", { count: proposal.notes.length, vault: proposal.vault, agent: proposal.agent })}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || blocked}
              onClick={() => approve.mutate(undefined, { onSuccess: () => void done(), onError: refused })}
              className={`${drive?.action === "delete" ? dangerButtonClass : primaryButtonClass} w-auto`}
            >
              {drive?.action === "delete" ? t("common.delete") : t("proposals.review.apply")}
            </button>
            <button type="button" disabled={busy} onClick={() => setAsked(null)} className={secondaryButtonClass}>
              {t("proposals.review.cancel")}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy || gone} onClick={() => reject.mutate(undefined, { onSuccess: () => void done() })} className={secondaryButtonClass}>
            {t("proposals.review.reject")}
          </button>
          <button
            type="button"
            disabled={busy || blocked}
            onClick={() => {
              approve.reset();
              setAsked(shown);
            }}
            className={`${primaryButtonClass} w-auto`}
          >
            {t("proposals.review.approve")}
          </button>
        </div>
      )}
    </>
  );
}

function NoteChange({ note, agent }: { note: ProposalNote; agent: string }) {
  const { t } = useTranslation();
  const article = note.source ?? null;
  return (
    <section aria-label={note.path} className="flex flex-col gap-2 rounded-[12px] border border-line p-4">
      <h3 className="flex flex-wrap items-baseline gap-2 font-mono text-[0.875rem] break-all text-text">
        {visible(note.path)}
        {note.new && (
          <span className="rounded-full border border-line px-2 font-sans text-xs text-muted">
            {article ? t("proposals.review.newArticle") : t("proposals.review.newNote")}
          </span>
        )}
      </h3>
      {note.blocked === "removed" && <FormError>{t("proposals.review.removed")}</FormError>}
      {note.blocked === "created" && <FormError>{t("proposals.review.created")}</FormError>}
      {note.blocked === "updated" && <FormError>{t("proposals.review.updated")}</FormError>}
      {note.blocked === "already" && <FormError>{t("proposals.review.already")}</FormError>}
      {note.stale && !article && <p className="rounded-[10px] border border-warning px-3 py-2 text-sm text-text">{t("proposals.review.stale")}</p>}
      {note.message && <p className="text-sm text-text-body">{t("proposals.review.message", { message: visible(note.message) })}</p>}
      {article ? <ProposedArticle article={article} text={note.after} agent={agent} /> : <TextChange before={note.before} after={note.after} nothingBefore={note.new ? t("proposals.review.nothingBefore") : t("proposals.review.removedNow")} />}
      {/* An article's links are its source's, not the agent's. */}
      {!article && <LinksOut links={note.links} hint={t("proposals.review.linksHint")} />}
    </section>
  );
}

const confirmText = (t: TFunction, { action, name: raw, host }: ProposalDrive, drive: string, name = visible(raw)) =>
  action === "delete"
    ? t("drives.files.delete.title", { name, drive })
    : action === "create"
      ? t("proposals.review.drive.confirmCreate", { name, host })
      : t("proposals.review.drive.confirmReplace", { name, host });

/**
 * An agent's change of a drive's file (writing to drives design §5): where it goes, first, as the server's readers are
 * nobody Kumbu² knows; what it takes away, above its text; and what is kept of the file as it is.
 */
function DriveChange({ id, change }: { id: string; change: ProposalDrive }) {
  const { t } = useTranslation();
  const removes = change.action === "delete";
  const date = change.keptUntil && dateText(change.keptUntil);
  return (
    <section aria-label={change.name} className="flex flex-col gap-2 rounded-[12px] border border-line p-4">
      <h3 className="flex flex-wrap items-baseline gap-2 font-mono text-[0.875rem] break-all text-text">
        {visible(change.name)}
        <span className="rounded-full border border-line px-2 font-sans text-xs text-muted">{actionText(t, change.action)}</span>
      </h3>
      <p className="text-sm break-words text-text-body">{t("proposals.review.drive.where", { host: change.host, folder: visible(change.folder) })}</p>
      {change.blocked && <FormError>{change.blocked}</FormError>}
      {change.message && <p className="text-sm text-text-body">{t("proposals.review.message", { message: visible(change.message) })}</p>}
      {change.shrinks && (
        <p className="rounded-[10px] border border-warning px-3 py-2 text-sm font-semibold text-text">
          {change.shrinks === "emptied" ? t("proposals.review.drive.emptied") : t("proposals.review.drive.halved")}
        </p>
      )}
      {removes && (
        <p className="text-sm text-muted">
          {[change.size !== null && storageText(Number(change.size)), change.modified && timeText(change.modified)].filter(Boolean).join(" · ")}
        </p>
      )}
      {date && !change.stale && (
        <p className="text-sm text-text-body">{removes ? t("drives.files.delete.kept", { date }) : t("proposals.review.drive.kept", { date })}</p>
      )}
      {change.file && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-text-body">{t("proposals.review.drive.uploaded", { size: storageText(Number(change.size)) })}</p>
          <button type="button" onClick={() => download(proposalFileUrl(id))} className={secondaryButtonClass}>
            {t("drives.files.versions.download")}
          </button>
        </div>
      )}
      {change.after !== null && <TextChange before={change.before} after={change.after} nothingBefore={t("proposals.review.drive.nothingBefore")} />}
      <LinksOut links={change.links} hint={t("proposals.review.drive.linksHint")} />
    </section>
  );
}

function LinksOut({ links, hint }: { links: string[]; hint: string }) {
  const { t } = useTranslation();
  if (links.length === 0) return null;
  return (
    <div className="flex flex-col gap-1 rounded-[10px] border border-warning p-3">
      <h4 className="text-sm font-semibold text-text">{t("proposals.review.links")}</h4>
      <p className="text-[0.8125rem] text-text-body">{hint}</p>
      {/* As text, never as links or pictures: looking at them must not contact them. */}
      <ul aria-label={t("proposals.review.links")} className="flex flex-col gap-0.5 font-mono text-[0.8125rem] break-all text-text">
        {links.map((link) => (
          <li key={link}>{visible(link)}</li>
        ))}
      </ul>
    </div>
  );
}

/** `nothingBefore` stands where there is no text to compare with. */
function TextChange({ before, after, nothingBefore: nothing }: { before: string | null; after: string; nothingBefore: string }) {
  const { t } = useTranslation();
  const diff = useMemo(() => lineDiff(before ?? "", after), [before, after]);
  const nothingBefore = before === null ? nothing : null;
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <DiffColumn label={t("proposals.review.before")} message={nothingBefore} lines={diff.filter((l) => l.kind !== "added")} />
      <DiffColumn label={t("proposals.review.after")} message={null} lines={diff.filter((l) => l.kind !== "removed")} />
    </div>
  );
}

/** As much of an article's text as a look needs: it comes from its source, whole, once applied. */
const PREVIEW = 4000;

/**
 * An external note the agent added or updated (external notes design §7): its text comes from the source, so there is
 * nothing to compare. What it is (its title, its languages, which a Zotero item hasn't, and its folder) and the start
 * of its text, as plain text.
 */
function ProposedArticle({ article, text, agent }: { article: NonNullable<ProposalNote["source"]>; text: string; agent: string }) {
  const { t } = useTranslation();
  const name = useMemo(languageNamer, []);
  const source = article.type === "wikipedia" ? "Wikipedia" : article.type === "zotero" ? "Zotero" : article.type;
  const about = t("proposals.review.about");
  const preview = t("proposals.review.preview");
  return (
    <>
      <p className="text-sm text-text-body">{t("proposals.review.articleFrom", { source, agent })}</p>
      <ul aria-label={about} className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        {(
          [
            [t("proposals.review.articleTitle"), article.title],
            [t("proposals.review.articleLanguages"), article.languages.map(name).join(" · ")],
            [t("proposals.review.articleFolder"), article.folder],
          ] as const
        )
          // A Zotero item has no languages.
          .filter(([, value]) => value !== "")
          .map(([label, value]) => (
            <li key={label} className="contents">
              <span className="text-muted">{label}</span>
              <span className="break-all text-text">{visible(value)}</span>
            </li>
          ))}
      </ul>
      <section aria-label={preview} className="flex flex-col gap-1">
        <h4 className="text-sm font-semibold text-text">{preview}</h4>
        <div className="max-h-80 overflow-auto rounded-[10px] border border-line bg-surface-2 p-3 font-mono text-[0.8125rem] whitespace-pre-wrap break-words text-text">
          {text.length > PREVIEW ? `${text.slice(0, PREVIEW)}…` : text}
        </div>
      </section>
    </>
  );
}
