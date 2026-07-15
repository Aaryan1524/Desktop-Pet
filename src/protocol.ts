// Mirrors src-tauri/src/protocol.rs. Keep the two in sync by hand -
// this boundary is small enough that codegen isn't worth it yet.

export interface WinRect {
  id: number;
  app: string;
  x: number;
  y: number;
  w: number;
  h: number;
  layer: number;
}

export type SegmentKind = "Top" | "Left" | "Right";

export interface Segment {
  windowId: number;
  kind: SegmentKind;
  x: number;
  y: number;
  width: number;
}

export type SensorEvent =
  | { kind: "CursorMoved"; x: number; y: number; speed: number }
  | { kind: "WindowsChanged"; windows: WinRect[]; segments: Segment[] }
  | { kind: "ScreenChanged"; w: number; h: number; scale: number };
