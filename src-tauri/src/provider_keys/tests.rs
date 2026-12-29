use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use serde_json::json;
use zeroize::Zeroizing;

use crate::ai::credentials::{map_delete_result, map_load_error, validate_api_key_format};
use crate::ai::{AiGatewayError, AiProvider, ProviderCredentialStatus};
use crate::auth::{
    AiAuthError, AuthSessionController, Clock, NativeCapability, UnlockRequestDto,
    UserPresenceVerifier, VerificationOutcome, VerifierAvailability, VirtualClock, WindowAnchor,
    ABSOLUTE_TTL, IDLE_TTL, STEP_UP_TTL,
};

use super::dialog::{
    CredentialDialogPrompter, KeyEntryDialogOutcome, MainThreadRunner, RemoveConfirmDialogOutcome,
};
use super::service::ProviderKeyService;
use super::store::CredentialStore;

struct AlwaysVerifiedMock;

impl UserPresenceVerifier for AlwaysVerifiedMock {
    fn check_availability(&self) -> VerifierAvailability {
        VerifierAvailability::Available
    }

    fn request_verification(&self, _anchor: WindowAnchor, _prompt: &str) -> VerificationOutcome {
        VerificationOutcome::Verified
    }
}

/// Runs UI closures on a blocking worker thread during unit tests so concurrent
/// `lock()`, `on_window_destroyed()`, `downgrade_to()`, and virtual clock advances
/// can run deterministically without a live desktop event loop.
struct SpawnBlockingTestRunner;

impl MainThreadRunner for SpawnBlockingTestRunner {
    fn run_on_main_thread(&self, task: Box<dyn FnOnce() + Send + 'static>) -> Result<(), ()> {
        let _ = tauri::async_runtime::spawn_blocking(task);
        Ok(())
    }
}

struct MockCredentialStore {
    entries: Mutex<BTreeMap<String, String>>,
    forced_status: Mutex<Option<ProviderCredentialStatus>>,
    fail_writes_with: Mutex<Option<AiGatewayError>>,
    fail_removes_with: Mutex<Option<AiGatewayError>>,
    status_calls: AtomicUsize,
    store_calls: AtomicUsize,
    remove_calls: AtomicUsize,
}

impl MockCredentialStore {
    fn new() -> Self {
        Self {
            entries: Mutex::new(BTreeMap::new()),
            forced_status: Mutex::new(None),
            fail_writes_with: Mutex::new(None),
            fail_removes_with: Mutex::new(None),
            status_calls: AtomicUsize::new(0),
            store_calls: AtomicUsize::new(0),
            remove_calls: AtomicUsize::new(0),
        }
    }

    fn seed(&self, provider: AiProvider, key: &str) {
        self.entries
            .lock()
            .unwrap()
            .insert(provider.keyring_id().to_owned(), key.to_owned());
    }

    fn set_forced_status(&self, status: Option<ProviderCredentialStatus>) {
        *self.forced_status.lock().unwrap() = status;
    }

    fn set_write_failure(&self, err: Option<AiGatewayError>) {
        *self.fail_writes_with.lock().unwrap() = err;
    }

    fn set_remove_failure(&self, err: Option<AiGatewayError>) {
        *self.fail_removes_with.lock().unwrap() = err;
    }

    fn has_key(&self, provider: AiProvider) -> bool {
        self.entries
            .lock()
            .unwrap()
            .contains_key(provider.keyring_id())
    }

    fn stored_value(&self, provider: AiProvider) -> Option<String> {
        self.entries
            .lock()
            .unwrap()
            .get(provider.keyring_id())
            .cloned()
    }

    fn status_call_count(&self) -> usize {
        self.status_calls.load(Ordering::SeqCst)
    }

    fn store_call_count(&self) -> usize {
        self.store_calls.load(Ordering::SeqCst)
    }

    fn remove_call_count(&self) -> usize {
        self.remove_calls.load(Ordering::SeqCst)
    }
}

impl CredentialStore for MockCredentialStore {
    fn status(&self, provider: AiProvider) -> ProviderCredentialStatus {
        self.status_calls.fetch_add(1, Ordering::SeqCst);
        if let Some(forced) = *self.forced_status.lock().unwrap() {
            return forced;
        }
        if self.has_key(provider) {
            ProviderCredentialStatus::Configured
        } else {
            ProviderCredentialStatus::Missing
        }
    }

    fn store_key(&self, provider: AiProvider, secret: &str) -> Result<(), AiGatewayError> {
        self.store_calls.fetch_add(1, Ordering::SeqCst);
        validate_api_key_format(secret)?;
        if let Some(err) = self.fail_writes_with.lock().unwrap().take() {
            return Err(err);
        }
        self.entries
            .lock()
            .unwrap()
            .insert(provider.keyring_id().to_owned(), secret.to_owned());
        Ok(())
    }

