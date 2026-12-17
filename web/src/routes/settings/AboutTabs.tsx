// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { LegalSettings } from "../../legal/LegalPage";
import { useLegal } from "../../legal/legal";
import About from "./About";
import RouteTabs, { type RouteTab } from "./RouteTabs";

/** Settings › About (settings window tidy-up spec §2): Kumbu² itself, and the imprint and privacy statement where the server shows them (ADR 0092). */
export default function AboutTabs() {
  const { t } = useTranslation();
  const legal = useLegal();
  const { tab } = useParams();
  // A link to the imprint waits for the server to say whether it shows one; About itself doesn't.
  if (legal === undefined && tab === "legal") return <></>;
  const tabs: RouteTab[] = [
    { id: "kumbu", label: t("settings.tabs.about"), panel: () => <About /> },
    ...(legal ? [{ id: "legal", label: t("settings.tabs.legal"), panel: () => <LegalSettings /> }] : []),
  ];
  return <RouteTabs label={t("settings.tabs.about")} base="/settings/about" tabs={tabs} />;
}
