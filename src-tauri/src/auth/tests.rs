use std::collections::{BTreeSet, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use serde_json::json;

use super::clock::VirtualClock;
use super::controller::{
    AuthSessionController, ABSOLUTE_TTL, DEVICE_BUSY_COOLDOWN, IDLE_TTL, MAX_CONCURRENT_REQUESTS,
    MAX_REQUESTS_PER_24H, MAX_REQUESTS_PER_MINUTE, MAX_SESSION_OUTPUT_TOKENS, MAX_SESSION_REQUESTS,
    RATE_LIMIT_WINDOW, RETRIES_EXHAUSTED_COOLDOWN, STEP_UP_TTL, UNAVAILABLE_COOLDOWN,
    UNLOCK_ATTEMPT_WINDOW,
};
use super::types::{
    AiAuthError, AuthStateKind, NativeCapability, OsAuthAvailability, UnlockRequestDto,
    WindowAnchor,
};
use super::verifier::{UserPresenceVerifier, VerificationOutcome, VerifierAvailability};
use super::windows_hello::{is_supported_windows_build, WindowsHelloVerifier};

#[cfg(target_os = "windows")]
use super::windows_hello::{map_winrt_availability, map_winrt_verification_result};

enum MockAction {
    Return(VerificationOutcome),
    Panic,
}

struct MockVerifier {
    availability: Mutex<VerifierAvailability>,
    actions: Mutex<VecDeque<MockAction>>,
    default_outcome: Mutex<VerificationOutcome>,
    availability_calls: AtomicUsize,
    prompt_calls: AtomicUsize,
    recorded_prompts: Mutex<Vec<String>>,
    recorded_anchors: Mutex<Vec<WindowAnchor>>,
}

impl MockVerifier {
    fn new(default_outcome: VerificationOutcome) -> Self {
        Self {
            availability: Mutex::new(VerifierAvailability::Available),
            actions: Mutex::new(VecDeque::new()),
            default_outcome: Mutex::new(default_outcome),
            availability_calls: AtomicUsize::new(0),
            prompt_calls: AtomicUsize::new(0),
            recorded_prompts: Mutex::new(Vec::new()),
            recorded_anchors: Mutex::new(Vec::new()),
        }
    }

    fn set_availability(&self, avail: VerifierAvailability) {
        *self.availability.lock().unwrap() = avail;
    }

    fn push_outcome(&self, outcome: VerificationOutcome) {
        self.actions
            .lock()
            .unwrap()
            .push_back(MockAction::Return(outcome));
    }

    fn push_panic(&self) {
        self.actions.lock().unwrap().push_back(MockAction::Panic);
    }

    fn set_default_outcome(&self, outcome: VerificationOutcome) {
        *self.default_outcome.lock().unwrap() = outcome;
    }

    fn availability_call_count(&self) -> usize {
        self.availability_calls.load(Ordering::SeqCst)
    }

    fn prompt_call_count(&self) -> usize {
        self.prompt_calls.load(Ordering::SeqCst)
    }

    fn prompts(&self) -> Vec<String> {
        self.recorded_prompts.lock().unwrap().clone()
    }

    fn anchors(&self) -> Vec<WindowAnchor> {
        self.recorded_anchors.lock().unwrap().clone()
    }
}

impl UserPresenceVerifier for MockVerifier {
    fn check_availability(&self) -> VerifierAvailability {
        self.availability_calls.fetch_add(1, Ordering::SeqCst);
        *self.availability.lock().unwrap()
    }

    fn request_verification(&self, anchor: WindowAnchor, prompt: &str) -> VerificationOutcome {
        self.prompt_calls.fetch_add(1, Ordering::SeqCst);
        self.recorded_prompts
            .lock()
            .unwrap()
            .push(prompt.to_owned());
        self.recorded_anchors.lock().unwrap().push(anchor);

        let next = self.actions.lock().unwrap().pop_front();
        match next {
            Some(MockAction::Return(outcome)) => outcome,
            Some(MockAction::Panic) => panic!("simulated verifier panic"),
            None => *self.default_outcome.lock().unwrap(),
        }
    }
}

/// Synchronized verifier that notifies a test when it enters the OS prompt and blocks
/// until the test sends the verification outcome, deterministically reproducing
/// concurrent `lock()`, `downgrade()`, window close, TTL expiry, `AuthInProgress`,
/// and outer-future cancellation.
struct BlockingMockVerifier {
    entered_tx: Mutex<Option<mpsc::Sender<String>>>,
    release_rx: Mutex<Option<mpsc::Receiver<VerificationOutcome>>>,
    prompt_calls: AtomicUsize,
    in_prompt: AtomicBool,
}

impl BlockingMockVerifier {
    fn new() -> (
        Arc<Self>,
        mpsc::Receiver<String>,
        mpsc::Sender<VerificationOutcome>,
    ) {
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let verifier = Arc::new(Self {
            entered_tx: Mutex::new(Some(entered_tx)),
            release_rx: Mutex::new(Some(release_rx)),
            prompt_calls: AtomicUsize::new(0),
            in_prompt: AtomicBool::new(false),
        });
        (verifier, entered_rx, release_tx)
    }

    fn prompt_call_count(&self) -> usize {
        self.prompt_calls.load(Ordering::SeqCst)
    }

    fn is_in_prompt(&self) -> bool {
        self.in_prompt.load(Ordering::Acquire)
    }
}

struct InPromptFlagGuard<'a>(&'a AtomicBool);

impl Drop for InPromptFlagGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

impl UserPresenceVerifier for BlockingMockVerifier {
    fn check_availability(&self) -> VerifierAvailability {
        VerifierAvailability::Available
    }

    fn request_verification(&self, _anchor: WindowAnchor, prompt: &str) -> VerificationOutcome {
        self.in_prompt.store(true, Ordering::Release);
        let _flag_guard = InPromptFlagGuard(&self.in_prompt);
        self.prompt_calls.fetch_add(1, Ordering::SeqCst);
        if let Some(tx) = self.entered_tx.lock().unwrap().take() {
            let _ = tx.send(prompt.to_owned());
        }
        if let Some(rx) = self.release_rx.lock().unwrap().take() {
            rx.recv().unwrap_or(VerificationOutcome::Canceled)
        } else {
            VerificationOutcome::Verified
        }
    }
}

enum ControlledSignal {
    Return(VerificationOutcome),
    Panic,
}

/// Reusable synchronized verifier supporting multiple sequential blocking prompts,
/// availability panics, and prompt panics.
struct ControlledBlockingVerifier {
    entered_tx: Mutex<mpsc::Sender<String>>,
    release_rx: Mutex<mpsc::Receiver<ControlledSignal>>,
    panic_next_availability: AtomicBool,
    prompt_calls: AtomicUsize,
    in_prompt: AtomicBool,
}

impl ControlledBlockingVerifier {
    fn new() -> (
        Arc<Self>,
        mpsc::Receiver<String>,
        mpsc::Sender<ControlledSignal>,
    ) {
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let verifier = Arc::new(Self {
            entered_tx: Mutex::new(entered_tx),
            release_rx: Mutex::new(release_rx),
            panic_next_availability: AtomicBool::new(false),
            prompt_calls: AtomicUsize::new(0),
            in_prompt: AtomicBool::new(false),
        });
        (verifier, entered_rx, release_tx)
    }

    fn arm_availability_panic(&self) {
        self.panic_next_availability.store(true, Ordering::SeqCst);
    }

    fn prompt_call_count(&self) -> usize {
        self.prompt_calls.load(Ordering::SeqCst)
    }

    fn is_in_prompt(&self) -> bool {
        self.in_prompt.load(Ordering::Acquire)
    }
}

impl UserPresenceVerifier for ControlledBlockingVerifier {
    fn check_availability(&self) -> VerifierAvailability {
        if self.panic_next_availability.swap(false, Ordering::SeqCst) {
            panic!("simulated availability panic");
        }
        VerifierAvailability::Available
    }

    fn request_verification(&self, _anchor: WindowAnchor, prompt: &str) -> VerificationOutcome {
        self.in_prompt.store(true, Ordering::Release);
        let _flag_guard = InPromptFlagGuard(&self.in_prompt);
        self.prompt_calls.fetch_add(1, Ordering::SeqCst);
        let _ = self.entered_tx.lock().unwrap().send(prompt.to_owned());
        let signal = {
            let rx = self.release_rx.lock().unwrap_or_else(|e| e.into_inner());
            rx.recv()
        };
        match signal {
            Ok(ControlledSignal::Return(outcome)) => outcome,
            Ok(ControlledSignal::Panic) => panic!("simulated detached prompt panic"),
            Err(_) => VerificationOutcome::Canceled,
        }
    }
}

/// Two-phase verifier: first call returns immediately (`Verified`), second call blocks
/// on channels so elevation/renewal race conditions can be driven deterministically.
struct ElevationRaceVerifier {
    entered_tx: Mutex<Option<mpsc::Sender<String>>>,
    release_rx: Mutex<Option<mpsc::Receiver<VerificationOutcome>>>,
    prompt_calls: AtomicUsize,
}

