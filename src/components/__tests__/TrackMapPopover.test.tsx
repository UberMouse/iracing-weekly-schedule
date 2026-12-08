import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import TrackMapPopover from "../TrackMapPopover";
import type { WeekSchedule } from "../../types";

const week: WeekSchedule = {
  weekNumber: 1,
  seasonWeek: 1,
  trackId: 10,
  trackName: "Circuit Paul Ricard",
  trackConfig: "East",
  rainChance: 0,
  rainEnabled: false,
  trackMapUrl: "https://example.test/map.svg",
};

const rectAt = (top: number, bottom = top + 16) =>
  ({ top, bottom, left: 100, right: 300, width: 200, height: bottom - top, x: 100, y: top, toJSON: () => ({}) }) as DOMRect;

function renderAt(triggerTop: number, chromeBottom?: number) {
  render(
    <>
      {chromeBottom !== undefined && <div data-sticky-chrome data-testid="chrome" />}
      {/* Mimics the series card: its transform makes a stacking context. */}
      <div style={{ transform: "translateY(-2px)" }} data-testid="card">
        <TrackMapPopover week={week}>
          <span>Paul Ricard</span>
        </TrackMapPopover>
      </div>
    </>,
  );
  if (chromeBottom !== undefined) {
    screen.getByTestId("chrome").getBoundingClientRect = () => rectAt(0, chromeBottom);
  }
  const trigger = screen.getByText("Paul Ricard").parentElement!;
  trigger.getBoundingClientRect = () => rectAt(triggerTop);
  fireEvent.mouseEnter(trigger);
}

describe("TrackMapPopover", () => {
  it("renders outside the card so the card's stacking context can't bury it", () => {
    renderAt(600);
    const popover = screen.getByTestId("track-map-popover");
    expect(screen.getByTestId("card").contains(popover)).toBe(false);
    expect(popover.parentElement).toBe(document.body);
  });

  it("opens above the trigger when there is room", () => {
    renderAt(600);
    const popover = screen.getByTestId("track-map-popover");
    expect(popover.style.top).toBe("592px");
    expect(popover.style.transform).toContain("translateY(-100%)");
  });

  it("flips below when opening above would run under the sticky bars", () => {
    // 400px from the window top is room enough on its own, but not once the
    // 130px of sticky nav + filter bar is taken off.
    renderAt(400, 130);
    const popover = screen.getByTestId("track-map-popover");
    expect(popover.style.top).toBe("424px");
    expect(popover.style.transform).not.toContain("translateY(-100%)");
  });

  it("stays above when below is even tighter", () => {
    // jsdom's window is 768px tall: 270px free above vs 82px below.
    renderAt(670, 400);
    expect(screen.getByTestId("track-map-popover").style.transform).toContain("translateY(-100%)");
  });

  it("closes when the page scrolls", async () => {
    renderAt(600);
    expect(screen.getByTestId("track-map-popover")).toBeInTheDocument();
    fireEvent.scroll(window);
    await waitFor(() => expect(screen.queryByTestId("track-map-popover")).toBeNull());
  });
});
