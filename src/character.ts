import { Locomotion, PET_SIZE, type Surface } from "./locomotion";
import type { Segment } from "./protocol";

export type PetState = "walk" | "sit" | "sleep" | "fall";

const WALK_SPEED_PX_PER_SEC = 60;
const SIT_MIN_S = 2;
const SIT_MAX_S = 4;
const WALK_MIN_S = 2;
const WALK_MAX_S = 5;
const SLEEP_MIN_MS = 6000;
const SLEEP_MAX_MS = 12000;
const FALL_GRAVITY_PX_PER_S2 = 900;
const FALL_ROTATION_PER_S = Math.PI * 2.4;

const LEFT_EYE = { x: PET_SIZE * 0.3, y: PET_SIZE * 0.35 };
const RIGHT_EYE = { x: PET_SIZE * 0.7, y: PET_SIZE * 0.35 };
const EYE_SOCKET_RADIUS = 5;
const PUPIL_RADIUS = 2.5;
/** How far the pupil can shift within its socket toward the cursor. */
const PUPIL_MAX_OFFSET = EYE_SOCKET_RADIUS - PUPIL_RADIUS;

/**
 * Walk/sit/sleep/fall state machine, terrain-aware locomotion (Phase 2),
 * and eye tracking, split out of Renderer so eyes can repaint on
 * CursorMoved events without depending on the RAF loop (guide §2.4: "no
 * RAF needed when otherwise idle"). Eyes track in every state, including
 * sleep - the guide's checkpoint explicitly requires that, so there's no
 * closed-eye sleep pose here; sleep is conveyed by the body alone.
 */
export class Character {
  state: PetState = "walk";
  x = 0;
  private y = 0;

  private readonly locomotion = new Locomotion();
  private surface: Surface = { kind: "floor" };
  private fallVelocity = 0;
  private fallRotation = 0;

  private stateElapsedS = 0;
  private stateDurationS = randomRange(WALK_MIN_S, WALK_MAX_S);
  private wakeTimer: number | null = null;
  private eyeTargetX = 0;
  private eyeTargetY = 0;

  constructor(
    private readonly requestAnimate: () => void,
    private readonly onActivityChange: (active: boolean) => void,
  ) {}

  hasActiveAnimation(): boolean {
    return this.state !== "sleep";
  }

  setEyeTarget(x: number, y: number): void {
    this.eyeTargetX = x;
    this.eyeTargetY = y;
  }

  /** New window-terrain snapshot from the window sensor. */
  setSegments(segments: Segment[], canvasHeight: number): void {
    this.locomotion.setSegments(segments);
    if (this.surface.kind === "floor") return;

    if (!this.locomotion.surfaceStillExists(this.surface)) {
      this.startFalling();
      return;
    }

    // Re-anchor to the segment's current position/size (e.g. mid-drag),
    // preserving the pet's offset along it so it visibly follows.
    const oldSegment = this.surface.segment;
    const reanchored = this.locomotion.reanchor(this.surface);
    if (reanchored.kind === "segment") {
      const relativeOffset = this.x - oldSegment.x;
      const maxOffset = Math.max(0, reanchored.segment.width - PET_SIZE);
      this.surface = reanchored;
      this.x = reanchored.segment.x + clamp(relativeOffset, 0, maxOffset);
      this.y = this.locomotion.surfaceY(this.surface, canvasHeight);
    }
  }

  update(dtS: number, canvasWidth: number, canvasHeight: number): void {
    this.stateElapsedS += dtS;

    if (this.state === "walk") {
      this.updateWalk(dtS, canvasWidth, canvasHeight);
    } else if (this.state === "sit") {
      if (this.stateElapsedS >= this.stateDurationS) this.transitionTo("sleep", canvasHeight);
    } else if (this.state === "fall") {
      this.updateFall(dtS, canvasHeight);
    }
  }

  private updateWalk(dtS: number, canvasWidth: number, canvasHeight: number): void {
    if (this.surface.kind === "floor") {
      const climbable = this.locomotion.findClimbable(this.x, canvasHeight);
      if (climbable) {
        this.surface = { kind: "segment", segment: climbable };
        this.y = this.locomotion.surfaceY(this.surface, canvasHeight);
      }
    }

    this.x += WALK_SPEED_PX_PER_SEC * dtS;
    this.y = this.locomotion.surfaceY(this.surface, canvasHeight);
    const [, maxX] = this.locomotion.surfaceXRange(this.surface, canvasWidth);

    if (this.x >= maxX) {
      this.x = maxX;
      if (this.surface.kind === "segment") {
        const edgeX = this.surface.segment.x + this.surface.segment.width;
        const jumpTarget = this.locomotion.findJumpTarget(edgeX, this.surface.segment.y, this.surface.segment.windowId);
        if (jumpTarget) {
          this.surface = { kind: "segment", segment: jumpTarget };
          this.x = jumpTarget.x;
          this.y = this.locomotion.surfaceY(this.surface, canvasHeight);
          return;
        }
      }
      this.transitionTo("sit", canvasHeight);
      return;
    }
    if (this.stateElapsedS >= this.stateDurationS) this.transitionTo("sit", canvasHeight);
  }

