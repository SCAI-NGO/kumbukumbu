// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { api, call, HttpError } from "../api/client";
import { errorText } from "../api/error-text";
import { useEmbeddingProviders } from "../api/notes";
import type { components } from "../api/schema";
import { mark } from "../api/use";
import { AuthScreen, FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { timeText } from "../components/Sheet";
import { useEditor } from "../state/editor";
import { useSession, type SessionView } from "../state/session";

type Peek = components["schemas"]["VaultInvitationPeekView"];
type Accepted = components["schemas"]["AcceptedInvitationView"];

/**
 * Where the link's secret waits while its holder signs in: this tab's session storage, and nowhere else. Never in a
 * path, a query or the return address after sign-in, which would reach the server's and proxies' logs.
 */
export const shareSecretKey = "kumbu.shareSecret";

/** A role as this page names it, or one this app doesn't know, as it is. */
const roleText = (role: string, t: TFunction) => (role === "read" || role === "write" || role === "maintain" ? t(`routes.share.roles.${role}`) : role);

/** The secret after `#`, or "" for none or a garbled one (a cut-off escape such as `%E0`). */
function fragmentSecret(hash: string) {
  try {
    return decodeURIComponent(hash.slice(1));
  } catch {
    return "";
  }
}

/**
 * The session, or null without one. Asked past `api`, whose 401 would send the page to sign-in at once: someone
 * without an account first reads what to do (collab concept §4.3).
 */
async function sessionOrNull(): Promise<SessionView | null> {
  const response = await globalThis.fetch(new Request(`${window.location.origin}/api/session`, { credentials: "include", headers: mark() }));
  if (response.status === 401) return null;
  if (!response.ok) throw new HttpError(response.status, "");
  return (await response.json()) as SessionView;
}

/**
 * The page of a vault's invitation link, `/share#<secret>` (collab design §4.2): the secret is moved from the fragment
 * into this tab's session storage and the address becomes plain `/share`, also across signing in. Signed in, the
 * page shows what the invitation is (peek) and accepts it under the name the caller gives the vault; the secret is
 * forgotten only once that has worked, so a refusal (a name she has already) leaves the link usable.
 */
export default function Share() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const [secret, setSecret] = useState(() => {
    const fromLink = fragmentSecret(location.hash);
    if (fromLink) sessionStorage.setItem(shareSecretKey, fromLink);
    return fromLink || sessionStorage.getItem(shareSecretKey) || "";
  });

  // A link opened in a tab that already shows one replaces its secret, whatever became of the first. The same link
  // again is not stored again: the page already shows what became of it, and a refused secret stays forgotten.
  useEffect(() => {
    if (!location.hash) return;
    const fromLink = fragmentSecret(location.hash);
    if (fromLink && fromLink !== secret) {
      sessionStorage.setItem(shareSecretKey, fromLink);
      setSecret(fromLink);
    }
    navigate({ pathname: "/share" }, { replace: true });
  }, [location.hash, navigate, secret]);

  const signedIn = useSession((s) => s.signedIn);
  const session = useQuery({ queryKey: ["share-session"], queryFn: sessionOrNull, gcTime: 0 });
  useEffect(() => {
    if (session.data) signedIn(session.data);
  }, [session.data, signedIn]);

  if (!secret) return <ShareScreen title={t("routes.share.title")} lead={t("routes.share.noSecret")} />;
  if (session.isPending) return <ShareScreen title={t("routes.share.title")} lead={t("routes.share.checking")} />;
  if (session.isError) return <ShareScreen title={t("routes.share.title")} lead={errorText(session.error)} />;
  if (!session.data) {
    return (
      <ShareScreen title={t("routes.share.title")} lead={t("routes.share.invited")}>
        <p className="text-text-body">{t("routes.share.needAccount")}</p>
        <Link to={`/signin?next=${encodeURIComponent("/share")}`} className={`${primaryButtonClass} flex items-center justify-center`}>
          {t("routes.auth.signIn")}
        </Link>
      </ShareScreen>
    );
  }
  return <Invitation key={secret} secret={secret} />;
}

/** The frame of this page, with a way out on each screen: the link may be expired, refused or used up. */
function ShareScreen({ title, lead, children }: { title: string; lead?: ReactNode; children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <AuthScreen title={title} lead={lead}>
      {children}
      <Link to="/" className="flex min-h-11 items-center self-start text-accent-text">
        {t("routes.share.backHome")}
      </Link>
    </AuthScreen>
  );
}

