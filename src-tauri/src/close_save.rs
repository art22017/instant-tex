use std::sync::Mutex;

/// A renderer may finish only the specific native Save All prompt which sent
/// its nonce. A late or duplicated answer cannot close a different session.
#[derive(Default)]
pub struct Pending(Mutex<Option<String>>);
impl Pending {
    pub fn reserve(&self, nonce: String) -> bool {
        let Ok(mut pending) = self.0.lock() else {
            return false;
        };
        if pending.is_some() {
            return false;
        }
        *pending = Some(nonce);
        true
    }
    pub fn contains(&self, nonce: &str) -> bool {
        self.0
            .lock()
            .is_ok_and(|pending| pending.as_deref() == Some(nonce))
    }
    /// `None`: stale or unsolicited; `Some(false)`: cancel/failure or still dirty.
    pub fn finish(&self, nonce: &str, saved: bool, still_dirty: bool) -> Option<bool> {
        self.take(nonce).then_some(saved && !still_dirty)
    }
    pub fn take(&self, nonce: &str) -> bool {
        let Ok(mut pending) = self.0.lock() else {
            return false;
        };
        if pending.as_deref() != Some(nonce) {
            return false;
        }
        *pending = None;
        true
    }
}
#[cfg(test)]
mod tests {
    use super::Pending;
    #[test]
    fn cancel_fail_write_and_late_edits_never_authorize_close() {
        let gate = Pending::default();
        for (saved, dirty, expected) in [
            (false, false, false),
            (false, true, false),
            (true, true, false),
            (true, false, true),
        ] {
            assert!(gate.reserve("native".into()));
            assert_eq!(gate.finish("foreign", true, false), None);
            assert_eq!(gate.finish("native", saved, dirty), Some(expected));
            assert_eq!(gate.finish("native", true, false), None);
        }
    }
    #[test]
    fn only_the_pending_native_request_can_finish_once() {
        let gate = Pending::default();
        assert!(!gate.take("unsolicited"));
        assert!(gate.reserve("first".into()));
        assert!(gate.contains("first"));
        assert!(!gate.contains("foreign"));
        assert!(!gate.reserve("second".into()));
        assert!(!gate.take("wrong"));
        assert!(gate.take("first"));
        assert!(!gate.contains("first"));
        assert!(!gate.take("first"));
        assert!(gate.reserve("second".into()));
        assert!(!gate.take("first"));
        assert!(gate.take("second"));
    }
}