impl ElevationRaceVerifier {
    fn new() -> (
        Arc<Self>,
        mpsc::Receiver<String>,
        mpsc::Sender<VerificationOutcome>,
    ) {
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let verifier = Arc::new(Self {
            entered_tx: Mutex::new(Some(entered_tx)),
            release_rx: Mutex::new(Some(release_rx)),
            prompt_calls: AtomicUsize::new(0),
        });
        (verifier, entered_rx, release_tx)
    }

    fn prompt_call_count(&self) -> usize {
        self.prompt_calls.load(Ordering::SeqCst)
    }
}

impl UserPresenceVerifier for ElevationRaceVerifier {
    fn check_availability(&self) -> VerifierAvailability {
        VerifierAvailability::Available
    }

    fn request_verification(&self, _anchor: WindowAnchor, prompt: &str) -> VerificationOutcome {
        let call = self.prompt_calls.fetch_add(1, Ordering::SeqCst);
        if call == 0 {
            return VerificationOutcome::Verified;
        }
        if let Some(tx) = self.entered_tx.lock().unwrap().take() {
            let _ = tx.send(prompt.to_owned());
        }
        if let Some(rx) = self.release_rx.lock().unwrap().take() {
            rx.recv().unwrap_or(VerificationOutcome::Canceled)
        } else {
            VerificationOutcome::Canceled
        }
    }
}

fn req(caps: &[NativeCapability]) -> UnlockRequestDto {
    UnlockRequestDto {
        capabilities: caps.to_vec(),
    }
}

fn make_controller(
    default_outcome: VerificationOutcome,
) -> (
    Arc<AuthSessionController>,
    Arc<MockVerifier>,
    Arc<VirtualClock>,
) {
    let verifier = Arc::new(MockVerifier::new(default_outcome));
    let clock = Arc::new(VirtualClock::new());
    let controller = Arc::new(AuthSessionController::new(
        Arc::clone(&verifier) as Arc<dyn UserPresenceVerifier>,
        Arc::clone(&clock) as Arc<dyn super::clock::Clock>,
    ));
    (controller, verifier, clock)
}

#[test]
fn startup_defaults_to_locked_with_zero_verifier_calls() {
    let (controller, verifier, _clock) = make_controller(VerificationOutcome::Verified);

    // Construction performs zero OS verifier, keyring, or network calls.
    assert_eq!(verifier.availability_call_count(), 0);
    assert_eq!(verifier.prompt_call_count(), 0);
    assert_eq!(controller.epoch(), 0);
    assert_eq!(
        controller.require_capability(NativeCapability::AiInference),
        Err(AiAuthError::Locked)
    );
    assert_eq!(
        controller.require_provider_manage_step_up(),
        Err(AiAuthError::Locked)
    );

    let status = tauri::async_runtime::block_on(controller.status());
    assert_eq!(status.state, AuthStateKind::Locked);
    assert!(status.granted_capabilities.is_empty());
    assert_eq!(status.idle_expires_in_secs, None);
    assert_eq!(status.absolute_expires_in_secs, None);
    assert_eq!(status.step_up_expires_in_secs, None);
    assert_eq!(status.cooldown_retry_after_secs, None);
    assert_eq!(status.remaining_session_requests, None);
    assert_eq!(status.remaining_session_output_tokens, None);
    assert_eq!(
        status.os_verification_available,
        OsAuthAvailability::WindowsHelloAvailable
    );
    assert_eq!(verifier.prompt_call_count(), 0);
}

#[test]
fn unlock_request_rejects_frontend_profile_tokens_and_unknown_fields() {
    let payloads = [
        json!({ "capabilities": ["ai_inference"], "profile": "advanced" }),
        json!({ "capabilities": ["ai_inference"], "isAdvanced": true }),
        json!({ "capabilities": ["ai_inference"], "token": "forged-token" }),
        json!({ "capabilities": ["ai_inference"], "prompt": "Fake prompt" }),
        json!({ "capabilities": ["root_admin"] }),
    ];

    for payload in payloads {
        assert!(
            serde_json::from_value::<UnlockRequestDto>(payload.clone()).is_err(),
            "payload must be rejected by strict serde schema: {payload}"
        );
    }

    let valid = serde_json::from_value::<UnlockRequestDto>(json!({
        "capabilities": ["ai_inference", "ai_provider_manage"]
    }))
    .expect("valid Phase 1B payload should deserialize");
    assert_eq!(
        valid.capabilities,
        vec![
            NativeCapability::AiInference,
            NativeCapability::AiProviderManage
        ]
    );
}

#[test]
fn invalid_duplicate_empty_and_reserved_capabilities_rejected_before_verifier() {
    let (controller, verifier, _clock) = make_controller(VerificationOutcome::Verified);

    tauri::async_runtime::block_on(async {
        assert_eq!(
            controller
                .unlock(WindowAnchor::test_valid(), req(&[]))
                .await,
            Err(AiAuthError::InvalidRequest)
        );
        assert_eq!(
            controller
                .unlock(
                    WindowAnchor::test_valid(),
                    req(&[NativeCapability::AiInference, NativeCapability::AiInference]),
                )
                .await,
            Err(AiAuthError::InvalidRequest)
        );

        for reserved in [
            NativeCapability::PersistentMemory,
            NativeCapability::VoiceAccess,
            NativeCapability::ToolExecution,
            NativeCapability::Automations,
        ] {
            assert_eq!(
                controller
                    .unlock(WindowAnchor::test_valid(), req(&[reserved]))
                    .await,
                Err(AiAuthError::CapabilityDenied)
            );
            assert_eq!(
                controller
                    .unlock(
                        WindowAnchor::test_valid(),
                        req(&[NativeCapability::AiInference, reserved]),
                    )
                    .await,
                Err(AiAuthError::CapabilityDenied)
            );
        }
    });

    // Rejections happen strictly before any OS availability check or prompt.
    assert_eq!(verifier.availability_call_count(), 0);
    assert_eq!(verifier.prompt_call_count(), 0);
    assert_eq!(controller.epoch(), 0);
}

#[test]
fn canonical_rust_prompts_generated_for_all_valid_contexts() {
    let (controller, verifier, clock) = make_controller(VerificationOutcome::Verified);

    tauri::async_runtime::block_on(async {
        // Initial: AiInference only
        let _ = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiInference]),
            )
            .await
            .expect("initial AiInference unlock");
        // Elevation: + AiProviderManage
        let _ = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[
                    NativeCapability::AiInference,
                    NativeCapability::AiProviderManage,
                ]),
            )
            .await
            .expect("elevation to AiProviderManage");
        // Expire step-up and renew explicitly
        clock.advance(STEP_UP_TTL + Duration::from_secs(1));
        let _ = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiProviderManage]),
            )
            .await
            .expect("step-up renewal");

        let _ = controller.lock().await;
        // Initial: AiProviderManage only
        let _ = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiProviderManage]),
            )
            .await
            .expect("initial AiProviderManage unlock");
        // Elevation: + AiInference
        let _ = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiInference]),
            )
            .await
            .expect("elevation to AiInference");

        // Advance past 5-minute prompt window before opening 6th prompt
        clock.advance(UNLOCK_ATTEMPT_WINDOW + Duration::from_secs(1));
        let _ = controller.lock().await;
        // Initial: both capabilities
        let _ = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[
                    NativeCapability::AiInference,
                    NativeCapability::AiProviderManage,
                ]),
            )
            .await
            .expect("initial both capabilities unlock");
    });

    assert_eq!(
        verifier.prompts(),
        vec![
            "ORBIT: autorizar nesta sessão — Inferência IA externa (Gemini/NVIDIA).",
            "ORBIT: adicionar autorização nesta sessão — Gestão de chaves de API (sem leitura).",
            "ORBIT: renovar confirmação (5 min) — Gestão de chaves de API (sem leitura).",
            "ORBIT: autorizar nesta sessão — Gestão de chaves de API (sem leitura).",
            "ORBIT: adicionar autorização nesta sessão — Inferência IA externa (Gemini/NVIDIA).",
            "ORBIT: autorizar nesta sessão — Inferência IA externa e gestão de chaves de API.",
        ]
    );
    assert!(verifier
        .anchors()
        .iter()
        .all(|&a| a == WindowAnchor::test_valid()));
}

#[test]
fn windows_build_gate_fails_closed_below_22000() {
    assert!(!is_supported_windows_build(None));
    assert!(!is_supported_windows_build(Some(19041)));
    assert!(!is_supported_windows_build(Some(19045)));
    assert!(!is_supported_windows_build(Some(21999)));
    assert!(is_supported_windows_build(Some(22000)));
    assert!(is_supported_windows_build(Some(22631)));
    assert!(is_supported_windows_build(Some(26100)));

    #[cfg(target_os = "windows")]
    {
        let win10_verifier = WindowsHelloVerifier::with_build_probe(|| Some(19045));
        assert_eq!(
            win10_verifier.check_availability(),
            VerifierAvailability::UnsupportedPlatform
        );
        assert_eq!(
            win10_verifier.request_verification(WindowAnchor::test_valid(), "prompt"),
            VerificationOutcome::UnsupportedPlatform
        );

        let unknown_build_verifier = WindowsHelloVerifier::with_build_probe(|| None);
        assert_eq!(
            unknown_build_verifier.check_availability(),
            VerifierAvailability::UnsupportedPlatform
        );
        assert_eq!(
            unknown_build_verifier.request_verification(WindowAnchor::test_valid(), "prompt"),
            VerificationOutcome::UnsupportedPlatform
        );

        // Missing/null HWND fails closed without opening a prompt.
        let win11_verifier = WindowsHelloVerifier::with_build_probe(|| Some(22631));
        assert_eq!(
            win11_verifier.request_verification(WindowAnchor::test_missing(), "prompt"),
            VerificationOutcome::Failed
        );
    }
}

