// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, call } from "../api/client";
import { pollEvery, type NextcloudPoll } from "../api/drives";
import { secondaryButtonClass } from "../components/form";

type Started = { flow: string; loginUrl: string };

/** Ends a flow on the server, which revokes what it may have been granted; one already over answers 404, which is fine. */
export const cancelFlow = (flow: string) => void call(api.DELETE("/api/drives/nextcloud/{flow}", { params: { path: { flow } } })).catch(() => {});

/**
 * A Nextcloud sign-in (WebDAV drives design §3.4): `start` asks the server to start the flow, opens the login page in a
 * new tab (`noopener`: the tab can't reach this page; `noreferrer`: Nextcloud isn't told its address), then asks every
 * 2 seconds until the server has the grant. The browser never sees the poll token or the app password: the server keeps them, and answers with the connection the
 * picker goes on with (or, signing a drive in again, with the drive's name). Cancel, a refusal, or the dialog going
 * away ends the flow on the server. Once signed in, the flow is `onSignedIn`'s to end: a connection that never becomes
 * a drive is ended with `cancelFlow`, which revokes its app password (§3.4, step 7).
 */
export function useNextcloudSignIn(onSignedIn: (poll: NextcloudPoll, flow: string) => void) {
  const [waiting, setWaiting] = useState<Started | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // The flow under way, for the cleanup at unmount, which sees no state.
  const flow = useRef<string | null>(null);
  const signedIn = useRef(onSignedIn);
  signedIn.current = onSignedIn;

  const end = () => {
    const ended = flow.current;
    flow.current = null;
    setWaiting(null);
    return ended;
  };

  useEffect(() => {
    if (!waiting) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      try {
        const poll = await call(api.POST("/api/drives/nextcloud/{flow}/poll", { params: { path: { flow: waiting.flow } } }));
        if (stopped) return;
        if (poll.state === "signed-in") {
          end();
          signedIn.current(poll, waiting.flow);
        } else timer = setTimeout(ask, pollEvery);
      } catch (e) {
        if (stopped) return;
        const ended = end();
        if (ended) cancelFlow(ended);
        setError(e);
      }
    };
    timer = setTimeout(ask, pollEvery);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [waiting]);

  useEffect(
    () => () => {
      if (flow.current) cancelFlow(flow.current);
    },
    [],
  );

  return {
    waiting,
    starting,
    error,
    start: async (request: () => Promise<Started>) => {
      setError(null);
      setStarting(true);
      try {
        const started = await request();
        flow.current = started.flow;
        window.open(started.loginUrl, "_blank", "noopener,noreferrer");
        setWaiting(started);
      } catch (e) {
        setError(e);
      } finally {
        setStarting(false);
      }
    },
    cancel: () => {
      const ended = end();
      if (ended) cancelFlow(ended);
    },
    reset: () => setError(null),
  };
}

/** While she signs in on her Nextcloud's page: what to do there, the way back to that tab, and Cancel. */
export function SignInWaiting({ loginUrl, onCancel }: { loginUrl: string; onCancel(): void }) {
  const { t } = useTranslation();
  return (
    <div role="status" className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface px-4 py-3">
      <p className="text-text">{t("drives.signIn.waiting")}</p>
      {/* A browser may keep a tab opened after a request from opening: the link opens it from her own tap. */}
      <a href={loginUrl} target="_blank" rel="noopener noreferrer" className="self-start text-sm text-accent-text underline underline-offset-2">
        {t("drives.signIn.openAgain")}
      </a>
      <button type="button" onClick={onCancel} className={`${secondaryButtonClass} self-start`}>
        {t("common.cancel")}
      </button>
    </div>
  );
}
