// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TFunction } from "i18next";
import { ChevronLeft } from "lucide-react";
import { useMemo, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router-dom";
import { errorText, isNotFound } from "../api/error-text";
import { FormError, primaryButtonClass, secondaryButtonClass } from "../components/form";
import type { DataItem } from "../components/list/items";
import ListView from "../components/list/ListView";
import { lineDiff } from "../note/lineDiff";
import NeedsConnection from "../offline/NeedsConnection";
import { DiffColumn } from "../shell/CompareVersions";
import { vaultPageUrl } from "../vaults/open";
import { languageNamer } from "../wikipedia/LanguagePicker";
import { useApprove, useProposal, useProposals, useReject, type Proposal, type ProposalNote, type ProposalSummary } from "./api";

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
      meta: `${p.vault} · ${expiresText(t, p.expiresAt)}`,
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
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <BackToList />
      {proposal.isPending && <p className="text-sm text-muted">{t("proposals.loading")}</p>}
      {proposal.isError && <FormError>{isNotFound(proposal.error) ? t("proposals.review.gone") : errorText(proposal.error)}</FormError>}
      {proposal.data && <Proposed proposal={proposal.data} />}
    </div>
  );
}

/**
 * The notes as before / after (UX review, finding 5: never "incoming / current"), each with the links out of Kumbu² its
 * new text adds, then Reject and Approve…, which asks once more inline, naming the vault, the count and the agent
 * (finding 9). One proposal at a time: there is no approving all.
 */
function Proposed({ proposal }: { proposal: Proposal }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const approve = useApprove(proposal);
  const reject = useReject(proposal.id);
  const [confirming, setConfirming] = useState(false);
  const blocked = proposal.notes.some((n) => n.blocked !== null);
  const busy = approve.isPending || reject.isPending;
  const done = () => navigate("/me/proposals", { replace: true });
  const error = approve.error ?? reject.error;
  return (
    <>
      <h2 className="text-lg font-semibold text-text">{t("proposals.review.title", { agent: proposal.agent, vault: proposal.vault })}</h2>
      <p className="text-sm text-text-body">
        <Trans
          i18nKey="proposals.review.trustHint"
          components={{ tab: <Link to={vaultPageUrl(proposal.vault, "agents")} className={linkClass} /> }}
        />
      </p>
      {proposal.notes.map((note) => (
        <NoteChange key={note.path} note={note} agent={proposal.agent} />
      ))}
      {error && <FormError>{errorText(error)}</FormError>}
      {confirming ? (
        <div role="group" aria-label={t("proposals.review.approve")} className="flex flex-col gap-3 rounded-[12px] border border-line bg-surface-2 p-4">
          <p className="text-text">{t("proposals.review.confirm", { count: proposal.notes.length, vault: proposal.vault, agent: proposal.agent })}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || blocked}
              onClick={() => approve.mutate(undefined, { onSuccess: done, onError: () => setConfirming(false) })}
              className={`${primaryButtonClass} w-auto`}
            >
              {t("proposals.review.apply")}
            </button>
            <button type="button" disabled={busy} onClick={() => setConfirming(false)} className={secondaryButtonClass}>
              {t("proposals.review.cancel")}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => reject.mutate(undefined, { onSuccess: done })} className={secondaryButtonClass}>
            {t("proposals.review.reject")}
          </button>
          <button
            type="button"
            disabled={busy || blocked}
            onClick={() => {
              approve.reset();
              setConfirming(true);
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
        {note.path}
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
      {note.message && <p className="text-sm text-text-body">{t("proposals.review.message", { message: note.message })}</p>}
      {article ? <ProposedArticle article={article} text={note.after} agent={agent} /> : <BeforeAfter note={note} />}
      {/* An article's links are its source's, not the agent's. */}
      {!article && note.links.length > 0 && (
        <div className="flex flex-col gap-1 rounded-[10px] border border-warning p-3">
          <h4 className="text-sm font-semibold text-text">{t("proposals.review.links")}</h4>
          <p className="text-[0.8125rem] text-text-body">{t("proposals.review.linksHint")}</p>
          {/* As text, never as links or pictures: looking at them must not contact them. */}
          <ul aria-label={t("proposals.review.links")} className="flex flex-col gap-0.5 font-mono text-[0.8125rem] break-all text-text">
            {note.links.map((link) => (
              <li key={link}>{link}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function BeforeAfter({ note }: { note: ProposalNote }) {
  const { t } = useTranslation();
  const diff = useMemo(() => lineDiff(note.before ?? "", note.after), [note.before, note.after]);
  const nothingBefore = note.before === null ? (note.new ? t("proposals.review.nothingBefore") : t("proposals.review.removedNow")) : null;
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
              <span className="break-all text-text">{value}</span>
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