#[cfg(target_os = "windows")]
#[test]
fn winrt_enum_mappings_cover_all_official_variants_and_fail_closed_on_unknown() {
    use windows::Security::Credentials::UI::{
        UserConsentVerificationResult, UserConsentVerifierAvailability,
    };

    assert_eq!(
        map_winrt_availability(UserConsentVerifierAvailability::Available),
        VerifierAvailability::Available
    );
    assert_eq!(
        map_winrt_availability(UserConsentVerifierAvailability::DeviceNotPresent),
        VerifierAvailability::DeviceNotPresent
    );
    assert_eq!(
        map_winrt_availability(UserConsentVerifierAvailability::NotConfiguredForUser),
        VerifierAvailability::NotConfiguredForUser
    );
    assert_eq!(
        map_winrt_availability(UserConsentVerifierAvailability::DisabledByPolicy),
        VerifierAvailability::DisabledByPolicy
    );
    assert_eq!(
        map_winrt_availability(UserConsentVerifierAvailability::DeviceBusy),
        VerifierAvailability::DeviceBusy
    );
    assert_eq!(
        map_winrt_availability(UserConsentVerifierAvailability(99)),
        VerifierAvailability::Failed
    );

    assert_eq!(
        map_winrt_verification_result(UserConsentVerificationResult::Verified),
        VerificationOutcome::Verified
    );
    assert_eq!(
        map_winrt_verification_result(UserConsentVerificationResult::DeviceNotPresent),
        VerificationOutcome::DeviceNotPresent
    );
    assert_eq!(
        map_winrt_verification_result(UserConsentVerificationResult::NotConfiguredForUser),
        VerificationOutcome::NotConfiguredForUser
    );
    assert_eq!(
        map_winrt_verification_result(UserConsentVerificationResult::DisabledByPolicy),
        VerificationOutcome::DisabledByPolicy
    );
    assert_eq!(
        map_winrt_verification_result(UserConsentVerificationResult::DeviceBusy),
        VerificationOutcome::DeviceBusy
    );
    assert_eq!(
        map_winrt_verification_result(UserConsentVerificationResult::RetriesExhausted),
        VerificationOutcome::RetriesExhausted
    );
    assert_eq!(
        map_winrt_verification_result(UserConsentVerificationResult::Canceled),
        VerificationOutcome::Canceled
    );
    assert_eq!(
        map_winrt_verification_result(UserConsentVerificationResult(99)),
        VerificationOutcome::Failed
    );
}

#[test]
fn availability_states_map_safely_and_block_prompt_when_unavailable() {
    let cases = [
        (
            VerifierAvailability::DeviceNotPresent,
            OsAuthAvailability::Unavailable,
            AiAuthError::AuthUnavailable,
            Some(UNAVAILABLE_COOLDOWN.as_secs()),
        ),
        (
            VerifierAvailability::NotConfiguredForUser,
            OsAuthAvailability::Unavailable,
            AiAuthError::AuthUnavailable,
            Some(UNAVAILABLE_COOLDOWN.as_secs()),
        ),
        (
            VerifierAvailability::DisabledByPolicy,
            OsAuthAvailability::Unavailable,
            AiAuthError::AuthUnavailable,
            Some(UNAVAILABLE_COOLDOWN.as_secs()),
        ),
        (
            VerifierAvailability::DeviceBusy,
            OsAuthAvailability::Busy,
            AiAuthError::AuthUnavailable,
            Some(DEVICE_BUSY_COOLDOWN.as_secs()),
        ),
        (
            VerifierAvailability::UnsupportedPlatform,
            OsAuthAvailability::UnsupportedPlatform,
            AiAuthError::UnsupportedPlatform,
            None,
        ),
        (
            VerifierAvailability::Failed,
            OsAuthAvailability::Unavailable,
            AiAuthError::AuthUnavailable,
            Some(UNAVAILABLE_COOLDOWN.as_secs()),
        ),
    ];

    for (avail, expected_os, expected_err, expected_cooldown) in cases {
        let (controller, verifier, _clock) = make_controller(VerificationOutcome::Verified);
        verifier.set_availability(avail);

        tauri::async_runtime::block_on(async {
            let status = controller.status().await;
            assert_eq!(status.os_verification_available, expected_os);

            let err = controller
                .unlock(
                    WindowAnchor::test_valid(),
                    req(&[NativeCapability::AiInference]),
                )
                .await
                .expect_err("non-available state must fail closed");
            assert_eq!(err, expected_err);
            assert_eq!(verifier.prompt_call_count(), 0);
            assert_eq!(controller.epoch(), 0);

            let after = controller.status().await;
            assert_eq!(after.state, AuthStateKind::Locked);
            assert_eq!(after.cooldown_retry_after_secs, expected_cooldown);
        });
    }
}

#[test]
fn all_verification_outcomes_map_safely_with_expected_cooldowns() {
    let failure_cases = [
        (
            VerificationOutcome::DeviceNotPresent,
            AiAuthError::AuthUnavailable,
            Some(UNAVAILABLE_COOLDOWN.as_secs()),
        ),
        (
            VerificationOutcome::NotConfiguredForUser,
            AiAuthError::AuthUnavailable,
            Some(UNAVAILABLE_COOLDOWN.as_secs()),
        ),
        (
            VerificationOutcome::DisabledByPolicy,
            AiAuthError::AuthUnavailable,
            Some(UNAVAILABLE_COOLDOWN.as_secs()),
        ),
        (
            VerificationOutcome::DeviceBusy,
            AiAuthError::AuthUnavailable,
            Some(DEVICE_BUSY_COOLDOWN.as_secs()),
        ),
        (
            VerificationOutcome::RetriesExhausted,
            AiAuthError::AuthRetriesExhausted,
            Some(RETRIES_EXHAUSTED_COOLDOWN.as_secs()),
        ),
        (
            VerificationOutcome::Canceled,
            AiAuthError::AuthCancelled,
            Some(2),
        ),
        (
            VerificationOutcome::UnsupportedPlatform,
            AiAuthError::UnsupportedPlatform,
            None,
        ),
        (
            VerificationOutcome::Failed,
            AiAuthError::AuthUnavailable,
            Some(UNAVAILABLE_COOLDOWN.as_secs()),
        ),
    ];

    for (outcome, expected_err, expected_cooldown) in failure_cases {
        let (controller, _verifier, _clock) = make_controller(outcome);
        tauri::async_runtime::block_on(async {
            let err = controller
                .unlock(
                    WindowAnchor::test_valid(),
                    req(&[NativeCapability::AiInference]),
                )
                .await
                .expect_err("non-verified outcome must fail");
            assert_eq!(err, expected_err);
            assert_eq!(controller.epoch(), 0);

            let status = controller.status().await;
            assert_eq!(status.state, AuthStateKind::Locked);
            assert_eq!(status.cooldown_retry_after_secs, expected_cooldown);
        });
    }
}

