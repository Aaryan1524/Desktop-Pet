use tauri::Manager;

pub mod sensors;

// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![greet])
        .setup(|app| {
            let win = app.get_webview_window("pet").unwrap();

            // Cover the full screen.
            let monitor = win.current_monitor()?.expect("no current monitor");
            win.set_size(monitor.size().to_logical::<f64>(monitor.scale_factor()))?;
            win.set_position(tauri::LogicalPosition::new(0.0, 0.0))?;

            // Click-through: all mouse events pass to apps underneath.
            win.set_ignore_cursor_events(true)?;

            #[cfg(target_os = "macos")]
            unsafe {
                use cocoa::appkit::{NSWindow, NSWindowCollectionBehavior};
                use cocoa::base::id;
                let ns: id = win.ns_window()? as id;
                // Float above normal windows but below screensaver/system UI.
                ns.setLevel_((cocoa::appkit::NSMainMenuWindowLevel - 1) as i64);
                // Follow the user across Spaces, coexist with fullscreen apps.
                ns.setCollectionBehavior_(
                    NSWindowCollectionBehavior::NSWindowCollectionBehaviorCanJoinAllSpaces
                        | NSWindowCollectionBehavior::NSWindowCollectionBehaviorFullScreenAuxiliary
                        | NSWindowCollectionBehavior::NSWindowCollectionBehaviorStationary,
                );
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
