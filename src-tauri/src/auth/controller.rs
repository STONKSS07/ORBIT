use std::collections::{BTreeSet, VecDeque};
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::task::{Context, Poll, Waker};
use std::time::{Duration, Instant};

use super::clock::{Clock, SystemClock};
use super::types::{
    build_canonical_prompt, validate_requested_capabilities, AiAuthError, AuthStateKind,
    AuthStatusDto, NativeCapability, OsAuthAvailability, PromptContext, UnlockRequestDto,
    WindowAnchor,
};
use super::verifier::{UserPresenceVerifier, VerificationOutcome, VerifierAvailability};
use super::windows_hello::WindowsHelloVerifier;

/// Idle timeout for an unlocked session (ADR §4.5: 15 minutes).
pub(crate) const IDLE_TTL: Duration = Duration::from_secs(15 * 60);
/// Hard non-renewable absolute timeout for an unlocked session (ADR §4.5: 2 hours).
pub(crate) const ABSOLUTE_TTL: Duration = Duration::from_secs(2 * 60 * 60);
/// Fixed step-up authorization window for `AiProviderManage` (ADR §4.7: 300 seconds).
pub(crate) const STEP_UP_TTL: Duration = Duration::from_secs(300);

/// Sliding window for OS prompt invocation throttling (ADR §4.6: 5 minutes).
pub(crate) const UNLOCK_ATTEMPT_WINDOW: Duration = Duration::from_secs(5 * 60);
/// Maximum OS prompt invocations allowed inside `UNLOCK_ATTEMPT_WINDOW` (ADR §4.6).
pub(crate) const MAX_UNLOCK_ATTEMPTS_PER_WINDOW: usize = 5;

/// Progressive cooldown durations for consecutive `Canceled` prompt results (ADR §4.6).
pub(crate) const BACKOFF_CANCEL_1: Duration = Duration::from_secs(2);
pub(crate) const BACKOFF_CANCEL_2: Duration = Duration::from_secs(5);
pub(crate) const BACKOFF_CANCEL_3: Duration = Duration::from_secs(15);
pub(crate) const BACKOFF_CANCEL_4: Duration = Duration::from_secs(30);
pub(crate) const BACKOFF_CANCEL_MAX: Duration = Duration::from_secs(60);

/// Cooldown after `UserConsentVerificationResult::RetriesExhausted` (ADR §4.6: 5 minutes).
pub(crate) const RETRIES_EXHAUSTED_COOLDOWN: Duration = Duration::from_secs(300);
/// Cooldown after `DeviceBusy` (ADR §4.6: 3 seconds; does not increment `consecutive_failures`).
pub(crate) const DEVICE_BUSY_COOLDOWN: Duration = Duration::from_secs(3);
/// Cooldown after unavailable / disabled / failed OS verifier states (ADR §4.6: 60 seconds).
pub(crate) const UNAVAILABLE_COOLDOWN: Duration = Duration::from_secs(60);

/// Local inference rate-limit & session budget policy constants (ADR §4.8).
pub(crate) const RATE_LIMIT_WINDOW: Duration = Duration::from_secs(60);
pub(crate) const MAX_REQUESTS_PER_MINUTE: usize = 12;
pub(crate) const MAX_CONCURRENT_REQUESTS: usize = 2;
pub(crate) const MAX_SESSION_REQUESTS: u32 = 100;
pub(crate) const MAX_SESSION_OUTPUT_TOKENS: u64 = 200_000;
pub(crate) const WINDOW_24H: Duration = Duration::from_secs(24 * 60 * 60);
pub(crate) const MAX_REQUESTS_PER_24H: usize = 250;

#[derive(Debug)]
struct CancelSignalInner {
    cancelled: AtomicBool,
    expired: AtomicBool,
    wakers: Mutex<Vec<Waker>>,
}

/// Event-driven local cancellation signal tied to a single unlocked session.
/// Wakes any in-flight inference futures immediately upon lock, downgrade, window close,
/// or TTL expiration without busy polling.
#[derive(Debug, Clone)]
pub(crate) struct SessionCancelToken {
    inner: Arc<CancelSignalInner>,
}

impl SessionCancelToken {
    fn new() -> Self {
        Self {
            inner: Arc::new(CancelSignalInner {
                cancelled: AtomicBool::new(false),
                expired: AtomicBool::new(false),
                wakers: Mutex::new(Vec::new()),
            }),
        }
    }

    fn cancel_for_revocation(&self) {
        self.inner.cancelled.store(true, Ordering::Release);
        self.wake_all();
    }

    fn cancel_for_expiry(&self) {
        self.inner.expired.store(true, Ordering::Release);
        self.inner.cancelled.store(true, Ordering::Release);
        self.wake_all();
    }

    fn wake_all(&self) {
        let wakers = {
            let mut guard = self.inner.wakers.lock().unwrap_or_else(|e| e.into_inner());
            std::mem::take(&mut *guard)
        };
        for waker in wakers {
            waker.wake();
        }
    }

    fn register_waker(&self, waker: &Waker) {
        let mut guard = self.inner.wakers.lock().unwrap_or_else(|e| e.into_inner());
        if !guard.iter().any(|existing| existing.will_wake(waker)) {
            guard.push(waker.clone());
        }
    }

    pub(crate) fn is_cancelled(&self) -> bool {
        self.inner.cancelled.load(Ordering::Acquire)
    }

    pub(crate) fn was_expired(&self) -> bool {
        self.inner.expired.load(Ordering::Acquire)
    }

    /// Runs `future` until completion or immediate local cancellation.
    /// Returns `None` and drops `future` as soon as the session token is cancelled.
    pub(crate) fn run_until_cancelled<F: Future>(&self, future: F) -> CancelAwareFuture<F> {
        CancelAwareFuture {
            inner: Box::pin(future),
            token: self.clone(),
        }
    }
}

pub(crate) struct CancelAwareFuture<F> {
    inner: Pin<Box<F>>,
    token: SessionCancelToken,
}

impl<F: Future> Future for CancelAwareFuture<F> {
    type Output = Option<F::Output>;

    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        let this = self.get_mut();
        if this.token.is_cancelled() {
            return Poll::Ready(None);
        }
        this.token.register_waker(cx.waker());
        if this.token.is_cancelled() {
            return Poll::Ready(None);
        }
        match this.inner.as_mut().poll(cx) {
            Poll::Ready(output) => {
                if this.token.is_cancelled() {
                    Poll::Ready(None)
                } else {
                    Poll::Ready(Some(output))
                }
            }
            Poll::Pending => Poll::Pending,
        }
    }
}

/// Per-session resource accounting preserved across incremental elevation, step-up renewal,
/// and partial downgrade within the same unlocked session.
#[derive(Debug, Clone)]
struct SessionBudget {
    session_id: u64,
    requests_used: u32,
    output_tokens_reserved: u64,
    in_flight_requests: usize,
    minute_window_timestamps: VecDeque<Instant>,
}