#[test]
fn progressive_cancel_backoff_device_busy_and_five_attempts_cap() {
    let (controller, verifier, clock) = make_controller(VerificationOutcome::Canceled);

    tauri::async_runtime::block_on(async {
        // DeviceBusy applies 3s cooldown without incrementing consecutive_failures.
        verifier.push_outcome(VerificationOutcome::DeviceBusy);
        assert_eq!(
            controller
                .unlock(
                    WindowAnchor::test_valid(),
                    req(&[NativeCapability::AiInference]),
                )
                .await,
            Err(AiAuthError::AuthUnavailable)
        );
        assert_eq!(
            controller
                .unlock(
                    WindowAnchor::test_valid(),
                    req(&[NativeCapability::AiInference]),
                )
                .await,
            Err(AiAuthError::AuthCooldownActive {
                retry_after_secs: 3
            })
        );
        clock.advance(Duration::from_secs(3));

        // First real Canceled still starts at 2s (not 5s) because DeviceBusy did not increment failures.
        assert_eq!(
            controller
                .unlock(
                    WindowAnchor::test_valid(),
                    req(&[NativeCapability::AiInference]),
                )
                .await,
            Err(AiAuthError::AuthCancelled)
        );
        assert_eq!(
            controller
                .unlock(
                    WindowAnchor::test_valid(),
                    req(&[NativeCapability::AiInference]),
                )
                .await,
            Err(AiAuthError::AuthCooldownActive {
                retry_after_secs: 2
            })
        );

        // lock() must NOT clear active cooldown or consecutive_failures.
        let locked = controller.lock().await;
        assert_eq!(locked.cooldown_retry_after_secs, Some(2));
        clock.advance(Duration::from_secs(2));

        // 2nd consecutive Canceled -> 5s
        assert_eq!(
            controller
                .unlock(
                    WindowAnchor::test_valid(),
                    req(&[NativeCapability::AiInference]),
                )
                .await,
            Err(AiAuthError::AuthCancelled)
        );
        assert_eq!(
            controller
                .unlock(
                    WindowAnchor::test_valid(),
                    req(&[NativeCapability::AiInference]),
                )
                .await,
            Err(AiAuthError::AuthCooldownActive {
                retry_after_secs: 5
            })
        );
        clock.advance(Duration::from_secs(5));

        // 3rd consecutive Canceled -> 15s
        assert_eq!(
            controller
                .unlock(
                    WindowAnchor::test_valid(),
                    req(&[NativeCapability::AiInference]),
                )
                .await,
            Err(AiAuthError::AuthCancelled)
        );
        assert_eq!(
            controller
                .unlock(
                    WindowAnchor::test_valid(),
                    req(&[NativeCapability::AiInference]),
                )
                .await,
            Err(AiAuthError::AuthCooldownActive {
                retry_after_secs: 15
            })
        );
        clock.advance(Duration::from_secs(15));

        // 4th consecutive Canceled (5th total prompt invocation within 5 min) -> 30s
        assert_eq!(
            controller
                .unlock(
                    WindowAnchor::test_valid(),
                    req(&[NativeCapability::AiInference]),
                )
                .await,
            Err(AiAuthError::AuthCancelled)
        );
        assert_eq!(verifier.prompt_call_count(), 5);

        // Even after waiting 30s, the 5-prompts-per-5-minutes window blocks a 6th prompt.
        clock.advance(Duration::from_secs(30));
        let window_err = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiInference]),
            )
            .await
            .expect_err("6th prompt within 5 minutes must be throttled");
        assert!(matches!(
            window_err,
            AiAuthError::AuthCooldownActive { retry_after_secs } if retry_after_secs > 200
        ));
        assert_eq!(verifier.prompt_call_count(), 5);

        // Once the 5-minute sliding window elapses, Verified resets consecutive_failures and cooldown.
        clock.advance(UNLOCK_ATTEMPT_WINDOW);
        verifier.set_default_outcome(VerificationOutcome::Verified);
        let unlocked = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiInference]),
            )
            .await
            .expect("unlock after sliding window expires");
        assert_eq!(unlocked.state, AuthStateKind::Unlocked);
        assert_eq!(unlocked.cooldown_retry_after_secs, None);

        // After a successful Verified, a later Canceled resets back to the 1st backoff tier (2s).
        let _ = controller.lock().await;
        verifier.set_default_outcome(VerificationOutcome::Canceled);
        assert_eq!(
            controller
                .unlock(
                    WindowAnchor::test_valid(),
                    req(&[NativeCapability::AiInference]),
                )
                .await,
            Err(AiAuthError::AuthCancelled)
        );
        assert_eq!(controller.status().await.cooldown_retry_after_secs, Some(2));
    });
}

#[test]
fn epoch_increments_once_on_initial_commit_and_preserves_on_elevation_and_renewal() {
    let (controller, verifier, clock) = make_controller(VerificationOutcome::Canceled);

    tauri::async_runtime::block_on(async {
        assert_eq!(controller.epoch(), 0);

        // Failed / cancelled initial prompts never increment epoch.
        assert_eq!(
            controller
                .unlock(
                    WindowAnchor::test_valid(),
                    req(&[NativeCapability::AiInference]),
                )
                .await,
            Err(AiAuthError::AuthCancelled)
        );
        assert_eq!(controller.epoch(), 0);

        // Idempotent lock while already Locked & idle never increments epoch.
        let _ = controller.lock().await;
        assert_eq!(controller.epoch(), 0);

        clock.advance(Duration::from_secs(3));
        verifier.set_default_outcome(VerificationOutcome::Verified);

        // Initial unlock commits epoch 0 -> 1 exactly once.
        let _ = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiInference]),
            )
            .await
            .expect("initial unlock");
        assert_eq!(controller.epoch(), 1);
        let cancel_token = controller.cancel_token().expect("session cancel token");
        assert!(!cancel_token.is_cancelled());

        // Case B elevation preserves epoch == 1 and cancel token.
        let _ = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiProviderManage]),
            )
            .await
            .expect("elevation");
        assert_eq!(controller.epoch(), 1);
        assert!(!cancel_token.is_cancelled());

        // Case C step-up renewal preserves epoch == 1 and cancel token.
        clock.advance(STEP_UP_TTL + Duration::from_secs(1));
        let _ = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiProviderManage]),
            )
            .await
            .expect("step-up renewal");
        assert_eq!(controller.epoch(), 1);
        assert!(!cancel_token.is_cancelled());

        // lock() revokes session, cancels token, and increments epoch 1 -> 2.
        let _ = controller.lock().await;
        assert_eq!(controller.epoch(), 2);
        assert!(cancel_token.is_cancelled());

        // Second idempotent lock keeps epoch == 2.
        let _ = controller.lock().await;
        assert_eq!(controller.epoch(), 2);
    });
}

#[test]
fn concurrent_prompts_return_auth_in_progress_and_panic_clears_guard() {
    // 1. Concurrent initial unlock from Locked.
    let (blocking_verifier, entered_rx, release_tx) = BlockingMockVerifier::new();
    let clock = Arc::new(VirtualClock::new());
    let controller = Arc::new(AuthSessionController::new(
        Arc::clone(&blocking_verifier) as Arc<dyn UserPresenceVerifier>,
        Arc::clone(&clock) as Arc<dyn super::clock::Clock>,
    ));

    let ctrl_first = Arc::clone(&controller);
    let handle = std::thread::spawn(move || {
        tauri::async_runtime::block_on(ctrl_first.unlock(
            WindowAnchor::test_valid(),
            req(&[NativeCapability::AiInference]),
        ))
    });

    let _prompt = entered_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("first prompt entered");
    assert!(controller.is_unlock_in_progress());

    let second = tauri::async_runtime::block_on(controller.unlock(
        WindowAnchor::test_valid(),
        req(&[NativeCapability::AiProviderManage]),
    ));
    assert_eq!(second, Err(AiAuthError::AuthInProgress));
    assert_eq!(blocking_verifier.prompt_call_count(), 1);

    release_tx
        .send(VerificationOutcome::Verified)
        .expect("release first prompt");
    let first_res = handle
        .join()
        .expect("thread finished")
        .expect("first unlock");
    assert_eq!(first_res.state, AuthStateKind::Unlocked);
    assert!(!controller.is_unlock_in_progress());

    // 2. Concurrent prompt during Case B elevation preserves active grants.
    let (elev_verifier, elev_entered_rx, elev_release_tx) = ElevationRaceVerifier::new();
    let elev_ctrl = Arc::new(AuthSessionController::new(
        Arc::clone(&elev_verifier) as Arc<dyn UserPresenceVerifier>,
        Arc::new(VirtualClock::new()),
    ));
    tauri::async_runtime::block_on(elev_ctrl.unlock(
        WindowAnchor::test_valid(),
        req(&[NativeCapability::AiInference]),
    ))
    .expect("initial unlock");

    let elev_bg = Arc::clone(&elev_ctrl);
    let elev_handle = std::thread::spawn(move || {
        tauri::async_runtime::block_on(elev_bg.unlock(
            WindowAnchor::test_valid(),
            req(&[NativeCapability::AiProviderManage]),
        ))
    });
    let _ = elev_entered_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("elevation prompt entered");

    let concurrent_elev = tauri::async_runtime::block_on(elev_ctrl.unlock(
        WindowAnchor::test_valid(),
        req(&[NativeCapability::AiProviderManage]),
    ));
    assert_eq!(concurrent_elev, Err(AiAuthError::AuthInProgress));
    assert_eq!(elev_verifier.prompt_call_count(), 2);
    assert!(elev_ctrl
        .require_capability(NativeCapability::AiInference)
        .is_ok());

    elev_release_tx
        .send(VerificationOutcome::Verified)
        .expect("release elevation");
    let elev_res = elev_handle
        .join()
        .expect("elevation thread finished")
        .expect("elevation succeeded");
    assert_eq!(
        elev_res.granted_capabilities,
        vec![
            NativeCapability::AiInference,
            NativeCapability::AiProviderManage
        ]
    );

    // 3. Panic inside verifier clears unlock_in_progress cleanly.
    let (panic_ctrl, panic_verifier, panic_clock) = make_controller(VerificationOutcome::Verified);
    panic_verifier.push_panic();
    tauri::async_runtime::block_on(async {
        let err = panic_ctrl
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiInference]),
            )
            .await
            .expect_err("panic must fail closed");
        assert_eq!(err, AiAuthError::AuthUnavailable);
        assert!(!panic_ctrl.is_unlock_in_progress());

        panic_clock.advance(UNAVAILABLE_COOLDOWN);
        let ok = panic_ctrl
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiInference]),
            )
            .await
            .expect("controller recovers cleanly after verifier panic");
        assert_eq!(ok.state, AuthStateKind::Unlocked);
    });
}

