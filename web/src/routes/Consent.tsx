// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api, call, HttpError } from "../api/client";
import { errorText } from "../api/error-text";
import type { components } from "../api/schema";
import { AuthScreen, FormError, primaryButtonClass, secondaryButtonClass } from "../components/form";
import Opening from "../components/Opening";
import { useSession } from "../state/session";
import { forgetLastNote } from "../shell/lastNote";
import { FetchSwitch, useCurlEnabled } from "./MayFetch";
import { ActsAs } from "./rights";

type View = components["schemas"]["ConsentView"];

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
// Big targets for the thumb: the same height as the primary button.
const bigSecondary = secondaryButtonClass.replace("min-h-11", "min-h-12");

/** What the server found wrong with the request, in words for the user. The few that cannot be answered by Allow. */
const problems: Record<string, string> = {
  not_a_connection: "This address isn't a connection. In Kumbu², open Access → Connect an app, and use the connector URL it shows.",
  revoked: "This connection was revoked. Make a new connection in Kumbu² and add its URL in the app.",
  expired: "This connection expired. Make a new connection in Kumbu² and add its URL in the app.",
};

/** Errors found before the app's redirect address was trusted: nothing is sent back to the app, so no session is needed. */
export function ConsentError({ code }: { code: string }) {
  const text =
    code === "unknown_client"
      ? "The app could not be identified, so Kumbu² can't connect it."
      : code === "invalid_redirect_uri"
        ? "The app asked to return to an address it didn't register. Nothing was connected."
        : code === "temporarily_unavailable"
          ? "Too many apps are being identified right now; try again in a minute. Nothing was connected."
          : "The app's request could not be used. Nothing was connected.";
  return (
    <AuthScreen title="Nothing was connected">
      <p role="alert" className="rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-text">
        {text}
      </p>
    </AuthScreen>
  );
}

/**
 * What an app asks of the user, with Allow and Deny and nothing else to choose (the connection was made in Access).
 * The decision's answer holds the authorisation code, so it is kept in no cache and no storage: the browser
 * leaves for the app as soon as it arrives.
 */
export default function Consent() {
  const [params] = useSearchParams();
  const id = params.get("request") ?? "";
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // gcTime 0: nothing about the request is kept once the page is left. A refusal is final; only a 503 (a vault
  // re-encrypted just as the request was read, which a second read gets past) is tried once more.
  const request = useQuery({
    queryKey: ["consent", id],
    queryFn: () => call(api.GET("/api/oauth/requests/{id}", { params: { path: { id } } })),
    enabled: id !== "",
    gcTime: 0,
    retry: (failures, error) => failures < 1 && error instanceof HttpError && error.status === 503,
    retryDelay: 500,
    refetchOnWindowFocus: false,
  });

  // "May fetch from the web", offered only where the server fetches: off for a new connection, as it is for a renewal.
  const curl = useCurlEnabled();
  const [mayFetch, setMayFetch] = useState<boolean | null>(null);
  const fetching = mayFetch ?? request.data?.connection?.mayFetch === true;

  const decide = useMutation({
    mutationFn: (allow: boolean) =>
      call(
        api.POST("/api/oauth/requests/{id}/decision", {
          params: { path: { id } },
          body: allow && curl ? { allow, mayFetch: fetching } : { allow },
        }),
      ),
    gcTime: 0,
    // A full navigation (not the router): the app's address is another site.
    onSuccess: ({ redirect }) => window.location.assign(redirect),
  });
  const busy = decide.isPending || decide.isSuccess;

  const signOut = useMutation({
    mutationFn: async () => {
      const { response } = await api.DELETE("/api/session");
      // A 401: the session had ended already, which is what was asked for.
      if (!response.ok && response.status !== 401) throw new Error("sign-out failed");
    },
    // Forgotten before the sign-out locks the copy, which may keep it.
    onSuccess: async () => {
      await forgetLastNote(useSession.getState().user?.id);
      useSession.getState().signOut();
      navigate(`/signin?next=${encodeURIComponent(`/consent?request=${id}`)}`, { replace: true });
      queryClient.clear();
    },
  });

  if (id === "") return <ConsentError code="invalid_request" />;
  // Reached from an app's sign-in, this page is where Kumbu² starts: the start screen until the request is read, not a blank.
  if (request.isPending) return <Opening />;
  if (request.isError) {
    // The server's 404 for a request that names another account's connection: signing in as its owner helps.
    const otherAccount = request.error instanceof HttpError && request.error.status === 404 && request.error.type === "other-account";
    return (
      <AuthScreen title="Connection request">
        <FormError>{errorText(request.error)}</FormError>
        {signOut.isError && <FormError>Signing out didn't work. Try again.</FormError>}
        {otherAccount && (
          <button type="button" disabled={signOut.isPending} onClick={() => signOut.mutate()} className={primaryButtonClass}>
            Sign out
          </button>
        )}
      </AuthScreen>
    );
  }

  const view: View = request.data;
  const host = view.redirectHost;

  const back = (label: string) => (
    <button type="button" disabled={busy} onClick={() => decide.mutate(false)} className={bigSecondary}>
      {label}
    </button>
  );
  const failure = decide.isError && <FormError>{errorText(decide.error)}</FormError>;

  if (view.problem !== null || view.connection === null) {
    const problem = view.problem ?? "";
    return (
      <AuthScreen title="Can't connect">
        <p className="text-text-body">{problems[problem] ?? "This request can't be completed."}</p>
        {failure}
        <div className="flex flex-col gap-3">
          {back(problem === "revoked" || problem === "expired" ? "Back" : `Back to ${host}`)}
        </div>
      </AuthScreen>
    );
  }

  const { client, connection } = view;
  return (
    <AuthScreen title={view.renewal ? `Renew ${connection.name} for ${client.name}?` : `Connect ${client.name}?`}>
      <p className="text-lg leading-snug break-words text-text-body">
        <strong className="text-text">{client.name}</strong> ({client.host}) wants to use your connection <strong className="text-text">{connection.name}</strong>:
      </p>
      <ul className="flex flex-col divide-y divide-line rounded-[12px] border border-line bg-surface">
        {Object.entries(connection.vaults).map(([vault, right]) => (
          <li key={vault} className="px-4 py-3 break-words text-text">
            {vault}: <ActsAs right={right} level={connection.actsAs[vault]} vault={vault} />
            {connection.publish.includes(vault) && " · may publish"}
          </li>
        ))}
      </ul>
      {curl && <FetchSwitch checked={fetching} disabled={busy} onChange={setMayFetch} />}
      {view.renewal && <p className="text-text-body">This renews the connection with the same vaults and rights.</p>}
      {connection.expiresAt && <p className="text-text-body">Expires {day.format(new Date(connection.expiresAt))}</p>}
      <p className="text-text-body">It returns to {host} afterwards.</p>
      {!client.verified && (
        <p role="note" className="rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-text">
          This app registered itself; Kumbu² can't confirm who made it.
        </p>
      )}
      {failure}
      <div className="flex flex-col gap-3">
        <button type="button" disabled={busy} onClick={() => decide.mutate(true)} className={primaryButtonClass}>
          Allow
        </button>
        <button type="button" disabled={busy} onClick={() => decide.mutate(false)} className={bigSecondary}>
          Deny
        </button>
      </div>
    </AuthScreen>
  );
}