impl SessionBudget {
    fn new(session_id: u64) -> Self {
        Self {
            session_id,
            requests_used: 0,
            output_tokens_reserved: 0,
            in_flight_requests: 0,
            minute_window_timestamps: VecDeque::new(),
        }
    }

    fn remaining_requests(&self) -> u32 {
        MAX_SESSION_REQUESTS.saturating_sub(self.requests_used)
    }

    fn remaining_output_tokens(&self) -> u64 {
        MAX_SESSION_OUTPUT_TOKENS.saturating_sub(self.output_tokens_reserved)
    }

    fn prune_minute_window(&mut self, now: Instant) {
        while let Some(&oldest) = self.minute_window_timestamps.front() {
            if now.saturating_duration_since(oldest) >= RATE_LIMIT_WINDOW {
                self.minute_window_timestamps.pop_front();
            } else {
                break;
            }
        }
    }
}

#[derive(Debug)]
struct SessionState {
    kind: AuthStateKind,
    epoch: u64,
    grants: BTreeSet<NativeCapability>,
    unlocked_at: Option<Instant>,
    last_used_at: Option<Instant>,
    step_up_verified_at: Option<Instant>,
    budget: Option<SessionBudget>,
    cancel_token: Option<SessionCancelToken>,
    unlock_in_progress: bool,
    shutting_down: bool,
    consecutive_failures: u32,
    cooldown_until: Option<Instant>,
    attempt_timestamps: VecDeque<Instant>,
    requests_24h_timestamps: VecDeque<Instant>,
}

impl SessionState {
    fn new_locked() -> Self {
        Self {
            kind: AuthStateKind::Locked,
            epoch: 0,
            grants: BTreeSet::new(),
            unlocked_at: None,
            last_used_at: None,
            step_up_verified_at: None,
            budget: None,
            cancel_token: None,
            unlock_in_progress: false,
            shutting_down: false,
            consecutive_failures: 0,
            cooldown_until: None,
            attempt_timestamps: VecDeque::new(),
            requests_24h_timestamps: VecDeque::new(),
        }
    }

    fn is_expired_at(&self, now: Instant) -> bool {
        if self.kind != AuthStateKind::Unlocked {
            return false;
        }
        let absolute_expired = match self.unlocked_at {
            Some(unlocked_at) => now.saturating_duration_since(unlocked_at) >= ABSOLUTE_TTL,
            None => true,
        };
        let idle_expired = match self.last_used_at {
            Some(last_used_at) => now.saturating_duration_since(last_used_at) >= IDLE_TTL,
            None => true,
        };
        absolute_expired || idle_expired
    }

    /// Fails closed when `step_up_verified_at` is `None` or older than `STEP_UP_TTL`.
    fn is_step_up_expired(&self, now: Instant) -> bool {
        match self.step_up_verified_at {
            Some(verified_at) => now.saturating_duration_since(verified_at) > STEP_UP_TTL,
            None => true,
        }
    }

    fn clear_unlocked_fields_with_reason(&mut self, expired: bool) {
        self.kind = AuthStateKind::Locked;
        self.grants.clear();
        self.unlocked_at = None;
        self.last_used_at = None;
        self.step_up_verified_at = None;
        self.budget = None;
        if let Some(token) = self.cancel_token.take() {
            if expired {
                token.cancel_for_expiry();
            } else {
                token.cancel_for_revocation();
            }
        }
    }

    fn clear_unlocked_fields(&mut self) {
        self.clear_unlocked_fields_with_reason(false);
    }

    /// Transitions an expired `Unlocked` session to `Locked` and increments `epoch += 1`.
    fn expire_if_needed(&mut self, now: Instant) -> bool {
        if self.is_expired_at(now) {
            self.clear_unlocked_fields_with_reason(true);
            self.epoch = self.epoch.saturating_add(1);
            return true;
        }
        false
    }

    fn prune_attempt_window(&mut self, now: Instant) {
        while let Some(&oldest) = self.attempt_timestamps.front() {
            if now.saturating_duration_since(oldest) >= UNLOCK_ATTEMPT_WINDOW {
                self.attempt_timestamps.pop_front();
            } else {
                break;
            }
        }
    }

    fn record_prompt_attempt(&mut self, now: Instant) {
        self.prune_attempt_window(now);
        self.attempt_timestamps.push_back(now);
    }

    fn set_cooldown_at_least(&mut self, candidate: Instant) {
        self.cooldown_until = Some(match self.cooldown_until {
            Some(existing) if existing > candidate => existing,
            _ => candidate,
        });
    }

    fn active_cooldown_retry_after(&mut self, now: Instant) -> Option<u64> {
        self.prune_attempt_window(now);

        if let Some(until) = self.cooldown_until {
            if until <= now {
                self.cooldown_until = None;
            }
        }

        let explicit_rem = self
            .cooldown_until
            .and_then(|until| until.checked_duration_since(now))
            .filter(|dur| !dur.is_zero());

        let window_rem = if self.attempt_timestamps.len() >= MAX_UNLOCK_ATTEMPTS_PER_WINDOW {
            self.attempt_timestamps
                .front()
                .and_then(|&oldest| (oldest + UNLOCK_ATTEMPT_WINDOW).checked_duration_since(now))
                .filter(|dur| !dur.is_zero())
        } else {
            None
        };

        let max_rem = match (explicit_rem, window_rem) {
            (Some(a), Some(b)) => Some(a.max(b)),
            (Some(a), None) => Some(a),
            (None, Some(b)) => Some(b),
            (None, None) => None,
        };

        max_rem.map(ceil_secs)
    }

    fn apply_availability_block(
        &mut self,
        now: Instant,
        avail: VerifierAvailability,
    ) -> AiAuthError {
        match avail {
            VerifierAvailability::UnsupportedPlatform => AiAuthError::UnsupportedPlatform,
            VerifierAvailability::DeviceBusy => {
                // DeviceBusy sets a 3s cooldown without incrementing consecutive_failures.
                self.set_cooldown_at_least(now + DEVICE_BUSY_COOLDOWN);
                AiAuthError::AuthUnavailable
            }
            VerifierAvailability::DeviceNotPresent
            | VerifierAvailability::NotConfiguredForUser
            | VerifierAvailability::DisabledByPolicy
            | VerifierAvailability::Failed
            | VerifierAvailability::Available => {
                self.set_cooldown_at_least(now + UNAVAILABLE_COOLDOWN);
                AiAuthError::AuthUnavailable
            }
        }
    }

