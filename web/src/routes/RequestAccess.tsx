// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { api, call, HttpError } from "../api/client";
import { errorText } from "../api/error-text";
import { solve } from "../api/proofOfWork";
import { AuthScreen, FormError, labelClass, primaryButtonClass, TextField } from "../components/form";
import LegalLinks from "../legal/LegalLinks";

const MAX_NAME = 100;
const MAX_EMAIL = 254;
const MAX_MESSAGE = 500;

const backLinkClass = "flex min-h-11 items-center self-start text-accent-text underline-offset-4 hover:underline";

/**
 * "Request access" (access requests design §5): a name, an e-mail address and an optional message, for the admins to
 * answer with an invitation. While the person types, the page does the server's proof of work; the button waits for it.
 * Every request that passes gets the same thanks, whether the address asked before or not.
 */
export default function RequestAccess() {
  const { t } = useTranslation();
  const id = useId();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  // The field people don't see: a script that fills in every field fills in this one too.
  const [website, setWebsite] = useState("");
  const [solution, setSolution] = useState<{ challenge: string; nonce: string } | null>(null);

  const state = useQuery({ queryKey: ["access-requests"], queryFn: () => call(api.GET("/api/access-requests")), retry: false });
  const challenge = useQuery({
    queryKey: ["access-requests", "challenge"],
    queryFn: () => call(api.POST("/api/access-requests/challenge")),
    // One per visit, and never another page's: each counts once.
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });

  useEffect(() => {
    const data = challenge.data;
    if (!data) return;
    const controller = new AbortController();
    solve(data.challenge, Number(data.difficulty), controller.signal).then(
      (nonce) => setSolution({ challenge: data.challenge, nonce }),
      () => {},
    );
    return () => controller.abort();
  }, [challenge.data]);

  const send = useMutation({
    mutationFn: (proof: { challenge: string; nonce: string }) =>
      call(
        api.POST("/api/access-requests", {
          body: { name, email, ...proof, ...(message.trim() ? { message } : {}), ...(website ? { website } : {}) },
        }),
      ),
    onError: () => {
      // The challenge is spent either way: a new one for the next try.
      setSolution(null);
      void challenge.refetch();
    },
  });

  const off = challenge.error instanceof HttpError && challenge.error.status === 404;
  if (off) {
    return (
      <AuthScreen title={t("routes.requestAccess.title")} lead={t("routes.requestAccess.off")}>
        <Link to="/signin" className={backLinkClass}>
          {t("routes.requestAccess.back")}
        </Link>
      </AuthScreen>
    );
  }

  if (send.isSuccess) {
    return (
      <AuthScreen title={t("routes.requestAccess.sentTitle")} lead={t("routes.requestAccess.sentLead")}>
        <Link to="/signin" className={backLinkClass}>
          {t("routes.requestAccess.back")}
        </Link>
      </AuthScreen>
    );
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (solution) send.mutate(solution);
  }

  return (
    <AuthScreen title={t("routes.requestAccess.title")} lead={t("routes.requestAccess.lead")}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <TextField label={t("routes.requestAccess.name")} value={name} onChange={setName} autoComplete="name" maxLength={MAX_NAME} words />
        <TextField label={t("routes.requestAccess.email")} value={email} onChange={setEmail} autoComplete="email" type="email" maxLength={MAX_EMAIL} />
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-message`} className={labelClass}>
            {t("routes.requestAccess.message")}
          </label>
          <textarea
            id={`${id}-message`}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            maxLength={MAX_MESSAGE}
            rows={3}
            className="w-full rounded-[0.625rem] border border-line bg-surface px-3 py-2.5 text-base text-text placeholder:text-dim focus:border-accent focus:outline-none"
          />
          <p className="text-sm text-muted">{t("routes.requestAccess.messageHint")}</p>
        </div>
        <div aria-hidden="true" className="sr-only">
          <label>
            {/* i18n-ignore: a trap for scripts, which nobody sees or hears. */}
            Website
            <input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
          </label>
        </div>
        {state.data && <p className="text-sm text-muted">{t("routes.requestAccess.stored", { count: Number(state.data.days) })}</p>}
        {challenge.isError && <FormError>{errorText(challenge.error)}</FormError>}
        {send.isError && <FormError>{errorText(send.error)}</FormError>}
        <button type="submit" disabled={!solution || send.isPending} className={primaryButtonClass}>
          {solution ? t("routes.requestAccess.submit") : t("routes.requestAccess.preparing")}
        </button>
      </form>
      <Link to="/signin" className={backLinkClass}>
        {t("routes.requestAccess.back")}
      </Link>
      <LegalLinks />
    </AuthScreen>
  );
}
