use crate::protocol::{Segment, SegmentKind, SensorEvent, WinRect};
use crate::sensors::activity::ActivityState;
use core_foundation::array::{CFArrayGetCount, CFArrayGetValueAtIndex};
use core_foundation::base::TCFType;
use core_foundation::dictionary::{CFDictionaryGetValueIfPresent, CFDictionaryRef};
use core_foundation::number::CFNumber;
use core_foundation::string::{CFString, CFStringRef};
use core_graphics::window::{
    copy_window_info, kCGNullWindowID, kCGWindowBounds, kCGWindowLayer,
    kCGWindowListExcludeDesktopElements, kCGWindowListOptionOnScreenOnly, kCGWindowNumber,
    kCGWindowOwnerName, kCGWindowOwnerPID,
};
use std::ffi::c_void;
use std::sync::mpsc::Sender;
use std::time::{Duration, Instant};

const IDLE_HZ: f64 = 0.5;
const ACTIVE_HZ: f64 = 5.0;
/// A rect that moved less than this (px) since the last emitted snapshot
/// isn't worth re-planning over (guide §2.3: "never re-plan on identical
/// data" - the pet would otherwise look epileptic from 1px window jitter).
const MOVE_EPSILON: f64 = 2.0;

/// Polls `CGWindowListCopyWindowInfo` - no permission required, unlike
/// window *titles* (`kCGWindowName`, which needs Screen Recording and
/// which we deliberately never read - guide §0). Only normal app windows
/// (`layer == 0`) count as terrain; the Dock/menu bar/overlays and our
/// own window are filtered out.
pub fn spawn(tx: Sender<SensorEvent>, activity: ActivityState) {
    let own_pid = std::process::id() as i64;
    std::thread::spawn(move || {
        let mut last_windows: Vec<WinRect> = Vec::new();

        loop {
            let hz = if activity.is_active() { ACTIVE_HZ } else { IDLE_HZ };
            let period = Duration::from_secs_f64(1.0 / hz);
            let tick_start = Instant::now();

            let windows = list_windows(own_pid);
            if windows_changed(&last_windows, &windows) {
                let segments = compute_segments(&windows);
                if tx
                    .send(SensorEvent::WindowsChanged {
                        windows: windows.clone(),
                        segments,
                    })
                    .is_err()
                {
                    return; // receiver gone - app is shutting down
                }
                last_windows = windows;
            }

            let elapsed = tick_start.elapsed();
            if elapsed < period {
                std::thread::sleep(period - elapsed);
            }
        }
    });
}

fn windows_changed(prev: &[WinRect], next: &[WinRect]) -> bool {
    if prev.len() != next.len() {
        return true;
    }
    prev.iter().zip(next.iter()).any(|(a, b)| {
        a.id != b.id
            || (a.x - b.x).abs() > MOVE_EPSILON
            || (a.y - b.y).abs() > MOVE_EPSILON
            || (a.w - b.w).abs() > MOVE_EPSILON
            || (a.h - b.h).abs() > MOVE_EPSILON
    })
}