#[test]
fn lock_or_close_during_initial_prompt_discards_late_verified() {
    for trigger_close in [false, true] {
        let (verifier, entered_rx, release_tx) = BlockingMockVerifier::new();
        let controller = Arc::new(AuthSessionController::new(
            Arc::clone(&verifier) as Arc<dyn UserPresenceVerifier>,
            Arc::new(VirtualClock::new()),
        ));

        let bg = Arc::clone(&controller);
        let handle = std::thread::spawn(move || {
            tauri::async_runtime::block_on(bg.unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiInference]),
            ))
        });

        let _ = entered_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("initial prompt opened");
        assert_eq!(controller.epoch(), 0);

        if trigger_close {
            controller.on_window_close_requested();
        } else {
            let _ = tauri::async_runtime::block_on(controller.lock());
        }
        assert_eq!(controller.epoch(), 1);

        release_tx
            .send(VerificationOutcome::Verified)
            .expect("send late Verified");
        let result = handle.join().expect("thread finished");
        assert_eq!(result, Err(AiAuthError::SessionRevoked));

        let status = tauri::async_runtime::block_on(controller.status());
        assert_eq!(status.state, AuthStateKind::Locked);
        assert!(status.granted_capabilities.is_empty());
        assert_eq!(controller.epoch(), 1);
    }
}

#[test]
fn lock_downgrade_close_and_expiry_during_elevation_discard_late_verified() {
    enum RaceKind {
        Lock,
        Downgrade,
        WindowClose,
        WindowDestroyed,
        IdleExpiry,
        AbsoluteExpiry,
    }

    for race in [
        RaceKind::Lock,
        RaceKind::Downgrade,
        RaceKind::WindowClose,
        RaceKind::WindowDestroyed,
        RaceKind::IdleExpiry,
        RaceKind::AbsoluteExpiry,
    ] {
        let (verifier, entered_rx, release_tx) = ElevationRaceVerifier::new();
        let clock = Arc::new(VirtualClock::new());
        let controller = Arc::new(AuthSessionController::new(
            Arc::clone(&verifier) as Arc<dyn UserPresenceVerifier>,
            Arc::clone(&clock) as Arc<dyn super::clock::Clock>,
        ));

        tauri::async_runtime::block_on(controller.unlock(
            WindowAnchor::test_valid(),
            req(&[NativeCapability::AiInference]),
        ))
        .expect("initial unlock");
        assert_eq!(controller.epoch(), 1);
        let token = controller.cancel_token().expect("active cancel token");

        let bg = Arc::clone(&controller);
        let handle = std::thread::spawn(move || {
            tauri::async_runtime::block_on(bg.unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiProviderManage]),
            ))
        });

        let _ = entered_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("elevation prompt opened");

        match race {
            RaceKind::Lock => {
                let _ = tauri::async_runtime::block_on(controller.lock());
            }
            RaceKind::Downgrade => {
                controller.downgrade_to(&BTreeSet::new());
            }
            RaceKind::WindowClose => {
                controller.on_window_close_requested();
            }
            RaceKind::WindowDestroyed => {
                controller.on_window_destroyed();
            }
            RaceKind::IdleExpiry => {
                clock.advance(IDLE_TTL);
            }
            RaceKind::AbsoluteExpiry => {
                clock.advance(ABSOLUTE_TTL);
            }
        }

        release_tx
            .send(VerificationOutcome::Verified)
            .expect("send late Verified");
        let result = handle.join().expect("thread finished");

        match race {
            RaceKind::IdleExpiry | RaceKind::AbsoluteExpiry => {
                assert_eq!(result, Err(AiAuthError::SessionExpired));
            }
            _ => {
                assert_eq!(result, Err(AiAuthError::SessionRevoked));
            }
        }

        assert!(token.is_cancelled());
        assert_eq!(controller.epoch(), 2);
        let status = tauri::async_runtime::block_on(controller.status());
        assert_eq!(status.state, AuthStateKind::Locked);
        assert!(status.granted_capabilities.is_empty());
        assert_eq!(status.step_up_expires_in_secs, None);
    }
}

#[test]
fn elevation_cancellation_and_success_preserve_grants_ttls_and_budget() {
    let (controller, verifier, clock) = make_controller(VerificationOutcome::Verified);

    tauri::async_runtime::block_on(async {
        let initial = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiInference]),
            )
            .await
            .expect("initial unlock");
        assert_eq!(
            initial.granted_capabilities,
            vec![NativeCapability::AiInference]
        );
        assert_eq!(initial.step_up_expires_in_secs, None);
        assert_eq!(
            controller.require_provider_manage_step_up(),
            Err(AiAuthError::CapabilityDenied)
        );

        // Consume partial session budget and advance clock to distinguish timestamps.
        clock.advance(Duration::from_secs(40));
        let (ep, cancel_token) = controller
            .reserve_inference_slot_for_test(4096)
            .expect("reserve slot");
        controller.release_inference_slot_for_test(ep);

        let (unlocked_before, last_used_before, step_up_before) =
            controller.snapshot_timestamps_for_test();
        let budget_before = controller.snapshot_budget_counts_for_test();
        assert_eq!(step_up_before, None);

        // Advance another 60s and cancel elevation -> preserves prior AiInference grant, TTLs, and budget.
        clock.advance(Duration::from_secs(60));
        verifier.push_outcome(VerificationOutcome::Canceled);
        assert_eq!(
            controller
                .unlock(
                    WindowAnchor::test_valid(),
                    req(&[NativeCapability::AiProviderManage]),
                )
                .await,
            Err(AiAuthError::AuthCancelled)
        );
        assert_eq!(
            controller.require_capability(NativeCapability::AiInference),
            Ok(1)
        );
        assert_eq!(
            controller.require_capability(NativeCapability::AiProviderManage),
            Err(AiAuthError::CapabilityDenied)
        );
        assert_eq!(
            controller.snapshot_timestamps_for_test(),
            (unlocked_before, last_used_before, None)
        );
        assert_eq!(controller.snapshot_budget_counts_for_test(), budget_before);
        assert!(!cancel_token.is_cancelled());

        // Wait out 2s cancel backoff and succeed elevation.
        clock.advance(Duration::from_secs(2));
        let elevated = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[
                    NativeCapability::AiInference,
                    NativeCapability::AiProviderManage,
                ]),
            )
            .await
            .expect("elevation should succeed");

        assert_eq!(
            elevated.granted_capabilities,
            vec![
                NativeCapability::AiInference,
                NativeCapability::AiProviderManage
            ]
        );
        assert_eq!(controller.epoch(), 1);
        assert!(!cancel_token.is_cancelled());

        let (unlocked_after, last_used_after, step_up_after) =
            controller.snapshot_timestamps_for_test();
        assert_eq!(unlocked_after, unlocked_before);
        assert_eq!(last_used_after, last_used_before);
        assert!(step_up_after.is_some());
        assert_eq!(controller.snapshot_budget_counts_for_test(), budget_before);
        assert_eq!(
            elevated.remaining_session_requests,
            Some(MAX_SESSION_REQUESTS - 1)
        );
        assert_eq!(
            elevated.remaining_session_output_tokens,
            Some(MAX_SESSION_OUTPUT_TOKENS - 4096)
        );
        assert_eq!(controller.require_provider_manage_step_up(), Ok(1));

        // Verify only missing AiProviderManage was prompted during elevation.
        let prompts = verifier.prompts();
        assert_eq!(
            prompts.last().map(String::as_str),
            Some("ORBIT: adicionar autorização nesta sessão — Gestão de chaves de API (sem leitura).")
        );
    });
}

#[test]
fn redundant_case_d_requests_are_idempotent_noops() {
    let (controller, verifier, clock) = make_controller(VerificationOutcome::Verified);

    tauri::async_runtime::block_on(async {
        let _ = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[
                    NativeCapability::AiInference,
                    NativeCapability::AiProviderManage,
                ]),
            )
            .await
            .expect("initial unlock");
        assert_eq!(verifier.prompt_call_count(), 1);
        let timestamps_before = controller.snapshot_timestamps_for_test();
        let budget_before = controller.snapshot_budget_counts_for_test();

        clock.advance(Duration::from_secs(120));

        // Redundant AiInference request -> Case D no-op.
        let r1 = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiInference]),
            )
            .await
            .expect("redundant AiInference no-op");
        assert_eq!(r1.state, AuthStateKind::Unlocked);

        // Redundant AiProviderManage request while step-up is still <= 300s -> Case D no-op.
        let r2 = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiProviderManage]),
            )
            .await
            .expect("redundant AiProviderManage no-op");
        assert_eq!(r2.state, AuthStateKind::Unlocked);
        assert_eq!(r2.step_up_expires_in_secs, Some(180));

        assert_eq!(verifier.prompt_call_count(), 1);
        assert_eq!(controller.epoch(), 1);
        assert_eq!(controller.snapshot_timestamps_for_test(), timestamps_before);
        assert_eq!(controller.snapshot_budget_counts_for_test(), budget_before);
    });
}

