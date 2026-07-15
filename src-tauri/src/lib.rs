use sensors::activity::ActivityState;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{Manager, State};

pub mod protocol;
pub mod sensors;

#[tauri::command]
fn set_activity(state: State<ActivityState>, active: bool) {
    state.set_active(active);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![set_activity])
        .setup(|app| {
            let activity = ActivityState::new();
            app.manage(activity.clone());

            let sensor_tx = sensors::bridge::spawn_forwarder(app.handle().clone());
            sensors::cursor::spawn(sensor_tx.clone(), activity.clone());
            sensors::windows::spawn(sensor_tx.clone(), activity.clone());

            // LSUIElement means no Dock icon and no Cmd-Tab entry, so the tray
            // menu's Quit item is the only way out of the app.
            let quit_item = MenuItem::with_id(app, "quit", "Quit DeskPet", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&quit_item])?;
            TrayIconBuilder::new()
                .menu(&menu)
                .icon(app.default_window_icon().unwrap().clone())
                .on_menu_event(|app, event| {
                    if event.id() == "quit" {
                        app.exit(0);
                    }
                })
                .build(app)?;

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
