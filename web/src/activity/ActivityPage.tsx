// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";
import { errorText } from "../api/error-text";
import { FormError } from "../components/form";
import { filterChipClass } from "../components/list/ListView";
import { useOffline } from "../offline/mode";
import ActivityChart from "./ActivityChart";
import { sumDays, useWriteActivity } from "./api";

/**
 * How much was written per day (activity chart design §4): with `vault`, that vault's alone (its page's Overview);
 * without, every vault the session shows, added up, with a chip per vault to narrow it to one.
 */
export function WriteActivity({ vault }: { vault?: string }) {
  const offline = useOffline();
  const activity = useWriteActivity(vault);
  const [only, setOnly] = useState<string | null>(null);
  if (offline) return <p className="text-muted">The activity chart needs a connection to the server.</p>;
  if (activity.isError) return <FormError>{errorText(activity.error)}</FormError>;
  if (!activity.data) return <p className="text-muted">Loading…</p>;

  const vaults = activity.data.vaults;
  const chosen = only !== null && vaults.some((v) => v.name === only) ? only : null;
  const days = sumDays(chosen === null ? vaults : vaults.filter((v) => v.name === chosen));
  const quiet = days.every((d) => d.you + d.others + d.agents === 0);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[0.8125rem] text-muted">
        Notes and files written per day, over the last {activity.data.days.toLocaleString("en-GB")} days. A note counts once for each stretch of
        writing in it, however often it was saved.
      </p>
      {/* A chip only where choosing it leaves something out (spec §0.12). */}
      {vault === undefined && vaults.length > 1 && (
        <div role="group" aria-label="Vaults" className="flex flex-wrap gap-2">
          <button type="button" aria-pressed={chosen === null} onClick={() => setOnly(null)} className={filterChipClass}>
            All vaults
          </button>
          {vaults.map((v) => (
            <button key={v.name} type="button" aria-pressed={chosen === v.name} onClick={() => setOnly(chosen === v.name ? null : v.name)} className={filterChipClass}>
              {v.name}
            </button>
          ))}
        </div>
      )}
      <ActivityChart days={days} />
      {quiet && <p className="text-muted">Nothing written in this time. Writes are counted from Kumbu² 0.9.0 on.</p>}
    </div>
  );
}

/** `/me/activity`, a tab of the Me window. */
export default function ActivityPage() {
  return <WriteActivity />;
}
