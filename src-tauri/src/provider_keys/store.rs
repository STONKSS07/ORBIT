use crate::ai::credentials::{provider_credential_status, remove_api_key, store_api_key};
use crate::ai::{AiGatewayError, AiProvider, ProviderCredentialStatus};
use crate::auth::AiAuthError;

/// Injectable abstraction over the operating-system credential vault.
pub(crate) trait CredentialStore: Send + Sync + 'static {
    fn status(&self, provider: AiProvider) -> ProviderCredentialStatus;
    fn store_key(&self, provider: AiProvider, secret: &str) -> Result<(), AiGatewayError>;
    fn remove_key(&self, provider: AiProvider) -> Result<(), AiGatewayError>;
}

/// Production credential store backed by Windows Credential Manager (`keyring 4.2.0`).
#[derive(Debug, Default)]
pub(crate) struct KeyringCredentialStore;

impl CredentialStore for KeyringCredentialStore {
    fn status(&self, provider: AiProvider) -> ProviderCredentialStatus {
        provider_credential_status(provider)
    }

    fn store_key(&self, provider: AiProvider, secret: &str) -> Result<(), AiGatewayError> {
        store_api_key(provider, secret)
    }

    fn remove_key(&self, provider: AiProvider) -> Result<(), AiGatewayError> {
        remove_api_key(provider)
    }
}

/// Converts internal credential-store errors into sanitized IPC-safe errors
/// without exposing raw backend diagnostics or secret bytes.
pub(crate) fn map_gateway_store_error(error: AiGatewayError) -> AiAuthError {
    match error {
        AiGatewayError::InvalidRequest => AiAuthError::InvalidRequest,
        AiGatewayError::UnsupportedCredentialPlatform => AiAuthError::UnsupportedPlatform,
        _ => AiAuthError::CredentialStoreUnavailable,
    }
}
