use std::time::Duration;

use reqwest::{redirect::Policy, Client};
use zeroize::Zeroizing;

use crate::ai::{
    contracts::{AiChatRequest, AiChatResponse, AiProvider, ProviderCredentialStatus},
    credentials,
    error::AiGatewayError,
    providers,
    registry::{builtin_registry, is_syntactically_safe_model_id, ModelRegistry},
};

const REQUEST_TIMEOUT: Duration = Duration::from_secs(45);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_MESSAGES: usize = 40;
const MAX_MESSAGE_BYTES: usize = 16 * 1024;
pub(crate) const MAX_TOTAL_INPUT_BYTES: usize = 64 * 1024;
const MAX_SYSTEM_INSTRUCTION_BYTES: usize = 8 * 1024;
pub(crate) const MAX_OUTPUT_TOKENS: u32 = 8192;

#[cfg(test)]
struct LoopbackEndpoints {
    gemini: String,
    nvidia: String,
}

pub(crate) struct AiGateway {
    client: Client,
    registry: ModelRegistry,
    #[cfg(test)]
    loopback_endpoints: Option<LoopbackEndpoints>,
}

impl AiGateway {
    pub(crate) fn new() -> Result<Self, AiGatewayError> {
        let registry = ModelRegistry::builtin().map_err(|_| AiGatewayError::InvalidRequest)?;
        let client = Client::builder()
            .https_only(true)
            .connect_timeout(CONNECT_TIMEOUT)
            .timeout(REQUEST_TIMEOUT)
            .redirect(Policy::none())
            .user_agent("ORBIT/1.0")
            .build()
            .map_err(|_| AiGatewayError::Network)?;

        Ok(Self {
            client,
            registry,
            #[cfg(test)]
            loopback_endpoints: None,
        })
    }

    /// Test-only loopback gateway preserving redirect-blocking, timeouts, bounds, and
    /// provider adapters while targeting `127.0.0.1` local HTTP test fixtures.
    #[cfg(test)]
    pub(crate) fn new_loopback_for_test(
        gemini_endpoint: String,
        nvidia_endpoint: String,
    ) -> Result<Self, AiGatewayError> {
        assert!(
            gemini_endpoint.starts_with("http://127.0.0.1:"),
            "test loopback endpoint must be 127.0.0.1"
        );
        assert!(
            nvidia_endpoint.starts_with("http://127.0.0.1:"),
            "test loopback endpoint must be 127.0.0.1"
        );
        let registry = ModelRegistry::builtin().map_err(|_| AiGatewayError::InvalidRequest)?;
        let client = Client::builder()
            .connect_timeout(CONNECT_TIMEOUT)
            .timeout(REQUEST_TIMEOUT)
            .redirect(Policy::none())
            .user_agent("ORBIT/1.0")
            .build()
            .map_err(|_| AiGatewayError::Network)?;

        Ok(Self {
            client,
            registry,
            loopback_endpoints: Some(LoopbackEndpoints {
                gemini: gemini_endpoint,
                nvidia: nvidia_endpoint,
            }),
        })
    }

    pub(crate) fn registry(&self) -> &ModelRegistry {
        &self.registry
    }

    pub(crate) fn validate(&self, request: &AiChatRequest) -> Result<(), AiGatewayError> {
        validate_request_with_registry(request, &self.registry)
    }

    /// Internal gateway operation loading the API key from the OS credential vault.
    pub(crate) async fn complete(
        &self,
        request: AiChatRequest,
    ) -> Result<AiChatResponse, AiGatewayError> {
        self.validate(&request)?;
        let api_key = credentials::load_api_key(request.provider)?;
        self.complete_with_key(&api_key, &request).await
    }

    /// Dispatches a validated request using a caller-loaded `Zeroizing<String>` API key.
    /// Re-validates against `self.registry` as defense-in-depth before any network I/O.
    pub(crate) async fn complete_with_key(
        &self,
        api_key: &Zeroizing<String>,
        request: &AiChatRequest,
    ) -> Result<AiChatResponse, AiGatewayError> {
        self.validate(request)?;

        #[cfg(test)]
        if let Some(endpoints) = &self.loopback_endpoints {
            return match request.provider {
                AiProvider::Google => {
                    providers::gemini::complete_at_endpoint(
                        &self.client,
                        &endpoints.gemini,
                        api_key,
                        request,
                    )
                    .await
                }
                AiProvider::Nvidia => {
                    providers::nvidia::complete_at_endpoint(
                        &self.client,
                        &endpoints.nvidia,
                        api_key,
                        request,
                    )
                    .await
                }
            };
        }

        match request.provider {
            AiProvider::Google => providers::gemini::complete(&self.client, api_key, request).await,
            AiProvider::Nvidia => providers::nvidia::complete(&self.client, api_key, request).await,
        }
    }

    pub(crate) fn store_provider_key(
        &self,
        provider: AiProvider,
        api_key: &str,
    ) -> Result<(), AiGatewayError> {
        credentials::store_api_key(provider, api_key)
    }

    pub(crate) fn remove_provider_key(&self, provider: AiProvider) -> Result<(), AiGatewayError> {
        credentials::remove_api_key(provider)
    }

    pub(crate) fn provider_credential_status(
        &self,
        provider: AiProvider,
    ) -> ProviderCredentialStatus {
        credentials::provider_credential_status(provider)
    }
}

pub(crate) fn validate_request(request: &AiChatRequest) -> Result<(), AiGatewayError> {
    validate_request_with_registry(request, builtin_registry())
}

pub(crate) fn validate_request_with_registry(
    request: &AiChatRequest,
    registry: &ModelRegistry,
) -> Result<(), AiGatewayError> {
    if !is_syntactically_safe_model_id(&request.model) {
        return Err(AiGatewayError::InvalidRequest);
    }

    registry
        .validate_selection(request.provider, &request.model)
        .map_err(AiGatewayError::UnsupportedModel)?;

    if request.messages.is_empty() || request.messages.len() > MAX_MESSAGES {
        return Err(AiGatewayError::InvalidRequest);
    }

    if !(1..=MAX_OUTPUT_TOKENS).contains(&request.max_output_tokens)
        || !request.temperature.is_finite()
        || !(0.0..=2.0).contains(&request.temperature)
    {
        return Err(AiGatewayError::InvalidRequest);
    }

    if request
        .system_instruction
        .as_ref()
        .is_some_and(|text| text.trim().is_empty() || text.len() > MAX_SYSTEM_INSTRUCTION_BYTES)
    {
        return Err(AiGatewayError::InvalidRequest);
    }

    let mut total_bytes = request
        .system_instruction
        .as_ref()
        .map_or(0, |text| text.len());
    let mut has_user_message = false;
    let mut conversation_started = false;

    for message in &request.messages {
        if message.content.trim().is_empty() || message.content.len() > MAX_MESSAGE_BYTES {
            return Err(AiGatewayError::InvalidRequest);
        }

        if message.role == crate::ai::AiMessageRole::System {
            if conversation_started {
                return Err(AiGatewayError::InvalidRequest);
            }
        } else {
            conversation_started = true;
            has_user_message |= message.role == crate::ai::AiMessageRole::User;
        }

        total_bytes = total_bytes.saturating_add(message.content.len());
        if total_bytes > MAX_TOTAL_INPUT_BYTES {
            return Err(AiGatewayError::InvalidRequest);
        }
    }

    if !has_user_message
        || request.messages.last().map(|message| message.role)
            != Some(crate::ai::AiMessageRole::User)
    {
        return Err(AiGatewayError::InvalidRequest);
    }

    Ok(())
}
