use zeroize::Zeroizing;

use crate::ai::{AiGatewayError, AiProvider, ProviderCredentialStatus};

const SERVICE: &str = "com.orbit.app.ai";
pub(crate) const MIN_KEY_LENGTH: usize = 16;
pub(crate) const MAX_KEY_LENGTH: usize = 4096;

/// Validates provider API key length and character rules without including secret bytes in errors.
/// Rejects keys shorter than 16 bytes, longer than 4096 bytes, or containing any whitespace
/// or control character.
pub(crate) fn validate_api_key_format(raw_key: &str) -> Result<(), AiGatewayError> {
    if !(MIN_KEY_LENGTH..=MAX_KEY_LENGTH).contains(&raw_key.len())
        || raw_key
            .chars()
            .any(|ch| ch.is_control() || ch.is_whitespace())
    {
        return Err(AiGatewayError::InvalidRequest);
    }
    Ok(())
}

/// Store a provider key in the desktop operating-system credential vault.
/// Callers must invoke this only after native Rust authorization and native Win32 key entry.
#[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
pub(crate) fn store_api_key(provider: AiProvider, raw_key: &str) -> Result<(), AiGatewayError> {
    use keyring::Entry;

    validate_api_key_format(raw_key)?;

    let entry = Entry::new(SERVICE, provider.keyring_id())
        .map_err(|_| AiGatewayError::CredentialStoreUnavailable)?;
    entry
        .set_password(raw_key)
        .map_err(|_| AiGatewayError::CredentialStoreUnavailable)
}

#[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
pub(crate) fn store_api_key(_provider: AiProvider, _raw_key: &str) -> Result<(), AiGatewayError> {
    Err(AiGatewayError::UnsupportedCredentialPlatform)
}

#[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
pub(crate) fn map_load_error(error: keyring::Error) -> AiGatewayError {
    match error {
        keyring::Error::NoEntry => AiGatewayError::MissingCredential,
        _ => AiGatewayError::CredentialStoreUnavailable,
    }
}

#[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
pub(crate) fn map_delete_result(result: Result<(), keyring::Error>) -> Result<(), AiGatewayError> {
    match result {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err(AiGatewayError::CredentialStoreUnavailable),
    }
}

/// Load a key into a zeroizing wrapper. Never return this value to the WebView.
#[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
pub(crate) fn load_api_key(provider: AiProvider) -> Result<Zeroizing<String>, AiGatewayError> {
    use keyring::Entry;

    let entry = Entry::new(SERVICE, provider.keyring_id())
        .map_err(|_| AiGatewayError::CredentialStoreUnavailable)?;
    let key = Zeroizing::new(entry.get_password().map_err(map_load_error)?);

    if validate_api_key_format(key.as_str()).is_err() {
        return Err(AiGatewayError::CredentialStoreUnavailable);
    }

    Ok(key)
}

#[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
pub(crate) fn load_api_key(_provider: AiProvider) -> Result<Zeroizing<String>, AiGatewayError> {
    Err(AiGatewayError::UnsupportedCredentialPlatform)
}

/// Returns non-sensitive credential presence status, distinguishing `NoEntry` (`Missing`)
/// from credential-store failures (`StoreUnavailable`) and unsupported platforms.
pub(crate) fn provider_credential_status(provider: AiProvider) -> ProviderCredentialStatus {
    match load_api_key(provider) {
        Ok(key) => {
            drop(key);
            ProviderCredentialStatus::Configured
        }
        Err(AiGatewayError::MissingCredential) => ProviderCredentialStatus::Missing,
        Err(AiGatewayError::UnsupportedCredentialPlatform) => {
            ProviderCredentialStatus::UnsupportedPlatform
        }
        Err(_) => ProviderCredentialStatus::StoreUnavailable,
    }
}

#[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
pub(crate) fn remove_api_key(provider: AiProvider) -> Result<(), AiGatewayError> {
    use keyring::Entry;

    let entry = Entry::new(SERVICE, provider.keyring_id())
        .map_err(|_| AiGatewayError::CredentialStoreUnavailable)?;
    map_delete_result(entry.delete_credential())
}

#[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
pub(crate) fn remove_api_key(_provider: AiProvider) -> Result<(), AiGatewayError> {
    Err(AiGatewayError::UnsupportedCredentialPlatform)
}

/// Injectable credential-reading seam restricted strictly to the native AI inference layer.
/// Never exposed to the WebView or to `ProviderKeyService`.
pub(crate) trait ApiKeyLoader: Send + Sync + 'static {
    fn load_key(&self, provider: AiProvider) -> Result<Zeroizing<String>, AiGatewayError>;
}

/// Production API key loader backed by the operating-system credential vault (`keyring`).
#[derive(Debug, Default)]
pub(crate) struct KeyringApiKeyLoader;

impl ApiKeyLoader for KeyringApiKeyLoader {
    fn load_key(&self, provider: AiProvider) -> Result<Zeroizing<String>, AiGatewayError> {
        load_api_key(provider)
    }
}