    fn remove_key(&self, provider: AiProvider) -> Result<(), AiGatewayError> {
        self.remove_calls.fetch_add(1, Ordering::SeqCst);
        if let Some(err) = self.fail_removes_with.lock().unwrap().take() {
            return Err(err);
        }
        // Idempotent: removing a non-existent key succeeds cleanly.
        self.entries.lock().unwrap().remove(provider.keyring_id());
        Ok(())
    }
}

struct MockDialogPrompter {
    key_outcomes: Mutex<VecDeque<KeyEntryDialogOutcome>>,
    remove_outcomes: Mutex<VecDeque<RemoveConfirmDialogOutcome>>,
    key_prompt_calls: AtomicUsize,
    remove_confirm_calls: AtomicUsize,
}

impl MockDialogPrompter {
    fn new() -> Self {
        Self {
            key_outcomes: Mutex::new(VecDeque::new()),
            remove_outcomes: Mutex::new(VecDeque::new()),
            key_prompt_calls: AtomicUsize::new(0),
            remove_confirm_calls: AtomicUsize::new(0),
        }
    }

    fn push_key_outcome(&self, outcome: KeyEntryDialogOutcome) {
        self.key_outcomes.lock().unwrap().push_back(outcome);
    }

    fn push_remove_outcome(&self, outcome: RemoveConfirmDialogOutcome) {
        self.remove_outcomes.lock().unwrap().push_back(outcome);
    }

    fn key_prompt_call_count(&self) -> usize {
        self.key_prompt_calls.load(Ordering::SeqCst)
    }

    fn remove_confirm_call_count(&self) -> usize {
        self.remove_confirm_calls.load(Ordering::SeqCst)
    }
}

impl CredentialDialogPrompter for MockDialogPrompter {
    fn prompt_for_api_key(
        &self,
        _anchor: WindowAnchor,
        _provider: AiProvider,
    ) -> KeyEntryDialogOutcome {
        self.key_prompt_calls.fetch_add(1, Ordering::SeqCst);
        self.key_outcomes
            .lock()
            .unwrap()
            .pop_front()
            .unwrap_or(KeyEntryDialogOutcome::Cancelled)
    }

    fn confirm_remove_api_key(
        &self,
        _anchor: WindowAnchor,
        _provider: AiProvider,
    ) -> RemoveConfirmDialogOutcome {
        self.remove_confirm_calls.fetch_add(1, Ordering::SeqCst);
        self.remove_outcomes
            .lock()
            .unwrap()
            .pop_front()
            .unwrap_or(RemoveConfirmDialogOutcome::Cancelled)
    }
}

/// Channel-synchronized prompter simulating an open Win32 modal dialog while
/// concurrent `lock()`, `on_window_destroyed()`, `downgrade_to()`, TTL expiry,
/// or outer-future cancellation occur.
struct BlockingDialogPrompter {
    entered_tx: Mutex<mpsc::Sender<AiProvider>>,
    release_key_rx: Mutex<mpsc::Receiver<KeyEntryDialogOutcome>>,
    release_remove_rx: Mutex<mpsc::Receiver<RemoveConfirmDialogOutcome>>,
    in_dialog: AtomicBool,
    key_calls: AtomicUsize,
    remove_calls: AtomicUsize,
}

struct InDialogGuard<'a>(&'a AtomicBool);

impl Drop for InDialogGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

impl BlockingDialogPrompter {
    fn new() -> (
        Arc<Self>,
        mpsc::Receiver<AiProvider>,
        mpsc::Sender<KeyEntryDialogOutcome>,
        mpsc::Sender<RemoveConfirmDialogOutcome>,
    ) {
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_key_tx, release_key_rx) = mpsc::channel();
        let (release_remove_tx, release_remove_rx) = mpsc::channel();
        let prompter = Arc::new(Self {
            entered_tx: Mutex::new(entered_tx),
            release_key_rx: Mutex::new(release_key_rx),
            release_remove_rx: Mutex::new(release_remove_rx),
            in_dialog: AtomicBool::new(false),
            key_calls: AtomicUsize::new(0),
            remove_calls: AtomicUsize::new(0),
        });
        (prompter, entered_rx, release_key_tx, release_remove_tx)
    }

    fn is_in_dialog(&self) -> bool {
        self.in_dialog.load(Ordering::Acquire)
    }

    fn key_call_count(&self) -> usize {
        self.key_calls.load(Ordering::SeqCst)
    }

    fn remove_call_count(&self) -> usize {
        self.remove_calls.load(Ordering::SeqCst)
    }
}

