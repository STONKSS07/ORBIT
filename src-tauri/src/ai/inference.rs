use std::sync::Arc;

use serde::Serialize;
use thiserror::Error;

use crate::ai::credentials::{ApiKeyLoader, KeyringApiKeyLoader};
use crate::ai::{AiChatRequest, AiChatResponse, AiGateway, AiGatewayError};
use crate::auth::{AiAuthError, AuthSessionController, NativeCapability};

/// Sanitized IPC error returned by `ai_chat_complete`.
/// Deliberately holds zero `String` payloads so stored API keys, raw provider error bodies,
/// internal diagnostics, and caller-supplied inputs can never leak across IPC.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Error)]
#[serde(tag = "code", rename_all = "snake_case")]
pub(crate) enum AiInferenceError {
    #[error("Advanced session is locked.")]
    Locked,
    #[error("Inference capability is not authorized.")]
    CapabilityDenied,
    #[error("The AI request is invalid.")]
    InvalidRequest,
    #[error("The requested AI model is not supported or is unavailable for this provider.")]
    UnsupportedModel,
    #[error("No API key is configured for this provider.")]
    MissingCredential,
    #[error("The operating-system credential store is unavailable.")]
    CredentialStoreUnavailable,
    #[error("Native AI inference is not supported on this platform.")]
    UnsupportedPlatform,
    #[error("Advanced session was revoked.")]
    SessionRevoked,
    #[error("Advanced session expired.")]
    SessionExpired,
    #[error("Session inference budget has been exhausted.")]
    SessionBudgetExhausted,
    #[error("Local session rate limit reached; retry in {retry_after_secs}s.")]
    RateLimitedLocal { retry_after_secs: u64 },
    #[error("The provider request timed out.")]
    Timeout,
    #[error("The provider could not be reached.")]
    Network,
    #[error("The provider rejected the configured API key.")]
    Unauthorized,
    #[error("The provider rate limit was reached.")]
    ProviderRateLimited,
    #[error("The provider returned an unsuccessful response (HTTP {status}).")]
    ProviderRejected { status: u16 },
    #[error("The provider response was invalid or could not be parsed.")]
    InvalidProviderResponse,
    #[error("The provider response exceeded the configured size limit.")]
    ResponseTooLarge,
}

impl From<AiAuthError> for AiInferenceError {
    fn from(error: AiAuthError) -> Self {
        match error {
            AiAuthError::Locked => Self::Locked,
            AiAuthError::CapabilityDenied => Self::CapabilityDenied,
            AiAuthError::InvalidRequest => Self::InvalidRequest,
            AiAuthError::SessionRevoked => Self::SessionRevoked,
            AiAuthError::SessionExpired => Self::SessionExpired,
            AiAuthError::SessionBudgetExhausted => Self::SessionBudgetExhausted,
            AiAuthError::RateLimitedLocal { retry_after_secs } => {
                Self::RateLimitedLocal { retry_after_secs }
            }
            AiAuthError::CredentialStoreUnavailable => Self::CredentialStoreUnavailable,
            AiAuthError::UnsupportedPlatform => Self::UnsupportedPlatform,
            AiAuthError::StepUpRequired
            | AiAuthError::AuthCancelled
            | AiAuthError::AuthUnavailable
            | AiAuthError::AuthRetriesExhausted
            | AiAuthError::AuthInProgress
            | AiAuthError::AuthCooldownActive { .. }
            | AiAuthError::DialogCancelled
            | AiAuthError::DialogUnavailable
            | AiAuthError::DialogInProgress => Self::CapabilityDenied,
        }
    }
}

