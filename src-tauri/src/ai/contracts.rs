use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum AiProvider {
    Google,
    Nvidia,
}

impl AiProvider {
    pub(crate) fn keyring_id(self) -> &'static str {
        match self {
            Self::Google => "google_gemini",
            Self::Nvidia => "nvidia_nim",
        }
    }

    pub(crate) const fn display_name(self) -> &'static str {
        match self {
            Self::Google => "Google Gemini",
            Self::Nvidia => "NVIDIA NIM",
        }
    }
}

/// Non-sensitive credential presence state returned over Tauri IPC.
/// Never contains key fragments, prefixes, suffixes, hashes, or lengths.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ProviderCredentialStatus {
    Configured,
    Missing,
    StoreUnavailable,
    UnsupportedPlatform,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum AiMessageRole {
    System,
    User,
    Assistant,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct AiMessage {
    pub role: AiMessageRole,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct AiChatRequest {
    pub provider: AiProvider,
    pub model: String,
    pub messages: Vec<AiMessage>,
    pub max_output_tokens: u32,
    pub temperature: f32,
    #[serde(default)]
    pub system_instruction: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct AiUsage {
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
    pub total_tokens: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct AiChatResponse {
    pub provider: AiProvider,
    pub model: String,
    pub text: String,
    pub usage: AiUsage,
    pub provider_request_id: Option<String>,
}