#[test]
fn mixed_case_b_takes_precedence_over_expired_step_up_without_silent_renewal() {
    // ADR Revision 5 Test #29:
    // Grants = {AiProviderManage} with expired step-up (> 300s).
    // Calling unlock([AiInference, AiProviderManage]) triggers Case B exclusively,
    // prompts ONLY AiInference, preserves expired step-up, and requires a subsequent
    // explicit unlock([AiProviderManage]) to trigger Case C renewal.
    let (controller, verifier, clock) = make_controller(VerificationOutcome::Verified);

    tauri::async_runtime::block_on(async {
        let _ = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiProviderManage]),
            )
            .await
            .expect("initial AiProviderManage unlock");
        assert_eq!(controller.require_provider_manage_step_up(), Ok(1));

        // Expire step-up while keeping session within idle_ttl (15 min) and absolute_ttl (2 h).
        clock.advance(STEP_UP_TTL + Duration::from_secs(1));
        assert_eq!(
            controller.require_provider_manage_step_up(),
            Err(AiAuthError::StepUpRequired)
        );
        let (unlocked_before, last_used_before, expired_step_up_before) =
            controller.snapshot_timestamps_for_test();

        // Mixed request: AiInference is missing, AiProviderManage has expired step-up.
        let mixed = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[
                    NativeCapability::AiInference,
                    NativeCapability::AiProviderManage,
                ]),
            )
            .await
            .expect("Case B elevation should succeed");
        assert_eq!(
            mixed.granted_capabilities,
            vec![
                NativeCapability::AiInference,
                NativeCapability::AiProviderManage
            ]
        );
        assert_eq!(mixed.step_up_expires_in_secs, None);
        assert_eq!(controller.epoch(), 1);

        // Prompt must authenticate ONLY AiInference.
        assert_eq!(
            verifier.prompts().last().map(String::as_str),
            Some("ORBIT: adicionar autorização nesta sessão — Inferência IA externa (Gemini/NVIDIA).")
        );

        // Expired step-up MUST remain expired and untouched!
        assert_eq!(
            controller.require_provider_manage_step_up(),
            Err(AiAuthError::StepUpRequired)
        );
        assert_eq!(
            controller.snapshot_timestamps_for_test(),
            (unlocked_before, last_used_before, expired_step_up_before)
        );
        assert_eq!(
            controller.require_capability(NativeCapability::AiInference),
            Ok(1)
        );

        // Subsequent explicit request for AiProviderManage triggers Case C step-up renewal.
        clock.advance(Duration::from_secs(10));
        let renewed = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiProviderManage]),
            )
            .await
            .expect("Case C step-up renewal should succeed");
        assert_eq!(renewed.step_up_expires_in_secs, Some(STEP_UP_TTL.as_secs()));
        assert_eq!(controller.epoch(), 1);
        assert_eq!(controller.require_provider_manage_step_up(), Ok(1));
        assert_eq!(
            verifier.prompts().last().map(String::as_str),
            Some("ORBIT: renovar confirmação (5 min) — Gestão de chaves de API (sem leitura).")
        );

        // Renewal still preserves original unlocked_at and last_used_at.
        let (unlocked_after, last_used_after, _) = controller.snapshot_timestamps_for_test();
        assert_eq!(unlocked_after, unlocked_before);
        assert_eq!(last_used_after, last_used_before);
    });
}

#[test]
fn step_up_none_with_existing_provider_manage_fails_closed_and_requires_renewal() {
    // ANTIGRAVITY-03A mandatory condition:
    // Treat step_up_verified_at == None as expired/invalid when AiProviderManage is in grants.
    let (controller, verifier, _clock) = make_controller(VerificationOutcome::Verified);

    tauri::async_runtime::block_on(async {
        let _ = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiProviderManage]),
            )
            .await
            .expect("initial unlock");

        controller.force_clear_step_up_for_test();

        assert_eq!(
            controller.require_provider_manage_step_up(),
            Err(AiAuthError::StepUpRequired)
        );
        assert_eq!(
            controller.authorize_provider_manage_operation(),
            Err(AiAuthError::StepUpRequired)
        );
        assert_eq!(controller.status().await.step_up_expires_in_secs, None);

        // Explicit unlock([AiProviderManage]) must NOT be treated as Case D no-op;
        // it must open a fresh Case C Windows Hello renewal prompt.
        let renewed = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiProviderManage]),
            )
            .await
            .expect("Case C renewal must succeed");
        assert_eq!(verifier.prompt_call_count(), 2);
        assert_eq!(renewed.step_up_expires_in_secs, Some(STEP_UP_TTL.as_secs()));
        assert_eq!(controller.require_provider_manage_step_up(), Ok(1));
        assert_eq!(
            verifier.prompts().last().map(String::as_str),
            Some("ORBIT: renovar confirmação (5 min) — Gestão de chaves de API (sem leitura).")
        );
    });
}

#[test]
fn step_up_never_auto_extends_and_idle_plus_absolute_ttls_enforced() {
    let (controller, _verifier, clock) = make_controller(VerificationOutcome::Verified);

    tauri::async_runtime::block_on(async {
        let _ = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[
                    NativeCapability::AiInference,
                    NativeCapability::AiProviderManage,
                ]),
            )
            .await
            .expect("initial unlock");

        // Perform an authorized provider-manage operation at t = 200s.
        clock.advance(Duration::from_secs(200));
        assert_eq!(controller.authorize_provider_manage_operation(), Ok(1));

        // At t = 300s (boundary <= 300s), step-up is still valid.
        clock.advance(Duration::from_secs(100));
        assert_eq!(controller.require_provider_manage_step_up(), Ok(1));

        // At t = 301s, step-up is expired (operation at t = 200s did NOT extend STEP_UP_TTL).
        clock.advance(Duration::from_secs(1));
        assert_eq!(
            controller.require_provider_manage_step_up(),
            Err(AiAuthError::StepUpRequired)
        );
        // Session itself and AiInference remain active.
        assert_eq!(
            controller.require_capability(NativeCapability::AiInference),
            Ok(1)
        );

        // Repeated status() calls do NOT update last_used_at, so idle_ttl expires at 15 min
        // after the last authorized operation (t = 200s + 900s = 1100s).
        let (_, last_used_after_op, _) = controller.snapshot_timestamps_for_test();
        clock.advance(Duration::from_secs(500));
        let _ = controller.status().await;
        assert_eq!(
            controller.snapshot_timestamps_for_test().1,
            last_used_after_op
        );

        // Advance to exactly 900s since t = 200s (already advanced 101 + 500 = 601; need +299s).
        clock.advance(Duration::from_secs(299));
        let expired_status = controller.status().await;
        assert_eq!(expired_status.state, AuthStateKind::Locked);
        assert_eq!(controller.epoch(), 2);

        // Re-unlock and verify ABSOLUTE_TTL (2 h) expires even with continuous authorized use.
        let _ = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiInference]),
            )
            .await
            .expect("re-unlock");
        assert_eq!(controller.epoch(), 3);

        // Use session every 10 minutes for 1h50m (11 steps * 600s = 6600s < 7200s).
        for _ in 0..11 {
            clock.advance(Duration::from_secs(600));
            let (ep, _) = controller
                .reserve_inference_slot_for_test(100)
                .expect("still within absolute_ttl");
            controller.release_inference_slot_for_test(ep);
        }
        assert_eq!(controller.status().await.state, AuthStateKind::Unlocked);

        // Advancing another 600s hits exactly 7200s (2 h) even though last_used_at was only 10 min ago.
        clock.advance(Duration::from_secs(600));
        let abs_expired = controller.status().await;
        assert_eq!(abs_expired.state, AuthStateKind::Locked);
        assert_eq!(controller.epoch(), 4);
    });
}

