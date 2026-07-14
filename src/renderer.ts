type PetState = "walk" | "sit" | "sleep";

const PET_SIZE = 48;
const WALK_SPEED_PX_PER_SEC = 60;
const SIT_MIN_S = 2;
const SIT_MAX_S = 4;
const WALK_MIN_S = 2;
const WALK_MAX_S = 5;
const SLEEP_MIN_MS = 6000;
const SLEEP_MAX_MS = 12000;

/**
 * Phase 1 placeholder locomotion: walk right along the bottom edge, sit,
 * sleep, wake on a timer, repeat. Real behavior selection arrives in
 * Phase 4; this just proves the RAF-stops-when-idle discipline works.
 */
export class Renderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private rafId: number | null = null;
  private lastFrameTime: number | null = null;
  private wakeTimer: number | null = null;

  private state: PetState = "walk";
  private x = 0;
  private groundY = 0;
  private stateElapsedS = 0;
  private stateDurationS = randomRange(WALK_MIN_S, WALK_MAX_S);

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2d canvas context unavailable");
    this.ctx = ctx;

    this.resize();
    window.addEventListener("resize", () => this.resize());
  }

  private resize(): void {
    this.canvas.width = window.innerWidth;
    this.canvas.height = window.innerHeight;
    this.groundY = this.canvas.height - PET_SIZE;
    // Resizing the canvas clears its bitmap. If we're asleep, RAF is stopped
    // and nothing would repaint until the next wake — draw once now so the
    // pet doesn't vanish for up to SLEEP_MAX_MS.
    this.draw();
  }

  /** Starts the RAF loop if it isn't already running. No-op while asleep-and-idle. */
  start(): void {
    if (this.rafId !== null) return;
    this.lastFrameTime = null;
    const tick = (t: number) => {
      const dtS = this.lastFrameTime === null ? 0 : (t - this.lastFrameTime) / 1000;
      this.lastFrameTime = t;

      this.update(dtS);
      this.draw();

      if (this.hasActiveAnimation()) {
        this.rafId = requestAnimationFrame(tick);
      } else {
        this.rafId = null;
        this.lastFrameTime = null;
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private hasActiveAnimation(): boolean {
    return this.state !== "sleep";
  }

  private update(dtS: number): void {
    this.stateElapsedS += dtS;

    if (this.state === "walk") {
      this.x += WALK_SPEED_PX_PER_SEC * dtS;
      const maxX = this.canvas.width - PET_SIZE;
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

  private transitionTo(next: PetState): void {
    this.state = next;
    this.stateElapsedS = 0;

    if (next === "walk") {
      this.x = 0;
      this.stateDurationS = randomRange(WALK_MIN_S, WALK_MAX_S);
    } else if (next === "sit") {
      this.stateDurationS = randomRange(SIT_MIN_S, SIT_MAX_S);
    } else if (next === "sleep") {
      this.scheduleWake();
    }
  }

  private scheduleWake(): void {
    if (this.wakeTimer !== null) window.clearTimeout(this.wakeTimer);
    const sleepMs = SLEEP_MIN_MS + Math.random() * (SLEEP_MAX_MS - SLEEP_MIN_MS);
    this.wakeTimer = window.setTimeout(() => {
      this.wakeTimer = null;
      this.transitionTo("walk");
      this.start();
    }, sleepMs);
  }

  private draw(): void {
    const { ctx, canvas } = this;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    ctx.translate(this.x, this.groundY);

    ctx.fillStyle = this.state === "sleep" ? "#5f5fc7" : "#7c7cf0";
    ctx.beginPath();
    ctx.roundRect(0, 0, PET_SIZE, PET_SIZE, 12);
    ctx.fill();

    if (this.state === "sleep") {
      ctx.strokeStyle = "#1a1a2e";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(PET_SIZE * 0.22, PET_SIZE * 0.35);
      ctx.lineTo(PET_SIZE * 0.38, PET_SIZE * 0.35);
      ctx.moveTo(PET_SIZE * 0.62, PET_SIZE * 0.35);
      ctx.lineTo(PET_SIZE * 0.78, PET_SIZE * 0.35);
      ctx.stroke();
    } else {
      ctx.fillStyle = "#1a1a2e";
      ctx.beginPath();
      ctx.arc(PET_SIZE * 0.3, PET_SIZE * 0.35, 3, 0, Math.PI * 2);
      ctx.arc(PET_SIZE * 0.7, PET_SIZE * 0.35, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }
}

function randomRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}