impl From<AiGatewayError> for AiInferenceError {
    fn from(error: AiGatewayError) -> Self {
        match error {
            AiGatewayError::InvalidRequest => Self::InvalidRequest,
            AiGatewayError::UnsupportedModel(_) => Self::UnsupportedModel,
            AiGatewayError::MissingCredential => Self::MissingCredential,
            AiGatewayError::CredentialStoreUnavailable => Self::CredentialStoreUnavailable,
            AiGatewayError::UnsupportedCredentialPlatform => Self::UnsupportedPlatform,
            AiGatewayError::Timeout => Self::Timeout,
            AiGatewayError::Network => Self::Network,
            AiGatewayError::Unauthorized => Self::Unauthorized,
            AiGatewayError::RateLimited => Self::ProviderRateLimited,
            AiGatewayError::ProviderRejected(status) => Self::ProviderRejected { status },
            AiGatewayError::InvalidProviderResponse => Self::InvalidProviderResponse,
            AiGatewayError::ResponseTooLarge => Self::ResponseTooLarge,
        }
    }
}

/// Native Rust service coordinating `AuthSessionController`, `ApiKeyLoader`, and `AiGateway`
/// for `ai_chat_complete`.
///
/// Enforces fail-closed authorization, model-registry validation before budget reservation,
/// non-refundable session/rate-limit budgets, local cancellation on lock/expiry/window-close/
/// epoch-change, and post-flight stale-response rejection without ever holding auth mutexes
/// across credential or network I/O.
pub(crate) struct AiInferenceService {
    auth: Arc<AuthSessionController>,
    gateway: Arc<AiGateway>,
    key_loader: Arc<dyn ApiKeyLoader>,
}

impl AiInferenceService {
    /// Creates the production service backed by `AuthSessionController`, `AiGateway`, and
    /// `KeyringApiKeyLoader`. Performs zero network or credential-store I/O on construction.
    pub(crate) fn new_system(auth: Arc<AuthSessionController>, gateway: Arc<AiGateway>) -> Self {
        Self::new(auth, gateway, Arc::new(KeyringApiKeyLoader))
    }

    pub(crate) fn new(
        auth: Arc<AuthSessionController>,
        gateway: Arc<AiGateway>,
        key_loader: Arc<dyn ApiKeyLoader>,
    ) -> Self {
        Self {
            auth,
            gateway,
            key_loader,
        }
    }

    pub(crate) async fn complete(
        &self,
        request: AiChatRequest,
    ) -> Result<AiChatResponse, AiInferenceError> {
        // 1. Pre-check authorization without mutating `last_used_at` or consuming budget.
        self.auth
            .require_capability(NativeCapability::AiInference)?;

        // 2. Validate request bounds & authoritative model registry BEFORE reserving budget
        //    or touching the OS credential store (ADR §4.8).
        self.gateway.validate(&request)?;

        // 3. Atomically reserve concurrency slot, sliding rate-limit timestamps, and
        //    non-refundable session request/output-token budget. Mutex is released immediately.
        let lease = self
            .auth
            .acquire_inference_lease(u64::from(request.max_output_tokens))?;
        let cancel_token = lease.cancel_token().clone();

        // 4. Load the provider API key off the async executor without holding any auth lock,
        //    aborting immediately if the session is revoked while reading the vault.
        let loader = Arc::clone(&self.key_loader);
        let provider = request.provider;
        let load_future = async move {
            tauri::async_runtime::spawn_blocking(move || loader.load_key(provider))
                .await
                .map_err(|_| AiGatewayError::CredentialStoreUnavailable)?
        };
        let Some(api_key_result) = cancel_token.run_until_cancelled(load_future).await else {
            return Err(lease.abort_cancelled().into());
        };
        let api_key = api_key_result?;

        // Re-verify session validity before transmitting any bytes on the network.
        if let Err(err) = lease.verify_active() {
            drop(api_key);
            return Err(err.into());
        }

        // 5. Execute provider HTTP request wrapped in local session cancellation so lock(),
        //    downgrade, window close, or TTL expiry immediately drop the `reqwest` future.
        let gateway_outcome = cancel_token
            .run_until_cancelled(self.gateway.complete_with_key(&api_key, &request))
            .await;
        drop(api_key);

        // 6. Post-flight atomic delivery gate: never deliver a response to a revoked,
        //    expired, or epoch-diverged session, and always release the concurrency slot.
        match gateway_outcome {
            None => Err(lease.abort_cancelled().into()),
            Some(gateway_result) => {
                lease.commit_delivery()?;
                gateway_result.map_err(AiInferenceError::from)
            }
        }
    }
}