impl CredentialDialogPrompter for BlockingDialogPrompter {
    fn prompt_for_api_key(
        &self,
        _anchor: WindowAnchor,
        provider: AiProvider,
    ) -> KeyEntryDialogOutcome {
        self.in_dialog.store(true, Ordering::Release);
        let _guard = InDialogGuard(&self.in_dialog);
        self.key_calls.fetch_add(1, Ordering::SeqCst);
        let _ = self.entered_tx.lock().unwrap().send(provider);
        self.release_key_rx
            .lock()
            .unwrap()
            .recv()
            .unwrap_or(KeyEntryDialogOutcome::Cancelled)
    }

    fn confirm_remove_api_key(
        &self,
        _anchor: WindowAnchor,
        provider: AiProvider,
    ) -> RemoveConfirmDialogOutcome {
        self.in_dialog.store(true, Ordering::Release);
        let _guard = InDialogGuard(&self.in_dialog);
        self.remove_calls.fetch_add(1, Ordering::SeqCst);
        let _ = self.entered_tx.lock().unwrap().send(provider);
        self.release_remove_rx
            .lock()
            .unwrap()
            .recv()
            .unwrap_or(RemoveConfirmDialogOutcome::Cancelled)
    }
}

fn unlock_req(caps: &[NativeCapability]) -> UnlockRequestDto {
    UnlockRequestDto {
        capabilities: caps.to_vec(),
    }
}

fn make_harness() -> (
    Arc<ProviderKeyService>,
    Arc<AuthSessionController>,
    Arc<MockCredentialStore>,
    Arc<MockDialogPrompter>,
    Arc<VirtualClock>,
) {
    let clock = Arc::new(VirtualClock::new());
    let auth = Arc::new(AuthSessionController::new(
        Arc::new(AlwaysVerifiedMock),
        Arc::clone(&clock) as Arc<dyn Clock>,
    ));
    let store = Arc::new(MockCredentialStore::new());
    let prompter = Arc::new(MockDialogPrompter::new());
    let service = Arc::new(ProviderKeyService::new(
        Arc::clone(&auth),
        Arc::clone(&store) as Arc<dyn CredentialStore>,
        Arc::clone(&prompter) as Arc<dyn CredentialDialogPrompter>,
        Arc::new(SpawnBlockingTestRunner),
    ));
    (service, auth, store, prompter, clock)
}

const VALID_FAKE_KEY: &str = "fake-orbit-provider-key-0123456789abcdef";

// ───────────────────────── Provider status tests (1–6) ─────────────────────────

#[test]
fn provider_status_fails_closed_when_locked_without_touching_store() {
    let (service, _auth, store, _prompter, _clock) = make_harness();

    tauri::async_runtime::block_on(async {
        assert_eq!(
            service.status(AiProvider::Google).await,
            Err(AiAuthError::Locked)
        );
        assert_eq!(
            service.status(AiProvider::Nvidia).await,
            Err(AiAuthError::Locked)
        );
    });
    assert_eq!(store.status_call_count(), 0);
}

#[test]
fn provider_status_allowed_with_ai_inference_only_and_does_not_update_last_used_at() {
    let (service, auth, store, _prompter, clock) = make_harness();
    store.seed(AiProvider::Google, VALID_FAKE_KEY);

    tauri::async_runtime::block_on(async {
        auth.unlock(
            WindowAnchor::test_valid(),
            unlock_req(&[NativeCapability::AiInference]),
        )
        .await
        .expect("unlock AiInference");

        let before = auth.snapshot_timestamps_for_test();
        clock.advance(Duration::from_secs(120));

        assert_eq!(
            service.status(AiProvider::Google).await,
            Ok(ProviderCredentialStatus::Configured)
        );
        assert_eq!(
            service.status(AiProvider::Nvidia).await,
            Ok(ProviderCredentialStatus::Missing)
        );

        // Status query must never renew last_used_at.
        assert_eq!(auth.snapshot_timestamps_for_test(), before);
    });
}

#[test]
fn provider_status_allowed_with_ai_provider_manage_only_even_after_step_up_expiry() {
    let (service, auth, store, _prompter, clock) = make_harness();
    store.seed(AiProvider::Nvidia, VALID_FAKE_KEY);

    tauri::async_runtime::block_on(async {
        auth.unlock(
            WindowAnchor::test_valid(),
            unlock_req(&[NativeCapability::AiProviderManage]),
        )
        .await
        .expect("unlock AiProviderManage");

        // Advance past STEP_UP_TTL (300s) while remaining inside IDLE_TTL (15m).
        let before = auth.snapshot_timestamps_for_test();
        clock.advance(STEP_UP_TTL + Duration::from_secs(5));

        assert_eq!(
            service.status(AiProvider::Nvidia).await,
            Ok(ProviderCredentialStatus::Configured)
        );
        assert_eq!(auth.snapshot_timestamps_for_test(), before);
    });
}

