import type { Segment } from "./protocol";

export const PET_SIZE = 48;

/** How far below a segment the pet can be and still hop up onto it. */
const MAX_CLIMB_REACH_PX = 260;
/** Horizontal gap allowed when hopping between two segments at the same height. */
const JUMP_GAP_MAX_PX = 90;
/** Height difference tolerance for two segments to count as "the same level". */
const JUMP_LEVEL_TOLERANCE_PX = 40;

export type Surface = { kind: "floor" } | { kind: "segment"; segment: Segment };

/**
 * Pure spatial reasoning over the window sensor's segments - no timers,
 * no drawing, no state machine. Character owns "what to do"; this owns
 * "what's physically reachable from here".
 *
 * Phase 2 scope note: this is deliberately not pathfinding or behavior
 * selection (that's Phase 4's Behavior/Needs system). Climbing is purely
 * opportunistic (a segment within reach while walking the floor), and a
 * fall always lands on the floor rather than searching for an
 * intermediate segment below - the guide's fuller "land on next segment
 * below or floor" is left for Phase 4, where the Brain has enough world
 * model to make that judgment meaningfully.
 */
export class Locomotion {
  private segments: Segment[] = [];

  setSegments(segments: Segment[]): void {
    this.segments = segments;
  }

  surfaceY(surface: Surface, canvasHeight: number): number {
    return surface.kind === "floor" ? canvasHeight - PET_SIZE : surface.segment.y - PET_SIZE;
  }

  surfaceXRange(surface: Surface, canvasWidth: number): [number, number] {
    if (surface.kind === "floor") return [0, canvasWidth - PET_SIZE];
    const { x, width } = surface.segment;
    return [x, x + width - PET_SIZE];
  }

  /** False once the window a non-floor surface belonged to is gone (closed/moved off-screen). */
  surfaceStillExists(surface: Surface): boolean {
    if (surface.kind === "floor") return true;
    return this.segments.some((s) => s.windowId === surface.segment.windowId);
  }

  /** Re-anchors to the current segment data for the same window (it may have
   * moved/resized since we last stood on it - e.g. mid-drag). */
  reanchor(surface: Surface): Surface {
    if (surface.kind === "floor") return surface;
    const updated = this.segments.find((s) => s.windowId === surface.segment.windowId);
    return updated ? { kind: "segment", segment: updated } : surface;
  }

  /** While on the floor, is there a segment within reach directly above the
   * pet's current x it could climb onto? */
  findClimbable(petX: number, canvasHeight: number): Segment | null {
    const floorY = canvasHeight - PET_SIZE;
    let best: Segment | null = null;
    let bestReach = Infinity;

    for (const s of this.segments) {
      const underneath = petX + PET_SIZE >= s.x && petX <= s.x + s.width;
      if (!underneath) continue;
      const reach = floorY - s.y;
      if (reach <= 0 || reach > MAX_CLIMB_REACH_PX) continue;
      if (reach < bestReach) {
        bestReach = reach;
        best = s;
      }
    }
    return best;
  }

  /** Walking off the edge of a window segment: is there an adjacent one
   * close enough (roughly level) to hop to, instead of falling? */
  findJumpTarget(edgeX: number, currentY: number, excludeWindowId: number): Segment | null {
    let best: Segment | null = null;
    let bestGap = Infinity;

    for (const s of this.segments) {
      if (s.windowId === excludeWindowId) continue;
      if (Math.abs(s.y - currentY) > JUMP_LEVEL_TOLERANCE_PX) continue;
      const gap = Math.min(Math.abs(s.x - edgeX), Math.abs(s.x + s.width - edgeX));
      if (gap > JUMP_GAP_MAX_PX) continue;
      if (gap < bestGap) {
        bestGap = gap;
        best = s;
      }
    }
    return best;
  }
}
