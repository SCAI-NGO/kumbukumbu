// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, type ReactNode } from "react";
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
  const app = parseVersion(appVersion);
  const server = parseVersion(useUpdate((s) => s.server));
  const differs = app && server && (app.semver !== server.semver || app.sha !== server.sha);
  return (
    <Section title="About">
      <p className="text-text-body">{app ? `Kumbu² ${app.semver} (${app.sha})` : "Kumbu² development build"}</p>
      {differs && <p className="text-text-body">{`Server: ${server.semver} (${server.sha})`}</p>}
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
  const { hash } = useLocation();
  const section = useRef<HTMLDivElement>(null);
  const offered = useInstallOffer();
  // The phone's hint links here (`/settings/about#install`); a navigation within the app doesn't scroll to it by itself.
  useEffect(() => {
    if (hash === "#install") section.current?.scrollIntoView?.({ block: "start" });
  }, [hash]);

  return (
    <div ref={section}>
      <Section title="Install as an app" id="install">
        {isStandalone() ? (
          <p className="text-text-body">Kumbu² is installed as an app on this device.</p>
        ) : (
          <>
            <p className="text-text-body">Kumbu² gets an icon of its own and opens in its own window. Updates still arrive by themselves.</p>
            {offered ? (
              <button type="button" onClick={install} className={`${primaryButtonClass} sm:w-auto sm:self-start`}>
                Install Kumbu²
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
  switch (platform()) {
    case "ios":
      return (
        <InstallSteps>
          <li>
            Tap <b>Share</b>.
          </li>
          <li>
            Tap <b>Add to Home Screen</b>.
          </li>
        </InstallSteps>
      );
    case "android":
      return (
        <InstallSteps>
          <li>Open the menu ⋮.</li>
          <li>
            Tap <b>Install app</b> (or <b>Add to Home screen</b>).
          </li>
        </InstallSteps>
      );
    case "desktop":
      return (
        <InstallSteps>
          <li>Click the install icon at the right of the address bar,</li>
          <li>
            or open the menu and choose <b>Install Kumbu²</b>.
          </li>
        </InstallSteps>
      );
    case "mac":
      return (
        <InstallSteps>
          <li>
            Choose <b>File</b> › <b>Add to Dock</b>.
          </li>
        </InstallSteps>
      );
    case null:
      return <p className="text-text-body">This browser can't install Kumbu² as an app. Chrome and Edge can, and Safari on iPhone, iPad and the Mac.</p>;
  }
}

function InstallSteps({ children }: { children: ReactNode }) {
  return <ol className="list-decimal pl-5 text-text-body">{children}</ol>;
}