#[test]
fn provider_status_denies_unlocked_session_missing_both_allowed_capabilities() {
    let (service, auth, store, _prompter, _clock) = make_harness();

    tauri::async_runtime::block_on(async {
        auth.unlock(
            WindowAnchor::test_valid(),
            unlock_req(&[NativeCapability::AiInference]),
        )
        .await
        .expect("unlock");

        // Simulate an Unlocked session holding only a non-provider capability.
        let mut other_grants = BTreeSet::new();
        other_grants.insert(NativeCapability::PersistentMemory);
        auth.force_set_grants_for_test(other_grants);

        assert_eq!(
            service.status(AiProvider::Google).await,
            Err(AiAuthError::CapabilityDenied)
        );
    });
    assert_eq!(store.status_call_count(), 0);
}

#[test]
fn provider_status_distinguishes_missing_configured_store_unavailable_and_unsupported() {
    let (service, auth, store, _prompter, _clock) = make_harness();

    tauri::async_runtime::block_on(async {
        auth.unlock(
            WindowAnchor::test_valid(),
            unlock_req(&[NativeCapability::AiInference]),
        )
        .await
        .expect("unlock");

        assert_eq!(
            service.status(AiProvider::Google).await,
            Ok(ProviderCredentialStatus::Missing)
        );

        store.set_forced_status(Some(ProviderCredentialStatus::StoreUnavailable));
        assert_eq!(
            service.status(AiProvider::Google).await,
            Ok(ProviderCredentialStatus::StoreUnavailable)
        );

        store.set_forced_status(Some(ProviderCredentialStatus::UnsupportedPlatform));
        assert_eq!(
            service.status(AiProvider::Google).await,
            Ok(ProviderCredentialStatus::UnsupportedPlatform)
        );

        store.set_forced_status(None);
        store.seed(AiProvider::Google, VALID_FAKE_KEY);
        assert_eq!(
            service.status(AiProvider::Google).await,
            Ok(ProviderCredentialStatus::Configured)
        );
    });

    // Direct keyring error-mapper checks (NoEntry -> Missing, other errors -> StoreUnavailable).
    assert!(matches!(
        map_load_error(keyring::Error::NoEntry),
        AiGatewayError::MissingCredential
    ));
    assert!(matches!(
        map_load_error(keyring::Error::NoDefaultStore),
        AiGatewayError::CredentialStoreUnavailable
    ));
    assert!(map_delete_result(Err(keyring::Error::NoEntry)).is_ok());
    assert!(matches!(
        map_delete_result(Err(keyring::Error::NoDefaultStore)),
        Err(AiGatewayError::CredentialStoreUnavailable)
    ));
}

// ───────────────────────── Authorization & step-up tests (7–10) ─────────────────────────

#[test]
fn set_key_and_remove_key_require_provider_manage_and_valid_step_up_before_opening_dialogs() {
    let (service, auth, store, prompter, clock) = make_harness();

    tauri::async_runtime::block_on(async {
        // Locked -> rejected before dialog
        assert_eq!(
            service
                .set_key(WindowAnchor::test_valid(), AiProvider::Google)
                .await,
            Err(AiAuthError::Locked)
        );
        assert_eq!(
            service
                .remove_key(WindowAnchor::test_valid(), AiProvider::Google)
                .await,
            Err(AiAuthError::Locked)
        );

        // Unlocked with AiInference only -> CapabilityDenied before dialog
        auth.unlock(
            WindowAnchor::test_valid(),
            unlock_req(&[NativeCapability::AiInference]),
        )
        .await
        .expect("unlock AiInference");

        assert_eq!(
            service
                .set_key(WindowAnchor::test_valid(), AiProvider::Google)
                .await,
            Err(AiAuthError::CapabilityDenied)
        );
        assert_eq!(
            service
                .remove_key(WindowAnchor::test_valid(), AiProvider::Google)
                .await,
            Err(AiAuthError::CapabilityDenied)
        );

        // Elevate to AiProviderManage, then expire step-up (> 300s) -> StepUpRequired before dialog
        auth.unlock(
            WindowAnchor::test_valid(),
            unlock_req(&[NativeCapability::AiProviderManage]),
        )
        .await
        .expect("elevate AiProviderManage");
        clock.advance(STEP_UP_TTL + Duration::from_secs(1));

        assert_eq!(
            service
                .set_key(WindowAnchor::test_valid(), AiProvider::Google)
                .await,
            Err(AiAuthError::StepUpRequired)
        );
        assert_eq!(
            service
                .remove_key(WindowAnchor::test_valid(), AiProvider::Google)
                .await,
            Err(AiAuthError::StepUpRequired)
        );

        // Also verify step_up_verified_at == None fails closed before dialog.
        auth.unlock(
            WindowAnchor::test_valid(),
            unlock_req(&[NativeCapability::AiProviderManage]),
        )
        .await
        .expect("renew step-up");
        auth.force_clear_step_up_for_test();

        assert_eq!(
            service
                .set_key(WindowAnchor::test_valid(), AiProvider::Nvidia)
                .await,
            Err(AiAuthError::StepUpRequired)
        );
        assert_eq!(
            service
                .remove_key(WindowAnchor::test_valid(), AiProvider::Nvidia)
                .await,
            Err(AiAuthError::StepUpRequired)
        );
    });

    assert_eq!(prompter.key_prompt_call_count(), 0);
    assert_eq!(prompter.remove_confirm_call_count(), 0);
    assert_eq!(store.store_call_count(), 0);
    assert_eq!(store.remove_call_count(), 0);
}