    fn apply_verification_failure(
        &mut self,
        now: Instant,
        outcome: VerificationOutcome,
    ) -> AiAuthError {
        match outcome {
            VerificationOutcome::Canceled => {
                self.consecutive_failures = self.consecutive_failures.saturating_add(1);
                let backoff = cancel_backoff_duration(self.consecutive_failures);
                self.set_cooldown_at_least(now + backoff);
                AiAuthError::AuthCancelled
            }
            VerificationOutcome::DeviceBusy => {
                // DeviceBusy sets a 3s cooldown without incrementing consecutive_failures.
                self.set_cooldown_at_least(now + DEVICE_BUSY_COOLDOWN);
                AiAuthError::AuthUnavailable
            }
            VerificationOutcome::RetriesExhausted => {
                self.set_cooldown_at_least(now + RETRIES_EXHAUSTED_COOLDOWN);
                AiAuthError::AuthRetriesExhausted
            }
            VerificationOutcome::UnsupportedPlatform => AiAuthError::UnsupportedPlatform,
            VerificationOutcome::DeviceNotPresent
            | VerificationOutcome::NotConfiguredForUser
            | VerificationOutcome::DisabledByPolicy
            | VerificationOutcome::Failed
            | VerificationOutcome::Verified => {
                self.set_cooldown_at_least(now + UNAVAILABLE_COOLDOWN);
                AiAuthError::AuthUnavailable
            }
        }
    }

    fn build_status_dto(
        &mut self,
        now: Instant,
        os_verification_available: OsAuthAvailability,
    ) -> AuthStatusDto {
        let cooldown_retry_after_secs = self.active_cooldown_retry_after(now);

        if self.kind != AuthStateKind::Unlocked {
            return AuthStatusDto {
                state: AuthStateKind::Locked,
                granted_capabilities: Vec::new(),
                idle_expires_in_secs: None,
                absolute_expires_in_secs: None,
                step_up_expires_in_secs: None,
                cooldown_retry_after_secs,
                remaining_session_requests: None,
                remaining_session_output_tokens: None,
                os_verification_available,
            };
        }

        let idle_rem = self
            .last_used_at
            .and_then(|t| (t + IDLE_TTL).checked_duration_since(now))
            .unwrap_or(Duration::ZERO);
        let absolute_rem = self
            .unlocked_at
            .and_then(|t| (t + ABSOLUTE_TTL).checked_duration_since(now))
            .unwrap_or(Duration::ZERO);
        let session_effective_rem = idle_rem.min(absolute_rem);

        let step_up_expires_in_secs = if self.grants.contains(&NativeCapability::AiProviderManage)
            && !self.is_step_up_expired(now)
        {
            self.step_up_verified_at.map(|verified_at| {
                let raw_step_up_rem =
                    STEP_UP_TTL.saturating_sub(now.saturating_duration_since(verified_at));
                raw_step_up_rem.min(session_effective_rem).as_secs()
            })
        } else {
            None
        };

        let (remaining_session_requests, remaining_session_output_tokens) = match &self.budget {
            Some(budget) => (
                Some(budget.remaining_requests()),
                Some(budget.remaining_output_tokens()),
            ),
            None => (None, None),
        };

        AuthStatusDto {
            state: AuthStateKind::Unlocked,
            granted_capabilities: self.grants.iter().copied().collect(),
            idle_expires_in_secs: Some(idle_rem.as_secs()),
            absolute_expires_in_secs: Some(absolute_rem.as_secs()),
            step_up_expires_in_secs,
            cooldown_retry_after_secs,
            remaining_session_requests,
            remaining_session_output_tokens,
            os_verification_available,
        }
    }

    fn prune_24h_window(&mut self, now: Instant) {
        while let Some(&oldest) = self.requests_24h_timestamps.front() {
            if now.saturating_duration_since(oldest) >= WINDOW_24H {
                self.requests_24h_timestamps.pop_front();
            } else {
                break;
            }
        }
    }
}

fn cancel_backoff_duration(consecutive_failures: u32) -> Duration {
    match consecutive_failures {
        0 | 1 => BACKOFF_CANCEL_1,
        2 => BACKOFF_CANCEL_2,
        3 => BACKOFF_CANCEL_3,
        4 => BACKOFF_CANCEL_4,
        _ => BACKOFF_CANCEL_MAX,
    }
}

fn ceil_secs(duration: Duration) -> u64 {
    let nanos = duration.as_nanos();
    if nanos == 0 {
        return 0;
    }
    ((nanos + 999_999_999) / 1_000_000_000).max(1) as u64
}

enum UnlockPlan {
    InitialUnlock {
        grants: BTreeSet<NativeCapability>,
        prompt: &'static str,
    },
    Elevate {
        missing_caps: BTreeSet<NativeCapability>,
        prompt: &'static str,
    },
    RenewStepUp {
        prompt: &'static str,
    },
    RedundantNoOp,
}

#[derive(Debug, Clone, Copy)]
enum PromptExecution {
    DetachedBeforePrompt,
    AvailabilityBlocked(VerifierAvailability),
    Prompted(VerificationOutcome),
}

struct ControllerSync {
    state: Mutex<SessionState>,
    idle_cv: Condvar,
}

impl ControllerSync {
    fn new() -> Self {
        Self {
            state: Mutex::new(SessionState::new_locked()),
            idle_cv: Condvar::new(),
        }
    }

    fn lock_state(&self) -> MutexGuard<'_, SessionState> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// Tracks whether the awaiting `unlock()` async future is still alive.
/// Dropping this guard never clears `unlock_in_progress`; it only signals detachment
/// so the blocking worker skips unstarted prompts and never commits a late `Verified`.
struct CallerPresenceGuard {
    detached: Arc<AtomicBool>,
}

impl CallerPresenceGuard {
    fn new() -> (Self, Arc<AtomicBool>) {
        let detached = Arc::new(AtomicBool::new(false));
        (
            Self {
                detached: Arc::clone(&detached),
            },
            detached,
        )
    }
}

impl Drop for CallerPresenceGuard {
    fn drop(&mut self) {
        self.detached.store(true, Ordering::Release);
    }
}

/// Exclusive RAII lease representing the single active OS user-presence verification.
///
/// Ownership moves from Phase 1 into the `spawn_blocking` worker so `unlock_in_progress`
/// remains active for the true lifetime of the blocking verifier call even if the outer
/// async future is aborted or dropped. On normal completion the lease moves back by value
/// into the outer async task and is released inside the same mutex lock that commits the
/// session-state transition (zero race window). On worker panic or outer-future detachment,
/// `Drop` records any launched prompt attempt, applies failure cooldowns without granting
/// authorization for a late `Verified`, clears `unlock_in_progress`, and notifies `idle_cv`.
struct PromptLease {
    sync: Arc<ControllerSync>,
    clock: Arc<dyn Clock>,
    prompt_launched: bool,
    uncommitted_execution: Option<PromptExecution>,
    released: bool,
}

impl PromptLease {
    fn acquire(state: &mut SessionState, sync: Arc<ControllerSync>, clock: Arc<dyn Clock>) -> Self {
        debug_assert!(!state.unlock_in_progress);
        state.unlock_in_progress = true;
        Self {
            sync,
            clock,
            prompt_launched: false,
            uncommitted_execution: None,
            released: false,
        }
    }

