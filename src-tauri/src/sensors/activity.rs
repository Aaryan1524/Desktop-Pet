use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

/// Whether the pet is currently doing something that warrants tighter
/// sensor polling (e.g. walking on a window vs. idle/asleep). Set by the
/// webview via the `set_activity` command; read by sensors on each tick
/// to pick their poll interval (guide §2.2/§2.3's idle-vs-active Hz).
#[derive(Clone)]
pub struct ActivityState(Arc<AtomicBool>);

impl ActivityState {
    pub fn new() -> Self {
        Self(Arc::new(AtomicBool::new(false)))
    }

    pub fn set_active(&self, active: bool) {
        self.0.store(active, Ordering::Relaxed);
    }

    pub fn is_active(&self) -> bool {
        self.0.load(Ordering::Relaxed)
    }
}
