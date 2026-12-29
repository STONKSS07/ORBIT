use reqwest::header::HeaderValue;
use reqwest::Client;
use serde_json::{json, Value};
use zeroize::Zeroizing;

use crate::ai::{
    AiChatRequest, AiChatResponse, AiGatewayError, AiMessageRole, AiProvider, AiUsage,
};

use super::send_json;

pub(crate) const ENDPOINT: &str = "https://generativelanguage.googleapis.com/v1beta/interactions";

pub(crate) fn build_payload(request: &AiChatRequest) -> Value {
    let mut system_parts = Vec::new();
    if let Some(instruction) = request.system_instruction.as_deref() {
        if !instruction.trim().is_empty() {
            system_parts.push(instruction.trim().to_owned());
        }
    }

    let mut input = Vec::new();
    for message in &request.messages {
        match message.role {
            AiMessageRole::System => system_parts.push(message.content.clone()),
            AiMessageRole::User => input.push(json!({
                "type": "user_input",
                "content": [{ "type": "text", "text": message.content }]
            })),
            AiMessageRole::Assistant => input.push(json!({
                "type": "model_output",
                "content": [{ "type": "text", "text": message.content }]
            })),
        }
    }

    let mut payload = json!({
        "model": request.model,
        "store": false,
        "input": input,
        "generation_config": {
            "max_output_tokens": request.max_output_tokens,
            "temperature": request.temperature
        }
    });

    let instruction = system_parts.join("\n\n");
    if !instruction.is_empty() {
        payload["system_instruction"] = Value::String(instruction);
    }

    payload
}

pub(crate) fn build_api_key_header(api_key: &str) -> Result<HeaderValue, AiGatewayError> {
    let mut header_value =
        HeaderValue::from_str(api_key).map_err(|_| AiGatewayError::InvalidRequest)?;
    header_value.set_sensitive(true);
    Ok(header_value)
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
    let api_key_header = build_api_key_header(api_key.as_str())?;
    let response = send_json(
        client
            .post(endpoint)
            .header("x-goog-api-key", api_key_header)
            .json(&build_payload(request)),
    )
    .await?;

    parse_response(&request.model, &response)
}

pub(crate) fn parse_response(
    request_model: &str,
    response: &Value,
) -> Result<AiChatResponse, AiGatewayError> {
    let text = response
        .get("output_text")
        .and_then(Value::as_str)
        .filter(|text| !text.trim().is_empty())
        .map(str::to_owned)
        .or_else(|| extract_model_output(response))
        .ok_or(AiGatewayError::InvalidProviderResponse)?;

    let usage_value = response.get("usage").unwrap_or(&Value::Null);
    let usage = AiUsage {
        input_tokens: usage_value
            .get("total_input_tokens")
            .or_else(|| usage_value.get("input_tokens"))
            .and_then(Value::as_u64),
        output_tokens: usage_value
            .get("total_output_tokens")
            .or_else(|| usage_value.get("output_tokens"))
            .and_then(Value::as_u64),
        total_tokens: usage_value.get("total_tokens").and_then(Value::as_u64),
    };

    Ok(AiChatResponse {
        provider: AiProvider::Google,
        model: request_model.to_owned(),
        text,
        usage,
        provider_request_id: response
            .get("id")
            .and_then(Value::as_str)
            .map(str::to_owned),
    })
}

fn extract_model_output(response: &Value) -> Option<String> {
    let steps = response.get("steps")?.as_array()?;
    let mut text_parts = Vec::new();

    for step in steps
        .iter()
        .filter(|step| step.get("type").and_then(Value::as_str) == Some("model_output"))
    {
        if let Some(content) = step.get("content").and_then(Value::as_array) {
            for part in content {
                if part.get("type").and_then(Value::as_str) == Some("text") {
                    if let Some(text) = part.get("text").and_then(Value::as_str) {
                        text_parts.push(text);
                    }
                }
            }
        }
    }

    let combined = text_parts.join("");
    (!combined.trim().is_empty()).then_some(combined)
}
