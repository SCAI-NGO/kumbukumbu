// SPDX-License-Identifier: AGPL-3.0-or-later
// Adapted from chatsundere (apps/admin-client/src/routes/invitations/reveal-screen.tsx)
import QRCode from "qrcode";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { labelClass, primaryButtonClass, secondaryButtonClass } from "../../components/form";
import { CopyButton, LeaveDialog, useLeaveGuard } from "../../components/shownOnce";
import { useWindowLock } from "../../windows/context";

/**
 * An e-mail with the link, in the admin's own mail app: Kumbu² sends none. Always in English, never in the admin's
 * language, which says nothing about the person's; the admin can still rewrite it before sending.
 */
function mailto(to: string, name: string, link: string) {
  // i18n-ignore: English on purpose
  const subject = "Your invitation to Kumbu²";
  // i18n-ignore: English on purpose
  const body = `Hello ${name},\n\nhere is your invitation to Kumbu². The link works once, within 7 days:\n\n${link}\n`;
  return `mailto:${encodeURIComponent(to).replace(/%40/g, "@")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/**
 * A new invitation's link and QR code, shown once. Until the link was copied, leaving the page or closing asks
 * once. Link and QR live in component state only. For an access request, `mail` adds an e-mail to send it in.
 */
export default function InvitationReveal({ link, mail, onDone }: { link: string; mail?: { to: string; name: string }; onDone(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const [saved, setSaved] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [closing, setClosing] = useState(false);
  const [qr, setQr] = useState<string | null>(null);
  const blocker = useLeaveGuard(saved);
  useWindowLock(t("admin.invitationReveal.lock"));

  useEffect(() => {
    let current = true;
    // SVG needs no canvas; the data URL goes to an <img> and nowhere else.
    QRCode.toString(link, { type: "svg", margin: 2, errorCorrectionLevel: "M" })
      .then((svg) => current && setQr(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`))
      .catch(() => current && setQr(null));
    return () => {
      current = false;
    };
  }, [link]);

  const copied = (ok: boolean) => {
    setCopyFailed(!ok);
    if (ok) setSaved(true);
  };

  const leave = {
    id: `${id}-leave`,
    title: t("admin.invitationReveal.leaveTitle"),
    text: t("admin.invitationReveal.leaveText"),
  };

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-5">
      <h2 id={`${id}-title`} className="text-[1.375rem] font-bold text-text">
        {t("admin.invitationReveal.title")}
      </h2>
      <p className="text-text-body">{t("admin.invitationReveal.lead")}</p>

      <div className="flex flex-col gap-1.5">
        <p className={labelClass}>{t("admin.invitationReveal.link")}</p>
        <pre
          aria-label={t("admin.invitationReveal.linkLabel")}
          className="rounded-[12px] border border-line bg-surface p-4 font-mono text-base leading-relaxed break-all whitespace-pre-wrap text-text select-all"
        >
          {link}
        </pre>
        <CopyButton value={link} label={t("admin.invitationReveal.copy")} className={secondaryButtonClass} onResult={copied} />
        {mail && (
          <a
            href={mailto(mail.to, mail.name, link)}
            onClick={() => setSaved(true)}
            className={`${secondaryButtonClass} flex items-center justify-center`}
          >
            {t("admin.invitationReveal.mail", { to: mail.to })}
          </a>
        )}
      </div>

      {qr && (
        // A white ground whatever the colour scheme: scanners need dark on light.
        <img src={qr} alt={t("admin.invitationReveal.qr")} className="size-56 self-center rounded-[12px] bg-white" />
      )}

      {copyFailed && (
        <p aria-live="polite" className="text-sm text-text">
          {t("admin.invitationReveal.copyFailed")}
        </p>
      )}

      <button type="button" onClick={() => (saved ? onDone() : setClosing(true))} className={primaryButtonClass}>
        {t("common.done")}
      </button>

      {blocker.state === "blocked" && <LeaveDialog {...leave} onStay={() => blocker.reset?.()} onLeave={() => blocker.proceed?.()} />}
      {closing && <LeaveDialog {...leave} onStay={() => setClosing(false)} onLeave={onDone} />}
    </section>
  );
}
