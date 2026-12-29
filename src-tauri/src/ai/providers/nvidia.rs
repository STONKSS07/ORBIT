use reqwest::Client;
use serde_json::{json, Value};
use zeroize::Zeroizing;

use crate::ai::{
    AiChatRequest, AiChatResponse, AiGatewayError, AiMessageRole, AiProvider, AiUsage,
};

use super::send_json;

pub(crate) const ENDPOINT: &str = "https://integrate.api.nvidia.com/v1/chat/completions";

pub(crate) fn build_payload(request: &AiChatRequest) -> Value {
    let mut messages = Vec::with_capacity(
        request.messages.len() + usize::from(request.system_instruction.is_some()),
    );
    if let Some(instruction) = request.system_instruction.as_deref() {
        let trimmed = instruction.trim();
        if !trimmed.is_empty() {
            messages.push(json!({ "role": "system", "content": trimmed }));
        }
    }

    for message in &request.messages {
        let role = match message.role {
            AiMessageRole::System => "system",
            AiMessageRole::User => "user",
            AiMessageRole::Assistant => "assistant",
        };
        messages.push(json!({ "role": role, "content": message.content }));
    }

    json!({
        "model": request.model,
        "messages": messages,
        "max_tokens": request.max_output_tokens,
        "temperature": request.temperature,
        "stream": false
    })
}

pub(crate) async fn complete(
    client: &Client,
    api_key: &Zeroizing<String>,
    request: &AiChatRequest,
) -> Result<AiChatResponse, AiGatewayError> {
    complete_at_endpoint(client, ENDPOINT, api_key, request).await
}

pub(crate) async fn complete_at_endpoint(
    client: &Client,
    endpoint: &str,
    api_key: &Zeroizing<String>,
    request: &AiChatRequest,
) -> Result<AiChatResponse, AiGatewayError> {
    let response = send_json(
        client
            .post(endpoint)
            .bearer_auth(api_key.as_str())
            .json(&build_payload(request)),
    )
    .await?;

    let choice = response
        .get("choices")
        .and_then(Value::as_array)
        .and_then(|choices| choices.first())
        .ok_or(AiGatewayError::InvalidProviderResponse)?;

    let message = choice
        .get("message")
        .ok_or(AiGatewayError::InvalidProviderResponse)?;
    let text = message
        .get("content")
        .and_then(Value::as_str)
        .filter(|text| !text.trim().is_empty())
        .map(str::to_owned)
        .or_else(|| extract_content_parts(message.get("content")?))
        .ok_or(AiGatewayError::InvalidProviderResponse)?;

    let usage_value = response.get("usage").unwrap_or(&Value::Null);
    let usage = AiUsage {
        input_tokens: usage_value.get("prompt_tokens").and_then(Value::as_u64),
        output_tokens: usage_value.get("completion_tokens").and_then(Value::as_u64),
        total_tokens: usage_value.get("total_tokens").and_then(Value::as_u64),
    };

    Ok(AiChatResponse {
        provider: AiProvider::Nvidia,
        model: response
            .get("model")
            .and_then(Value::as_str)
            .unwrap_or(&request.model)
            .to_owned(),
        text,
        usage,
        provider_request_id: response
            .get("id")
            .and_then(Value::as_str)
            .map(str::to_owned),
    })
}

fn extract_content_parts(content: &Value) -> Option<String> {
    let parts = content.as_array()?;
    let text = parts
        .iter()
        .filter_map(|part| part.get("text").and_then(Value::as_str))
        .collect::<String>();
    (!text.trim().is_empty()).then_some(text)
}
