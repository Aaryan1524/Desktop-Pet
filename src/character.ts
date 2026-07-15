export type PetState = "walk" | "sit" | "sleep";

const PET_SIZE = 48;
const WALK_SPEED_PX_PER_SEC = 60;
const SIT_MIN_S = 2;
const SIT_MAX_S = 4;
const WALK_MIN_S = 2;
const WALK_MAX_S = 5;
const SLEEP_MIN_MS = 6000;
const SLEEP_MAX_MS = 12000;

const LEFT_EYE = { x: PET_SIZE * 0.3, y: PET_SIZE * 0.35 };
const RIGHT_EYE = { x: PET_SIZE * 0.7, y: PET_SIZE * 0.35 };
const EYE_SOCKET_RADIUS = 5;
const PUPIL_RADIUS = 2.5;
/** How far the pupil can shift within its socket toward the cursor. */
const PUPIL_MAX_OFFSET = EYE_SOCKET_RADIUS - PUPIL_RADIUS;

/**
 * Phase 1's hardcoded locomotion (walk/sit/sleep) plus Phase 2's eye
 * tracking, split out of Renderer so eyes can repaint on CursorMoved
 * events without depending on the RAF loop (guide §2.4: "no RAF needed
 * when otherwise idle"). Eyes track in every state, including sleep -
 * the guide's checkpoint explicitly requires that, so there's no
 * closed-eye sleep pose here; sleep is conveyed by the body alone.
 */
export class Character {
  state: PetState = "walk";
  x = 0;

  private stateElapsedS = 0;
  private stateDurationS = randomRange(WALK_MIN_S, WALK_MAX_S);
  private wakeTimer: number | null = null;
  private eyeTargetX = 0;
  private eyeTargetY = 0;

  constructor(
    private readonly onWake: () => void,
    private readonly onActivityChange: (active: boolean) => void,
  ) {}

  hasActiveAnimation(): boolean {
    return this.state !== "sleep";
  }

  setEyeTarget(x: number, y: number): void {
    this.eyeTargetX = x;
    this.eyeTargetY = y;
  }

  update(dtS: number, canvasWidth: number): void {
    this.stateElapsedS += dtS;

    if (this.state === "walk") {
      this.x += WALK_SPEED_PX_PER_SEC * dtS;
      const maxX = canvasWidth - PET_SIZE;
      if (this.x >= maxX) {
        this.x = maxX;
        this.transitionTo("sit");
        return;
      }
      if (this.stateElapsedS >= this.stateDurationS) this.transitionTo("sit");
    } else if (this.state === "sit") {
      if (this.stateElapsedS >= this.stateDurationS) this.transitionTo("sleep");
    }
  }

  draw(ctx: CanvasRenderingContext2D, canvasHeight: number): void {
    const groundY = canvasHeight - PET_SIZE;

    ctx.save();
    ctx.translate(this.x, groundY);

    ctx.fillStyle = this.state === "sleep" ? "#5f5fc7" : "#7c7cf0";
    ctx.beginPath();
    ctx.roundRect(0, 0, PET_SIZE, PET_SIZE, 12);
    ctx.fill();

    this.drawEye(ctx, LEFT_EYE, groundY);
    this.drawEye(ctx, RIGHT_EYE, groundY);

    ctx.restore();
  }

  private drawEye(
    ctx: CanvasRenderingContext2D,
    socket: { x: number; y: number },
    groundY: number,
  ): void {
    // Sockets are drawn in the ctx.translate(this.x, groundY) space set up
    // by draw(), but the cursor target is in world/canvas space - convert.
    const worldX = this.x + socket.x;
    const worldY = groundY + socket.y;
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

  private transitionTo(next: PetState): void {
    this.state = next;
    this.stateElapsedS = 0;

    if (next === "walk") {
      this.x = 0;
      this.stateDurationS = randomRange(WALK_MIN_S, WALK_MAX_S);
      this.onActivityChange(true);
    } else if (next === "sit") {
      this.stateDurationS = randomRange(SIT_MIN_S, SIT_MAX_S);
    } else if (next === "sleep") {
      this.onActivityChange(false);
      this.scheduleWake();
    }
  }

  private scheduleWake(): void {
    if (this.wakeTimer !== null) window.clearTimeout(this.wakeTimer);
    const sleepMs = SLEEP_MIN_MS + Math.random() * (SLEEP_MAX_MS - SLEEP_MIN_MS);
    this.wakeTimer = window.setTimeout(() => {
      this.wakeTimer = null;
      this.transitionTo("walk");
      this.onWake();
    }, sleepMs);
  }
}

function randomRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}
