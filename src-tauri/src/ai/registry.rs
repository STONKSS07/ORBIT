use std::collections::HashSet;
use std::sync::OnceLock;

use serde::Serialize;
use thiserror::Error;

use crate::ai::contracts::AiProvider;
use crate::ai::gateway::{MAX_OUTPUT_TOKENS, MAX_TOTAL_INPUT_BYTES};

/// Official verification date for the curated initial ORBIT AI model catalog.
pub(crate) const CATALOG_VERIFIED_ON: &str = "2026-12-23";

const GOOGLE_MODELS_DOC_URL: &str = "https://ai.google.dev/gemini-api/docs/models";
const NVIDIA_BOLT_DOC_URL: &str = "https://build.nvidia.com/nvidia/nemotron-3.5-bolt-e4b";
const NVIDIA_LIGHTNING_DOC_URL: &str =
    "https://build.nvidia.com/nvidia/nemotron-3.5-lightning-30b-a3b";
const NVIDIA_SUPER_VL_DOC_URL: &str =
    "https://build.nvidia.com/nvidia/nemotron-3.5-super-vl-120b-a12b";
const NVIDIA_SUPER_DEPRECATED_DOC_URL: &str =
    "https://build.nvidia.com/nvidia/nemotron-3-super-120b-a12b";
const NVIDIA_ULTRA_DOC_URL: &str = "https://build.nvidia.com/nvidia/nemotron-3-ultra-550b-a55b";

const GEMINI_MULTIMODAL_INPUTS: &[ModelModality] = &[
    ModelModality::Text,
    ModelModality::Image,
    ModelModality::Audio,
    ModelModality::Video,
    ModelModality::Document,
];
const NVIDIA_VL_INPUTS: &[ModelModality] = &[
    ModelModality::Text,
    ModelModality::Image,
    ModelModality::Video,
];
const TEXT_ONLY_MODALITIES: &[ModelModality] = &[ModelModality::Text];

const THINKING_MINIMAL_TO_HIGH: &[ReasoningLevel] = &[
    ReasoningLevel::Minimal,
    ReasoningLevel::Low,
    ReasoningLevel::Medium,
    ReasoningLevel::High,
];
const THINKING_LOW_TO_HIGH: &[ReasoningLevel] = &[
    ReasoningLevel::Low,
    ReasoningLevel::Medium,
    ReasoningLevel::High,
];
const THINKING_LOW_TO_XHIGH: &[ReasoningLevel] = &[
    ReasoningLevel::Low,
    ReasoningLevel::Medium,
    ReasoningLevel::High,
    ReasoningLevel::XHigh,
];
const THINKING_MINIMAL_TO_XHIGH: &[ReasoningLevel] = &[
    ReasoningLevel::Minimal,
    ReasoningLevel::Low,
    ReasoningLevel::Medium,
    ReasoningLevel::High,
    ReasoningLevel::XHigh,
];

/// Current Phase 1 ORBIT operational capability envelope.
///
/// The current ORBIT request contract is strictly text-only and does not yet expose
/// provider reasoning-level or thinking-toggle controls. This constant preserves the
/// separation between provider-documented capabilities and what ORBIT currently supports.
pub(crate) const ORBIT_PHASE1_TEXT_CAPABILITIES: OrbitOperationalCapabilities =
    OrbitOperationalCapabilities {
        operational_input_modalities: TEXT_ONLY_MODALITIES,
        operational_output_modalities: TEXT_ONLY_MODALITIES,
        multimodal_input_operational: false,
        reasoning_level_control_operational: false,
        gateway_max_input_bytes: MAX_TOTAL_INPUT_BYTES,
        gateway_max_output_tokens: MAX_OUTPUT_TOKENS,
    };

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum AiModelFamily {
    Gemini4,
    GeminiCompanion,
    Gemini3_8,
    Gemini3_5,
    NvidiaNemotron3_5,
    NvidiaNemotron3,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ModelLifecycleStatus {
    Active,
    Preview,
    Deprecated,
    Disabled,
}

impl ModelLifecycleStatus {
    pub(crate) const fn is_selectable_lifecycle(self) -> bool {
        matches!(self, Self::Active | Self::Preview)
    }
}

/// Fixed native transport adapter required for a provider model.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ProviderTransport {
    GeminiInteractionsV1Beta,
    NvidiaNimChatCompletionsV1,
}

