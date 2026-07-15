use crate::protocol::SensorEvent;
use crate::sensors::activity::ActivityState;
use crate::sensors::coords::cocoa_y_to_quartz_y;
use cocoa::appkit::NSEvent;
use cocoa::base::nil;
use cocoa::foundation::NSPoint;
use core_graphics::display::CGDisplay;
use std::sync::mpsc::Sender;
use std::time::{Duration, Instant};

const IDLE_HZ: f64 = 10.0;
const ACTIVE_HZ: f64 = 30.0;
/// Exponential smoothing weight for the previous speed estimate. Tuned to
/// smooth per-tick timing jitter without lagging noticeably behind real
/// cursor speed changes.
const SPEED_SMOOTHING: f64 = 0.7;
/// Below this movement (points) since the last *sent* event, skip the
/// send entirely rather than pay the IPC/serialize/JS-dispatch cost for
/// data nothing downstream can visibly react to. Polling still happens
/// every tick (cheap); only the expensive cross-boundary send is gated.
/// Measured impact: without this, a stationary cursor cost ~0.7-1.2% CPU
/// via the emit pipeline alone (before any repaint) - over the guide's
/// prime-directive idle budget of <0.5%.
const SEND_EPSILON: f64 = 1.0;
/// Send at least this often even when stationary, so speed can decay to
/// ~0 downstream and consumers can tell the sensor is still alive.
const HEARTBEAT: Duration = Duration::from_secs(1);

/// Polls `NSEvent.mouseLocation` - no Accessibility permission required,
/// unlike a CGEventTap (guide §2.2: "do not use a CGEventTap here").
/// Converts to canonical Quartz top-left coords at this sensor's own
/// boundary, per the guide's #1-bug-source warning.
pub fn spawn(tx: Sender<SensorEvent>, activity: ActivityState) {
    std::thread::spawn(move || {
        let mut last: Option<(f64, f64, Instant)> = None;
        let mut last_sent: Option<(f64, f64, Instant)> = None;
        let mut speed = 0.0_f64;

        loop {
            let hz = if activity.is_active() { ACTIVE_HZ } else { IDLE_HZ };
            let period = Duration::from_secs_f64(1.0 / hz);
            let tick_start = Instant::now();

            // CGDisplayBounds(CGMainDisplayID()) equivalent: the main
            // display's height in points, which is what NSEvent's Cocoa
            // coordinate space is measured against.
            let main_height = CGDisplay::main().bounds().size.height;
            let (x, cocoa_y) = unsafe {
                let point: NSPoint = NSEvent::mouseLocation(nil);
                (point.x, point.y)
            };
            let y = cocoa_y_to_quartz_y(cocoa_y, main_height);

            if let Some((last_x, last_y, last_t)) = last {
                let dt = tick_start.duration_since(last_t).as_secs_f64().max(1e-3);
                let dist = ((x - last_x).powi(2) + (y - last_y).powi(2)).sqrt();
                let instant_speed = dist / dt;
                speed = speed * SPEED_SMOOTHING + instant_speed * (1.0 - SPEED_SMOOTHING);
            }
            last = Some((x, y, tick_start));

            let moved_enough = match last_sent {
                Some((sx, sy, _)) => ((x - sx).powi(2) + (y - sy).powi(2)).sqrt() >= SEND_EPSILON,
                None => true,
            };
            let heartbeat_due = last_sent.is_none_or(|(_, _, t)| tick_start.duration_since(t) >= HEARTBEAT);

            if moved_enough || heartbeat_due {
                if tx.send(SensorEvent::CursorMoved { x, y, speed }).is_err() {
                    return; // receiver gone - app is shutting down
                }
                last_sent = Some((x, y, tick_start));
            }

            let elapsed = tick_start.elapsed();
            if elapsed < period {
                std::thread::sleep(period - elapsed);
            }
        }
    });
}
