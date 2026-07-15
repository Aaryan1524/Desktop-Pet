use crate::protocol::SensorEvent;
use std::sync::mpsc;
use tauri::{AppHandle, Emitter};

/// Every sensor thread sends `SensorEvent`s down the returned channel;
/// this drains it on a dedicated thread and forwards each one to the
/// webview as a "sensor" event. The Brain (Phase 4) will listen on the
/// Rust side instead of/in addition to this - this channel is only
/// the Phase 2 sensors-to-webview path.
pub fn spawn_forwarder(app: AppHandle) -> mpsc::Sender<SensorEvent> {
    let (tx, rx) = mpsc::channel::<SensorEvent>();
    std::thread::spawn(move || {
        while let Ok(event) = rx.recv() {
            let _ = app.emit("sensor", &event);
        }
    });
    tx
}
