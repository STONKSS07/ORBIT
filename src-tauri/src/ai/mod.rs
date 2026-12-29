//! Native ORBIT AI gateway, authoritative model registry, and secured inference command.
pub(crate) mod commands;
mod contracts;
pub(crate) mod credentials;
mod error;
mod gateway;
mod inference;
mod providers;
pub(crate) mod registry;

pub(crate) use contracts::{
    AiChatRequest, AiChatResponse, AiMessageRole, AiProvider, AiUsage, ProviderCredentialStatus,
};
pub(crate) use error::AiGatewayError;
pub(crate) use gateway::AiGateway;
pub(crate) use inference::{AiInferenceError, AiInferenceService};
#[allow(unused_imports)]
pub(crate) use registry::{
    AiModelDescriptor, AiModelFamily, ModelLifecycleStatus, ModelModality, ModelRegistry,
    ModelRegistryError, OrbitOperationalCapabilities, ProviderModelCapabilities,
    ProviderReasoningCapability, ProviderTransport, ReasoningLevel, RecommendedTaskProfile,
};

#[cfg(test)]
mod tests;
