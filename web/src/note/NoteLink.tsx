// SPDX-License-Identifier: AGPL-3.0-or-later
import { Link, type LinkProps } from "react-router-dom";
import SourceMark from "../external/SourceMark";
import { useHoverPreview } from "./HoverPreview";

/**
 * A link to another note, with its preview on hover or a long press (W4); one to an external note (`external`, its
 * source type) carries the source's mark after its text.
 */
export default function NoteLink({ path, preview, external, children, ...props }: LinkProps & { path: string; preview: boolean; external?: string | null }) {
  const { linkProps, card } = useHoverPreview(path);
  return (
    <>
      <Link
        {...props}
        {...(preview ? linkProps : {})}
        className={`text-accent-text underline decoration-accent/45 underline-offset-[3px]${external ? " link-external-note" : ""}`}
      >
        {children}
        {external && (
          <span className="ml-1 inline-flex align-[-0.15em]">
            <SourceMark type={external} size={12} />
          </span>
        )}
      </Link>
      {preview && card}
    </>
  );
}