    fn mark_prompt_launched(&mut self) {
        self.prompt_launched = true;
    }

    fn set_uncommitted_execution(&mut self, execution: PromptExecution) {
        self.uncommitted_execution = Some(execution);
    }

    /// Releases the lease while the caller already holds `ControllerSync::state`,
    /// eliminating any race window between worker completion and state commit.
    fn release_in_locked_state(&mut self, state: &mut SessionState) {
        if !self.released {
            state.unlock_in_progress = false;
            self.released = true;
            self.sync.idle_cv.notify_all();
        }
    }
}

impl Drop for PromptLease {
    fn drop(&mut self) {
        if self.released {
            return;
        }

        let mut state = self.sync.lock_state();
        let now = self.clock.now();
        state.expire_if_needed(now);

        if self.prompt_launched {
            // Prompt-attempt accounting must not be bypassed by dropping the awaiting future
            // or by a panic after the OS prompt has been launched.
            state.record_prompt_attempt(now);
        }

        match self.uncommitted_execution {
            Some(PromptExecution::DetachedBeforePrompt) => {}
            Some(PromptExecution::AvailabilityBlocked(avail)) => {
                let _ = state.apply_availability_block(now, avail);
            }
            Some(PromptExecution::Prompted(VerificationOutcome::Verified)) => {
                // Late Verified from a detached worker MUST NEVER unlock, elevate,
                // renew step-up, increment epoch, or reset failure counters.
            }
            Some(PromptExecution::Prompted(non_verified)) => {
                let _ = state.apply_verification_failure(now, non_verified);
            }
            None => {
                // Worker panicked before recording an execution outcome: fail closed.
                let _ = state.apply_verification_failure(now, VerificationOutcome::Failed);
            }
        }

        state.unlock_in_progress = false;
        self.released = true;
        drop(state);
        self.sync.idle_cv.notify_all();
    }
}

/// Native Rust-owned controller governing Advanced session state, capability grants,
/// monotonic epoch invalidation, step-up validity, cooldowns, and session budgets.
pub(crate) struct AuthSessionController {
    sync: Arc<ControllerSync>,
    verifier: Arc<dyn UserPresenceVerifier>,
    clock: Arc<dyn Clock>,
}

impl AuthSessionController {
    /// Creates the production controller with `WindowsHelloVerifier` and `SystemClock`.
    /// Performs zero OS prompts, zero keyring lookups, and zero network requests.
    pub(crate) fn new_system() -> Self {
        Self::new(Arc::new(WindowsHelloVerifier::new()), Arc::new(SystemClock))
    }

    /// Creates a controller with injected `UserPresenceVerifier` and `Clock`.
    /// Startup state is always `Locked` (`epoch = 0`).
    pub(crate) fn new(verifier: Arc<dyn UserPresenceVerifier>, clock: Arc<dyn Clock>) -> Self {
        Self {
            sync: Arc::new(ControllerSync::new()),
            verifier,
            clock,
        }
    }

    async fn query_os_availability(&self) -> OsAuthAvailability {
        let verifier = Arc::clone(&self.verifier);
        match tauri::async_runtime::spawn_blocking(move || verifier.check_availability()).await {
            Ok(avail) => avail.to_os_auth_availability(),
            Err(_) => OsAuthAvailability::Unavailable,
        }
    }

    /// Returns current non-sensitive authorization status.
    /// Never updates `last_used_at`, never touches the keyring, and never triggers a prompt.
    pub(crate) async fn status(&self) -> AuthStatusDto {
        let os_availability = self.query_os_availability().await;
        let mut state = self.sync.lock_state();
        let now = self.clock.now();
        state.expire_if_needed(now);
        state.build_status_dto(now, os_availability)
    }

    /// Idempotently locks the Advanced session, cancels active session signals, and
    /// increments `epoch` when revoking an active session or pending prompt.
    /// Preserves cooldown and 24h accounting.
    pub(crate) async fn lock(&self) -> AuthStatusDto {
        {
            let mut state = self.sync.lock_state();
            if state.kind == AuthStateKind::Unlocked || state.unlock_in_progress {
                state.clear_unlocked_fields();
                state.epoch = state.epoch.saturating_add(1);
            }
        }
        let os_availability = self.query_os_availability().await;
        let mut state = self.sync.lock_state();
        let now = self.clock.now();
        state.build_status_dto(now, os_availability)
    }

    /// Revokes any active session or pending prompt when the main window receives `CloseRequested`.
    pub(crate) fn on_window_close_requested(&self) {
        let mut state = self.sync.lock_state();
        if state.kind == AuthStateKind::Unlocked || state.unlock_in_progress {
            state.clear_unlocked_fields();
            state.epoch = state.epoch.saturating_add(1);
        }
    }

    /// Permanently revokes and marks the controller as shutting down when the main window is `Destroyed`.
    pub(crate) fn on_window_destroyed(&self) {
        let mut state = self.sync.lock_state();
        let was_active_or_pending =
            state.kind == AuthStateKind::Unlocked || state.unlock_in_progress;
        state.shutting_down = true;
        if was_active_or_pending {
            state.clear_unlocked_fields();
            state.epoch = state.epoch.saturating_add(1);
        }
    }

    /// Reduces privileges of an active `Unlocked` session (or locks if empty), always
    /// incrementing `epoch` so any pending elevation/renewal prompt is invalidated.
    #[allow(dead_code)]
    pub(crate) fn downgrade_to(&self, retained: &BTreeSet<NativeCapability>) {
        let mut state = self.sync.lock_state();
        if state.kind != AuthStateKind::Unlocked {
            return;
        }
        let next_grants: BTreeSet<NativeCapability> =
            state.grants.intersection(retained).copied().collect();
        if next_grants.len() == state.grants.len() {
            return;
        }
        state.epoch = state.epoch.saturating_add(1);
        if next_grants.is_empty() {
            state.clear_unlocked_fields();
        } else {
            let removed_inference = state.grants.contains(&NativeCapability::AiInference)
                && !next_grants.contains(&NativeCapability::AiInference);
            let removed_manage = state.grants.contains(&NativeCapability::AiProviderManage)
                && !next_grants.contains(&NativeCapability::AiProviderManage);
            state.grants = next_grants;
            if removed_manage {
                state.step_up_verified_at = None;
            }
            if removed_inference {
                if let Some(token) = state.cancel_token.take() {
                    token.cancel_for_revocation();
                }
                state.cancel_token = Some(SessionCancelToken::new());
            }
        }
    }