// ───────────────────────── Cancellation, validation & store failure tests (11–14, 19) ─────────────────────────

#[test]
fn dialog_cancellations_perform_zero_keyring_mutations_and_preserve_last_used_at() {
    let (service, auth, store, prompter, clock) = make_harness();
    store.seed(AiProvider::Google, VALID_FAKE_KEY);

    tauri::async_runtime::block_on(async {
        auth.unlock(
            WindowAnchor::test_valid(),
            unlock_req(&[NativeCapability::AiProviderManage]),
        )
        .await
        .expect("unlock");

        let before = auth.snapshot_timestamps_for_test();
        clock.advance(Duration::from_secs(30));

        prompter.push_key_outcome(KeyEntryDialogOutcome::Cancelled);
        assert_eq!(
            service
                .set_key(WindowAnchor::test_valid(), AiProvider::Nvidia)
                .await,
            Err(AiAuthError::DialogCancelled)
        );
        assert!(!store.has_key(AiProvider::Nvidia));
        assert_eq!(store.store_call_count(), 0);

        prompter.push_remove_outcome(RemoveConfirmDialogOutcome::Cancelled);
        assert_eq!(
            service
                .remove_key(WindowAnchor::test_valid(), AiProvider::Google)
                .await,
            Err(AiAuthError::DialogCancelled)
        );
        assert!(store.has_key(AiProvider::Google));
        assert_eq!(store.remove_call_count(), 0);
        assert_eq!(auth.snapshot_timestamps_for_test(), before);
    });
}

#[test]
fn invalid_api_keys_are_rejected_without_touching_keyring_or_leaking_secret() {
    let (service, auth, store, prompter, _clock) = make_harness();

    let too_long = "a".repeat(4097);
    let invalid_keys = [
        "",
        "short-key-15byt",
        "   leading-space-key-1234567890",
        "trailing-space-key-1234567890   ",
        "internal space key 1234567890",
        "newline-key-1234567890\n",
        "crlf-key-1234567890\r\n",
        "ctrl\x07char-key-1234567890",
        too_long.as_str(),
    ];

    tauri::async_runtime::block_on(async {
        auth.unlock(
            WindowAnchor::test_valid(),
            unlock_req(&[NativeCapability::AiProviderManage]),
        )
        .await
        .expect("unlock");

        for invalid in invalid_keys {
            prompter.push_key_outcome(KeyEntryDialogOutcome::Submitted(Zeroizing::new(
                invalid.to_owned(),
            )));
            let err = service
                .set_key(WindowAnchor::test_valid(), AiProvider::Google)
                .await
                .expect_err("invalid key must be rejected");
            assert_eq!(err, AiAuthError::InvalidRequest);
            if !invalid.is_empty() {
                assert!(!err.to_string().contains(invalid));
                assert!(!format!("{err:?}").contains(invalid));
            }
        }
    });

    assert_eq!(store.store_call_count(), 0);
    assert!(!store.has_key(AiProvider::Google));
}

