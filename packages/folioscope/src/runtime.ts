// SPDX-License-Identifier: AGPL-3.0-or-later
import { createBackStack, type BackStack } from "helpers4/structure";
import type { Action, FolioFrame, FolioPage, Point, Rect, Transition } from "./folio.ts";

/** An overlay open over the screen. */
export interface OpenOverlay {
  frame: FolioFrame;
  /** The transition it opened with; closing plays it backwards. */
  transition: Transition;
  /** Where a `manual` overlay goes: the hotspot that opened it, and the offset from it. */
  origin?: Rect;
  offset?: Point;
}

/** What the screen should show, and how it got there. */
export interface Step {
  frame: FolioFrame;
  /** Overlays over the frame, the top one last. */
  overlays: OpenOverlay[];
  /** Absent on the first screen and on `restart()`. */
  transition?: Transition;
  /** Going back plays the transition in reverse. */
  reverse?: boolean;
  /** `overlay` when only the top overlay changed: the screen below stays as it is. */
  layer?: "screen" | "overlay";
}

/** One entry of the history: the screen, and the overlays open over it, by frame id. */
interface State {
  frame: string;
  overlays: { id: string; transition: Transition; origin?: Rect; offset?: Point }[];
}

/**
 * The prototype's state machine, independent of the DOM: the current screen of a page, the
 * overlays over it, and the history `back` returns through.
 */
export class Runtime {
  readonly page: FolioPage;
  /**
   * The page's frames by id. An id is checked against this map before it enters a state, which is
   * why the lookups below assert that the frame exists.
   */
  private readonly frames: Map<string, FolioFrame>;
  /** The state on top, the ones `back` returns to underneath. */
  private readonly stack: BackStack<State>;
  /** Frames left by a hover or press still under way, innermost last; `back` skips them. */
  private held: string[] = [];
  private readonly start: string;
  /** The index, in the page's flows, of the flow being played; 0 when the page has none. */
  readonly flow: number;

  /** Starts on `flow` (name or index), else the page's first flow, else its first frame. */
  constructor(page: FolioPage, flow?: string) {
    this.page = page;
    this.frames = new Map(page.frames.map((f) => [f.id, f]));
    const byIndex = flow !== undefined && /^\d+$/.test(flow) && page.flows[Number(flow)];
    this.flow = byIndex
      ? Number(flow)
      : Math.max(
          0,
          page.flows.findIndex((f) => f.name === flow),
        );
    const start = page.flows[this.flow]?.start ?? page.frames[0]?.id;
    if (start === undefined || !this.frames.has(start))
      throw new Error(`page "${page.name}" has no frame to start on`);
    this.start = start;
    this.stack = createBackStack<State>({ frame: start, overlays: [] });
  }

  private get state(): State {
    return this.stack.current;
  }

  /** The screen below the overlays. */
  get frame(): FolioFrame {
    return this.frames.get(this.state.frame)!;
  }

  /** The frame on top: the last overlay, else the screen. */
  get top(): FolioFrame {
    const overlay = this.state.overlays.at(-1);
    return overlay ? this.frames.get(overlay.id)! : this.frame;
  }

  /** How many hovers and presses currently hold a frame. */
  get holding(): number {
    return this.held.length;
  }

  get canGoBack(): boolean {
    return this.stack.canGoBack;
  }

  /**
   * Applies an action; returns the step to show, or `undefined` when the screen stays. `origin`
   * is the hotspot that ran it, where a `manual` overlay opens.
   */
  run(action: Action, origin?: Rect): Step | undefined {
    switch (action.type) {
      case "navigate":
        return this.goTo(action.to, action.transition);
      case "overlay":
      case "swapOverlay": {
        if (!this.frames.has(action.to)) return undefined;
        if (action.type === "overlay" && action.toggle) {
          const open = this.state.overlays.findIndex((o) => o.id === action.to);
          if (open >= 0) return this.closeAt(open);
        }
        const overlays = [...this.state.overlays];
        if (action.type === "swapOverlay") overlays.pop();
        overlays.push({
          id: action.to,
          transition: action.transition,
          origin,
          offset: action.offset,
        });
        this.commit({ frame: this.base, overlays });
        return this.step({ transition: action.transition, layer: "overlay" });
      }
      case "close":
        return this.close();
      case "back":
        return this.back();
      default:
        // "Scroll to", "open link" and "change to" are carried out by the element (element.ts,
        // lite.ts): none of them changes the screen, the overlays or the history.
        return undefined;
    }
  }