    /// Executes the Revision 5 mutually exclusive unlock / elevation / step-up renewal / no-op flow.
    /// Never holds the controller mutex across `.await` or OS user-presence prompts.
    pub(crate) async fn unlock(
        &self,
        anchor: WindowAnchor,
        request: UnlockRequestDto,
    ) -> Result<AuthStatusDto, AiAuthError> {
        let (plan, start_epoch, lease_opt) = {
            let mut state = self.sync.lock_state();
            let now = self.clock.now();

            // §4.9 Pre-check: expire an overdue Unlocked session before classifying.
            state.expire_if_needed(now);

            if state.shutting_down {
                return Err(AiAuthError::SessionRevoked);
            }

            // Validate against fixed Rust allowlist BEFORE touching verifier or cooldowns.
            let requested_caps = validate_requested_capabilities(&request.capabilities)?;

            if state.unlock_in_progress {
                return Err(AiAuthError::AuthInProgress);
            }

            // Compute disjoint predicates (§4.9).
            let missing_caps: BTreeSet<NativeCapability> =
                requested_caps.difference(&state.grants).copied().collect();
            let needs_step_up_renewal = missing_caps.is_empty()
                && state.grants.contains(&NativeCapability::AiProviderManage)
                && requested_caps.contains(&NativeCapability::AiProviderManage)
                && state.is_step_up_expired(now);

            // Strictly mutually exclusive classification: Case A / Case B / Case C / Case D.
            let plan = if state.kind == AuthStateKind::Locked {
                let prompt = build_canonical_prompt(PromptContext::InitialUnlock(&requested_caps));
                UnlockPlan::InitialUnlock {
                    grants: requested_caps,
                    prompt,
                }
            } else if !missing_caps.is_empty() {
                // Case B has strict precedence over Case C whenever any capability is missing.
                let prompt =
                    build_canonical_prompt(PromptContext::IncrementalElevation(&missing_caps));
                UnlockPlan::Elevate {
                    missing_caps,
                    prompt,
                }
            } else if needs_step_up_renewal {
                let prompt = build_canonical_prompt(PromptContext::StepUpRenewal);
                UnlockPlan::RenewStepUp { prompt }
            } else {
                UnlockPlan::RedundantNoOp
            };

            if matches!(plan, UnlockPlan::RedundantNoOp) {
                (plan, state.epoch, None)
            } else {
                if let Some(retry_after_secs) = state.active_cooldown_retry_after(now) {
                    return Err(AiAuthError::AuthCooldownActive { retry_after_secs });
                }

                // Acquire the worker-owned RAII prompt lease and capture start_epoch WITHOUT incrementing epoch.
                let lease = PromptLease::acquire(
                    &mut state,
                    Arc::clone(&self.sync),
                    Arc::clone(&self.clock),
                );
                (plan, state.epoch, Some(lease))
            }
        };

        // Case D: idempotent no-op without opening an OS prompt or mutating state/budgets.
        if matches!(plan, UnlockPlan::RedundantNoOp) {
            let os_availability = self.query_os_availability().await;
            let mut state = self.sync.lock_state();
            let now = self.clock.now();
            state.expire_if_needed(now);
            return Ok(state.build_status_dto(now, os_availability));
        }

        let mut lease = lease_opt.expect("non-noop plan must hold a prompt lease");
        let (_caller_guard, caller_detached) = CallerPresenceGuard::new();
        let prompt = match &plan {
            UnlockPlan::InitialUnlock { prompt, .. }
            | UnlockPlan::Elevate { prompt, .. }
            | UnlockPlan::RenewStepUp { prompt } => *prompt,
            UnlockPlan::RedundantNoOp => unreachable!(),
        };

        // Move the RAII lease into the blocking worker so it remains active for the
        // entire OS check and Windows Hello prompt even if this async future is dropped.
        let verifier = Arc::clone(&self.verifier);
        let worker_handle = tauri::async_runtime::spawn_blocking(move || {
            if caller_detached.load(Ordering::Acquire) {
                let exec = PromptExecution::DetachedBeforePrompt;
                lease.set_uncommitted_execution(exec);
                return (exec, lease);
            }

            let avail = verifier.check_availability();
            if avail != VerifierAvailability::Available {
                let exec = PromptExecution::AvailabilityBlocked(avail);
                lease.set_uncommitted_execution(exec);
                return (exec, lease);
            }

            if caller_detached.load(Ordering::Acquire) {
                let exec = PromptExecution::DetachedBeforePrompt;
                lease.set_uncommitted_execution(exec);
                return (exec, lease);
            }

            lease.mark_prompt_launched();
            let outcome = verifier.request_verification(anchor, prompt);
            let exec = PromptExecution::Prompted(outcome);
            lease.set_uncommitted_execution(exec);
            (exec, lease)
        });

        // Lease returns by value here so `unlock_in_progress` stays true with zero gap
        // until the session-state transition is committed under `sync.lock_state()`.
        let (execution, mut lease) = match worker_handle.await {
            Ok(completed) => completed,
            Err(_) => {
                // Worker panicked; `PromptLease::drop` on the worker thread already recorded
                // any launched prompt attempt, applied fail-closed cooldown, and released the lease.
                return Err(AiAuthError::AuthUnavailable);
            }
        };

        let mut state = self.sync.lock_state();
        let now_after = self.clock.now();

        let result = match execution {
            PromptExecution::DetachedBeforePrompt => Err(AiAuthError::AuthCancelled),
            PromptExecution::AvailabilityBlocked(avail) => {
                // In Case B/C, if the session was revoked or expired while checking availability, fail closed cleanly.
                if matches!(
                    plan,
                    UnlockPlan::Elevate { .. } | UnlockPlan::RenewStepUp { .. }
                ) {
                    if state.shutting_down
                        || state.kind != AuthStateKind::Unlocked
                        || state.epoch != start_epoch
                    {
                        Err(AiAuthError::SessionRevoked)
                    } else if state.expire_if_needed(now_after) {
                        Err(AiAuthError::SessionExpired)
                    } else {
                        Err(state.apply_availability_block(now_after, avail))
                    }
                } else {
                    Err(state.apply_availability_block(now_after, avail))
                }
            }
            PromptExecution::Prompted(outcome) => {
                state.record_prompt_attempt(now_after);

                match plan {
                    UnlockPlan::InitialUnlock { grants, .. } => {
                        if outcome == VerificationOutcome::Verified {
                            if state.shutting_down
                                || state.kind != AuthStateKind::Locked
                                || state.epoch != start_epoch
                            {
                                // Late Verified after lock/close/revocation MUST be discarded.
                                Err(AiAuthError::SessionRevoked)
                            } else {
                                // Single monotonic epoch increment on initial Locked -> Unlocked commit.
                                state.epoch = start_epoch.saturating_add(1);
                                state.kind = AuthStateKind::Unlocked;
                                state.consecutive_failures = 0;
                                state.cooldown_until = None;
                                state.unlocked_at = Some(now_after);
                                state.last_used_at = Some(now_after);
                                state.step_up_verified_at = grants
                                    .contains(&NativeCapability::AiProviderManage)
                                    .then_some(now_after);
                                state.grants = grants;
                                state.budget = Some(SessionBudget::new(state.epoch));
                                state.cancel_token = Some(SessionCancelToken::new());

                                Ok(state.build_status_dto(
                                    now_after,
                                    OsAuthAvailability::WindowsHelloAvailable,
                                ))
                            }
                        } else {
                            // Failed or cancelled initial prompt NEVER increments epoch.
                            Err(state.apply_verification_failure(now_after, outcome))
                        }
                    }
                    UnlockPlan::Elevate { missing_caps, .. } => {
                        if state.shutting_down
                            || state.kind != AuthStateKind::Unlocked
                            || state.epoch != start_epoch
                        {
                            if outcome != VerificationOutcome::Verified {
                                let _ = state.apply_verification_failure(now_after, outcome);
                            }
                            Err(AiAuthError::SessionRevoked)
                        } else if state.expire_if_needed(now_after) {
                            if outcome != VerificationOutcome::Verified {
                                let _ = state.apply_verification_failure(now_after, outcome);
                            }
                            Err(AiAuthError::SessionExpired)
                        } else if outcome == VerificationOutcome::Verified {
                            state.consecutive_failures = 0;
                            state.cooldown_until = None;
                            // Update step-up ONLY if AiProviderManage was verified in this elevation;
                            // preserve any already-expired or None step-up otherwise (ADR §4.9 Test #29).
                            if missing_caps.contains(&NativeCapability::AiProviderManage) {
                                state.step_up_verified_at = Some(now_after);
                            }
                            state.grants.extend(missing_caps);
                            // Preserve epoch, unlocked_at, last_used_at, budget, and cancel_token.
                            Ok(state.build_status_dto(
                                now_after,
                                OsAuthAvailability::WindowsHelloAvailable,
                            ))
                        } else {
                            // Preserve prior valid grants, TTLs, budget, and epoch.
                            Err(state.apply_verification_failure(now_after, outcome))
                        }
                    }
                    UnlockPlan::RenewStepUp { .. } => {
                        if state.shutting_down
                            || state.kind != AuthStateKind::Unlocked
                            || state.epoch != start_epoch
                        {
                            if outcome != VerificationOutcome::Verified {
                                let _ = state.apply_verification_failure(now_after, outcome);
                            }
                            Err(AiAuthError::SessionRevoked)
                        } else if state.expire_if_needed(now_after) {
                            if outcome != VerificationOutcome::Verified {
                                let _ = state.apply_verification_failure(now_after, outcome);
                            }
                            Err(AiAuthError::SessionExpired)
                        } else if outcome == VerificationOutcome::Verified {
                            state.consecutive_failures = 0;
                            state.cooldown_until = None;
                            state.step_up_verified_at = Some(now_after);
                            // Preserve grants, epoch, unlocked_at, last_used_at, budget, and cancel_token.
                            Ok(state.build_status_dto(
                                now_after,
                                OsAuthAvailability::WindowsHelloAvailable,
                            ))
                        } else {
                            Err(state.apply_verification_failure(now_after, outcome))
                        }
                    }
                    UnlockPlan::RedundantNoOp => unreachable!(),
                }
            }
        };

        lease.release_in_locked_state(&mut state);
        result
    }