pub(crate) const fn expected_transport_for_provider(provider: AiProvider) -> ProviderTransport {
    match provider {
        AiProvider::Google => ProviderTransport::GeminiInteractionsV1Beta,
        AiProvider::Nvidia => ProviderTransport::NvidiaNimChatCompletionsV1,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ModelModality {
    Text,
    Image,
    Audio,
    Video,
    Document,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ReasoningLevel {
    Minimal,
    Low,
    Medium,
    High,
    XHigh,
}

/// Provider-documented reasoning control style (metadata only; not yet wired into adapters).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ProviderReasoningCapability {
    None,
    ToggleOrTokenBudget,
    DiscreteThinkingLevels,
}

/// Advisory task profiles for future orchestration.
/// Metadata only — does not perform automatic routing or silent failover.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum RecommendedTaskProfile {
    EfficientLightweight,
    GeneralEveryday,
    CodingAndTechnicalAnalysis,
    ComplexReasoning,
    HighestComplexityAnalysis,
}

/// Officially documented provider-side model capabilities and limits.
/// Optional fields remain `None` whenever a fixed value cannot be verified from official docs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub(crate) struct ProviderModelCapabilities {
    pub input_modalities: &'static [ModelModality],
    pub output_modalities: &'static [ModelModality],
    pub context_window_tokens: Option<u64>,
    pub max_output_tokens: Option<u64>,
    pub reasoning_capability: ProviderReasoningCapability,
    pub supported_reasoning_levels: &'static [ReasoningLevel],
}

/// Capabilities actually operational through ORBIT's current native gateway contract.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub(crate) struct OrbitOperationalCapabilities {
    pub operational_input_modalities: &'static [ModelModality],
    pub operational_output_modalities: &'static [ModelModality],
    pub multimodal_input_operational: bool,
    pub reasoning_level_control_operational: bool,
    pub gateway_max_input_bytes: usize,
    pub gateway_max_output_tokens: u32,
}

/// Typed, authoritative registry entry for a provider model.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub(crate) struct AiModelDescriptor {
    pub provider: AiProvider,
    pub id: &'static str,
    pub display_name: &'static str,
    pub family: AiModelFamily,
    pub lifecycle: ModelLifecycleStatus,
    pub transport: ProviderTransport,
    pub adapter_compatibility_verified: bool,
    pub provider_capabilities: ProviderModelCapabilities,
    pub orbit_capabilities: OrbitOperationalCapabilities,
    pub recommended_task_profiles: &'static [RecommendedTaskProfile],
    pub official_doc_url: &'static str,
    pub verified_on: &'static str,
}

impl AiModelDescriptor {
    /// A model is selectable only when its lifecycle is active/preview, its provider transport
    /// matches the fixed adapter for `self.provider`, and adapter compatibility has been verified.
    pub(crate) const fn is_selectable(&self) -> bool {
        self.lifecycle.is_selectable_lifecycle()
            && self.adapter_compatibility_verified
            && matches!(
                (self.provider, self.transport),
                (
                    AiProvider::Google,
                    ProviderTransport::GeminiInteractionsV1Beta
                ) | (
                    AiProvider::Nvidia,
                    ProviderTransport::NvidiaNimChatCompletionsV1
                )
            )
    }
}

/// Sanitized registry validation and integrity errors.
/// Deliberately carries no caller-supplied strings so untrusted inputs or secrets can never leak.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub(crate) enum ModelRegistryError {
    #[error("The requested model is not registered.")]
    UnknownModel,
    #[error("The requested model does not belong to the selected provider.")]
    ProviderMismatch,
    #[error("The requested model is deprecated and cannot be selected.")]
    ModelDeprecated,
    #[error("The requested model is disabled and cannot be selected.")]
    ModelDisabled,
    #[error("The requested model is not compatible with the provider adapter transport.")]
    IncompatibleTransport,
    #[error("The model registry contains duplicate model identifiers.")]
    DuplicateModelId,
    #[error("The model registry contains inconsistent or invalid metadata.")]
    InvalidMetadata,
}

