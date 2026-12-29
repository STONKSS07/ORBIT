use std::time::Instant;

/// Monotonic clock abstraction for deterministic TTL, step-up, and cooldown testing.
pub(crate) trait Clock: Send + Sync + 'static {
    fn now(&self) -> Instant;
}

/// Production monotonic clock backed by `std::time::Instant`.
#[derive(Debug, Default)]
pub(crate) struct SystemClock;

impl Clock for SystemClock {
    fn now(&self) -> Instant {
        Instant::now()
    }
}

#[cfg(test)]
pub(crate) struct VirtualClock {
    current: std::sync::Mutex<Instant>,
}

#[cfg(test)]
impl VirtualClock {
    pub(crate) fn new() -> Self {
        Self {
            current: std::sync::Mutex::new(Instant::now()),
        }
    }

    pub(crate) fn advance(&self, delta: std::time::Duration) {
        let mut guard = self.current.lock().expect("virtual clock mutex");
        *guard += delta;
    }
}

#[cfg(test)]
impl Clock for VirtualClock {
    fn now(&self) -> Instant {
        *self.current.lock().expect("virtual clock mutex")
    }
}