#[test]
fn credential_store_failures_return_sanitized_errors_without_leaking_secrets() {
    let (service, auth, store, prompter, _clock) = make_harness();

    tauri::async_runtime::block_on(async {
        auth.unlock(
            WindowAnchor::test_valid(),
            unlock_req(&[NativeCapability::AiProviderManage]),
        )
        .await
        .expect("unlock");

        store.set_write_failure(Some(AiGatewayError::CredentialStoreUnavailable));
        prompter.push_key_outcome(KeyEntryDialogOutcome::Submitted(Zeroizing::new(
            VALID_FAKE_KEY.to_owned(),
        )));
        let write_err = service
            .set_key(WindowAnchor::test_valid(), AiProvider::Google)
            .await
            .expect_err("store failure must fail closed");
        assert_eq!(write_err, AiAuthError::CredentialStoreUnavailable);
        assert!(!write_err.to_string().contains(VALID_FAKE_KEY));
        assert!(!format!("{write_err:?}").contains(VALID_FAKE_KEY));
        assert_eq!(
            serde_json::to_value(&write_err).unwrap(),
            json!({ "code": "credential_store_unavailable" })
        );

        store.set_remove_failure(Some(AiGatewayError::CredentialStoreUnavailable));
        prompter.push_remove_outcome(RemoveConfirmDialogOutcome::Confirmed);
        let remove_err = service
            .remove_key(WindowAnchor::test_valid(), AiProvider::Google)
            .await
            .expect_err("remove failure must fail closed");
        assert_eq!(remove_err, AiAuthError::CredentialStoreUnavailable);
    });
}

#[test]
fn set_key_and_idempotent_remove_key_update_last_used_at_without_extending_step_up() {
    let (service, auth, store, prompter, clock) = make_harness();

    tauri::async_runtime::block_on(async {
        auth.unlock(
            WindowAnchor::test_valid(),
            unlock_req(&[NativeCapability::AiProviderManage]),
        )
        .await
        .expect("unlock");

        let (unlocked_0, last_used_0, step_up_0) = auth.snapshot_timestamps_for_test();

        // Advance 100s and store key -> updates last_used_at, preserves unlocked_at & step_up_verified_at.
        clock.advance(Duration::from_secs(100));
        prompter.push_key_outcome(KeyEntryDialogOutcome::Submitted(Zeroizing::new(
            VALID_FAKE_KEY.to_owned(),
        )));
        let res = service
            .set_key(WindowAnchor::test_valid(), AiProvider::Google)
            .await
            .expect("set_key succeeds");
        assert_eq!(res, ProviderCredentialStatus::Configured);
        assert_eq!(
            store.stored_value(AiProvider::Google).as_deref(),
            Some(VALID_FAKE_KEY)
        );

        let (unlocked_1, last_used_1, step_up_1) = auth.snapshot_timestamps_for_test();
        assert_eq!(unlocked_1, unlocked_0);
        assert_eq!(step_up_1, step_up_0);
        assert!(last_used_1 > last_used_0);

        // Advance 100s (total 200s <= 300s) and remove key -> Missing, updates last_used_at, preserves step_up.
        clock.advance(Duration::from_secs(100));
        prompter.push_remove_outcome(RemoveConfirmDialogOutcome::Confirmed);
        let rem1 = service
            .remove_key(WindowAnchor::test_valid(), AiProvider::Google)
            .await
            .expect("remove_key succeeds");
        assert_eq!(rem1, ProviderCredentialStatus::Missing);
        assert!(!store.has_key(AiProvider::Google));

        // Idempotent second removal of already-missing key still returns Missing cleanly.
        prompter.push_remove_outcome(RemoveConfirmDialogOutcome::Confirmed);
        let rem2 = service
            .remove_key(WindowAnchor::test_valid(), AiProvider::Google)
            .await
            .expect("idempotent remove succeeds");
        assert_eq!(rem2, ProviderCredentialStatus::Missing);

        let (_, last_used_2, step_up_2) = auth.snapshot_timestamps_for_test();
        assert_eq!(step_up_2, step_up_0);
        assert!(last_used_2 > last_used_1);

        // Advance 101s (total 301s > 300s): step-up expired despite operations at 100s & 200s!
        clock.advance(Duration::from_secs(101));
        assert_eq!(
            service
                .set_key(WindowAnchor::test_valid(), AiProvider::Nvidia)
                .await,
            Err(AiAuthError::StepUpRequired)
        );
    });
}

// ───────────────────────── Open-dialog race & revocation tests (15–17) ─────────────────────────

