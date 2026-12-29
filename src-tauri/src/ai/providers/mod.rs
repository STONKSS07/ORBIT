use reqwest::{RequestBuilder, Response, StatusCode};
use serde_json::Value;

use crate::ai::AiGatewayError;

pub(crate) const MAX_PROVIDER_RESPONSE_BYTES: usize = 2 * 1024 * 1024;

pub(crate) mod gemini;
pub(crate) mod nvidia;

pub(crate) async fn send_json(request: RequestBuilder) -> Result<Value, AiGatewayError> {
    let response = request.send().await.map_err(|error| {
        if error.is_timeout() {
            AiGatewayError::Timeout
        } else {
            AiGatewayError::Network
        }
    })?;

    let status = response.status();
    if !status.is_success() {
        return Err(match status {
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => AiGatewayError::Unauthorized,
            StatusCode::TOO_MANY_REQUESTS => AiGatewayError::RateLimited,
            other => AiGatewayError::ProviderRejected(other.as_u16()),
        });
    }

    read_json_bounded(response, MAX_PROVIDER_RESPONSE_BYTES).await
}

pub(crate) async fn read_json_bounded(
    mut response: Response,
    max_bytes: usize,
) -> Result<Value, AiGatewayError> {
    if response
        .content_length()
        .is_some_and(|length| length > max_bytes as u64)
    {
        return Err(AiGatewayError::ResponseTooLarge);
    }

    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| {
        if error.is_timeout() {
            AiGatewayError::Timeout
        } else {
            AiGatewayError::Network
        }
    })? {
        let next_len = body
            .len()
            .checked_add(chunk.len())
            .ok_or(AiGatewayError::ResponseTooLarge)?;
        if next_len > max_bytes {
            return Err(AiGatewayError::ResponseTooLarge);
        }
        body.extend_from_slice(&chunk);
    }

    serde_json::from_slice(&body).map_err(|_| AiGatewayError::InvalidProviderResponse)
}