/// Front-to-back order, matching `kCGWindowListOptionOnScreenOnly`'s
/// documented ordering - index doubles as z-order rank for occlusion.
fn list_windows(own_pid: i64) -> Vec<WinRect> {
    let mut result = Vec::new();

    let Some(array) = copy_window_info(
        kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements,
        kCGNullWindowID,
    ) else {
        return result;
    };

    let array_ref = array.as_concrete_TypeRef();
    let count = unsafe { CFArrayGetCount(array_ref) };

    for i in 0..count {
        let dict_ref = unsafe { CFArrayGetValueAtIndex(array_ref, i) } as CFDictionaryRef;
        if dict_ref.is_null() {
            continue;
        }

        let Some(layer) = dict_number(dict_ref, unsafe { kCGWindowLayer }) else {
            continue;
        };
        if layer.to_i32() != Some(0) {
            continue; // only normal app windows - excludes menu bar, Dock, overlays
        }

        let Some(pid) = dict_number(dict_ref, unsafe { kCGWindowOwnerPID }) else {
            continue;
        };
        if pid.to_i64() == Some(own_pid) {
            continue; // exclude our own click-through overlay window
        }

        let Some(id) = dict_number(dict_ref, unsafe { kCGWindowNumber }) else {
            continue;
        };
        let Some(bounds_ref) = dict_value(dict_ref, unsafe { kCGWindowBounds }) else {
            continue;
        };
        let bounds_dict = bounds_ref as CFDictionaryRef;
        let (Some(x), Some(y), Some(w), Some(h)) = (
            dict_number_by_str(bounds_dict, "X").and_then(|n| n.to_f64()),
            dict_number_by_str(bounds_dict, "Y").and_then(|n| n.to_f64()),
            dict_number_by_str(bounds_dict, "Width").and_then(|n| n.to_f64()),
            dict_number_by_str(bounds_dict, "Height").and_then(|n| n.to_f64()),
        ) else {
            continue;
        };

        let app = dict_string(dict_ref, unsafe { kCGWindowOwnerName })
            .unwrap_or_else(|| "?".to_string());

        result.push(WinRect {
            id: id.to_i64().unwrap_or(0) as u32,
            app,
            x,
            y,
            w,
            h,
            layer: 0,
        });
    }

    // `array` (the safe CFArray wrapper) releases itself via Drop when it
    // goes out of scope here - no manual CFRelease needed or wanted.
    result
}

fn dict_value(dict: CFDictionaryRef, key: CFStringRef) -> Option<*const c_void> {
    let mut value: *const c_void = std::ptr::null();
    let found = unsafe { CFDictionaryGetValueIfPresent(dict, key as *const c_void, &mut value) };
    if found != 0 && !value.is_null() {
        Some(value)
    } else {
        None
    }
}

fn dict_number(dict: CFDictionaryRef, key: CFStringRef) -> Option<CFNumber> {
    let value = dict_value(dict, key)?;
    Some(unsafe { CFNumber::wrap_under_get_rule(value as core_foundation::number::CFNumberRef) })
}

fn dict_number_by_str(dict: CFDictionaryRef, key: &str) -> Option<CFNumber> {
    let key = CFString::new(key);
    dict_number(dict, key.as_concrete_TypeRef())
}

fn dict_string(dict: CFDictionaryRef, key: CFStringRef) -> Option<String> {
    let value = dict_value(dict, key)?;
    let cf_string =
        unsafe { CFString::wrap_under_get_rule(value as core_foundation::string::CFStringRef) };
    Some(cf_string.to_string())
}

/// Each window contributes a top-edge segment (its title bar, full
/// width). Segments occluded by a strictly-higher (more front) window
/// are dropped; front-to-back order comes from `list_windows`'s index.
fn compute_segments(windows: &[WinRect]) -> Vec<Segment> {
    let mut segments: Vec<Segment> = windows
        .iter()
        .map(|w| Segment {
            window_id: w.id,
            kind: SegmentKind::Top,
            x: w.x,
            y: w.y,
            width: w.w,
        })
        .collect();

    segments.retain(|seg| {
        !windows.iter().enumerate().any(|(front_i, front)| {
            let is_this_windows_segment = front.id == seg.window_id;
            if is_this_windows_segment {
                return false;
            }
            let is_more_in_front = windows
                .iter()
                .position(|w| w.id == seg.window_id)
                .is_some_and(|owner_i| front_i < owner_i);
            is_more_in_front
                && front.x <= seg.x
                && seg.x + seg.width <= front.x + front.w
                && front.y <= seg.y
                && seg.y <= front.y + front.h
        })
    });

    segments.sort_by(|a, b| a.y.partial_cmp(&b.y).unwrap_or(std::cmp::Ordering::Equal));
    segments
}
