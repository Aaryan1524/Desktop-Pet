//! Types shared across the Rust/webview boundary. Kept intentionally small:
//! sensors emit `SensorEvent`s, the webview consumes the mirrored TS types
//! in `src/protocol.ts`. Nothing in the Brain lives here yet (Phase 4).

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind")]
pub enum SensorEvent {
    CursorMoved { x: f64, y: f64, speed: f64 },
    WindowsChanged { windows: Vec<WinRect>, segments: Vec<Segment> },
    ScreenChanged { w: f64, h: f64, scale: f64 },
}

/// A top-level, on-screen, normal-layer window, in canonical Quartz
/// top-left coordinates (already true for CGWindowList's own bounds -
/// no Y-flip needed at this boundary).
#[derive(Debug, Clone, Serialize)]
pub struct WinRect {
    pub id: u32,
    pub app: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub layer: i32,
}

#[derive(Debug, Clone, Copy, Serialize)]
pub enum SegmentKind {
    Top,
    Left,
    Right,
}

/// A walkable line derived from a window's edge. `window_id` lets
/// locomotion re-anchor the pet when that specific window moves or
/// disappears (guide §2.4: follow a drag, fall+recover on close).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Segment {
    pub window_id: u32,
    pub kind: SegmentKind,
    pub x: f64,
    pub y: f64,
    pub width: f64,
}
