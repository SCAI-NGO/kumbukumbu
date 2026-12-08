// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "react-i18next";
import ConfirmTyped from "../components/ConfirmTyped";
import { useExport } from "./useExport";
import { useStepUp } from "../twoFactor/stepUp";

/** One export (a vault, a checkpoint) after the password: the ZIP is plain text and plain files, outside Kumbu²'s encryption. */
export default function ExportConfirm({ title, href, onClose }: { title: string; href: string; onClose(): void }) {
  const { t } = useTranslation();
  const stepUp = useStepUp();
  const exporting = useExport();
  return (
    <ConfirmTyped
      title={title}
      text={t("data.exportConfirm.text")}
      action={t("data.exportConfirm.action")}
      pending={exporting.pending}
      error={exporting.error}
      stepUp={stepUp}
      onConfirm={async () => {
        if (await exporting.start(href, stepUp.body)) onClose();
      }}
      onClose={onClose}
    />
  );
}