/// Syntactic safety check preventing URL overrides, path traversal, or control characters
/// in model identifiers before registry lookup.
pub(crate) fn is_syntactically_safe_model_id(model_id: &str) -> bool {
    !model_id.is_empty()
        && model_id.len() <= 128
        && !model_id.starts_with('/')
        && !model_id.ends_with('/')
        && !model_id.starts_with('.')
        && !model_id.ends_with('.')
        && !model_id.contains("..")
        && !model_id.contains("//")
        && model_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"._/-".contains(&byte))
}

fn is_valid_iso_date(date: &str) -> bool {
    let bytes = date.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return false;
    }
    let digit_indices = [0, 1, 2, 3, 5, 6, 8, 9];
    if !digit_indices.iter().all(|&i| bytes[i].is_ascii_digit()) {
        return false;
    }
    let month: u32 = date[5..7].parse().unwrap_or(0);
    let day: u32 = date[8..10].parse().unwrap_or(0);
    (1..=12).contains(&month) && (1..=31).contains(&day)
}

fn is_allowed_official_doc_url(provider: AiProvider, url: &str) -> bool {
    match provider {
        AiProvider::Google => url.starts_with("https://ai.google.dev/"),
        AiProvider::Nvidia => {
            url.starts_with("https://build.nvidia.com/")
                || url.starts_with("https://docs.nvidia.com/")
        }
    }
}

fn has_duplicates<T: Eq + std::hash::Hash + Copy>(items: &[T]) -> bool {
    let mut seen = HashSet::with_capacity(items.len());
    items.iter().any(|&item| !seen.insert(item))
}

/// Authoritative in-memory model registry for ORBIT AI.
/// Initialized purely from static verified metadata with zero network or credential-store I/O.
#[derive(Debug, Clone)]
pub(crate) struct ModelRegistry {
    entries: Vec<AiModelDescriptor>,
}

impl ModelRegistry {
    /// Builds and validates the curated built-in Google Gemini and NVIDIA NIM catalog.
    pub(crate) fn builtin() -> Result<Self, ModelRegistryError> {
        Self::from_entries(builtin_catalog_entries())
    }