    /// Checks whether the session is currently `Unlocked` and holds `capability`.
    /// Never updates `last_used_at`.
    pub(crate) fn require_capability(
        &self,
        capability: NativeCapability,
    ) -> Result<u64, AiAuthError> {
        let mut state = self.sync.lock_state();
        let now = self.clock.now();
        state.expire_if_needed(now);
        if state.shutting_down || state.kind != AuthStateKind::Unlocked {
            return Err(AiAuthError::Locked);
        }
        if !state.grants.contains(&capability) {
            return Err(AiAuthError::CapabilityDenied);
        }
        Ok(state.epoch)
    }

    /// Checks whether the session is `Unlocked` and holds `AiInference` OR `AiProviderManage`
    /// for non-sensitive provider credential status queries.
    /// Does not require step-up and never updates `last_used_at`.
    pub(crate) fn require_provider_status_access(&self) -> Result<u64, AiAuthError> {
        let mut state = self.sync.lock_state();
        let now = self.clock.now();
        state.expire_if_needed(now);
        if state.shutting_down || state.kind != AuthStateKind::Unlocked {
            return Err(AiAuthError::Locked);
        }
        if !state.grants.contains(&NativeCapability::AiInference)
            && !state.grants.contains(&NativeCapability::AiProviderManage)
        {
            return Err(AiAuthError::CapabilityDenied);
        }
        Ok(state.epoch)
    }

    /// Checks `AiProviderManage` plus valid step-up (`Some(t)` with `now - t <= 300s`).
    /// Fails closed with `StepUpRequired` when `step_up_verified_at` is `None` or expired.
    /// Never updates `last_used_at` or `step_up_verified_at`.
    pub(crate) fn require_provider_manage_step_up(&self) -> Result<u64, AiAuthError> {
        let mut state = self.sync.lock_state();
        let now = self.clock.now();
        state.expire_if_needed(now);
        if state.shutting_down || state.kind != AuthStateKind::Unlocked {
            return Err(AiAuthError::Locked);
        }
        if !state.grants.contains(&NativeCapability::AiProviderManage) {
            return Err(AiAuthError::CapabilityDenied);
        }
        if state.is_step_up_expired(now) {
            return Err(AiAuthError::StepUpRequired);
        }
        Ok(state.epoch)
    }

    /// Authorizes a sensitive key write/remove operation (internal policy helper).
    /// Updates `last_used_at` (for `idle_ttl` only) and NEVER extends `step_up_verified_at`.
    #[allow(dead_code)]
    pub(crate) fn authorize_provider_manage_operation(&self) -> Result<u64, AiAuthError> {
        let mut state = self.sync.lock_state();
        let now = self.clock.now();
        state.expire_if_needed(now);
        if state.shutting_down || state.kind != AuthStateKind::Unlocked {
            return Err(AiAuthError::Locked);
        }
        if !state.grants.contains(&NativeCapability::AiProviderManage) {
            return Err(AiAuthError::CapabilityDenied);
        }
        if state.is_step_up_expired(now) {
            return Err(AiAuthError::StepUpRequired);
        }
        state.last_used_at = Some(now);
        Ok(state.epoch)
    }

