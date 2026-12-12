// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useProposalCount } from "./api";

/** At the top of What's on (UX review, finding 3): agent changes that wait for her, linking to Agent changes; else nothing. */
export default function ProposalsWaiting() {
  const { t } = useTranslation();
  const count = useProposalCount().data ?? 0;
  if (count === 0) return null;
  return (
    <p className="text-sm">
      <Link to="/me/proposals" replace className="inline-flex min-h-12 items-center rounded-[10px] border border-warning px-3 font-medium text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent">
        {t("proposals.waiting", { count })}
      </Link>
    </p>
  );
}
