// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import Appearance from "./Appearance";
import Calendar from "./Calendar";
import Editor from "./Editor";
import RouteTabs, { type RouteTab } from "./RouteTabs";

const tabs = (t: TFunction): readonly RouteTab[] => [
  { id: "appearance", label: t("settings.tabs.appearance"), panel: () => <Appearance /> },
  { id: "calendar", label: t("settings.tabs.calendar"), panel: () => <Calendar /> },
  { id: "editor", label: t("settings.tabs.editor"), panel: () => <Editor /> },
];

/** Settings › General (settings window tidy-up spec §2): how Kumbu² looks and behaves for her, a tab each. */
export default function General() {
  const { t } = useTranslation();
  return <RouteTabs label={t("settings.tabs.general")} base="/settings/general" tabs={tabs(t)} />;
}