    /// Validates and constructs a registry from an explicit list of descriptors.
    pub(crate) fn from_entries(
        entries: Vec<AiModelDescriptor>,
    ) -> Result<Self, ModelRegistryError> {
        if entries.is_empty() {
            return Err(ModelRegistryError::InvalidMetadata);
        }

        let mut seen_ids = HashSet::with_capacity(entries.len());
        for entry in &entries {
            if !is_syntactically_safe_model_id(entry.id) {
                return Err(ModelRegistryError::InvalidMetadata);
            }

            let normalized_id = entry.id.to_ascii_lowercase();
            if !seen_ids.insert(normalized_id) {
                return Err(ModelRegistryError::DuplicateModelId);
            }

            if entry.display_name.trim().is_empty()
                || !is_allowed_official_doc_url(entry.provider, entry.official_doc_url)
                || !is_valid_iso_date(entry.verified_on)
            {
                return Err(ModelRegistryError::InvalidMetadata);
            }

            let pc = &entry.provider_capabilities;
            if pc.input_modalities.is_empty()
                || pc.output_modalities.is_empty()
                || !pc.input_modalities.contains(&ModelModality::Text)
                || !pc.output_modalities.contains(&ModelModality::Text)
                || has_duplicates(pc.input_modalities)
                || has_duplicates(pc.output_modalities)
            {
                return Err(ModelRegistryError::InvalidMetadata);
            }

            if pc.context_window_tokens == Some(0) || pc.max_output_tokens == Some(0) {
                return Err(ModelRegistryError::InvalidMetadata);
            }
            if let (Some(ctx), Some(out)) = (pc.context_window_tokens, pc.max_output_tokens) {
                if out > ctx {
                    return Err(ModelRegistryError::InvalidMetadata);
                }
            }

            match pc.reasoning_capability {
                ProviderReasoningCapability::DiscreteThinkingLevels => {
                    if pc.supported_reasoning_levels.is_empty()
                        || has_duplicates(pc.supported_reasoning_levels)
                    {
                        return Err(ModelRegistryError::InvalidMetadata);
                    }
                }
                ProviderReasoningCapability::None
                | ProviderReasoningCapability::ToggleOrTokenBudget => {
                    if !pc.supported_reasoning_levels.is_empty() {
                        return Err(ModelRegistryError::InvalidMetadata);
                    }
                }
            }

            // Enforce strict separation: Phase 1 ORBIT gateway is text-only with unchanged bounds.
            let oc = &entry.orbit_capabilities;
            if oc.operational_input_modalities != TEXT_ONLY_MODALITIES
                || oc.operational_output_modalities != TEXT_ONLY_MODALITIES
                || oc.multimodal_input_operational
                || oc.reasoning_level_control_operational
                || oc.gateway_max_input_bytes != MAX_TOTAL_INPUT_BYTES
                || oc.gateway_max_output_tokens != MAX_OUTPUT_TOKENS
            {
                return Err(ModelRegistryError::InvalidMetadata);
            }

            if has_duplicates(entry.recommended_task_profiles) {
                return Err(ModelRegistryError::InvalidMetadata);
            }

            if entry.is_selectable() && entry.recommended_task_profiles.is_empty() {
                return Err(ModelRegistryError::InvalidMetadata);
            }
        }

        Ok(Self { entries })
    }

    pub(crate) fn all_entries(&self) -> &[AiModelDescriptor] {
        &self.entries
    }

    pub(crate) fn get(&self, model_id: &str) -> Option<&AiModelDescriptor> {
        self.entries.iter().find(|entry| entry.id == model_id)
    }

    pub(crate) fn selectable_models(&self) -> impl Iterator<Item = &AiModelDescriptor> {
        self.entries.iter().filter(|entry| entry.is_selectable())
    }

    pub(crate) fn selectable_models_for_provider(
        &self,
        provider: AiProvider,
    ) -> impl Iterator<Item = &AiModelDescriptor> {
        self.selectable_models()
            .filter(move |entry| entry.provider == provider)
    }

    /// Returns selectable models tagged with an advisory task profile (metadata query only;
    /// does not perform automatic routing or failover).
    pub(crate) fn selectable_models_for_task(
        &self,
        profile: RecommendedTaskProfile,
    ) -> impl Iterator<Item = &AiModelDescriptor> {
        self.selectable_models()
            .filter(move |entry| entry.recommended_task_profiles.contains(&profile))
    }

    /// Fail-closed gateway validation enforcing:
    /// 1. Model exists in registry.
    /// 2. Model belongs to `provider`.
    /// 3. Model lifecycle is selectable (not deprecated or disabled).
    /// 4. Model transport is verified compatible with `provider`'s fixed adapter.
    pub(crate) fn validate_selection(
        &self,
        provider: AiProvider,
        model_id: &str,
    ) -> Result<&AiModelDescriptor, ModelRegistryError> {
        let entry = self.get(model_id).ok_or(ModelRegistryError::UnknownModel)?;

        if entry.provider != provider {
            return Err(ModelRegistryError::ProviderMismatch);
        }

        match entry.lifecycle {
            ModelLifecycleStatus::Deprecated => return Err(ModelRegistryError::ModelDeprecated),
            ModelLifecycleStatus::Disabled => return Err(ModelRegistryError::ModelDisabled),
            ModelLifecycleStatus::Active | ModelLifecycleStatus::Preview => {}
        }

        if entry.transport != expected_transport_for_provider(provider)
            || !entry.adapter_compatibility_verified
        {
            return Err(ModelRegistryError::IncompatibleTransport);
        }

        debug_assert!(entry.is_selectable());
        Ok(entry)
    }
}