  /**
   * Navigates to a frame, closing every overlay; `undefined` when the frame is unknown, or is
   * already the screen with no overlay over it.
   */
  goTo(frameId: string, transition?: Transition): Step | undefined {
    if (!this.frames.has(frameId) || (frameId === this.state.frame && !this.state.overlays.length))
      return undefined;
    this.commit({ frame: frameId, overlays: [] });
    return this.step({ transition });
  }

  /**
   * "While hovering" and "while pressing": shows the action's frame until `release()`, without
   * adding it to the history. Holds are ignored while an overlay is open: holding a frame over an
   * overlay is not implemented.
   */
  hold(action: Action): Step | undefined {
    if (action.type !== "navigate" || this.state.overlays.length > 0) return undefined;
    if (!this.frames.has(action.to) || action.to === this.state.frame) return undefined;
    this.held.push(this.state.frame);
    this.stack.replace({ frame: action.to, overlays: [] });
    return this.step({ transition: action.transition });
  }

  /** Ends the innermost hold: back to the frame it started from, at once. */
  release(): Step | undefined {
    const from = this.held.pop();
    if (from === undefined) return undefined;
    this.stack.replace({ frame: from, overlays: [] });
    return this.step();
  }

  /** Closes the overlay at `index` in the stack, as a toggle does: the top one is a close. */
  private closeAt(index: number): Step | undefined {
    if (index === this.state.overlays.length - 1) return this.close();
    const overlays = this.state.overlays.filter((_, i) => i !== index);
    this.stack.replace({ frame: this.state.frame, overlays });
    return this.step();
  }

  /** Closes the top overlay, with its opening transition played backwards. */
  close(): Step | undefined {
    const top = this.state.overlays.at(-1);
    if (!top) return undefined;
    const below = { frame: this.state.frame, overlays: this.state.overlays.slice(0, -1) };
    // Closing what was just opened takes it out of the history too.
    if (same(this.stack.previous, below)) this.stack.back();
    else this.stack.replace(below);
    return this.step({ transition: top.transition, reverse: true, layer: "overlay" });
  }

  /** Returns to the previous entry of the history; `undefined` when there is none. */
  back(): Step | undefined {
    // Back from a held frame starts from the frame the hold left.
    const base = this.held[0];
    this.held = [];
    if (base !== undefined) this.stack.replace({ frame: base, overlays: [] });
    const leaving = this.state;
    const previous = this.stack.back() === undefined ? undefined : this.state;
    if (previous === undefined) return base === undefined ? undefined : this.step();
    if (previous.frame === leaving.frame) {
      // Only overlays changed: undo the top one.
      const top = leaving.overlays.at(-1) ?? previous.overlays.at(-1);
      return this.step({ transition: top?.transition, reverse: true, layer: "overlay" });
    }
    // The transition that led here, played backwards.
    const transition = this.lastTransitionTo(leaving.frame, previous.frame);
    return this.step({ transition, reverse: true });
  }

  /** Returns to the frame the flow starts on, and empties the history. */
  restart(): Step {
    this.held = [];
    this.stack.reset({ frame: this.start, overlays: [] });
    return this.step();
  }

  /** The frame below any hold. */
  private get base(): string {
    return this.held[0] ?? this.state.frame;
  }

  /** Moves to `next`, recording where it came from; a hold under way is committed. */
  private commit(next: State): void {
    if (this.held.length) this.stack.replace({ frame: this.held[0]!, overlays: [] });
    this.held = [];
    this.stack.push(next);
  }

  /** The current state as a `Step`, with `how` it was reached. */
  private step(how: Omit<Step, "frame" | "overlays"> = {}): Step {
    return {
      frame: this.frame,
      overlays: this.state.overlays.map(({ id, ...rest }) => ({
        frame: this.frames.get(id)!,
        ...rest,
      })),
      ...how,
    };
  }

  /** The transition of the first link from `from` to `to`: the one `back` plays in reverse. */
  private lastTransitionTo(to: string, from: string): Transition | undefined {
    for (const hotspot of this.frames.get(from)?.hotspots ?? []) {
      for (const { action } of hotspot.interactions) {
        if (action.type === "navigate" && action.to === to) return action.transition;
      }
    }
    return undefined;
  }
}

/** Whether two history entries show the same screen under the same overlays. */
function same(a: State | undefined, b: State): boolean {
  return (
    a !== undefined &&
    a.frame === b.frame &&
    a.overlays.length === b.overlays.length &&
    a.overlays.every((o, i) => o.id === b.overlays[i]!.id)
  );
}
