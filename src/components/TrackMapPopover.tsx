import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import type { WeekSchedule } from "../types";

interface Props {
  week: WeekSchedule;
  children: React.ReactNode;
}

/** ~330px tall (288 content + padding + label), plus the 8px gap to the trigger. */
const POPOVER_HEIGHT = 340;
/** 288 content + padding + border. */
const POPOVER_WIDTH = 314;
const GAP = 8;

interface Placement {
  left: number;
  top: number;
  below: boolean;
}

/**
 * Bottom edge of the sticky bars pinned to the top of the viewport (nav,
 * filter bar), marked `data-sticky-chrome`. A popover opening above the
 * trigger would otherwise slide underneath them.
 */
function stickyChromeBottom(): number {
  let bottom = 0;
  for (const el of document.querySelectorAll("[data-sticky-chrome]")) {
    bottom = Math.max(bottom, el.getBoundingClientRect().bottom);
  }
  return bottom;
}

export default function TrackMapPopover({ week, children }: Props) {
  const [placement, setPlacement] = useState<Placement | null>(null);
  const triggerRef = useRef<HTMLSpanElement>(null);

  const handleMouseEnter = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    // Prefer above; drop below when above would run under the sticky bars,
    // unless below is even tighter (it then overlaps the bars, but stays visible).
    const spaceAbove = rect.top - stickyChromeBottom();
    const spaceBelow = window.innerHeight - rect.bottom;
    const below = spaceAbove < POPOVER_HEIGHT && spaceBelow > spaceAbove;
    setPlacement({
      left: Math.max(GAP, Math.min(rect.left, window.innerWidth - POPOVER_WIDTH - GAP)),
      top: below ? rect.bottom + GAP : rect.top - GAP,
      below,
    });
  }, []);

  // Fixed-position popovers don't follow the page, so close on scroll.
  const show = placement !== null;
  useEffect(() => {
    if (!show) return;
    const hide = () => setPlacement(null);
    window.addEventListener("scroll", hide, { capture: true, passive: true });
    return () => window.removeEventListener("scroll", hide, { capture: true });
  }, [show]);

  if (!week.trackMapLayers && !week.trackMapUrl) {
    return <>{children}</>;
  }

  const layers = week.trackMapLayers;
  const flipBelow = placement?.below ?? false;

  const popover = (
    <AnimatePresence>
      {placement && (
        // Positioning wrapper: keeps the "sit above the trigger" translate off
        // the animated element, whose transform motion owns.
        <motion.div
          key="track-map-popover"
          data-testid="track-map-popover"
          className="fixed z-50 pointer-events-none"
          style={{
            left: placement.left,
            top: placement.top,
            transform: placement.below ? undefined : "translateY(-100%)",
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: flipBelow ? -4 : 4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: flipBelow ? -4 : 4 }}
            transition={{ type: "spring", stiffness: 500, damping: 30 }}
            className="bg-[var(--color-surface-elevated)] border border-[var(--color-border)] rounded-lg p-3 shadow-xl shadow-black/40"
          >
            <div className="relative w-72 h-72">
              {layers ? (
                <>
                  {layers.inactive && (
                    <img src={layers.inactive} alt="" className="absolute inset-0 w-full h-full object-contain opacity-30" />
                  )}
                  {layers.active && (
                    <img src={layers.active} alt="" className="absolute inset-0 w-full h-full object-contain" />
                  )}
                  {layers.pitroad && (
                    <img src={layers.pitroad} alt="" className="absolute inset-0 w-full h-full object-contain opacity-60" />
                  )}
                  {layers.startFinish && (
                    <img src={layers.startFinish} alt="" className="absolute inset-0 w-full h-full object-contain" />
                  )}
                  {layers.turns && (
                    <img src={layers.turns} alt="" className="absolute inset-0 w-full h-full object-contain opacity-70" />
                  )}
                </>
              ) : (
                <img
                  src={week.trackMapUrl}
                  alt={`${week.trackName} track map`}
                  loading="lazy"
                  className="w-full h-full object-contain"
                />
              )}
            </div>
            <div className="text-[10px] text-[var(--color-text-muted)] text-center mt-1.5 font-mono">
              {week.trackName}
              {week.trackConfig ? ` — ${week.trackConfig}` : ""}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  return (
    <span
      ref={triggerRef}
      className="inline-block"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={() => setPlacement(null)}
    >
      {children}
      {/* Portalled to <body>: a series card's hover transform makes it a
          stacking context, which would trap the popover under the sticky bars. */}
      {createPortal(popover, document.body)}
    </span>
  );
}
