// SPDX-License-Identifier: AGPL-3.0-or-later
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { historyUrl } from "../api/paths";
import { InPlace } from "../components/Sheet";
import { FetchLog } from "../fetches/FetchLogPage";
import { AccessList } from "../me/AccessHistory";
import ActivitySheet from "../shell/ActivitySheet";
import CheckpointsSheet from "../shell/CheckpointsSheet";

/** What a tab opens (a note, the lightbox, a checkpoint) takes the window's place by its own navigation: nothing to close first. */
const stay = () => {};

/** The tabs that were sheets of their own, in place. Activity opens with a changeset's revert when the URL names one (`?revert=<id>`, `revertUrl`). */
export function ActivityTab() {
  const vault = useParams().vault!;
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  return (
    <InPlace value>
      <ActivitySheet
        vault={vault}
        onClose={stay}
        onOpenTrash={() => navigate(historyUrl(vault, "trash"), { replace: true })}
        revert={search.get("revert")}
        onRevertClosed={() => setSearch({}, { replace: true })}
      />
    </InPlace>
  );
}

export function CheckpointsTab() {
  return (
    <InPlace value>
      <CheckpointsSheet vault={useParams().vault!} onClose={stay} />
    </InPlace>
  );
}

/** Me › Access history for this vault alone (UX package spec §4, §11.6). */
export function AccessTab() {
  return <AccessList vault={useParams().vault!} />;
}

export function FetchLogTab() {
  return <FetchLog vault={useParams().vault!} />;
}