#[test]
fn lock_destroy_epoch_change_and_expiry_while_dialog_open_abort_set_and_remove_safely() {
    enum DialogRace {
        Lock,
        WindowCloseRequested,
        WindowDestroyed,
        Downgrade,
        LockAndReunlockNewEpoch,
        StepUpExpired,
        IdleExpired,
        AbsoluteExpired,
    }

    for race in [
        DialogRace::Lock,
        DialogRace::WindowCloseRequested,
        DialogRace::WindowDestroyed,
        DialogRace::Downgrade,
        DialogRace::LockAndReunlockNewEpoch,
        DialogRace::StepUpExpired,
        DialogRace::IdleExpired,
        DialogRace::AbsoluteExpired,
    ] {
        for is_remove in [false, true] {
            let clock = Arc::new(VirtualClock::new());
            let auth = Arc::new(AuthSessionController::new(
                Arc::new(AlwaysVerifiedMock),
                Arc::clone(&clock) as Arc<dyn Clock>,
            ));
            let store = Arc::new(MockCredentialStore::new());
            if is_remove {
                store.seed(AiProvider::Google, VALID_FAKE_KEY);
            }
            let (prompter, entered_rx, release_key_tx, release_remove_tx) =
                BlockingDialogPrompter::new();
            let service = Arc::new(ProviderKeyService::new(
                Arc::clone(&auth),
                Arc::clone(&store) as Arc<dyn CredentialStore>,
                Arc::clone(&prompter) as Arc<dyn CredentialDialogPrompter>,
                Arc::new(SpawnBlockingTestRunner),
            ));

            tauri::async_runtime::block_on(auth.unlock(
                WindowAnchor::test_valid(),
                unlock_req(&[
                    NativeCapability::AiInference,
                    NativeCapability::AiProviderManage,
                ]),
            ))
            .expect("unlock both");
            assert_eq!(auth.epoch(), 1);

            let svc_bg = Arc::clone(&service);
            let task = tauri::async_runtime::spawn(async move {
                if is_remove {
                    svc_bg
                        .remove_key(WindowAnchor::test_valid(), AiProvider::Google)
                        .await
                } else {
                    svc_bg
                        .set_key(WindowAnchor::test_valid(), AiProvider::Google)
                        .await
                }
            });

            // Wait until the simulated Win32 dialog is open.
            let opened_provider = entered_rx
                .recv_timeout(Duration::from_secs(2))
                .expect("dialog opened");
            assert_eq!(opened_provider, AiProvider::Google);
            assert!(prompter.is_in_dialog());
            assert!(service.is_dialog_in_progress());

            // Auth mutex MUST NOT be blocked while the dialog is open: trigger the race now.
            match race {
                DialogRace::Lock => {
                    let _ = tauri::async_runtime::block_on(auth.lock());
                }
                DialogRace::WindowCloseRequested => {
                    auth.on_window_close_requested();
                }
                DialogRace::WindowDestroyed => {
                    auth.on_window_destroyed();
                }
                DialogRace::Downgrade => {
                    let mut retained = BTreeSet::new();
                    retained.insert(NativeCapability::AiInference);
                    auth.downgrade_to(&retained);
                }
                DialogRace::LockAndReunlockNewEpoch => {
                    let _ = tauri::async_runtime::block_on(auth.lock());
                    tauri::async_runtime::block_on(auth.unlock(
                        WindowAnchor::test_valid(),
                        unlock_req(&[NativeCapability::AiProviderManage]),
                    ))
                    .expect("re-unlock to a brand-new epoch");
                    assert_eq!(auth.epoch(), 3);
                }
                DialogRace::StepUpExpired => {
                    clock.advance(STEP_UP_TTL + Duration::from_secs(1));
                }
                DialogRace::IdleExpired => {
                    clock.advance(IDLE_TTL);
                }
                DialogRace::AbsoluteExpired => {
                    clock.advance(ABSOLUTE_TTL);
                }
            }

            // Now user submits valid key / confirms removal after the session changed.
            if is_remove {
                release_remove_tx
                    .send(RemoveConfirmDialogOutcome::Confirmed)
                    .expect("send confirm");
            } else {
                release_key_tx
                    .send(KeyEntryDialogOutcome::Submitted(Zeroizing::new(
                        VALID_FAKE_KEY.to_owned(),
                    )))
                    .expect("send key");
            }

            let result = tauri::async_runtime::block_on(task).expect("task joined");
            match race {
                DialogRace::StepUpExpired => assert_eq!(result, Err(AiAuthError::StepUpRequired)),
                DialogRace::IdleExpired | DialogRace::AbsoluteExpired => {
                    assert_eq!(result, Err(AiAuthError::SessionExpired))
                }
                _ => assert_eq!(result, Err(AiAuthError::SessionRevoked)),
            }

            assert!(!service.is_dialog_in_progress());
            if is_remove {
                assert_eq!(store.remove_call_count(), 0);
                assert!(store.has_key(AiProvider::Google));
            } else {
                assert_eq!(store.store_call_count(), 0);
                assert!(!store.has_key(AiProvider::Google));
            }
        }
    }
}

