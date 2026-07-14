//! The one canonical coordinate conversion for the whole app.
//!
//! Cocoa/NSEvent origin is bottom-left of the main display, Y grows upward.
//! Quartz/CGWindow origin is top-left of the main display, Y grows downward.
//! Every sensor converts into Quartz top-left space at its own boundary
//! (the canvas also uses top-left), so nothing downstream ever flips again.

pub fn cocoa_y_to_quartz_y(cocoa_y: f64, main_display_height: f64) -> f64 {
    main_display_height - cocoa_y
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bottom_of_screen_maps_to_top() {
        assert_eq!(cocoa_y_to_quartz_y(0.0, 1080.0), 1080.0);
    }

    #[test]
    fn top_of_screen_maps_to_bottom() {
        assert_eq!(cocoa_y_to_quartz_y(1080.0, 1080.0), 0.0);
    }

    #[test]
    fn midpoint_is_fixed() {
        assert_eq!(cocoa_y_to_quartz_y(540.0, 1080.0), 540.0);
    }

    #[test]
    fn conversion_is_its_own_inverse() {
        let height = 900.0;
        let y = 237.5;
        let quartz_y = cocoa_y_to_quartz_y(y, height);
        assert_eq!(cocoa_y_to_quartz_y(quartz_y, height), y);
    }
}