function Invitation({ secret }: { secret: string }) {
  const { t } = useTranslation();
  const id = useId();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const providers = useEmbeddingProviders();
  // Vault names she has already, as the server said: the name must change before she can accept.
  const [taken, setTaken] = useState<string[]>([]);
  const [alias, setAlias] = useState<string | null>(null);
  const [accepted, setAccepted] = useState<Accepted | null>(null);

  const peek = useQuery({
    queryKey: ["vault-invitation", secret],
    queryFn: () => call(api.POST("/api/vault-invitations/peek", { body: { secret } })),
    // Nothing of it stays in the cache once the page is gone.
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  // The server answers every refusal alike (unknown, expired, withdrawn, used): such a secret is of no use to keep.
  useEffect(() => {
    if (peek.error instanceof HttpError && peek.error.status === 404 && sessionStorage.getItem(shareSecretKey) === secret) {
      sessionStorage.removeItem(shareSecretKey);
    }
  }, [peek.error, secret]);
  useEffect(() => {
    if (!peek.data || alias !== null) return;
    setAlias(peek.data.alias);
    if (!peek.data.aliasFree) setTaken([peek.data.alias.toLowerCase()]);
  }, [peek.data, alias]);

  const name = (alias ?? "").trim();
  const isTaken = taken.includes(name.toLowerCase());

  const accept = useMutation({
    mutationFn: async () => {
      try {
        return await call(api.POST("/api/vault-invitations/accept", { body: { secret, alias: name } }));
      } catch (e) {
        // A conflict may be the name, or something else (a membership she has already): peek tells which.
        if (e instanceof HttpError && e.status === 409) {
          const again = await call(api.POST("/api/vault-invitations/peek", { body: { secret, alias: name } }));
          if (!again.aliasFree) setTaken((names) => [...names, name.toLowerCase()]);
        }
        throw e;
      }
    },
    onSuccess: (view) => {
      // Only now: until it has worked, the link (and the secret here) must stay usable.
      sessionStorage.removeItem(shareSecretKey);
      setAccepted(view);
      void queryClient.invalidateQueries({ queryKey: ["vaults"] });
    },
  });

  if (accepted) {
    const open = () => {
      useEditor.getState().setActiveVault(accepted.vault);
      useEditor.getState().setOverlay("tree");
      navigate("/", { replace: true });
    };
    return accepted.status === "active" ? (
      <ShareScreen title={t("routes.share.sharedTitle", { vault: accepted.vault })} lead={t("routes.share.sharedLead", { role: roleText(accepted.role, t) })}>
        <button type="button" onClick={open} className={primaryButtonClass}>
          {t("routes.share.open", { vault: accepted.vault })}
        </button>
      </ShareScreen>
    ) : (
      <ShareScreen title={t("routes.share.accepted")} lead={t("routes.share.acceptedLead", { vault: accepted.vault })}>
        <button type="button" onClick={() => navigate("/", { replace: true })} className={secondaryButtonClass}>
          {t("routes.share.toVaults")}
        </button>
      </ShareScreen>
    );
  }

  if (peek.isPending) return <ShareScreen title={t("routes.share.title")} lead={t("routes.share.checking")} />;
  if (peek.isError) return <ShareScreen title={t("routes.share.title")} lead={errorText(peek.error)} />;

  const p: Peek = peek.data;
  const provider = providers.data?.find((x) => x.name === p.embeddingProvider);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name && !isTaken && !accept.isPending) accept.mutate();
  };
  const row = "flex flex-col gap-0.5";
  return (
    <ShareScreen title={t("routes.share.joinTitle", { vault: p.vault })} lead={t("routes.share.joinLead")}>
      <dl className="flex flex-col gap-3 rounded-[12px] border border-line bg-surface p-4">
        <div className={row}>
          <dt className={labelClass}>{t("routes.share.vault")}</dt>
          <dd className="break-words text-text">{p.vault}</dd>
        </div>
        <div className={row}>
          <dt className={labelClass}>{t("routes.share.owner")}</dt>
          <dd className="break-words text-text">{p.owner}</dd>
        </div>
        {/* Her own field: a display name is free text anyone could type; the username is hers alone. */}
        <div className={row}>
          <dt className={labelClass}>{t("routes.share.ownerUsername")}</dt>
          <dd className="font-mono break-words text-text">{p.ownerUsername}</dd>
        </div>
        <div className={row}>
          <dt className={labelClass}>{t("routes.share.role")}</dt>
          <dd className={p.role === "maintain" ? "text-warning" : "text-text"}>
            {roleText(p.role, t)}
            {p.role === "maintain" && <span className="block text-sm">{t("routes.rights.maintainSentence")}</span>}
          </dd>
        </div>
        <div className={row}>
          <dt className={labelClass}>{t("routes.share.search")}</dt>
          <dd className="text-text">
            {provider?.label ?? p.embeddingProvider}
            {provider?.external && (
              <span className="block text-sm text-text-body">{t("routes.share.external", { provider: provider.label })}</span>
            )}
          </dd>
        </div>
        <div className={row}>
          <dt className={labelClass}>{t("routes.share.until")}</dt>
          <dd className="text-text">{timeText(p.expiresAt)}</dd>
        </div>
      </dl>
      {p.confirm && <p className="text-text-body">{t("routes.share.confirm")}</p>}
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-alias`} className={labelClass}>
            {t("routes.share.alias")}
          </label>
          <input
            id={`${id}-alias`}
            value={alias ?? ""}
            onChange={(e) => setAlias(e.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
            aria-invalid={isTaken}
            aria-describedby={`${id}-alias-hint`}
            className={inputClass}
          />
          <p id={`${id}-alias-hint`} className={`text-sm ${isTaken ? "text-text" : "text-muted"}`}>
            {isTaken ? t("routes.share.taken", { name }) : t("routes.share.aliasHint")}
          </p>
        </div>
        {accept.isError && !isTaken && <FormError>{errorText(accept.error)}</FormError>}
        <button type="submit" disabled={!name || isTaken || accept.isPending} className={primaryButtonClass}>
          {t("routes.share.accept")}
        </button>
      </form>
    </ShareScreen>
  );
}
