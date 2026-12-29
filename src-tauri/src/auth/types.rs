use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Native capabilities defined in ADR Revision 5.
/// Only `AiInference` and `AiProviderManage` are permitted in Phase 1B.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum NativeCapability {
    AiInference,
    AiProviderManage,
    PersistentMemory,
    VoiceAccess,
    ToolExecution,
    Automations,
}

/// Fixed Rust allowlist of capabilities permitted in Phase 1B.
pub(crate) const ALLOWED_PHASE_1B_CAPABILITIES: &[NativeCapability] = &[
    NativeCapability::AiInference,
    NativeCapability::AiProviderManage,
];

/// Validates caller-requested capabilities against the fixed Rust allowlist.
/// Rejects empty lists, duplicate entries, and future-reserved capabilities before
/// any OS prompt is opened.
pub(crate) fn validate_requested_capabilities(
    capabilities: &[NativeCapability],
) -> Result<BTreeSet<NativeCapability>, AiAuthError> {
    if capabilities.is_empty() {
        return Err(AiAuthError::InvalidRequest);
    }

    let mut validated = BTreeSet::new();
    for &cap in capabilities {
        if !ALLOWED_PHASE_1B_CAPABILITIES.contains(&cap) {
            return Err(AiAuthError::CapabilityDenied);
        }
        if !validated.insert(cap) {
            return Err(AiAuthError::InvalidRequest);
        }
    }

    Ok(validated)
}

