// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, type ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import { primaryButtonClass } from "../../components/form";
import { install, useInstallOffer } from "../../update/install";
import { isStandalone } from "../../update/InstallHint";
import { useUpdate } from "../../update/store";
import { appVersion, parseVersion } from "../../update/version";
import { Section } from "./Section";

export default function About() {
  return (
    <>
      <AboutSection />
      <InstallSection />
    </>
  );
}

/** This app's build, and the server's when it differs (an update not taken yet). */
function AboutSection() {
  const { t } = useTranslation();
  const app = parseVersion(appVersion);
  const server = parseVersion(useUpdate((s) => s.server));
  const differs = app && server && (app.semver !== server.semver || app.sha !== server.sha);
  return (
    <Section title={t("settings.about.title")}>
      <p className="text-text-body">{app ? t("settings.about.version", { semver: app.semver, sha: app.sha }) : t("settings.about.development")}</p>
      {differs && <p className="text-text-body">{t("settings.about.server", { semver: server.semver, sha: server.sha })}</p>}
    </Section>
  );
}

/** Where this browser installs from, so only its own steps are shown (spec §11.3). */
function platform(): "ios" | "android" | "desktop" | "mac" | null {
  const ua = navigator.userAgent;
  // iPadOS's Safari calls itself a Mac; its touch screen tells it apart.
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
  if (/Android/.test(ua)) return "android";
  if (/Chrome\/|Edg\//.test(ua)) return "desktop";
  if (/Macintosh/.test(ua) && /Safari\//.test(ua) && !/Firefox\//.test(ua)) return "mac";
  return null;
}

function InstallSection() {
  const { t } = useTranslation();
  const { hash } = useLocation();
  const section = useRef<HTMLDivElement>(null);
  const offered = useInstallOffer();
  // The phone's hint links here (`/settings/about/kumbu#install`); a navigation within the app doesn't scroll to it by itself.
  useEffect(() => {
    if (hash === "#install") section.current?.scrollIntoView?.({ block: "start" });
  }, [hash]);

  return (
    <div ref={section}>
      <Section title={t("settings.about.install.title")} id="install">
        {isStandalone() ? (
          <p className="text-text-body">{t("settings.about.install.installed")}</p>
        ) : (
          <>
            <p className="text-text-body">{t("settings.about.install.what")}</p>
            {offered ? (
              <button type="button" onClick={install} className={`${primaryButtonClass} sm:w-auto sm:self-start`}>
                {t("settings.about.install.button")}
              </button>
            ) : (
              <Steps />
            )}
          </>
        )}
      </Section>
    </div>
  );
}

/** Until Chrome or Edge offers its prompt (or where none comes), the browser's own way. */
function Steps() {
  const { t } = useTranslation();
  const b = { b: <b /> };
  switch (platform()) {
    case "ios":
      return (
        <InstallSteps>
          <li>
            <Trans i18nKey="settings.about.install.iosShare" components={b} />
          </li>
          <li>
            <Trans i18nKey="settings.about.install.iosAdd" components={b} />
          </li>
        </InstallSteps>
      );
    case "android":
      return (
        <InstallSteps>
          <li>{t("settings.about.install.androidMenu")}</li>
          <li>
            <Trans i18nKey="settings.about.install.androidInstall" components={b} />
          </li>
        </InstallSteps>
      );
    case "desktop":
      return (
        <InstallSteps>
          <li>{t("settings.about.install.desktopIcon")}</li>
          <li>
            <Trans i18nKey="settings.about.install.desktopMenu" components={b} />
          </li>
        </InstallSteps>
      );
    case "mac":
      return (
        <InstallSteps>
          <li>
            <Trans i18nKey="settings.about.install.macDock" components={b} />
          </li>
        </InstallSteps>
      );
    case null:
      return <p className="text-text-body">{t("settings.about.install.cannot")}</p>;
  }
}

function InstallSteps({ children }: { children: ReactNode }) {
  return <ol className="list-decimal pl-5 text-text-body">{children}</ol>;
}
