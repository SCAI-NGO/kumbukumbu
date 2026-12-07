// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, useState } from "react";
import { inlineSvg } from "./inlineSvg";

/**
 * An SVG file's bytes drawn in the page, rebuilt from the allowlist (`inlineSvg`, ADR 0095), with `className` on the
 * drawing; one that isn't drawn inline (not an SVG to the browser, too many elements) shows as an image, as before.
 * Until it is drawn, its placeholder tells a print to wait (ADR 0094).
 */
export default function SvgDrawing({ blob, name, className, onBroken }: { blob: Blob; name: string; className: string; onBroken?: () => void }) {
  const host = useRef<HTMLSpanElement>(null);
  // "inline", or the object URL of the image it is shown as instead.
  const [drawn, setDrawn] = useState<string>();
  useEffect(() => {
    const target = host.current!;
    let gone = false;
    let url: string | undefined;
    void blob.text().then((text) => {
      if (gone) return;
      const svg = inlineSvg(text, name);
      if (svg) {
        svg.setAttribute("class", className);
        target.replaceChildren(svg);
        setDrawn("inline");
      } else {
        url = URL.createObjectURL(blob);
        setDrawn(url);
      }
    });
    return () => {
      gone = true;
      target.replaceChildren();
      if (url) URL.revokeObjectURL(url);
      setDrawn(undefined);
    };
  }, [blob, name, className]);
  return (
    <>
      <span ref={host} data-print-pending={drawn === undefined ? "" : undefined} className="contents" />
      {drawn !== undefined && drawn !== "inline" && <img src={drawn} alt={name} decoding="async" onError={onBroken} className={className} />}
    </>
  );
}
