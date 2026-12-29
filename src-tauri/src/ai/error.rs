use thiserror::Error;

use crate::ai::registry::ModelRegistryError;

#[derive(Debug, Error)]
pub(crate) enum AiGatewayError {
    #[error("The AI request is invalid.")]
    InvalidRequest,
    #[error("The requested AI model is not supported or is unavailable for this provider.")]
    UnsupportedModel(ModelRegistryError),
    #[error("No API key is configured for this provider.")]
    MissingCredential,
    #[error("The operating-system credential store is unavailable.")]
    CredentialStoreUnavailable,
    #[error("This platform does not have an approved credential-store adapter yet.")]
    UnsupportedCredentialPlatform,
    #[error("The provider request timed out.")]
    Timeout,
    #[error("The provider could not be reached.")]
    Network,
    #[error("The provider rejected the configured API key.")]
    Unauthorized,
    #[error("The provider rate limit was reached.")]
    RateLimited,
    #[error("The provider returned an unsuccessful response (HTTP {0}).")]
    ProviderRejected(u16),
    #[error("The provider response was invalid or could not be parsed.")]
    InvalidProviderResponse,
    #[error("The provider response exceeded the configured size limit.")]
    ResponseTooLarge,
}