/// Context for generating a fixed, Rust-owned Windows Hello prompt message.
#[derive(Debug, Clone, Copy)]
pub(crate) enum PromptContext<'a> {
    InitialUnlock(&'a BTreeSet<NativeCapability>),
    IncrementalElevation(&'a BTreeSet<NativeCapability>),
    StepUpRenewal,
}

/// Returns the fixed canonical OS prompt string for a validated capability subset.
/// Never incorporates caller-supplied text.
pub(crate) fn build_canonical_prompt(context: PromptContext<'_>) -> &'static str {
    match context {
        PromptContext::InitialUnlock(caps) => {
            let has_inference = caps.contains(&NativeCapability::AiInference);
            let has_manage = caps.contains(&NativeCapability::AiProviderManage);
            match (has_inference, has_manage) {
                (true, false) => {
                    "ORBIT: autorizar nesta sessão — Inferência IA externa (Gemini/NVIDIA)."
                }
                (false, true) => {
                    "ORBIT: autorizar nesta sessão — Gestão de chaves de API (sem leitura)."
                }
                (true, true) => {
                    "ORBIT: autorizar nesta sessão — Inferência IA externa e gestão de chaves de API."
                }
                (false, false) => unreachable!("validated capability set is non-empty"),
            }
        }
        PromptContext::IncrementalElevation(missing_caps) => {
            let has_inference = missing_caps.contains(&NativeCapability::AiInference);
            let has_manage = missing_caps.contains(&NativeCapability::AiProviderManage);
            match (has_inference, has_manage) {
                (false, true) => {
                    "ORBIT: adicionar autorização nesta sessão — Gestão de chaves de API (sem leitura)."
                }
                (true, false) => {
                    "ORBIT: adicionar autorização nesta sessão — Inferência IA externa (Gemini/NVIDIA)."
                }
                (true, true) => {
                    "ORBIT: adicionar autorização nesta sessão — Inferência IA externa e gestão de chaves de API."
                }
                (false, false) => unreachable!("missing capability set is non-empty"),
            }
        }
        PromptContext::StepUpRenewal => {
            "ORBIT: renovar confirmação (5 min) — Gestão de chaves de API (sem leitura)."
        }
    }
}

/// Thread-safe handle anchor referencing the native Tauri main window.
/// Stores a validated non-zero raw HWND on Windows so it can cross `spawn_blocking`
/// safely without moving `!Send` raw pointers directly.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct WindowAnchor {
    raw_hwnd: Option<isize>,
}

impl WindowAnchor {
    #[cfg(target_os = "windows")]
    pub(crate) fn from_raw_hwnd(raw: isize) -> Option<Self> {
        (raw != 0).then_some(Self {
            raw_hwnd: Some(raw),
        })
    }

    #[cfg(not(target_os = "windows"))]
    pub(crate) const fn unsupported() -> Self {
        Self { raw_hwnd: None }
    }

    #[cfg(target_os = "windows")]
    pub(crate) const fn raw_hwnd(self) -> Option<isize> {
        self.raw_hwnd
    }

    #[cfg(test)]
    pub(crate) const fn test_valid() -> Self {
        Self {
            raw_hwnd: Some(0x1234),
        }
    }

    #[cfg(test)]
    pub(crate) const fn test_missing() -> Self {
        Self { raw_hwnd: None }
    }
}

/// Strict typed IPC request payload for `ai_auth_unlock`.
/// Rejects unknown fields such as `profile`, `isAdvanced`, `token`, or `prompt`.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct UnlockRequestDto {
    pub capabilities: Vec<NativeCapability>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum AuthStateKind {
    Locked,
    Unlocked,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum OsAuthAvailability {
    WindowsHelloAvailable,
    Unavailable,
    Busy,
    UnsupportedPlatform,
}

/// Non-sensitive session authorization snapshot returned by auth IPC commands.
/// Never contains session tokens, secrets, API keys, or raw OS diagnostics.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(crate) struct AuthStatusDto {
    pub state: AuthStateKind,
    pub granted_capabilities: Vec<NativeCapability>,
    pub idle_expires_in_secs: Option<u64>,
    pub absolute_expires_in_secs: Option<u64>,
    pub step_up_expires_in_secs: Option<u64>,
    pub cooldown_retry_after_secs: Option<u64>,
    pub remaining_session_requests: Option<u32>,
    pub remaining_session_output_tokens: Option<u64>,
    pub os_verification_available: OsAuthAvailability,
}

/// Sanitized native authorization errors returned to callers and IPC.
/// Never carries raw OS HRESULTs, system messages, or secrets.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Error)]
#[serde(tag = "code", rename_all = "snake_case")]
pub(crate) enum AiAuthError {
    #[error("Advanced session is locked.")]
    Locked,
    #[error("Requested capability is not authorized.")]
    CapabilityDenied,
    #[error("Recent user-presence verification is required for this operation.")]
    StepUpRequired,
    #[error("Invalid authorization request.")]
    InvalidRequest,
    #[error("Advanced session was revoked.")]
    SessionRevoked,
    #[error("Advanced session expired.")]
    SessionExpired,
    #[allow(dead_code)]
    #[error("Session inference budget has been exhausted.")]
    SessionBudgetExhausted,
    #[error("User-presence verification was cancelled.")]
    AuthCancelled,
    #[error("OS user-presence verification is unavailable.")]
    AuthUnavailable,
    #[error("OS user-presence verification retries were exhausted.")]
    AuthRetriesExhausted,
    #[error("An OS user-presence verification prompt is already in progress.")]
    AuthInProgress,
    #[error("OS user-presence verification is cooling down; retry in {retry_after_secs}s.")]
    AuthCooldownActive { retry_after_secs: u64 },
    #[allow(dead_code)]
    #[error("Local session rate limit reached; retry in {retry_after_secs}s.")]
    RateLimitedLocal { retry_after_secs: u64 },
    #[error("Native user-presence authorization is not supported on this platform.")]
    UnsupportedPlatform,
    #[error("The operating-system credential store is unavailable.")]
    CredentialStoreUnavailable,
    #[error("Native credential dialog was cancelled.")]
    DialogCancelled,
    #[error("Native credential dialog could not be opened.")]
    DialogUnavailable,
    #[error("A native credential dialog is already open.")]
    DialogInProgress,
}