#[test]
fn budget_concurrency_rate_limit_and_24h_cap_enforced_and_preserved() {
    let (controller, _verifier, clock) = make_controller(VerificationOutcome::Verified);

    tauri::async_runtime::block_on(async {
        let _ = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiInference]),
            )
            .await
            .expect("unlock");

        // Concurrency limit = 2.
        let (ep1, _) = controller
            .reserve_inference_slot_for_test(1000)
            .expect("slot 1");
        let (ep2, _) = controller
            .reserve_inference_slot_for_test(1000)
            .expect("slot 2");
        assert!(matches!(
            controller.reserve_inference_slot_for_test(1000),
            Err(AiAuthError::RateLimitedLocal { .. })
        ));
        controller.release_inference_slot_for_test(ep1);
        controller.release_inference_slot_for_test(ep2);

        // Minute rate limit = 12 requests / 60s (already used 2 above).
        for _ in 2..MAX_REQUESTS_PER_MINUTE {
            let (ep, _) = controller
                .reserve_inference_slot_for_test(1000)
                .expect("within minute rate limit");
            controller.release_inference_slot_for_test(ep);
        }
        assert!(matches!(
            controller.reserve_inference_slot_for_test(1000),
            Err(AiAuthError::RateLimitedLocal { retry_after_secs }) if retry_after_secs >= 1
        ));

        // Elevate to AiProviderManage and verify all counters & windows are preserved.
        let counts_before = controller.snapshot_budget_counts_for_test();
        let _ = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiProviderManage]),
            )
            .await
            .expect("elevation");
        assert_eq!(controller.snapshot_budget_counts_for_test(), counts_before);

        // Renew step-up later and verify counters remain preserved.
        clock.advance(STEP_UP_TTL + Duration::from_secs(1));
        let _ = controller
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiProviderManage]),
            )
            .await
            .expect("step-up renewal");
        let (budget_counts, count_24h) = controller.snapshot_budget_counts_for_test();
        assert_eq!(budget_counts.unwrap().0, MAX_REQUESTS_PER_MINUTE as u32);
        assert_eq!(budget_counts.unwrap().1, 12_000);
        assert_eq!(count_24h, MAX_REQUESTS_PER_MINUTE);

        // Exhaust session token budget (200_000 max_output_tokens).
        assert_eq!(
            controller
                .reserve_inference_slot_for_test(MAX_SESSION_OUTPUT_TOKENS)
                .err(),
            Some(AiAuthError::SessionBudgetExhausted)
        );
    });

    // Verify 250 req / 24h cap survives lock() + re-unlock() across multiple sessions.
    let (ctrl_24h, _verifier_24h, clock_24h) = make_controller(VerificationOutcome::Verified);
    tauri::async_runtime::block_on(async {
        let mut total = 0usize;
        while total < MAX_REQUESTS_PER_24H {
            let _ = ctrl_24h
                .unlock(
                    WindowAnchor::test_valid(),
                    req(&[NativeCapability::AiInference]),
                )
                .await
                .expect("unlock session");

            let batch = (MAX_REQUESTS_PER_24H - total).min(MAX_SESSION_REQUESTS as usize);
            for i in 0..batch {
                if i > 0 && i % MAX_REQUESTS_PER_MINUTE == 0 {
                    clock_24h.advance(RATE_LIMIT_WINDOW);
                }
                let (ep, _) = ctrl_24h
                    .reserve_inference_slot_for_test(100)
                    .expect("within 24h cap");
                ctrl_24h.release_inference_slot_for_test(ep);
                total += 1;
            }

            if total < MAX_REQUESTS_PER_24H {
                // Exceeding 100 req/session fails with SessionBudgetExhausted.
                if batch == MAX_SESSION_REQUESTS as usize {
                    clock_24h.advance(RATE_LIMIT_WINDOW);
                    assert_eq!(
                        ctrl_24h.reserve_inference_slot_for_test(100).err(),
                        Some(AiAuthError::SessionBudgetExhausted)
                    );
                }
                let _ = ctrl_24h.lock().await;
                // Advance past 5-min prompt cap before re-unlocking next session.
                clock_24h.advance(UNLOCK_ATTEMPT_WINDOW + Duration::from_secs(1));
            }
        }

        // Re-unlocking after lock() still enforces the process-wide 250/24h cap.
        let _ = ctrl_24h.lock().await;
        clock_24h.advance(UNLOCK_ATTEMPT_WINDOW + Duration::from_secs(1));
        let _ = ctrl_24h
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiInference]),
            )
            .await
            .expect("re-unlock");
        assert!(matches!(
            ctrl_24h.reserve_inference_slot_for_test(100),
            Err(AiAuthError::RateLimitedLocal { retry_after_secs }) if retry_after_secs > 0
        ));
    });

    assert_eq!(MAX_CONCURRENT_REQUESTS, 2);
}

#[test]
fn tauri_runtime_authority_restricts_auth_commands_to_local_main_window() {
    let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    let authority = context.runtime_authority_mut();

    let local = tauri::ipc::Origin::Local;
    let remote = tauri::ipc::Origin::Remote {
        url: "https://evil.example".parse().expect("valid test url"),
    };

    for allowed_cmd in [
        "ai_auth_status",
        "ai_auth_unlock",
        "ai_auth_lock",
        "ai_provider_status",
        "ai_provider_set_key",
        "ai_provider_remove_key",
        "ai_chat_complete",
    ] {
        assert!(
            authority
                .resolve_access(allowed_cmd, "main", "main", &local)
                .is_some(),
            "{allowed_cmd} must be allowed on local main window"
        );
        assert!(
            authority
                .resolve_access(allowed_cmd, "secondary", "secondary", &local)
                .is_none(),
            "{allowed_cmd} must be denied on secondary windows"
        );
        assert!(
            authority
                .resolve_access(allowed_cmd, "main", "main", &remote)
                .is_none(),
            "{allowed_cmd} must be denied on remote origins"
        );
    }

    // Default capability must also be restricted to local main window.
    assert!(authority
        .resolve_access("plugin:window|close", "secondary", "secondary", &local)
        .is_none());
    assert!(authority
        .resolve_access("plugin:window|close", "main", "main", &remote)
        .is_none());

    // Out-of-scope AI commands must NOT be allowed anywhere.
    for forbidden_cmd in [
        "ai_provider_get_key",
        "ai_provider_export_keys",
        "ai_provider_set_endpoint",
    ] {
        assert!(
            authority
                .resolve_access(forbidden_cmd, "main", "main", &local)
                .is_none(),
            "{forbidden_cmd} must NOT be permitted"
        );
    }
}

#[test]
fn auth_dtos_and_errors_serialize_without_secrets_tokens_or_hresults() {
    let (controller, _verifier, _clock) = make_controller(VerificationOutcome::Verified);
    let status = tauri::async_runtime::block_on(controller.status());
    let status_value = serde_json::to_value(&status).expect("serialize status");
    let keys: BTreeSet<&str> = status_value
        .as_object()
        .expect("AuthStatusDto must serialize as JSON object")
        .keys()
        .map(String::as_str)
        .collect();
    let expected_keys: BTreeSet<&str> = [
        "state",
        "granted_capabilities",
        "idle_expires_in_secs",
        "absolute_expires_in_secs",
        "step_up_expires_in_secs",
        "cooldown_retry_after_secs",
        "remaining_session_requests",
        "remaining_session_output_tokens",
        "os_verification_available",
    ]
    .into_iter()
    .collect();
    assert_eq!(keys, expected_keys);
    let status_json = status_value.to_string();
    assert!(!status_json.contains("session_token"));
    assert!(!status_json.contains("api_key"));
    assert!(!status_json.contains("0x"));

    let cooldown_err = serde_json::to_value(AiAuthError::AuthCooldownActive {
        retry_after_secs: 15,
    })
    .expect("serialize cooldown error");
    assert_eq!(
        cooldown_err,
        json!({ "code": "auth_cooldown_active", "retry_after_secs": 15 })
    );

    let step_up_err =
        serde_json::to_value(AiAuthError::StepUpRequired).expect("serialize step-up error");
    assert_eq!(step_up_err, json!({ "code": "step_up_required" }));
}

#[test]
fn aborted_outer_unlock_retains_prompt_lease_blocks_second_prompt_and_discards_detached_verified() {
    // 1. Start an initial unlock using a BlockingMockVerifier.
    let (blocking_verifier, entered_rx, release_tx) = BlockingMockVerifier::new();
    let clock = Arc::new(VirtualClock::new());
    let controller = Arc::new(AuthSessionController::new(
        Arc::clone(&blocking_verifier) as Arc<dyn UserPresenceVerifier>,
        Arc::clone(&clock) as Arc<dyn super::clock::Clock>,
    ));

    let ctrl_first = Arc::clone(&controller);
    let outer_task = tauri::async_runtime::spawn(async move {
        ctrl_first
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiInference]),
            )
            .await
    });

    // 2. Wait until the blocking worker has entered the simulated Windows Hello prompt.
    let _prompt = entered_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("blocking worker entered simulated Windows Hello prompt");

    // 3. Abort/drop the outer async unlock task and await its cancelled JoinHandle so its
    //    future and local variables are guaranteed to be dropped.
    outer_task.abort();
    let abort_result = tauri::async_runtime::block_on(outer_task);
    assert!(abort_result.is_err(), "outer async task must be aborted");

    // 4. Confirm the blocking worker remains active and retains the prompt lease.
    assert!(blocking_verifier.is_in_prompt());
    assert!(controller.is_unlock_in_progress());

    // 5 & 6. Attempt another unlock; it MUST return AuthInProgress.
    let second = tauri::async_runtime::block_on(controller.unlock(
        WindowAnchor::test_valid(),
        req(&[NativeCapability::AiProviderManage]),
    ));
    assert_eq!(second, Err(AiAuthError::AuthInProgress));

    // 7. Confirm no second verifier prompt was opened.
    assert_eq!(blocking_verifier.prompt_call_count(), 1);

    // 8. Release the first worker with Verified.
    release_tx
        .send(VerificationOutcome::Verified)
        .expect("release detached worker");

    // 9. Confirm the prompt lease is eventually released.
    assert!(
        controller.wait_for_prompt_idle_for_test(Duration::from_secs(2)),
        "prompt lease must be released when detached worker finishes"
    );
    assert!(!controller.is_unlock_in_progress());
    assert!(!blocking_verifier.is_in_prompt());

    // 10. Verify that no authorization was granted by the detached operation.
    assert_eq!(controller.epoch(), 0);
    assert_eq!(
        controller.require_capability(NativeCapability::AiInference),
        Err(AiAuthError::Locked)
    );
    let status = tauri::async_runtime::block_on(controller.status());
    assert_eq!(status.state, AuthStateKind::Locked);
    assert!(status.granted_capabilities.is_empty());
    assert_eq!(status.step_up_expires_in_secs, None);

    // Confirm a subsequent fresh unlock now succeeds cleanly.
    let unlocked = tauri::async_runtime::block_on(controller.unlock(
        WindowAnchor::test_valid(),
        req(&[NativeCapability::AiInference]),
    ))
    .expect("fresh unlock after detached worker finishes");
    assert_eq!(unlocked.state, AuthStateKind::Unlocked);
    assert_eq!(
        unlocked.granted_capabilities,
        vec![NativeCapability::AiInference]
    );
    assert_eq!(controller.epoch(), 1);
}

