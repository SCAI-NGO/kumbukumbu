// SPDX-License-Identifier: AGPL-3.0-or-later
import { ZoomOut } from "lucide-react";
import { useMemo, useRef, useState, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { usePrinting } from "../../print/printing";
import { useDeviceState } from "../../queries/deviceState";
import type { Plot } from "./chartData";
import { describePlot, renderChart } from "./chartSvg";
import { clampZoom, plotWindow, zoomable, zoomPlot, type Zoom } from "./chartZoom";

/** A drag shorter than this, in the picture's own pixels, is a click. */
const DRAG = 6;
/** Two taps this close are a double tap. */
const DOUBLE_TAP_MS = 300;

/**
 * A chart's picture that zooms (ADR 0140): a drag across the plot zooms to that x range and a double-click goes back,
 * on the phone a pinch and a double tap; "Reset zoom" shows while zoomed. The window is kept on this device by
 * `zoomKey` where the chart has a lasting place, else for as long as the picture is shown; it is never written to the
 * note, and print draws the whole chart.
 */
export function ZoomableChart({ plot, locale, width, height, zoomKey }: { plot: Plot; locale: string; width?: number; height?: number; zoomKey?: string }) {
  const { t } = useTranslation();
  const [kept, keep] = useDeviceState<Zoom | null>(zoomKey ?? "", null);
  const [own, setOwn] = useState<Zoom | null>(null);
  const [zoom, setZoom] = zoomKey ? [kept, keep] : [own, setOwn];
  // A pinch draws as it goes and is kept as it ends.
  const [preview, setPreview] = useState<Zoom | null>(null);
  const printing = usePrinting((s) => s.printing);
  const can = zoomable(plot) && !printing;
  const shown = can ? (preview ?? zoom) : null;
  const svg = useMemo(() => renderChart(zoomPlot(plot, shown), { width, height, locale }), [plot, shown, width, height, locale]);

  const box = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ start: number; end: number } | null>(null);
  const touches = useRef(new Map<number, number>());
  const pinch = useRef<{ distance: number; middle: number; window: Zoom } | null>(null);
  const lastTap = useRef(0);

  /** Where the pointer is in the picture's own pixels, and the plot's box and ends there. */
  const measure = (clientX: number) => {
    const picture = box.current?.querySelector("svg");
    const area = picture?.querySelector("[data-plot]");
    if (!picture || !area) return null;
    const rect = picture.getBoundingClientRect();
    const scale = rect.width > 0 ? Number(picture.getAttribute("width")) / rect.width : 1;
    const w = plotWindow(area);
    const x = (clientX - rect.left) * scale;
    const valueAt = (px: number) => w.from + ((px - w.left) / (w.right - w.left)) * (w.to - w.from);
    return { x, inside: x >= w.left && x <= w.right, valueAt, window: { from: w.from, to: w.to }, scale };
  };

  const zoomTo = (next: Zoom | null) => setZoom(next && clampZoom(plot, next));

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (!can) return;
    if (e.pointerType === "touch") {
      const m = measure(e.clientX);
      if (!m) return;
      touches.current.set(e.pointerId, m.x);
      if (touches.current.size === 2) {
        const [a, b] = [...touches.current.values()];
        pinch.current = { distance: Math.abs(a - b), middle: m.valueAt((a + b) / 2), window: shown ?? m.window };
      }
      return;
    }
    if (e.button !== 0) return;
    const m = measure(e.clientX);
    if (!m?.inside) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDrag({ start: m.x, end: m.x });
  };

  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") {
      if (!touches.current.has(e.pointerId)) return;
      const m = measure(e.clientX);
      if (!m) return;
      touches.current.set(e.pointerId, m.x);
      const p = pinch.current;
      if (!p || touches.current.size !== 2) return;
      const [a, b] = [...touches.current.values()];
      const factor = p.distance / Math.max(1, Math.abs(a - b));
      const half = ((p.window.to - p.window.from) / 2) * factor;
      setPreview({ from: p.middle - half, to: p.middle + half });
      return;
    }
    if (!drag) return;
    const m = measure(e.clientX);
    if (m) setDrag({ ...drag, end: m.x });
  };

  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") {
      touches.current.delete(e.pointerId);
      if (pinch.current) {
        if (touches.current.size === 0) {
          if (preview) zoomTo(preview);
          setPreview(null);
          pinch.current = null;
        }
        return;
      }
      if (e.type !== "pointerup") return;
      if (e.timeStamp - lastTap.current < DOUBLE_TAP_MS) {
        setZoom(null);
        lastTap.current = 0;
      } else lastTap.current = e.timeStamp;
      return;
    }
    if (!drag) return;
    setDrag(null);
    if (e.type !== "pointerup" || Math.abs(drag.end - drag.start) < DRAG) return;
    const m = measure(e.clientX);
    if (!m) return;
    const [a, b] = [m.valueAt(Math.min(drag.start, drag.end)), m.valueAt(Math.max(drag.start, drag.end))];
    zoomTo({ from: a, to: b });
  };

  // The drag's band over the picture, in the wrapper's CSS pixels.
  const band = (() => {
    if (!drag || !box.current) return null;
    const picture = box.current.querySelector("svg");
    if (!picture) return null;
    const scale = picture.getBoundingClientRect().width / Number(picture.getAttribute("width")) || 1;
    return { left: Math.min(drag.start, drag.end) * scale, width: Math.abs(drag.end - drag.start) * scale };
  })();

  return (
    <div className="relative w-full max-w-[45rem]">
      {/* The SVG is our own text, every text in it escaped (chartSvg); the wrapper is the picture for a screen reader. */}
      <div
        ref={box}
        role="img"
        aria-label={plot.title || t(`blocks.chart.typeNames.${plot.type}`)}
        aria-description={describePlot(plot)}
        title={can ? t("blocks.chart.zoomHint") : undefined}
        data-zoomable={can ? "" : undefined}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onDoubleClick={() => can && setZoom(null)}
        className={`w-full overflow-hidden rounded-[8px] border border-line [&>svg]:h-auto [&>svg]:w-full ${can ? "cursor-crosshair touch-pan-y select-none" : ""}`}
        dangerouslySetInnerHTML={{ __html: svg.replace(' role="img"', ' aria-hidden="true"') }}
      />
      {band && <div aria-hidden className="pointer-events-none absolute inset-y-0 bg-accent/15" style={{ left: band.left, width: band.width }} />}
      {shown && (
        <button
          type="button"
          onClick={() => setZoom(null)}
          className="absolute top-1.5 right-1.5 flex min-h-7 items-center gap-1 rounded-full border border-line bg-surface px-2.5 font-mono text-[0.75rem] text-text-body shadow-sm hover:text-text focus-visible:outline-2 focus-visible:outline-accent print:hidden"
        >
          <ZoomOut size={13} aria-hidden />
          {t("blocks.chart.resetZoom")}
        </button>
      )}
    </div>
  );
}
