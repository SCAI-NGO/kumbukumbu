// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { errorText } from "../api/error-text";
import { useMayChange } from "../api/notes";
import { calendarUrl } from "../api/paths";
import { FormError } from "../components/form";
import { useDiscreet } from "../discreet/state";
import NeedsConnection from "../offline/NeedsConnection";
import { useWhatsOn, type EntryView, type WhatsOnView } from "./api";
import { keptTagOf } from "./backLink";
import { useClosing } from "./ClosedToast";
import EntryItem, { type EntryActions } from "./EntryItem";
import LaterMenu, { useMoved, type Moved } from "./LaterMenu";
import TagFilter, { useTagFilter } from "./TagFilter";

/**
 * `/me/whats-on`, a tab of the Me window: what is on over every vault the session shows (spec §7.6), overdue first, then ongoing, then upcoming;
 * each with its vault, and ✓ and Later on an open to-do. At the bottom, the dates that couldn't be read, if any. `?tag=`
 * narrows it to a tag; while discreet vaults are shown, the tag stays on the page instead, out of the address.
 */
export default function WhatsOnPage() {
  const shown = useDiscreet((s) => s.revealed);
  // Afresh as the reveal starts or ends: a tag chosen while shown, and words typed in the field, go with it.
  return <WhatsOnFiltered key={shown ? "shown" : "hidden"} inAddress={!shown} />;
}

function WhatsOnFiltered({ inAddress }: { inAddress: boolean }) {
  const [tag, choose] = useTagFilter(inAddress, keptTagOf(useLocation().state));
  const whatsOn = useWhatsOn(tag);
  return (
    <>
      {/* The window's bar is the Me window's; the tag filter heads the tab instead. */}
      <div className="flex justify-end">
        <TagFilter tag={tag} choose={choose} />
      </div>
      <NeedsConnection sentence="What's on needs a connection. It's back when you are.">
        {whatsOn.isPending && <p className="text-sm text-muted">Loading …</p>}
        {whatsOn.isError && <p className="text-text">{errorText(whatsOn.error)}</p>}
        {whatsOn.data && <WhatsOn view={whatsOn.data} kept={inAddress ? undefined : tag} />}
      </NeedsConnection>
    </>
  );
}

/** `kept`: the tag the page keeps out of the address, which a note opened from here takes along on its way back. */
function WhatsOn({ view, kept }: { view: WhatsOnView; kept?: string }) {
  const closing = useClosing();
  const moving = useMoved();
  const [problem, setProblem] = useState<string | null>(null);
  const say = (text: string | null) => {
    closing.setProblem(null);
    setProblem(text);
  };
  const onMoved = (moved: Moved) => {
    closing.dismiss();
    moving.onMoved(moved);
  };
  const actions: EntryActions = {
    onDone: (entry) => {
      setProblem(null);
      moving.dismiss();
      closing.close(entry);
    },
    renderLater: (entry) => <LaterMenu entry={entry} onProblem={say} onMoved={onMoved} />,
  };
  const unread = view.couldntReadVaults[0];
  // `w-full`: its items are size containers, which give it no width of their own; under the window's flex column with
  // auto margins it would shrink to nothing, a title one character a line.
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      {(problem ?? closing.problem) && <FormError>{problem ?? closing.problem}</FormError>}
      {view.items.length === 0 ? (
        <p className="text-text-body">Nothing on. Enjoy it.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {view.items.map((entry) => (
            <Item key={entry.path} entry={entry} actions={actions} kept={kept} />
          ))}
        </ul>
      )}
      {view.couldntRead > 0 && unread && (
        <p className="text-sm">
          <Link to={`${calendarUrl(unread)}#couldnt-read`} replace className="inline-flex min-h-12 items-center font-medium text-accent-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-accent">
            {view.couldntRead === 1 ? "1 date I couldn't read" : `${view.couldntRead} dates I couldn't read`}
          </Link>
        </p>
      )}
      {closing.toast}
      {moving.toast}
    </div>
  );
}

/** One item, with ✓ and Later only where the person may write: What's on spans vaults of different roles. */
function Item({ entry, actions, kept }: { entry: EntryView; actions: EntryActions; kept?: string }) {
  const writable = useMayChange(entry.path);
  return <EntryItem entry={entry} actions={writable ? actions : undefined} vault={entry.vault} kept={kept} />;
}