#[test]
fn aborted_elevation_discards_detached_verified_while_preserving_existing_session() {
    let (verifier, entered_rx, release_tx) = ElevationRaceVerifier::new();
    let clock = Arc::new(VirtualClock::new());
    let controller = Arc::new(AuthSessionController::new(
        Arc::clone(&verifier) as Arc<dyn UserPresenceVerifier>,
        Arc::clone(&clock) as Arc<dyn super::clock::Clock>,
    ));

    tauri::async_runtime::block_on(controller.unlock(
        WindowAnchor::test_valid(),
        req(&[NativeCapability::AiInference]),
    ))
    .expect("initial unlock");
    assert_eq!(controller.epoch(), 1);

    let ctrl_elev = Arc::clone(&controller);
    let elev_task = tauri::async_runtime::spawn(async move {
        ctrl_elev
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiProviderManage]),
            )
            .await
    });

    let _prompt = entered_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("elevation prompt entered");

    elev_task.abort();
    assert!(tauri::async_runtime::block_on(elev_task).is_err());
    assert!(controller.is_unlock_in_progress());

    // Concurrent unlock during detached elevation returns AuthInProgress.
    assert_eq!(
        tauri::async_runtime::block_on(controller.unlock(
            WindowAnchor::test_valid(),
            req(&[NativeCapability::AiProviderManage]),
        )),
        Err(AiAuthError::AuthInProgress)
    );
    assert_eq!(verifier.prompt_call_count(), 2);

    // Release detached elevation worker with Verified -> MUST NOT grant AiProviderManage.
    release_tx
        .send(VerificationOutcome::Verified)
        .expect("release detached elevation");
    assert!(controller.wait_for_prompt_idle_for_test(Duration::from_secs(2)));
    assert!(!controller.is_unlock_in_progress());

    assert_eq!(controller.epoch(), 1);
    assert_eq!(
        controller.require_capability(NativeCapability::AiInference),
        Ok(1)
    );
    assert_eq!(
        controller.require_provider_manage_step_up(),
        Err(AiAuthError::CapabilityDenied)
    );
    let status = tauri::async_runtime::block_on(controller.status());
    assert_eq!(status.state, AuthStateKind::Unlocked);
    assert_eq!(
        status.granted_capabilities,
        vec![NativeCapability::AiInference]
    );
    assert_eq!(status.step_up_expires_in_secs, None);
}

#[test]
fn dropping_outer_unlock_futures_cannot_bypass_attempt_accounting_or_cancel_backoff() {
    // Part 1: 5 launched prompts whose outer async futures are all aborted/dropped
    // still consume the 5-prompts-per-5-minutes window and block a 6th attempt.
    let (verifier, entered_rx, release_tx) = ControlledBlockingVerifier::new();
    let clock = Arc::new(VirtualClock::new());
    let controller = Arc::new(AuthSessionController::new(
        Arc::clone(&verifier) as Arc<dyn UserPresenceVerifier>,
        Arc::clone(&clock) as Arc<dyn super::clock::Clock>,
    ));

    for attempt in 1..=5 {
        let ctrl_clone = Arc::clone(&controller);
        let task = tauri::async_runtime::spawn(async move {
            ctrl_clone
                .unlock(
                    WindowAnchor::test_valid(),
                    req(&[NativeCapability::AiInference]),
                )
                .await
        });
        let _ = entered_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("worker entered prompt");
        task.abort();
        assert!(tauri::async_runtime::block_on(task).is_err());
        assert!(verifier.is_in_prompt());
        assert!(controller.is_unlock_in_progress());

        release_tx
            .send(ControlledSignal::Return(VerificationOutcome::Verified))
            .expect("release detached worker");
        assert!(controller.wait_for_prompt_idle_for_test(Duration::from_secs(2)));
        assert_eq!(verifier.prompt_call_count(), attempt);
        assert_eq!(controller.epoch(), 0);
    }

    // 6th prompt inside the 5-minute window MUST be blocked by AuthCooldownActive.
    let sixth = tauri::async_runtime::block_on(controller.unlock(
        WindowAnchor::test_valid(),
        req(&[NativeCapability::AiInference]),
    ));
    assert!(matches!(
        sixth,
        Err(AiAuthError::AuthCooldownActive { retry_after_secs }) if retry_after_secs > 0
    ));
    assert_eq!(verifier.prompt_call_count(), 5);

    // Part 2: A detached prompt returning Canceled still applies progressive cancel backoff.
    clock.advance(UNLOCK_ATTEMPT_WINDOW + Duration::from_secs(1));
    let ctrl_cancel = Arc::clone(&controller);
    let cancel_task = tauri::async_runtime::spawn(async move {
        ctrl_cancel
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiInference]),
            )
            .await
    });
    let _ = entered_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("worker entered cancel prompt");
    cancel_task.abort();
    assert!(tauri::async_runtime::block_on(cancel_task).is_err());

    release_tx
        .send(ControlledSignal::Return(VerificationOutcome::Canceled))
        .expect("release detached cancel worker");
    assert!(controller.wait_for_prompt_idle_for_test(Duration::from_secs(2)));

    let blocked = tauri::async_runtime::block_on(controller.unlock(
        WindowAnchor::test_valid(),
        req(&[NativeCapability::AiInference]),
    ));
    assert_eq!(
        blocked,
        Err(AiAuthError::AuthCooldownActive {
            retry_after_secs: 2
        })
    );
}

#[test]
fn panics_in_availability_and_detached_prompt_release_lease_and_fail_closed() {
    let (verifier, entered_rx, release_tx) = ControlledBlockingVerifier::new();
    let clock = Arc::new(VirtualClock::new());
    let controller = Arc::new(AuthSessionController::new(
        Arc::clone(&verifier) as Arc<dyn UserPresenceVerifier>,
        Arc::clone(&clock) as Arc<dyn super::clock::Clock>,
    ));

    // 1. Panic inside check_availability() releases the lease and applies fail-closed cooldown.
    verifier.arm_availability_panic();
    let avail_panic_res = tauri::async_runtime::block_on(controller.unlock(
        WindowAnchor::test_valid(),
        req(&[NativeCapability::AiInference]),
    ));
    assert_eq!(avail_panic_res, Err(AiAuthError::AuthUnavailable));
    assert!(!controller.is_unlock_in_progress());
    assert_eq!(
        tauri::async_runtime::block_on(controller.status()).cooldown_retry_after_secs,
        Some(UNAVAILABLE_COOLDOWN.as_secs())
    );

    clock.advance(UNAVAILABLE_COOLDOWN);

    // 2. Panic inside a detached request_verification() releases the lease, applies cooldown,
    //    records the launched attempt, and leaves session Locked.
    let ctrl_panic = Arc::clone(&controller);
    let detached_task = tauri::async_runtime::spawn(async move {
        ctrl_panic
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiInference]),
            )
            .await
    });
    let _ = entered_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("worker entered prompt before panic");
    detached_task.abort();
    assert!(tauri::async_runtime::block_on(detached_task).is_err());
    assert!(controller.is_unlock_in_progress());

    release_tx
        .send(ControlledSignal::Panic)
        .expect("trigger panic in detached worker");
    assert!(controller.wait_for_prompt_idle_for_test(Duration::from_secs(2)));
    assert!(!controller.is_unlock_in_progress());
    assert!(!verifier.is_in_prompt());
    assert_eq!(controller.epoch(), 0);
    assert_eq!(
        tauri::async_runtime::block_on(controller.status()).cooldown_retry_after_secs,
        Some(UNAVAILABLE_COOLDOWN.as_secs())
    );

    // After cooldown expires, controller recovers and unlocks cleanly.
    clock.advance(UNAVAILABLE_COOLDOWN);
    let ctrl_ok = Arc::clone(&controller);
    let ok_task = tauri::async_runtime::spawn(async move {
        ctrl_ok
            .unlock(
                WindowAnchor::test_valid(),
                req(&[NativeCapability::AiInference]),
            )
            .await
    });
    let _ = entered_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("worker entered recovery prompt");
    release_tx
        .send(ControlledSignal::Return(VerificationOutcome::Verified))
        .expect("verify recovery prompt");
    let recovered = tauri::async_runtime::block_on(ok_task)
        .expect("task joined")
        .expect("unlock succeeded after recovery");
    assert_eq!(recovered.state, AuthStateKind::Unlocked);
    assert_eq!(controller.epoch(), 1);
}
