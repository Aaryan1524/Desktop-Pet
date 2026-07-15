import { Character } from "./character";
import type { Segment } from "./protocol";

/** Cursor movement below this (px) doesn't visibly change pupil position -
 * skip the repaint. Without this, the cursor sensor's 10Hz idle poll rate
 * repaints a stationary pet 10x/sec while "asleep", costing ~1.5-2% CPU
 * measured - well over the guide's <0.5% idle budget. */
const EYE_TARGET_EPSILON_PX = 2;

/**
 * Owns the canvas and the RAF start/stop discipline: the loop only runs
 * while the character has an active animation, and stops entirely
 * (rafId = null) once it doesn't (guide §1.5). `repaint()` lets
 * event-driven updates (eye tracking) redraw the current frame without
 * touching the RAF loop, so eyes can track the cursor even while asleep.
 */
export class Renderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly character: Character;
  private rafId: number | null = null;
  private lastFrameTime: number | null = null;
  private onActivityChange: (active: boolean) => void = () => {};
  private lastEyeTargetX = Number.NaN;
  private lastEyeTargetY = Number.NaN;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2d canvas context unavailable");
    this.ctx = ctx;
    this.character = new Character(
      () => this.start(),
      (active) => this.onActivityChange(active),
    );

    this.resize();
    window.addEventListener("resize", () => this.resize());
  }

  /** Called whenever the character's walk/sit/sleep state changes. */
  setActivityListener(listener: (active: boolean) => void): void {
    this.onActivityChange = listener;
  }

  /** New window-terrain snapshot from the window sensor. */
  setSegments(segments: Segment[]): void {
    this.character.setSegments(segments, this.canvas.height);
    // Falling/re-anchoring can happen while sitting/asleep (RAF stopped);
    // force a repaint so it's visible immediately rather than waiting for
    // the next unrelated wake.
    if (this.rafId === null) this.repaint();
  }

  setEyeTarget(x: number, y: number): void {
    this.character.setEyeTarget(x, y);

    // While RAF is running, the next tick's repaint() picks this up for
    // free. While stopped (sitting/asleep), only force an extra repaint if
    // the target moved enough to matter - see EYE_TARGET_EPSILON_PX.
    if (this.rafId !== null) return;
    const dx = x - this.lastEyeTargetX;
    const dy = y - this.lastEyeTargetY;
    if (Math.abs(dx) < EYE_TARGET_EPSILON_PX && Math.abs(dy) < EYE_TARGET_EPSILON_PX) return;

    this.lastEyeTargetX = x;
    this.lastEyeTargetY = y;
    this.repaint();
  }

  private resize(): void {
    this.canvas.width = window.innerWidth;
    this.canvas.height = window.innerHeight;
    // Resizing clears the canvas bitmap; repaint so the pet doesn't vanish
    // while asleep (RAF stopped, nothing else would redraw it).
    this.repaint();
  }

  /** Starts the RAF loop if it isn't already running. No-op while asleep-and-idle. */
  start(): void {
    if (this.rafId !== null) return;
    this.lastFrameTime = null;
    const tick = (t: number) => {
      const dtS = this.lastFrameTime === null ? 0 : (t - this.lastFrameTime) / 1000;
      this.lastFrameTime = t;

      this.character.update(dtS, this.canvas.width, this.canvas.height);
      this.repaint();

      if (this.character.hasActiveAnimation()) {
        this.rafId = requestAnimationFrame(tick);
      } else {
        this.rafId = null;
        this.lastFrameTime = null;
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  /** Draws the current frame without starting or affecting the RAF loop. */
  repaint(): void {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.character.draw(this.ctx);
  }
}