    /// Atomically re-validates session state, `expected_epoch`, `AiProviderManage`, and
    /// step-up validity while executing a short synchronous credential-store mutation.
    ///
    /// Called only *after* the native Win32 dialog has closed (never held across human
    /// interaction or `.await`), preventing any TOCTOU race between final authorization
    /// validation and writing/removing in Windows Credential Manager.
    /// Updates `last_used_at` on authorized execution without extending `step_up_verified_at`.
    pub(crate) fn commit_provider_manage_operation<T, F>(
        &self,
        expected_epoch: u64,
        operation: F,
    ) -> Result<T, AiAuthError>
    where
        F: FnOnce() -> Result<T, AiAuthError>,
    {
        let mut state = self.sync.lock_state();
        let now = self.clock.now();

        if state.shutting_down {
            return Err(AiAuthError::SessionRevoked);
        }
        if state.kind == AuthStateKind::Unlocked
            && state.epoch == expected_epoch
            && state.expire_if_needed(now)
        {
            return Err(AiAuthError::SessionExpired);
        }
        state.expire_if_needed(now);

        if state.kind != AuthStateKind::Unlocked || state.epoch != expected_epoch {
            return Err(AiAuthError::SessionRevoked);
        }
        if !state.grants.contains(&NativeCapability::AiProviderManage) {
            return Err(AiAuthError::CapabilityDenied);
        }
        if state.is_step_up_expired(now) {
            return Err(AiAuthError::StepUpRequired);
        }

        let output = operation()?;
        state.last_used_at = Some(now);
        Ok(output)
    }

    /// Reserves an inference concurrency slot, minute/24h rate-limit timestamps, and session
    /// request/token budgets atomically under `ControllerSync::state` without holding any lock
    /// across `.await` or network I/O.
    ///
    /// Returns an RAII [`InferenceLease`] that always decrements `in_flight_requests` on drop or
    /// completion while **never refunding** reserved session request/token budgets or rate-limit
    /// accounting after reservation.
    pub(crate) fn acquire_inference_lease(
        &self,
        max_output_tokens: u64,
    ) -> Result<InferenceLease, AiAuthError> {
        let mut state = self.sync.lock_state();
        let now = self.clock.now();
        state.expire_if_needed(now);
        if state.shutting_down || state.kind != AuthStateKind::Unlocked {
            return Err(AiAuthError::Locked);
        }
        if !state.grants.contains(&NativeCapability::AiInference) {
            return Err(AiAuthError::CapabilityDenied);
        }

        state.prune_24h_window(now);
        if state.requests_24h_timestamps.len() >= MAX_REQUESTS_PER_24H {
            let retry_after_secs = state
                .requests_24h_timestamps
                .front()
                .and_then(|&oldest| (oldest + WINDOW_24H).checked_duration_since(now))
                .map(ceil_secs)
                .unwrap_or(1);
            return Err(AiAuthError::RateLimitedLocal { retry_after_secs });
        }

        let budget = state.budget.as_mut().ok_or(AiAuthError::Locked)?;
        budget.prune_minute_window(now);

        if budget.in_flight_requests >= MAX_CONCURRENT_REQUESTS {
            return Err(AiAuthError::RateLimitedLocal {
                retry_after_secs: 1,
            });
        }
        if budget.minute_window_timestamps.len() >= MAX_REQUESTS_PER_MINUTE {
            let retry_after_secs = budget
                .minute_window_timestamps
                .front()
                .and_then(|&oldest| (oldest + RATE_LIMIT_WINDOW).checked_duration_since(now))
                .map(ceil_secs)
                .unwrap_or(1);
            return Err(AiAuthError::RateLimitedLocal { retry_after_secs });
        }
        if budget.requests_used >= MAX_SESSION_REQUESTS {
            return Err(AiAuthError::SessionBudgetExhausted);
        }
        if budget
            .output_tokens_reserved
            .saturating_add(max_output_tokens)
            > MAX_SESSION_OUTPUT_TOKENS
        {
            return Err(AiAuthError::SessionBudgetExhausted);
        }

        let cancel_token = state
            .cancel_token
            .clone()
            .ok_or(AiAuthError::SessionRevoked)?;
        let captured_epoch = state.epoch;

        let budget = state.budget.as_mut().ok_or(AiAuthError::Locked)?;
        let session_id = budget.session_id;
        budget.in_flight_requests += 1;
        budget.requests_used += 1;
        budget.output_tokens_reserved = budget
            .output_tokens_reserved
            .saturating_add(max_output_tokens);
        budget.minute_window_timestamps.push_back(now);
        state.requests_24h_timestamps.push_back(now);
        state.last_used_at = Some(now);

        Ok(InferenceLease {
            sync: Arc::clone(&self.sync),
            clock: Arc::clone(&self.clock),
            session_id,
            captured_epoch,
            cancel_token,
            released: false,
        })
    }

    #[cfg(test)]
    pub(crate) fn epoch(&self) -> u64 {
        let state = self.sync.lock_state();
        state.epoch
    }

    #[cfg(test)]
    pub(crate) fn cancel_token(&self) -> Option<SessionCancelToken> {
        let state = self.sync.lock_state();
        state.cancel_token.clone()
    }

    #[cfg(test)]
    pub(crate) fn is_unlock_in_progress(&self) -> bool {
        let state = self.sync.lock_state();
        state.unlock_in_progress
    }

    #[cfg(test)]
    pub(crate) fn wait_for_prompt_idle_for_test(&self, timeout: Duration) -> bool {
        let guard = self.sync.lock_state();
        let (_guard, timeout_res) = self
            .sync
            .idle_cv
            .wait_timeout_while(guard, timeout, |s| s.unlock_in_progress)
            .unwrap_or_else(|e| e.into_inner());
        !timeout_res.timed_out()
    }

    #[cfg(test)]
    pub(crate) fn force_clear_step_up_for_test(&self) {
        let mut state = self.sync.lock_state();
        state.step_up_verified_at = None;
    }

    #[cfg(test)]
    pub(crate) fn force_set_grants_for_test(&self, grants: BTreeSet<NativeCapability>) {
        let mut state = self.sync.lock_state();
        state.grants = grants;
    }