/// Shared lazily-initialized singleton for the built-in validated model registry.
pub(crate) fn builtin_registry() -> &'static ModelRegistry {
    static BUILTIN: OnceLock<ModelRegistry> = OnceLock::new();
    BUILTIN.get_or_init(|| {
        ModelRegistry::builtin().expect("built-in ORBIT AI model catalog must be valid")
    })
}

fn builtin_catalog_entries() -> Vec<AiModelDescriptor> {
    vec![
        // ───────────────────────── Google Gemini (Interactions API) ─────────────────────────
        // Note: `gemini-4-argon` was deprecated effective 2026-12-15
        // (https://ai.google.dev/gemini-api/docs/deprecations) and is intentionally excluded.
        AiModelDescriptor {
            provider: AiProvider::Google,
            id: "gemini-3.5-flash-lite",
            display_name: "Gemini 3.5 Flash-Lite",
            family: AiModelFamily::Gemini3_5,
            lifecycle: ModelLifecycleStatus::Active,
            transport: ProviderTransport::GeminiInteractionsV1Beta,
            adapter_compatibility_verified: true,
            provider_capabilities: ProviderModelCapabilities {
                input_modalities: GEMINI_MULTIMODAL_INPUTS,
                output_modalities: TEXT_ONLY_MODALITIES,
                context_window_tokens: Some(1_048_576),
                max_output_tokens: Some(65_536),
                reasoning_capability: ProviderReasoningCapability::DiscreteThinkingLevels,
                supported_reasoning_levels: THINKING_MINIMAL_TO_HIGH,
            },
            orbit_capabilities: ORBIT_PHASE1_TEXT_CAPABILITIES,
            recommended_task_profiles: &[
                RecommendedTaskProfile::EfficientLightweight,
                RecommendedTaskProfile::GeneralEveryday,
            ],
            official_doc_url: GOOGLE_MODELS_DOC_URL,
            verified_on: CATALOG_VERIFIED_ON,
        },
        AiModelDescriptor {
            provider: AiProvider::Google,
            id: "gemini-3.8-flash",
            display_name: "Gemini 3.8 Flash",
            family: AiModelFamily::Gemini3_8,
            lifecycle: ModelLifecycleStatus::Active,
            transport: ProviderTransport::GeminiInteractionsV1Beta,
            adapter_compatibility_verified: true,
            provider_capabilities: ProviderModelCapabilities {
                input_modalities: GEMINI_MULTIMODAL_INPUTS,
                output_modalities: TEXT_ONLY_MODALITIES,
                context_window_tokens: Some(1_048_576),
                max_output_tokens: Some(65_536),
                reasoning_capability: ProviderReasoningCapability::DiscreteThinkingLevels,
                supported_reasoning_levels: THINKING_LOW_TO_HIGH,
            },
            orbit_capabilities: ORBIT_PHASE1_TEXT_CAPABILITIES,
            recommended_task_profiles: &[
                RecommendedTaskProfile::GeneralEveryday,
                RecommendedTaskProfile::EfficientLightweight,
                RecommendedTaskProfile::CodingAndTechnicalAnalysis,
            ],
            official_doc_url: GOOGLE_MODELS_DOC_URL,
            verified_on: CATALOG_VERIFIED_ON,
        },
        AiModelDescriptor {
            provider: AiProvider::Google,
            id: "gemini-helium",
            display_name: "Gemini Helium",
            family: AiModelFamily::GeminiCompanion,
            lifecycle: ModelLifecycleStatus::Active,
            transport: ProviderTransport::GeminiInteractionsV1Beta,
            adapter_compatibility_verified: true,
            provider_capabilities: ProviderModelCapabilities {
                input_modalities: GEMINI_MULTIMODAL_INPUTS,
                output_modalities: TEXT_ONLY_MODALITIES,
                context_window_tokens: Some(1_048_576),
                max_output_tokens: Some(65_536),
                reasoning_capability: ProviderReasoningCapability::DiscreteThinkingLevels,
                supported_reasoning_levels: THINKING_MINIMAL_TO_XHIGH,
            },
            orbit_capabilities: ORBIT_PHASE1_TEXT_CAPABILITIES,
            recommended_task_profiles: &[
                RecommendedTaskProfile::EfficientLightweight,
                RecommendedTaskProfile::GeneralEveryday,
                RecommendedTaskProfile::CodingAndTechnicalAnalysis,
            ],
            official_doc_url: GOOGLE_MODELS_DOC_URL,
            verified_on: CATALOG_VERIFIED_ON,
        },
        AiModelDescriptor {
            provider: AiProvider::Google,
            id: "gemini-4-hydrogen",
            display_name: "Gemini 4 Hydrogen",
            family: AiModelFamily::Gemini4,
            lifecycle: ModelLifecycleStatus::Active,
            transport: ProviderTransport::GeminiInteractionsV1Beta,
            adapter_compatibility_verified: true,
            provider_capabilities: ProviderModelCapabilities {
                input_modalities: GEMINI_MULTIMODAL_INPUTS,
                output_modalities: TEXT_ONLY_MODALITIES,
                context_window_tokens: Some(1_048_576),
                max_output_tokens: Some(65_536),
                reasoning_capability: ProviderReasoningCapability::DiscreteThinkingLevels,
                supported_reasoning_levels: THINKING_LOW_TO_XHIGH,
            },
            orbit_capabilities: ORBIT_PHASE1_TEXT_CAPABILITIES,
            recommended_task_profiles: &[
                RecommendedTaskProfile::GeneralEveryday,
                RecommendedTaskProfile::CodingAndTechnicalAnalysis,
            ],
            official_doc_url: GOOGLE_MODELS_DOC_URL,
            verified_on: CATALOG_VERIFIED_ON,
        },
        AiModelDescriptor {
            provider: AiProvider::Google,
            id: "gemini-4-neon",
            display_name: "Gemini 4 Neon",
            family: AiModelFamily::Gemini4,
            lifecycle: ModelLifecycleStatus::Active,
            transport: ProviderTransport::GeminiInteractionsV1Beta,
            adapter_compatibility_verified: true,
            provider_capabilities: ProviderModelCapabilities {
                input_modalities: GEMINI_MULTIMODAL_INPUTS,
                output_modalities: TEXT_ONLY_MODALITIES,
                context_window_tokens: Some(1_048_576),
                max_output_tokens: Some(65_536),
                reasoning_capability: ProviderReasoningCapability::DiscreteThinkingLevels,
                supported_reasoning_levels: THINKING_LOW_TO_XHIGH,
            },
            orbit_capabilities: ORBIT_PHASE1_TEXT_CAPABILITIES,
            recommended_task_profiles: &[
                RecommendedTaskProfile::CodingAndTechnicalAnalysis,
                RecommendedTaskProfile::ComplexReasoning,
            ],
            official_doc_url: GOOGLE_MODELS_DOC_URL,
            verified_on: CATALOG_VERIFIED_ON,
        },
        // Non-streaming Gemini Interactions requests for `gemini-4-carbon` have a documented
        // maximum synchronous output of 32,768 tokens (https://ai.google.dev/gemini-api/docs/thinking).
        // Gemini 4 Neon, Helium, Hydrogen, 3.8 Flash, and 3.5 Flash-Lite remain 65,536.
        AiModelDescriptor {
            provider: AiProvider::Google,
            id: "gemini-4-carbon",
            display_name: "Gemini 4 Carbon",
            family: AiModelFamily::Gemini4,
            lifecycle: ModelLifecycleStatus::Active,
            transport: ProviderTransport::GeminiInteractionsV1Beta,
            adapter_compatibility_verified: true,
            provider_capabilities: ProviderModelCapabilities {
                input_modalities: GEMINI_MULTIMODAL_INPUTS,
                output_modalities: TEXT_ONLY_MODALITIES,
                context_window_tokens: Some(1_048_576),
                max_output_tokens: Some(32_768),
                reasoning_capability: ProviderReasoningCapability::DiscreteThinkingLevels,
                supported_reasoning_levels: THINKING_LOW_TO_HIGH,
            },
            orbit_capabilities: ORBIT_PHASE1_TEXT_CAPABILITIES,
            recommended_task_profiles: &[
                RecommendedTaskProfile::ComplexReasoning,
                RecommendedTaskProfile::HighestComplexityAnalysis,
                RecommendedTaskProfile::CodingAndTechnicalAnalysis,
            ],
            official_doc_url: GOOGLE_MODELS_DOC_URL,
            verified_on: CATALOG_VERIFIED_ON,
        },
        // ───────────────────────── NVIDIA NIM — Nemotron (Chat Completions) ─────────────────────────
        // `max_output_tokens` remains `None` because NVIDIA NIM does not publish a fixed universal
        // standalone output ceiling separate from the shared context window / serving profile.
        AiModelDescriptor {
            provider: AiProvider::Nvidia,
            id: "nvidia/nemotron-3.5-bolt-e4b",
            display_name: "NVIDIA Nemotron 3.5 Bolt E4B",
            family: AiModelFamily::NvidiaNemotron3_5,
            lifecycle: ModelLifecycleStatus::Active,
            transport: ProviderTransport::NvidiaNimChatCompletionsV1,
            adapter_compatibility_verified: true,
            provider_capabilities: ProviderModelCapabilities {
                input_modalities: TEXT_ONLY_MODALITIES,
                output_modalities: TEXT_ONLY_MODALITIES,
                context_window_tokens: Some(65_536),
                max_output_tokens: None,
                reasoning_capability: ProviderReasoningCapability::ToggleOrTokenBudget,
                supported_reasoning_levels: &[],
            },
            orbit_capabilities: ORBIT_PHASE1_TEXT_CAPABILITIES,
            recommended_task_profiles: &[
                RecommendedTaskProfile::EfficientLightweight,
                RecommendedTaskProfile::GeneralEveryday,
            ],
            official_doc_url: NVIDIA_BOLT_DOC_URL,
            verified_on: CATALOG_VERIFIED_ON,
        },
        AiModelDescriptor {
            provider: AiProvider::Nvidia,
            id: "nvidia/nemotron-3.5-lightning-30b-a3b",
            display_name: "NVIDIA Nemotron 3.5 Lightning 30B A3B",
            family: AiModelFamily::NvidiaNemotron3_5,
            lifecycle: ModelLifecycleStatus::Active,
            transport: ProviderTransport::NvidiaNimChatCompletionsV1,
            adapter_compatibility_verified: true,
            provider_capabilities: ProviderModelCapabilities {
                input_modalities: TEXT_ONLY_MODALITIES,
                output_modalities: TEXT_ONLY_MODALITIES,
                context_window_tokens: Some(1_048_576),
                max_output_tokens: None,
                reasoning_capability: ProviderReasoningCapability::ToggleOrTokenBudget,
                supported_reasoning_levels: &[],
            },
            orbit_capabilities: ORBIT_PHASE1_TEXT_CAPABILITIES,
            recommended_task_profiles: &[
                RecommendedTaskProfile::GeneralEveryday,
                RecommendedTaskProfile::CodingAndTechnicalAnalysis,
            ],
            official_doc_url: NVIDIA_LIGHTNING_DOC_URL,
            verified_on: CATALOG_VERIFIED_ON,
        },
        // Hosted endpoint limit vs. model-architecture maximum:
        // The hosted NVIDIA Build API endpoint at `integrate.api.nvidia.com` advertises a 262K
        // (262,144-token) context length (https://build.nvidia.com/nvidia/nemotron-3.5-super-vl-120b-a12b),
        // whereas the model card describes a 1M-token architectural maximum for self-hosted deployments
        // (https://build.nvidia.com/nvidia/nemotron-3.5-super-vl-120b-a12b/modelcard). ORBIT's fixed
        // hosted NVIDIA adapter targets `integrate.api.nvidia.com`, so we record the hosted 262,144 cap.
        AiModelDescriptor {
            provider: AiProvider::Nvidia,
            id: "nvidia/nemotron-3.5-super-vl-120b-a12b",
            display_name: "NVIDIA Nemotron 3.5 Super VL 120B A12B",
            family: AiModelFamily::NvidiaNemotron3_5,
            lifecycle: ModelLifecycleStatus::Active,
            transport: ProviderTransport::NvidiaNimChatCompletionsV1,
            adapter_compatibility_verified: true,
            provider_capabilities: ProviderModelCapabilities {
                input_modalities: NVIDIA_VL_INPUTS,
                output_modalities: TEXT_ONLY_MODALITIES,
                context_window_tokens: Some(262_144),
                max_output_tokens: None,
                reasoning_capability: ProviderReasoningCapability::ToggleOrTokenBudget,
                supported_reasoning_levels: &[],
            },
            orbit_capabilities: ORBIT_PHASE1_TEXT_CAPABILITIES,
            recommended_task_profiles: &[
                RecommendedTaskProfile::CodingAndTechnicalAnalysis,
                RecommendedTaskProfile::ComplexReasoning,
            ],
            official_doc_url: NVIDIA_SUPER_VL_DOC_URL,
            verified_on: CATALOG_VERIFIED_ON,
        },
        AiModelDescriptor {
            provider: AiProvider::Nvidia,
            id: "nvidia/nemotron-3-ultra-550b-a55b",
            display_name: "NVIDIA Nemotron 3 Ultra 550B A55B",
            family: AiModelFamily::NvidiaNemotron3,
            lifecycle: ModelLifecycleStatus::Active,
            transport: ProviderTransport::NvidiaNimChatCompletionsV1,
            adapter_compatibility_verified: true,
            provider_capabilities: ProviderModelCapabilities {
                input_modalities: TEXT_ONLY_MODALITIES,
                output_modalities: TEXT_ONLY_MODALITIES,
                context_window_tokens: Some(1_048_576),
                max_output_tokens: None,
                reasoning_capability: ProviderReasoningCapability::ToggleOrTokenBudget,
                supported_reasoning_levels: &[],
            },
            orbit_capabilities: ORBIT_PHASE1_TEXT_CAPABILITIES,
            recommended_task_profiles: &[
                RecommendedTaskProfile::ComplexReasoning,
                RecommendedTaskProfile::HighestComplexityAnalysis,
                RecommendedTaskProfile::CodingAndTechnicalAnalysis,
            ],
            official_doc_url: NVIDIA_ULTRA_DOC_URL,
            verified_on: CATALOG_VERIFIED_ON,
        },
        // Hosted endpoint on build.nvidia.com / integrate.api.nvidia.com is marked deprecated
        // ("This NIM Endpoint has been deprecated"); kept as non-selectable Deprecated metadata
        // so gateway validation rejects it explicitly as deprecated rather than selectable.
        AiModelDescriptor {
            provider: AiProvider::Nvidia,
            id: "nvidia/nemotron-3-super-120b-a12b",
            display_name: "NVIDIA Nemotron 3 Super 120B A12B (Deprecated Hosted Endpoint)",
            family: AiModelFamily::NvidiaNemotron3,
            lifecycle: ModelLifecycleStatus::Deprecated,
            transport: ProviderTransport::NvidiaNimChatCompletionsV1,
            adapter_compatibility_verified: true,
            provider_capabilities: ProviderModelCapabilities {
                input_modalities: TEXT_ONLY_MODALITIES,
                output_modalities: TEXT_ONLY_MODALITIES,
                context_window_tokens: Some(1_048_576),
                max_output_tokens: None,
                reasoning_capability: ProviderReasoningCapability::ToggleOrTokenBudget,
                supported_reasoning_levels: &[],
            },
            orbit_capabilities: ORBIT_PHASE1_TEXT_CAPABILITIES,
            recommended_task_profiles: &[],
            official_doc_url: NVIDIA_SUPER_DEPRECATED_DOC_URL,
            verified_on: CATALOG_VERIFIED_ON,
        },
    ]
}
