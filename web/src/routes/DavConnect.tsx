// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TFunction } from "i18next";
import { useId, useState, type ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import type { components } from "../api/schema";
import { labelClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { CopyButton, LeaveDialog, useLeaveGuard } from "../components/shownOnce";
import { useWindowLock } from "../windows/context";

type DavShare = components["schemas"]["DavShareView"];

const codeClass = "rounded-[6px] bg-surface-2 px-1 font-mono text-[0.9em] break-all text-text";
const blockClass = "rounded-[12px] border border-line bg-surface p-4 font-mono text-sm leading-relaxed break-all whitespace-pre-wrap text-text-body select-all";

const Code = ({ children }: { children?: ReactNode }) => <code className={codeClass}>{children}</code>;

/** A value with its own copy button: the URL, the username and, once, the password. */
function Field({ label, copy, value, onCopied }: { label: string; copy: string; value: string; onCopied(ok: boolean): void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className={labelClass}>{label}</p>
      <pre aria-label={label} className={`${blockClass} text-base text-text`}>
        {value}
      </pre>
      <CopyButton value={value} label={copy} className={secondaryButtonClass} onResult={onCopied} />
    </div>
  );
}

/** One client's steps for `username` on `host` (WebDAV design §3.9); none of them holds the password. */
function clients(username: string, host: string, t: TFunction): { name: string; steps: ReactNode }[] {
  const url = `https://${host}/dav/`;
  const dolphin = `webdavs://${username}@${host}/dav/`;
  const rclone = `[kumbu]\ntype = webdav\nurl = ${url}\nvendor = owncloud\nuser = ${username}\npass = ${t("routes.davConnect.rclonePass")}`;
  const code = { code: <Code /> };
  return [
    {
      name: "KDE Dolphin",
      steps: (
        <p>
          <Trans
            i18nKey="routes.davConnect.dolphin"
            values={{ url: dolphin }}
            components={{ target: <a href={dolphin} className="font-mono break-all text-accent underline" /> }}
          />
        </p>
      ),
    },
    {
      name: "GNOME Files",
      steps: (
        <p>
          <Trans i18nKey="routes.davConnect.gnome" values={{ url: `davs://${username}@${host}/dav/` }} components={code} />
        </p>
      ),
    },
    {
      name: "macOS Finder",
      steps: (
        <p>
          <Trans i18nKey="routes.davConnect.finder" values={{ url, username }} components={code} />
        </p>
      ),
    },
    {
      name: "Windows Explorer",
      steps: (
        <>
          <p>
            <Trans i18nKey="routes.davConnect.windows" values={{ url, username }} components={code} />
          </p>
          <p>{t("routes.davConnect.windowsPrompt")}</p>
          <pre className={blockClass}>{`net use K: ${url} /user:${username} *`}</pre>
        </>
      ),
    },
    {
      name: "rclone",
      steps: (
        <>
          <p>
            <Trans i18nKey="routes.davConnect.rclone" components={code} />
          </p>
          <pre className={blockClass}>{rclone}</pre>
          <p>
            <Trans i18nKey="routes.davConnect.rcloneObscure" components={code} />
          </p>
        </>
      ),
    },
    {
      name: "Obsidian Remotely Save",
      steps: (
        <p>
          <Trans i18nKey="routes.davConnect.remotelySave" values={{ url, username }} components={code} />
        </p>
      ),
    },
    {
      name: t("routes.davConnect.nextcloudName"),
      steps: (
        <>
          <p>
            <Trans i18nKey="routes.davConnect.nextcloud" values={{ host, username }} components={code} />
          </p>
          <p>{t("routes.davConnect.nextcloudEach")}</p>
        </>
      ),
    },
  ];
}

/**
 * How to mount a WebDAV share: its URL and username, each with a copy button, and each client's steps with the
 * username filled in. Right after the share is made, also its password, shown this once and kept in component state
 * only; until something was copied, leaving asks once. From a share's row it comes without the password, which the
 * app no longer has.
 */
export default function DavConnect({ share, password, onDone }: { share: DavShare; password?: string; onDone(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const [saved, setSaved] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [closing, setClosing] = useState(false);
  const shownOnce = password !== undefined;
  const blocker = useLeaveGuard(saved || !shownOnce);
  useWindowLock(shownOnce ? t("routes.davConnect.lock") : null);
  const host = window.location.host;

  // Only the password counts as saved: the URL and the username can be read here again.
  const copied = (ok: boolean, secret = false) => {
    setCopyFailed(!ok);
    if (ok && secret) setSaved(true);
  };

  const leave = {
    id: `${id}-leave`,
    title: t("routes.davConnect.leaveTitle"),
    text: t("routes.davConnect.leaveText"),
  };

  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-5">
      <h2 id={`${id}-title`} className="text-[1.375rem] font-bold break-words text-text">
        {t("routes.connectorReveal.title", { name: share.label })}
      </h2>
      {shownOnce ? (
        <p className="text-text-body">{t("routes.davConnect.shownOnce")}</p>
      ) : (
        <p className="text-text-body">{t("routes.davConnect.shownBefore")}</p>
      )}

      <Field label={t("routes.davConnect.url")} copy={t("routes.davConnect.copyUrl")} value={`https://${host}/dav/`} onCopied={(ok) => copied(ok)} />
      <Field label={t("routes.auth.username")} copy={t("routes.davConnect.copyUsername")} value={share.username} onCopied={(ok) => copied(ok)} />
      {shownOnce && <Field label={t("routes.auth.password")} copy={t("routes.davConnect.copyPassword")} value={password} onCopied={(ok) => copied(ok, true)} />}

      {copyFailed && (
        <p aria-live="polite" className="text-sm text-text">
          {t("routes.davConnect.copyFailed")}
        </p>
      )}

      <section aria-labelledby={`${id}-know`} className="flex flex-col gap-2">
        <h3 id={`${id}-know`} className="text-lg font-bold text-text">
          {t("routes.davConnect.goodToKnow")}
        </h3>
        <ul className="flex list-disc flex-col gap-2 pl-5 text-text-body">
          <li>
            <Trans i18nKey="routes.davConnect.copyFirst" components={{ code: <Code /> }} />
          </li>
          <li>{t("routes.davConnect.onePerDevice")}</li>
          <li>{t("routes.davConnect.notTheOnlyCopy")}</li>
        </ul>
      </section>

      <section aria-labelledby={`${id}-how`} className="flex flex-col gap-2">
        <h3 id={`${id}-how`} className="text-lg font-bold text-text">
          {t("routes.davShares.howToConnect")}
        </h3>
        {clients(share.username, host, t).map((client) => (
          <details key={client.name} className="rounded-[12px] border border-line bg-surface px-4 py-3">
            <summary className="min-h-11 cursor-pointer content-center font-medium text-text">{client.name}</summary>
            <div className="flex flex-col gap-2 pt-2 text-text-body">{client.steps}</div>
          </details>
        ))}
      </section>

      {shownOnce ? (
        <button type="button" onClick={() => (saved ? onDone() : setClosing(true))} className={primaryButtonClass}>
          {t("common.done")}
        </button>
      ) : (
        <button type="button" onClick={onDone} className={secondaryButtonClass}>
          {t("routes.davConnect.back")}
        </button>
      )}

      {blocker.state === "blocked" && <LeaveDialog {...leave} onStay={() => blocker.reset?.()} onLeave={() => blocker.proceed?.()} />}
      {closing && <LeaveDialog {...leave} onStay={() => setClosing(false)} onLeave={onDone} />}
    </section>
  );
}