    /// Test-only helper exercising ADR §4.8 rate-limit/concurrency/budget accounting
    /// and `last_used_at` update rules without adding any inference IPC command.
    #[cfg(test)]
    pub(crate) fn reserve_inference_slot_for_test(
        &self,
        max_output_tokens: u64,
    ) -> Result<(u64, SessionCancelToken), AiAuthError> {
        let mut state = self.sync.lock_state();
        let now = self.clock.now();
        state.expire_if_needed(now);
        if state.kind != AuthStateKind::Unlocked {
            return Err(AiAuthError::Locked);
        }
        if !state.grants.contains(&NativeCapability::AiInference) {
            return Err(AiAuthError::CapabilityDenied);
        }

        state.prune_24h_window(now);
        if state.requests_24h_timestamps.len() >= MAX_REQUESTS_PER_24H {
            let retry_after_secs = state
                .requests_24h_timestamps
                .front()
                .and_then(|&oldest| (oldest + WINDOW_24H).checked_duration_since(now))
                .map(ceil_secs)
                .unwrap_or(1);
            return Err(AiAuthError::RateLimitedLocal { retry_after_secs });
        }

        let budget = state.budget.as_mut().ok_or(AiAuthError::Locked)?;
        budget.prune_minute_window(now);

        if budget.in_flight_requests >= MAX_CONCURRENT_REQUESTS {
            return Err(AiAuthError::RateLimitedLocal {
                retry_after_secs: 1,
            });
        }
        if budget.minute_window_timestamps.len() >= MAX_REQUESTS_PER_MINUTE {
            let retry_after_secs = budget
                .minute_window_timestamps
                .front()
                .and_then(|&oldest| (oldest + RATE_LIMIT_WINDOW).checked_duration_since(now))
                .map(ceil_secs)
                .unwrap_or(1);
            return Err(AiAuthError::RateLimitedLocal { retry_after_secs });
        }
        if budget.requests_used >= MAX_SESSION_REQUESTS {
            return Err(AiAuthError::SessionBudgetExhausted);
        }
        if budget
            .output_tokens_reserved
            .saturating_add(max_output_tokens)
            > MAX_SESSION_OUTPUT_TOKENS
        {
            return Err(AiAuthError::SessionBudgetExhausted);
        }

        budget.in_flight_requests += 1;
        budget.requests_used += 1;
        budget.output_tokens_reserved = budget
            .output_tokens_reserved
            .saturating_add(max_output_tokens);
        budget.minute_window_timestamps.push_back(now);
        state.requests_24h_timestamps.push_back(now);
        state.last_used_at = Some(now);

        let token = state
            .cancel_token
            .clone()
            .ok_or(AiAuthError::SessionRevoked)?;
        Ok((state.epoch, token))
    }

    #[cfg(test)]
    pub(crate) fn release_inference_slot_for_test(&self, captured_epoch: u64) {
        let mut state = self.sync.lock_state();
        if state.kind == AuthStateKind::Unlocked && state.epoch == captured_epoch {
            if let Some(budget) = state.budget.as_mut() {
                budget.in_flight_requests = budget.in_flight_requests.saturating_sub(1);
            }
        }
    }

    #[cfg(test)]
    pub(crate) fn snapshot_timestamps_for_test(
        &self,
    ) -> (Option<Instant>, Option<Instant>, Option<Instant>) {
        let state = self.sync.lock_state();
        (
            state.unlocked_at,
            state.last_used_at,
            state.step_up_verified_at,
        )
    }

    #[cfg(test)]
    pub(crate) fn snapshot_budget_counts_for_test(
        &self,
    ) -> (Option<(u32, u64, usize, usize)>, usize) {
        let state = self.sync.lock_state();
        let budget = state.budget.as_ref().map(|b| {
            (
                b.requests_used,
                b.output_tokens_reserved,
                b.in_flight_requests,
                b.minute_window_timestamps.len(),
            )
        });
        (budget, state.requests_24h_timestamps.len())
    }
}

/// RAII lease representing a single reserved in-flight inference request.
///
/// Guarantees that `in_flight_requests` is always released (including on provider error,
/// revocation, panic, or caller task abort) while preserving conservative non-refund of
/// reserved session requests, output tokens, and sliding rate-limit timestamps.
pub(crate) struct InferenceLease {
    sync: Arc<ControllerSync>,
    clock: Arc<dyn Clock>,
    session_id: u64,
    captured_epoch: u64,
    cancel_token: SessionCancelToken,
    released: bool,
}

impl InferenceLease {
    pub(crate) fn cancel_token(&self) -> &SessionCancelToken {
        &self.cancel_token
    }

    fn release_in_locked_state(released: &mut bool, session_id: u64, state: &mut SessionState) {
        if !*released {
            if let Some(budget) = state.budget.as_mut() {
                if budget.session_id == session_id {
                    budget.in_flight_requests = budget.in_flight_requests.saturating_sub(1);
                }
            }
            *released = true;
        }
    }

    /// Re-verifies that the originating session is still valid before dispatching an
    /// outbound HTTP request (for example, after loading credentials from the OS vault).
    pub(crate) fn verify_active(&self) -> Result<(), AiAuthError> {
        let mut state = self.sync.lock_state();
        let now = self.clock.now();

        if state.shutting_down {
            return Err(AiAuthError::SessionRevoked);
        }
        if state.kind == AuthStateKind::Unlocked
            && state.epoch == self.captured_epoch
            && state.expire_if_needed(now)
        {
            return Err(AiAuthError::SessionExpired);
        }
        if self.cancel_token.was_expired() {
            return Err(AiAuthError::SessionExpired);
        }
        if state.kind != AuthStateKind::Unlocked
            || state.epoch != self.captured_epoch
            || self.cancel_token.is_cancelled()
            || !state.grants.contains(&NativeCapability::AiInference)
        {
            return Err(AiAuthError::SessionRevoked);
        }
        Ok(())
    }

    /// Releases the in-flight concurrency slot after local cancellation and returns
    /// whether the interruption came from TTL expiration or explicit revocation.
    pub(crate) fn abort_cancelled(mut self) -> AiAuthError {
        let mut state = self.sync.lock_state();
        let now = self.clock.now();
        let expired_now = state.kind == AuthStateKind::Unlocked
            && state.epoch == self.captured_epoch
            && state.expire_if_needed(now);
        Self::release_in_locked_state(&mut self.released, self.session_id, &mut state);
        if expired_now || self.cancel_token.was_expired() {
            AiAuthError::SessionExpired
        } else {
            AiAuthError::SessionRevoked
        }
    }

    /// Final post-flight gate executed BEFORE delivering any provider response to IPC.
    /// Always releases `in_flight_requests`; rejects delivery if the session locked,
    /// expired, downgraded, shut down, or changed `epoch` while the request was in flight.
    pub(crate) fn commit_delivery(mut self) -> Result<(), AiAuthError> {
        let mut state = self.sync.lock_state();
        let now = self.clock.now();

        if state.shutting_down {
            Self::release_in_locked_state(&mut self.released, self.session_id, &mut state);
            return Err(AiAuthError::SessionRevoked);
        }
        if state.kind == AuthStateKind::Unlocked
            && state.epoch == self.captured_epoch
            && state.expire_if_needed(now)
        {
            Self::release_in_locked_state(&mut self.released, self.session_id, &mut state);
            return Err(AiAuthError::SessionExpired);
        }

        let still_valid = state.kind == AuthStateKind::Unlocked
            && state.epoch == self.captured_epoch
            && !self.cancel_token.is_cancelled()
            && state.grants.contains(&NativeCapability::AiInference);
        let was_expired = self.cancel_token.was_expired();

        Self::release_in_locked_state(&mut self.released, self.session_id, &mut state);

        if still_valid {
            Ok(())
        } else if was_expired {
            Err(AiAuthError::SessionExpired)
        } else {
            Err(AiAuthError::SessionRevoked)
        }
    }
}

impl Drop for InferenceLease {
    fn drop(&mut self) {
        if !self.released {
            let mut state = self.sync.lock_state();
            Self::release_in_locked_state(&mut self.released, self.session_id, &mut state);
        }
    }
}