// ───────────────────────── Concurrency, detachment, redaction & IPC metadata (6, 18, 20) ─────────────────────────

#[test]
fn concurrent_and_aborted_dialogs_enforce_single_lease_and_never_commit_detached_secret() {
    let clock = Arc::new(VirtualClock::new());
    let auth = Arc::new(AuthSessionController::new(
        Arc::new(AlwaysVerifiedMock),
        Arc::clone(&clock) as Arc<dyn Clock>,
    ));
    let store = Arc::new(MockCredentialStore::new());
    let (prompter, entered_rx, release_key_tx, _release_remove_tx) = BlockingDialogPrompter::new();
    let service = Arc::new(ProviderKeyService::new(
        Arc::clone(&auth),
        Arc::clone(&store) as Arc<dyn CredentialStore>,
        Arc::clone(&prompter) as Arc<dyn CredentialDialogPrompter>,
        Arc::new(SpawnBlockingTestRunner),
    ));

    tauri::async_runtime::block_on(auth.unlock(
        WindowAnchor::test_valid(),
        unlock_req(&[NativeCapability::AiProviderManage]),
    ))
    .expect("unlock");

    let svc_bg = Arc::clone(&service);
    let outer_task = tauri::async_runtime::spawn(async move {
        svc_bg
            .set_key(WindowAnchor::test_valid(), AiProvider::Google)
            .await
    });

    let _ = entered_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("dialog opened");

    // Concurrent dialog request fails immediately with DialogInProgress.
    assert_eq!(
        tauri::async_runtime::block_on(
            service.set_key(WindowAnchor::test_valid(), AiProvider::Nvidia)
        ),
        Err(AiAuthError::DialogInProgress)
    );
    assert_eq!(prompter.key_call_count(), 1);
    assert_eq!(prompter.remove_call_count(), 0);

    // Abort/drop outer async future while dialog is still open -> lease stays held.
    outer_task.abort();
    assert!(tauri::async_runtime::block_on(outer_task).is_err());
    assert!(prompter.is_in_dialog());
    assert!(service.is_dialog_in_progress());
    assert_eq!(
        tauri::async_runtime::block_on(
            service.remove_key(WindowAnchor::test_valid(), AiProvider::Google)
        ),
        Err(AiAuthError::DialogInProgress)
    );

    // Release detached dialog with a valid key -> secret is dropped/zeroized without writing!
    release_key_tx
        .send(KeyEntryDialogOutcome::Submitted(Zeroizing::new(
            VALID_FAKE_KEY.to_owned(),
        )))
        .expect("release detached dialog");
    assert!(service.wait_for_dialog_idle_for_test(Duration::from_secs(2)));
    assert!(!service.is_dialog_in_progress());
    assert_eq!(store.store_call_count(), 0);
    assert!(!store.has_key(AiProvider::Google));
}

#[test]
fn no_secret_leaks_in_debug_responses_or_ipc_command_metadata() {
    let secret = "super-secret-gemini-test-key-0123456789";
    let outcome = KeyEntryDialogOutcome::Submitted(Zeroizing::new(secret.to_owned()));
    let debug_str = format!("{outcome:?}");
    assert_eq!(debug_str, "Submitted([REDACTED])");
    assert!(!debug_str.contains(secret));

    for status in [
        ProviderCredentialStatus::Configured,
        ProviderCredentialStatus::Missing,
        ProviderCredentialStatus::StoreUnavailable,
        ProviderCredentialStatus::UnsupportedPlatform,
    ] {
        let serialized = serde_json::to_string(&status).expect("serialize status");
        assert!(!serialized.contains(secret));
        assert!(!serialized.contains("api_key"));
    }

    // Verify compiled Tauri command metadata includes ONLY Tauri extractors + `provider`
    // (zero `api_key`, `token`, `secret`, `key`, or `password` IPC arguments).
    let [status_meta, set_meta, remove_meta] =
        super::commands::provider_command_metadata_for_test();
    assert_eq!(status_meta.arguments, &["window", "service", "provider"]);
    assert_eq!(
        set_meta.arguments,
        &["app", "window", "service", "provider"]
    );
    assert_eq!(
        remove_meta.arguments,
        &["app", "window", "service", "provider"]
    );
    for meta in [status_meta, set_meta, remove_meta] {
        for forbidden_arg in ["api_key", "apiKey", "token", "secret", "key", "password"] {
            assert!(
                !meta.arguments.contains(&forbidden_arg),
                "command {} must never accept secret argument {forbidden_arg}",
                meta.name
            );
        }
    }
}