  private updateFall(dtS: number, canvasHeight: number): void {
    this.fallVelocity += FALL_GRAVITY_PX_PER_S2 * dtS;
    this.y += this.fallVelocity * dtS;
    this.fallRotation += FALL_ROTATION_PER_S * dtS;

    const floorY = canvasHeight - PET_SIZE;
    if (this.y >= floorY) {
      this.y = floorY;
      this.fallRotation = 0;
      this.surface = { kind: "floor" };
      this.transitionTo("sit", canvasHeight); // brief recovery pause after landing
    }
  }

  draw(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    // this.x/this.y are always the top-left corner, in every state - keep
    // that convention intact and rotate around the shape's own center
    // instead of changing what (x, y) means during a fall.
    ctx.translate(this.x, this.y);
    if (this.state === "fall") {
      ctx.translate(PET_SIZE / 2, PET_SIZE / 2);
      ctx.rotate(this.fallRotation);
      ctx.translate(-PET_SIZE / 2, -PET_SIZE / 2);
    }

    ctx.fillStyle = this.state === "sleep" ? "#5f5fc7" : "#7c7cf0";
    ctx.beginPath();
    ctx.roundRect(0, 0, PET_SIZE, PET_SIZE, 12);
    ctx.fill();

    if (this.state !== "fall") {
      this.drawEye(ctx, LEFT_EYE);
      this.drawEye(ctx, RIGHT_EYE);
    }

    ctx.restore();
  }

  private drawEye(ctx: CanvasRenderingContext2D, socket: { x: number; y: number }): void {
    // Sockets are drawn in the ctx.translate(this.x, this.y) space set up
    // by draw(), but the cursor target is in world/canvas space - convert.
    const worldX = this.x + socket.x;
    const worldY = this.y + socket.y;
    const dx = this.eyeTargetX - worldX;
    const dy = this.eyeTargetY - worldY;
    const dist = Math.hypot(dx, dy) || 1;
    const pupilX = socket.x + (dx / dist) * PUPIL_MAX_OFFSET;
    const pupilY = socket.y + (dy / dist) * PUPIL_MAX_OFFSET;

    ctx.fillStyle = "white";
    ctx.beginPath();
    ctx.arc(socket.x, socket.y, EYE_SOCKET_RADIUS, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#1a1a2e";
    ctx.beginPath();
    ctx.arc(pupilX, pupilY, PUPIL_RADIUS, 0, Math.PI * 2);
    ctx.fill();
  }

  private transitionTo(next: PetState, canvasHeight: number): void {
    this.state = next;
    this.stateElapsedS = 0;

    if (next === "walk") {
      // Restart from the left edge of the current surface (floor or
      // segment) - without this, waking up already at max-x would
      // immediately re-trigger sit on the very next frame.
      this.x = this.surface.kind === "floor" ? 0 : this.surface.segment.x;
      this.stateDurationS = randomRange(WALK_MIN_S, WALK_MAX_S);
      this.onActivityChange(true);
    } else if (next === "sit") {
      this.stateDurationS = randomRange(SIT_MIN_S, SIT_MAX_S);
      this.y = this.locomotion.surfaceY(this.surface, canvasHeight);
    } else if (next === "sleep") {
      this.onActivityChange(false);
      this.scheduleWake(canvasHeight);
    }
  }

  private startFalling(): void {
    this.state = "fall";
    this.stateElapsedS = 0;
    this.fallVelocity = 0;
    this.fallRotation = 0;
    // A falling pet isn't "on" anything - clearing this to floor also
    // means a second, unrelated WindowsChanged arriving mid-fall won't
    // see the same stale vanished-segment reference and re-trigger
    // startFalling(), which would reset the animation partway through.
    this.surface = { kind: "floor" };
    // y is already wherever the pet was standing when its segment vanished.
    this.onActivityChange(true);
    this.requestAnimate(); // ensure the RAF loop is running to animate the fall
  }

  private scheduleWake(canvasHeight: number): void {
    if (this.wakeTimer !== null) window.clearTimeout(this.wakeTimer);
    const sleepMs = SLEEP_MIN_MS + Math.random() * (SLEEP_MAX_MS - SLEEP_MIN_MS);
    this.wakeTimer = window.setTimeout(() => {
      this.wakeTimer = null;
      this.transitionTo("walk", canvasHeight);
      this.requestAnimate();
    }, sleepMs);
  }
}

function randomRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
