use std::collections::{BTreeMap, BTreeSet};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde_json::json;
use zeroize::Zeroizing;

use crate::ai::{
    commands::ai_command_metadata_for_test,
    contracts::{AiChatRequest, AiMessage, AiMessageRole, AiProvider},
    credentials::{self, ApiKeyLoader},
    error::AiGatewayError,
    gateway::{
        validate_request, validate_request_with_registry, AiGateway, MAX_OUTPUT_TOKENS,
        MAX_TOTAL_INPUT_BYTES,
    },
    inference::{AiInferenceError, AiInferenceService},
    providers::{gemini, nvidia, read_json_bounded, send_json, MAX_PROVIDER_RESPONSE_BYTES},
    registry::{
        builtin_registry, expected_transport_for_provider, AiModelDescriptor, AiModelFamily,
        ModelLifecycleStatus, ModelModality, ModelRegistry, ModelRegistryError,
        ProviderModelCapabilities, ProviderReasoningCapability, ProviderTransport,
        RecommendedTaskProfile, CATALOG_VERIFIED_ON, ORBIT_PHASE1_TEXT_CAPABILITIES,
    },
};
use crate::auth::{
    AuthSessionController, Clock, NativeCapability, UnlockRequestDto, UserPresenceVerifier,
    VerificationOutcome, VerifierAvailability, VirtualClock, WindowAnchor, ABSOLUTE_TTL, IDLE_TTL,
    MAX_CONCURRENT_REQUESTS, MAX_REQUESTS_PER_24H, MAX_REQUESTS_PER_MINUTE,
    MAX_SESSION_OUTPUT_TOKENS, MAX_SESSION_REQUESTS, RATE_LIMIT_WINDOW,
};

fn sample_request(provider: AiProvider) -> AiChatRequest {
    AiChatRequest {
        provider,
        model: match provider {
            AiProvider::Google => "gemini-4-neon".to_owned(),
            AiProvider::Nvidia => "nvidia/nemotron-3.5-super-vl-120b-a12b".to_owned(),
        },
        messages: vec![
            AiMessage {
                role: AiMessageRole::System,
                content: "You are ORBIT, a clear personal assistant.".to_owned(),
            },
            AiMessage {
                role: AiMessageRole::User,
                content: "Hello ORBIT.".to_owned(),
            },
        ],
        max_output_tokens: 1024,
        temperature: 0.2,
        system_instruction: None,
    }
}

fn spawn_raw_http_server(response_bytes: Vec<u8>) -> (String, thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback test server");
    let addr = listener.local_addr().expect("read loopback addr");
    let handle = thread::spawn(move || {
        if let Ok((mut stream, _)) = listener.accept() {
            let mut req_buf = [0u8; 2048];
            let _ = stream.read(&mut req_buf);
            let _ = stream.write_all(&response_bytes);
            let _ = stream.flush();
        }
    });
    (format!("http://{addr}/test"), handle)
}

fn encode_chunked(payload: &[u8], chunk_size: usize) -> Vec<u8> {
    let mut out = Vec::new();
    for part in payload.chunks(chunk_size.max(1)) {
        out.extend_from_slice(format!("{:x}\r\n", part.len()).as_bytes());
        out.extend_from_slice(part);
        out.extend_from_slice(b"\r\n");
    }
    out.extend_from_slice(b"0\r\n\r\n");
    out
}

fn exact_json_payload(target_len: usize) -> Vec<u8> {
    let prefix = br#"{"ok":""#;
    let suffix = br#""}"#;
    assert!(target_len > prefix.len() + suffix.len());
    let pad_len = target_len - prefix.len() - suffix.len();
    let mut payload = Vec::with_capacity(target_len);
    payload.extend_from_slice(prefix);
    payload.resize(prefix.len() + pad_len, b'a');
    payload.extend_from_slice(suffix);
    assert_eq!(payload.len(), target_len);
    payload
}

// ───────────────────────── Request validation ─────────────────────────

#[test]
fn accepts_a_valid_bounded_request() {
    assert!(validate_request(&sample_request(AiProvider::Google)).is_ok());
}

#[test]
fn rejects_model_ids_that_could_override_or_traverse_the_fixed_endpoint() {
    for bad_model in [
        "",
        "https://attacker.example/model",
        "/gemini-4-neon",
        "gemini-4-neon/",
        ".hidden",
        "gemini.",
        "models/../other",
        "nvidia//nemotron",
        "model with spaces",
        "model?key=secret",
        "model#frag",
    ] {
        let mut request = sample_request(AiProvider::Nvidia);
        request.model = bad_model.to_owned();
        assert!(
            matches!(
                validate_request(&request),
                Err(AiGatewayError::InvalidRequest)
            ),
            "expected InvalidRequest for model={bad_model:?}"
        );
    }

    let mut too_long = sample_request(AiProvider::Google);
    too_long.model = "a".repeat(129);
    assert!(matches!(
        validate_request(&too_long),
        Err(AiGatewayError::InvalidRequest)
    ));
}

#[test]
fn rejects_empty_and_too_many_messages() {
    let mut empty = sample_request(AiProvider::Google);
    empty.messages.clear();
    assert!(matches!(
        validate_request(&empty),
        Err(AiGatewayError::InvalidRequest)
    ));

    let mut too_many = sample_request(AiProvider::Google);
    too_many.messages = (0..41)
        .map(|i| AiMessage {
            role: if i % 2 == 0 {
                AiMessageRole::User
            } else {
                AiMessageRole::Assistant
            },
            content: "hi".to_owned(),
        })
        .collect();
    assert!(matches!(
        validate_request(&too_many),
        Err(AiGatewayError::InvalidRequest)
    ));

    // Exact ceiling (40) ending with User is accepted.
    let mut at_limit = too_many;
    at_limit.messages.truncate(39);
    assert!(validate_request(&at_limit).is_ok());
}

#[test]
fn rejects_whitespace_messages_and_system_instruction() {
    let mut blank_msg = sample_request(AiProvider::Google);
    blank_msg.messages[1].content = "   \n\t  ".to_owned();
    assert!(matches!(
        validate_request(&blank_msg),
        Err(AiGatewayError::InvalidRequest)
    ));

    let mut blank_sys = sample_request(AiProvider::Google);
    blank_sys.system_instruction = Some("   \t  ".to_owned());
    assert!(matches!(
        validate_request(&blank_sys),
        Err(AiGatewayError::InvalidRequest)
    ));
}

#[test]
fn rejects_system_message_after_conversation_starts() {
    let mut request = sample_request(AiProvider::Google);
    request.messages = vec![
        AiMessage {
            role: AiMessageRole::User,
            content: "First".to_owned(),
        },
        AiMessage {
            role: AiMessageRole::System,
            content: "Late system".to_owned(),
        },
        AiMessage {
            role: AiMessageRole::User,
            content: "Second".to_owned(),
        },
    ];
    assert!(matches!(
        validate_request(&request),
        Err(AiGatewayError::InvalidRequest)
    ));
}

#[test]
fn rejects_requests_without_a_final_user_message() {
    let mut request = sample_request(AiProvider::Google);
    request.messages[1].role = AiMessageRole::Assistant;
    assert!(validate_request(&request).is_err());

    let mut sys_only = sample_request(AiProvider::Google);
    sys_only.messages.truncate(1);
    assert!(validate_request(&sys_only).is_err());
}

#[test]
fn enforces_message_system_and_total_byte_bounds() {
    let mut at_msg_limit = sample_request(AiProvider::Nvidia);
    at_msg_limit.messages[1].content = "x".repeat(16 * 1024);
    assert!(validate_request(&at_msg_limit).is_ok());

    let mut over_msg_limit = sample_request(AiProvider::Nvidia);
    over_msg_limit.messages[1].content = "x".repeat(16 * 1024 + 1);
    assert!(matches!(
        validate_request(&over_msg_limit),
        Err(AiGatewayError::InvalidRequest)
    ));

    let mut over_sys_limit = sample_request(AiProvider::Google);
    over_sys_limit.system_instruction = Some("s".repeat(8 * 1024 + 1));
    assert!(matches!(
        validate_request(&over_sys_limit),
        Err(AiGatewayError::InvalidRequest)
    ));

    // 4 messages of 16 KiB + 1 byte system instruction = 64 KiB + 1 total.
    let mut over_total = sample_request(AiProvider::Google);
    over_total.system_instruction = Some("s".to_owned());
    over_total.messages = vec![
        AiMessage {
            role: AiMessageRole::User,
            content: "a".repeat(16 * 1024),
        },
        AiMessage {
            role: AiMessageRole::Assistant,
            content: "b".repeat(16 * 1024),
        },
        AiMessage {
            role: AiMessageRole::User,
            content: "c".repeat(16 * 1024),
        },
        AiMessage {
            role: AiMessageRole::User,
            content: "d".repeat(16 * 1024),
        },
    ];
    assert!(matches!(
        validate_request(&over_total),
        Err(AiGatewayError::InvalidRequest)
    ));

    // Exact 64 KiB total without system_instruction is accepted.
    over_total.system_instruction = None;
    assert!(validate_request(&over_total).is_ok());
}

#[test]
fn enforces_output_tokens_and_finite_temperature_bounds() {
    for bad_tokens in [0, 8193] {
        let mut request = sample_request(AiProvider::Google);
        request.max_output_tokens = bad_tokens;
        assert!(matches!(
            validate_request(&request),
            Err(AiGatewayError::InvalidRequest)
        ));
    }
    for ok_tokens in [1, 8192] {
        let mut request = sample_request(AiProvider::Google);
        request.max_output_tokens = ok_tokens;
        assert!(validate_request(&request).is_ok());
    }

    for bad_temp in [-0.01_f32, 2.01, f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
        let mut request = sample_request(AiProvider::Google);
        request.temperature = bad_temp;
        assert!(
            matches!(
                validate_request(&request),
                Err(AiGatewayError::InvalidRequest)
            ),
            "expected InvalidRequest for temperature={bad_temp:?}"
        );
    }
    for ok_temp in [0.0_f32, 1.0, 2.0] {
        let mut request = sample_request(AiProvider::Google);
        request.temperature = ok_temp;
        assert!(validate_request(&request).is_ok());
    }
}

// ───────────────────────── Provider contracts ─────────────────────────

#[test]
fn gemini_adapter_uses_stateless_interactions_and_system_instruction() {
    let request = sample_request(AiProvider::Google);
    let payload = gemini::build_payload(&request);

    assert_eq!(payload["model"], "gemini-4-neon");
    assert_eq!(payload["store"], false);
    assert_eq!(
        payload["system_instruction"],
        "You are ORBIT, a clear personal assistant."
    );
    assert_eq!(
        payload["input"],
        json!([
            {
                "type": "user_input",
                "content": [{ "type": "text", "text": "Hello ORBIT." }]
            }
        ])
    );
    assert_eq!(payload["generation_config"]["max_output_tokens"], 1024);
    assert_eq!(payload["generation_config"]["temperature"], json!(0.2_f32));
}

#[test]
fn gemini_adapter_maps_multi_turn_history_and_merges_system_instructions() {
    let request = AiChatRequest {
        provider: AiProvider::Google,
        model: "gemini-4-neon".to_owned(),
        system_instruction: Some("  Primary policy.  ".to_owned()),
        messages: vec![
            AiMessage {
                role: AiMessageRole::System,
                content: "Secondary policy.".to_owned(),
            },
            AiMessage {
                role: AiMessageRole::User,
                content: "Hi, I am Alex.".to_owned(),
            },
            AiMessage {
                role: AiMessageRole::Assistant,
                content: "Hello Alex!".to_owned(),
            },
            AiMessage {
                role: AiMessageRole::User,
                content: "What is my name?".to_owned(),
            },
        ],
        max_output_tokens: 512,
        temperature: 0.5,
    };

    let payload = gemini::build_payload(&request);
    assert_eq!(payload["store"], false);
    assert_eq!(
        payload["system_instruction"],
        "Primary policy.\n\nSecondary policy."
    );
    assert_eq!(
        payload["input"],
        json!([
            {
                "type": "user_input",
                "content": [{ "type": "text", "text": "Hi, I am Alex." }]
            },
            {
                "type": "model_output",
                "content": [{ "type": "text", "text": "Hello Alex!" }]
            },
            {
                "type": "user_input",
                "content": [{ "type": "text", "text": "What is my name?" }]
            }
        ])
    );
}

#[test]
fn gemini_adapter_omits_system_instruction_when_absent() {
    let request = AiChatRequest {
        provider: AiProvider::Google,
        model: "gemini-4-neon".to_owned(),
        system_instruction: None,
        messages: vec![AiMessage {
            role: AiMessageRole::User,
            content: "Ping".to_owned(),
        }],
        max_output_tokens: 64,
        temperature: 0.0,
    };

    let payload = gemini::build_payload(&request);
    assert!(payload.get("system_instruction").is_none());
}

#[test]
fn gemini_parse_response_supports_output_text_and_steps_schema() {
    let from_output_text = json!({
        "id": "v1_abc",
        "output_text": "Hello from output_text.",
        "usage": {
            "total_input_tokens": 12,
            "total_output_tokens": 7,
            "total_tokens": 19
        }
    });
    let parsed = gemini::parse_response("gemini-4-neon", &from_output_text).unwrap();
    assert_eq!(parsed.provider, AiProvider::Google);
    assert_eq!(parsed.text, "Hello from output_text.");
    assert_eq!(parsed.provider_request_id.as_deref(), Some("v1_abc"));
    assert_eq!(parsed.usage.input_tokens, Some(12));
    assert_eq!(parsed.usage.output_tokens, Some(7));
    assert_eq!(parsed.usage.total_tokens, Some(19));

    let from_steps = json!({
        "id": "v1_xyz",
        "steps": [
            { "type": "thought", "content": [{ "type": "text", "text": "internal" }] },
            {
                "type": "model_output",
                "content": [
                    { "type": "text", "text": "Hello " },
                    { "type": "text", "text": "world!" }
                ]
            }
        ],
        "usage": {
            "input_tokens": 5,
            "output_tokens": 2,
            "total_tokens": 7
        }
    });
    let parsed_steps = gemini::parse_response("gemini-4-neon", &from_steps).unwrap();
    assert_eq!(parsed_steps.text, "Hello world!");
    assert_eq!(parsed_steps.usage.input_tokens, Some(5));
    assert_eq!(parsed_steps.usage.output_tokens, Some(2));

    let empty = json!({ "id": "v1_empty", "steps": [] });
    assert!(matches!(
        gemini::parse_response("gemini-4-neon", &empty),
        Err(AiGatewayError::InvalidProviderResponse)
    ));
}

#[test]
fn nvidia_adapter_uses_openai_compatible_chat_completions() {
    let request = sample_request(AiProvider::Nvidia);
    let payload = nvidia::build_payload(&request);

    assert_eq!(payload["model"], "nvidia/nemotron-3.5-super-vl-120b-a12b");
    assert_eq!(payload["messages"][0]["role"], "system");
    assert_eq!(payload["messages"][1]["role"], "user");
    assert_eq!(payload["max_tokens"], 1024);
    assert_eq!(payload["stream"], false);
}

#[test]
fn nvidia_adapter_prepends_explicit_system_instruction() {
    let mut request = sample_request(AiProvider::Nvidia);
    request.system_instruction = Some("  Global policy.  ".to_owned());
    let payload = nvidia::build_payload(&request);

    assert_eq!(
        payload["messages"],
        json!([
            { "role": "system", "content": "Global policy." },
            { "role": "system", "content": "You are ORBIT, a clear personal assistant." },
            { "role": "user", "content": "Hello ORBIT." }
        ])
    );
}

#[test]
fn provider_endpoints_are_fixed_https_hosts() {
    assert!(gemini::ENDPOINT.starts_with("https://generativelanguage.googleapis.com/"));
    assert!(nvidia::ENDPOINT.starts_with("https://integrate.api.nvidia.com/"));
    assert_eq!(
        gemini::ENDPOINT,
        "https://generativelanguage.googleapis.com/v1beta/interactions"
    );
    assert_eq!(
        nvidia::ENDPOINT,
        "https://integrate.api.nvidia.com/v1/chat/completions"
    );
}

// ───────────────────────── Keyring error mapping ─────────────────────────

#[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
#[test]
fn keyring_error_mapping_distinguishes_missing_entry_from_store_failures() {
    assert!(matches!(
        credentials::map_load_error(keyring::Error::NoEntry),
        AiGatewayError::MissingCredential
    ));
    assert!(matches!(
        credentials::map_load_error(keyring::Error::NoDefaultStore),
        AiGatewayError::CredentialStoreUnavailable
    ));
    assert!(matches!(
        credentials::map_load_error(keyring::Error::BadStoreFormat("corrupt".to_owned())),
        AiGatewayError::CredentialStoreUnavailable
    ));
    assert!(matches!(
        credentials::map_load_error(keyring::Error::NotSupportedByStore(
            "unsupported".to_owned()
        )),
        AiGatewayError::CredentialStoreUnavailable
    ));
}

// ───────────────────────── Incremental size guard & sanitization ─────────────────────────

#[test]
fn response_size_guard_accepts_exact_limit_with_chunked_body() {
    let payload = exact_json_payload(MAX_PROVIDER_RESPONSE_BYTES);
    let mut raw = b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n".to_vec();
    raw.extend_from_slice(&encode_chunked(&payload, 32 * 1024));
    let (url, handle) = spawn_raw_http_server(raw);

    let result = tauri::async_runtime::block_on(async {
        let client = reqwest::Client::new();
        let response = client.get(&url).send().await.expect("local GET succeeds");
        read_json_bounded(response, MAX_PROVIDER_RESPONSE_BYTES).await
    });
    handle.join().expect("server thread finished");

    let value = result.expect("exact 2 MiB chunked JSON should be accepted");
    assert_eq!(
        value["ok"].as_str().map(str::len),
        Some(MAX_PROVIDER_RESPONSE_BYTES - r#"{"ok":""}"#.len())
    );
}

#[test]
fn response_size_guard_rejects_chunked_body_over_limit_by_one_byte() {
    let payload = exact_json_payload(MAX_PROVIDER_RESPONSE_BYTES + 1);
    let mut raw = b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n".to_vec();
    raw.extend_from_slice(&encode_chunked(&payload, 32 * 1024));
    let (url, handle) = spawn_raw_http_server(raw);

    let result = tauri::async_runtime::block_on(async {
        let client = reqwest::Client::new();
        let response = client.get(&url).send().await.expect("local GET succeeds");
        read_json_bounded(response, MAX_PROVIDER_RESPONSE_BYTES).await
    });
    handle.join().expect("server thread finished");

    assert!(matches!(result, Err(AiGatewayError::ResponseTooLarge)));
}

#[test]
fn response_size_guard_rejects_oversized_content_length_header() {
    let mut raw = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        MAX_PROVIDER_RESPONSE_BYTES + 1
    )
    .into_bytes();
    raw.extend_from_slice(b"{}");
    let (url, handle) = spawn_raw_http_server(raw);

    let result = tauri::async_runtime::block_on(async {
        let client = reqwest::Client::new();
        let response = client.get(&url).send().await.expect("local GET succeeds");
        read_json_bounded(response, MAX_PROVIDER_RESPONSE_BYTES).await
    });
    handle.join().expect("server thread finished");

    assert!(matches!(result, Err(AiGatewayError::ResponseTooLarge)));
}

#[test]
fn provider_errors_do_not_leak_raw_body_or_secrets() {
    let secret = "FAKE_TEST_SECRET_VALUE_98765";
    let body = format!(r#"{{"error":{{"message":"leaked {secret}"}}}}"#);
    let raw = format!(
        "HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    )
    .into_bytes();
    let (url, handle) = spawn_raw_http_server(raw);

    let err = tauri::async_runtime::block_on(async {
        let client = reqwest::Client::new();
        send_json(client.post(&url).bearer_auth(secret)).await
    })
    .expect_err("401 should fail");
    handle.join().expect("server thread finished");

    assert!(matches!(err, AiGatewayError::Unauthorized));
    assert!(!err.to_string().contains(secret));
    assert!(!err.to_string().contains("leaked"));

    let raw_500 = format!(
        "HTTP/1.1 500 Internal Server Error\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        secret.len(),
        secret
    )
    .into_bytes();
    let (url_500, handle_500) = spawn_raw_http_server(raw_500);

    let err_500 = tauri::async_runtime::block_on(async {
        let client = reqwest::Client::new();
        send_json(client.post(&url_500)).await
    })
    .expect_err("500 should fail");
    handle_500.join().expect("server thread finished");

    assert!(matches!(err_500, AiGatewayError::ProviderRejected(500)));
    assert!(!err_500.to_string().contains(secret));
}

#[test]
fn response_body_read_timeout_maps_to_timeout_error() {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback test server");
    let addr = listener.local_addr().expect("read loopback addr");
    let (done_tx, done_rx) = mpsc::channel::<()>();

    let handle = thread::spawn(move || {
        if let Ok((mut stream, _)) = listener.accept() {
            let mut req_buf = [0u8; 2048];
            let _ = stream.read(&mut req_buf);
            // Send 200 OK headers and one incomplete chunk immediately so send() succeeds,
            // then stall while reading the rest of the chunked body.
            let partial = b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n10\r\n{\"ok\":\"partial";
            let _ = stream.write_all(partial);
            let _ = stream.flush();
            let _ = done_rx.recv_timeout(Duration::from_secs(2));
        }
    });

    let url = format!("http://{addr}/slow-body");
    let result = tauri::async_runtime::block_on(async {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_millis(150))
            .build()
            .expect("build test client");
        let response = client
            .get(&url)
            .send()
            .await
            .expect("headers should arrive before timeout");
        read_json_bounded(response, MAX_PROVIDER_RESPONSE_BYTES).await
    });

    let _ = done_tx.send(());
    handle.join().expect("server thread finished");

    assert!(matches!(result, Err(AiGatewayError::Timeout)));
}

#[test]
fn gateway_initializes_without_network_or_api_key() {
    let gateway = AiGateway::new();
    assert!(gateway.is_ok());
}

#[test]
fn gemini_api_key_header_is_sensitive_and_debug_redacted() {
    let secret = "fake-gemini-secret-key-987654";
    let header_value =
        gemini::build_api_key_header(secret).expect("valid ASCII API key should build header");

    assert!(header_value.is_sensitive());
    let debug_repr = format!("{header_value:?}");
    assert_eq!(debug_repr, "Sensitive");
    assert!(!debug_repr.contains(secret));

    let request = reqwest::Client::new()
        .post(gemini::ENDPOINT)
        .header("x-goog-api-key", header_value)
        .build()
        .expect("request should build with sensitive header");
    let attached = request
        .headers()
        .get("x-goog-api-key")
        .expect("x-goog-api-key header must be present");
    assert!(attached.is_sensitive());
    assert_eq!(format!("{attached:?}"), "Sensitive");
    assert!(!format!("{:?}", request.headers()).contains(secret));
}

#[test]
fn gemini_api_key_header_rejects_invalid_control_bytes_without_leaking() {
    let bad_secret = "bad\nsecret-gemini-value";
    let err = gemini::build_api_key_header(bad_secret).expect_err("newline must be rejected");
    assert!(matches!(err, AiGatewayError::InvalidRequest));
    assert!(!err.to_string().contains("secret-gemini-value"));
    assert!(!format!("{err:?}").contains("secret-gemini-value"));
}

// ───────────────────────── Authoritative Model Registry (ANTIGRAVITY-03C) ─────────────────────────

#[test]
fn every_supported_google_model_id_is_selectable_validates_and_builds_interactions_payload() {
    let expected_google_ids = [
        "gemini-4-hydrogen",
        "gemini-helium",
        "gemini-4-neon",
        "gemini-4-carbon",
        "gemini-3.8-flash",
        "gemini-3.5-flash-lite",
    ];

    let registry = builtin_registry();
    let selectable_google: Vec<&str> = registry
        .selectable_models_for_provider(AiProvider::Google)
        .map(|entry| entry.id)
        .collect();
    assert_eq!(selectable_google.len(), expected_google_ids.len());

    for model_id in expected_google_ids {
        assert!(
            selectable_google.contains(&model_id),
            "expected selectable Google model {model_id}"
        );
        let entry = registry
            .validate_selection(AiProvider::Google, model_id)
            .expect("supported Google model must validate");
        assert!(entry.is_selectable());
        assert_eq!(entry.transport, ProviderTransport::GeminiInteractionsV1Beta);

        let mut request = sample_request(AiProvider::Google);
        request.model = model_id.to_owned();
        assert!(
            validate_request(&request).is_ok(),
            "gateway validate_request must accept {model_id}"
        );
        let payload = gemini::build_payload(&request);
        assert_eq!(payload["model"], model_id);
        assert_eq!(payload["store"], false);
    }
}

#[test]
fn every_supported_nvidia_model_id_is_selectable_validates_and_builds_chat_completions_payload() {
    let expected_nvidia_ids = [
        "nvidia/nemotron-3.5-bolt-e4b",
        "nvidia/nemotron-3.5-lightning-30b-a3b",
        "nvidia/nemotron-3.5-super-vl-120b-a12b",
        "nvidia/nemotron-3-ultra-550b-a55b",
    ];

    let registry = builtin_registry();
    let selectable_nvidia: Vec<&str> = registry
        .selectable_models_for_provider(AiProvider::Nvidia)
        .map(|entry| entry.id)
        .collect();
    assert_eq!(selectable_nvidia.len(), expected_nvidia_ids.len());

    for model_id in expected_nvidia_ids {
        assert!(
            selectable_nvidia.contains(&model_id),
            "expected selectable NVIDIA model {model_id}"
        );
        let entry = registry
            .validate_selection(AiProvider::Nvidia, model_id)
            .expect("supported NVIDIA model must validate");
        assert!(entry.is_selectable());
        assert_eq!(
            entry.transport,
            ProviderTransport::NvidiaNimChatCompletionsV1
        );

        let mut request = sample_request(AiProvider::Nvidia);
        request.model = model_id.to_owned();
        assert!(
            validate_request(&request).is_ok(),
            "gateway validate_request must accept {model_id}"
        );
        let payload = nvidia::build_payload(&request);
        assert_eq!(payload["model"], model_id);
        assert_eq!(payload["stream"], false);
    }
}

#[test]
fn provider_model_mismatch_is_rejected_fail_closed_for_all_registered_models() {
    let registry = builtin_registry();
    for entry in registry.all_entries() {
        let wrong_provider = match entry.provider {
            AiProvider::Google => AiProvider::Nvidia,
            AiProvider::Nvidia => AiProvider::Google,
        };
        let mut request = sample_request(wrong_provider);
        request.model = entry.id.to_owned();
        let err = validate_request(&request)
            .expect_err("provider/model mismatch must be rejected fail-closed");
        assert!(
            matches!(
                err,
                AiGatewayError::UnsupportedModel(ModelRegistryError::ProviderMismatch)
            ),
            "expected ProviderMismatch for {:?} + {}, got {err:?}",
            wrong_provider,
            entry.id
        );
    }
}

#[test]
fn unknown_models_and_excluded_gemini_4_argon_are_rejected_fail_closed() {
    let registry = builtin_registry();
    // Explicitly confirm deprecated `gemini-4-argon` is not included in the catalog.
    assert!(registry.get("gemini-4-argon").is_none());
    assert!(!registry
        .selectable_models()
        .any(|entry| entry.id == "gemini-4-argon"));

    for (provider, unknown_id) in [
        (AiProvider::Google, "gemini-4-argon"),
        (AiProvider::Google, "gemini-2.0-flash-unknown"),
        (AiProvider::Google, "gpt-4o"),
        (AiProvider::Nvidia, "nvidia/nonexistent-nemotron-9b"),
        (AiProvider::Nvidia, "meta/llama-3.3-70b-instruct"),
    ] {
        let mut request = sample_request(provider);
        request.model = unknown_id.to_owned();
        let err = validate_request(&request).expect_err("unknown model must fail closed");
        assert!(
            matches!(
                err,
                AiGatewayError::UnsupportedModel(ModelRegistryError::UnknownModel)
            ),
            "expected UnknownModel for {provider:?} + {unknown_id}, got {err:?}"
        );
    }
}

#[test]
fn deprecated_models_are_excluded_from_selectable_and_rejected_by_gateway() {
    let registry = builtin_registry();

    // Built-in deprecated NVIDIA hosted endpoint entry is tracked but never selectable.
    let deprecated_nvidia = registry
        .get("nvidia/nemotron-3-super-120b-a12b")
        .expect("deprecated hosted NVIDIA endpoint should be recorded in catalog");
    assert_eq!(
        deprecated_nvidia.lifecycle,
        ModelLifecycleStatus::Deprecated
    );
    assert!(!deprecated_nvidia.is_selectable());
    assert!(!registry
        .selectable_models()
        .any(|entry| entry.id == "nvidia/nemotron-3-super-120b-a12b"));

    let mut nvidia_req = sample_request(AiProvider::Nvidia);
    nvidia_req.model = "nvidia/nemotron-3-super-120b-a12b".to_owned();
    assert!(matches!(
        validate_request(&nvidia_req),
        Err(AiGatewayError::UnsupportedModel(
            ModelRegistryError::ModelDeprecated
        ))
    ));

    // Also verify a custom registry fixture with a Deprecated Google model fails closed.
    let custom_registry = ModelRegistry::from_entries(vec![AiModelDescriptor {
        provider: AiProvider::Google,
        id: "gemini-legacy-deprecated",
        display_name: "Gemini Legacy (Deprecated)",
        family: AiModelFamily::Gemini3_5,
        lifecycle: ModelLifecycleStatus::Deprecated,
        transport: ProviderTransport::GeminiInteractionsV1Beta,
        adapter_compatibility_verified: true,
        provider_capabilities: ProviderModelCapabilities {
            input_modalities: &[ModelModality::Text],
            output_modalities: &[ModelModality::Text],
            context_window_tokens: Some(1_048_576),
            max_output_tokens: Some(65_536),
            reasoning_capability: ProviderReasoningCapability::None,
            supported_reasoning_levels: &[],
        },
        orbit_capabilities: ORBIT_PHASE1_TEXT_CAPABILITIES,
        recommended_task_profiles: &[],
        official_doc_url: "https://ai.google.dev/gemini-api/docs/deprecations",
        verified_on: CATALOG_VERIFIED_ON,
    }])
    .expect("custom deprecated fixture registry should construct");

    assert_eq!(custom_registry.selectable_models().count(), 0);
    let mut google_req = sample_request(AiProvider::Google);
    google_req.model = "gemini-legacy-deprecated".to_owned();
    assert!(matches!(
        validate_request_with_registry(&google_req, &custom_registry),
        Err(AiGatewayError::UnsupportedModel(
            ModelRegistryError::ModelDeprecated
        ))
    ));
}

#[test]
fn disabled_models_are_excluded_from_selectable_and_rejected_by_gateway() {
    let custom_registry = ModelRegistry::from_entries(vec![
        AiModelDescriptor {
            provider: AiProvider::Google,
            id: "gemini-disabled-test",
            display_name: "Gemini Disabled Test",
            family: AiModelFamily::Gemini4,
            lifecycle: ModelLifecycleStatus::Disabled,
            transport: ProviderTransport::GeminiInteractionsV1Beta,
            adapter_compatibility_verified: true,
            provider_capabilities: ProviderModelCapabilities {
                input_modalities: &[ModelModality::Text],
                output_modalities: &[ModelModality::Text],
                context_window_tokens: Some(1_048_576),
                max_output_tokens: Some(65_536),
                reasoning_capability: ProviderReasoningCapability::None,
                supported_reasoning_levels: &[],
            },
            orbit_capabilities: ORBIT_PHASE1_TEXT_CAPABILITIES,
            recommended_task_profiles: &[],
            official_doc_url: "https://ai.google.dev/gemini-api/docs/models",
            verified_on: CATALOG_VERIFIED_ON,
        },
        AiModelDescriptor {
            provider: AiProvider::Nvidia,
            id: "nvidia/nemotron-disabled-test",
            display_name: "NVIDIA Disabled Test",
            family: AiModelFamily::NvidiaNemotron3_5,
            lifecycle: ModelLifecycleStatus::Disabled,
            transport: ProviderTransport::NvidiaNimChatCompletionsV1,
            adapter_compatibility_verified: true,
            provider_capabilities: ProviderModelCapabilities {
                input_modalities: &[ModelModality::Text],
                output_modalities: &[ModelModality::Text],
                context_window_tokens: Some(65_536),
                max_output_tokens: None,
                reasoning_capability: ProviderReasoningCapability::ToggleOrTokenBudget,
                supported_reasoning_levels: &[],
            },
            orbit_capabilities: ORBIT_PHASE1_TEXT_CAPABILITIES,
            recommended_task_profiles: &[],
            official_doc_url: "https://build.nvidia.com/nvidia/nemotron-3.5-bolt-e4b",
            verified_on: CATALOG_VERIFIED_ON,
        },
    ])
    .expect("custom disabled fixture registry should construct");

    assert_eq!(custom_registry.selectable_models().count(), 0);

    for (provider, id) in [
        (AiProvider::Google, "gemini-disabled-test"),
        (AiProvider::Nvidia, "nvidia/nemotron-disabled-test"),
    ] {
        let mut request = sample_request(provider);
        request.model = id.to_owned();
        assert!(matches!(
            validate_request_with_registry(&request, &custom_registry),
            Err(AiGatewayError::UnsupportedModel(
                ModelRegistryError::ModelDisabled
            ))
        ));
    }
}

#[test]
fn duplicate_model_ids_exact_and_case_insensitive_are_rejected_by_registry() {
    let base = *builtin_registry()
        .get("gemini-4-neon")
        .expect("gemini-4-neon exists");

    let exact_dup = ModelRegistry::from_entries(vec![base, base]);
    assert_eq!(exact_dup.unwrap_err(), ModelRegistryError::DuplicateModelId);

    let mut case_variant = base;
    case_variant.id = "Gemini-4-Neon";
    let case_dup = ModelRegistry::from_entries(vec![base, case_variant]);
    assert_eq!(case_dup.unwrap_err(), ModelRegistryError::DuplicateModelId);
}

#[test]
fn registry_metadata_separates_provider_capabilities_from_orbit_text_only_gateway_limits() {
    let registry = builtin_registry();
    assert_eq!(registry.all_entries().len(), 11);
    assert_eq!(registry.selectable_models().count(), 10);

    for entry in registry.all_entries() {
        assert_eq!(entry.verified_on, CATALOG_VERIFIED_ON);
        assert!(entry.official_doc_url.starts_with("https://"));

        // ORBIT operational contract remains strictly text-only without reasoning-level controls
        // and preserves the existing Phase 1 gateway limits.
        assert_eq!(
            entry.orbit_capabilities.operational_input_modalities,
            &[ModelModality::Text]
        );
        assert_eq!(
            entry.orbit_capabilities.operational_output_modalities,
            &[ModelModality::Text]
        );
        assert!(!entry.orbit_capabilities.multimodal_input_operational);
        assert!(!entry.orbit_capabilities.reasoning_level_control_operational);
        assert_eq!(
            entry.orbit_capabilities.gateway_max_input_bytes,
            MAX_TOTAL_INPUT_BYTES
        );
        assert_eq!(
            entry.orbit_capabilities.gateway_max_output_tokens,
            MAX_OUTPUT_TOKENS
        );

        // Multimodal provider entries explicitly distinguish provider capabilities from ORBIT's.
        if entry.provider == AiProvider::Google
            || entry.id == "nvidia/nemotron-3.5-super-vl-120b-a12b"
        {
            assert!(entry
                .provider_capabilities
                .input_modalities
                .contains(&ModelModality::Image));
        }

        // Unverified NVIDIA standalone max output limits remain None rather than invented values.
        if entry.provider == AiProvider::Nvidia {
            assert_eq!(entry.provider_capabilities.max_output_tokens, None);
            assert!(entry
                .provider_capabilities
                .supported_reasoning_levels
                .is_empty());
        } else {
            let expected_max_output = if entry.id == "gemini-4-carbon" {
                Some(32_768)
            } else {
                Some(65_536)
            };
            assert_eq!(
                entry.provider_capabilities.max_output_tokens,
                expected_max_output
            );
            assert!(!entry
                .provider_capabilities
                .supported_reasoning_levels
                .is_empty());
        }
    }

    // Every advisory task profile maps to at least one selectable model (metadata query only).
    for profile in [
        RecommendedTaskProfile::EfficientLightweight,
        RecommendedTaskProfile::GeneralEveryday,
        RecommendedTaskProfile::CodingAndTechnicalAnalysis,
        RecommendedTaskProfile::ComplexReasoning,
        RecommendedTaskProfile::HighestComplexityAnalysis,
    ] {
        assert!(
            registry.selectable_models_for_task(profile).count() >= 1,
            "expected at least one selectable model for advisory profile {profile:?}"
        );
    }

    // Confirm ORBIT gateway output cap (8192) is still enforced even when provider supports 32,768+.
    let mut over_orbit_cap = sample_request(AiProvider::Google);
    over_orbit_cap.model = "gemini-4-carbon".to_owned();
    over_orbit_cap.max_output_tokens = MAX_OUTPUT_TOKENS + 1;
    assert!(matches!(
        validate_request(&over_orbit_cap),
        Err(AiGatewayError::InvalidRequest)
    ));
}

#[test]
fn provider_metadata_accuracy_for_nemotron_super_vl_and_gemini_4_carbon() {
    let registry = builtin_registry();

    // 1. NVIDIA Nemotron 3.5 Super VL hosted endpoint context limit (262,144) vs 1M model card max.
    let super_vl = registry
        .get("nvidia/nemotron-3.5-super-vl-120b-a12b")
        .expect("nemotron-3.5-super-vl-120b-a12b must exist");
    assert_eq!(super_vl.lifecycle, ModelLifecycleStatus::Active);
    assert!(super_vl.is_selectable());
    assert_eq!(
        super_vl.provider_capabilities.context_window_tokens,
        Some(262_144)
    );
    assert_eq!(super_vl.provider_capabilities.max_output_tokens, None);
    assert_eq!(
        super_vl.orbit_capabilities.operational_input_modalities,
        &[ModelModality::Text]
    );
    assert!(!super_vl.orbit_capabilities.multimodal_input_operational);
    assert_eq!(super_vl.orbit_capabilities.gateway_max_output_tokens, 8192);

    // 2. Gemini 4 Carbon non-streaming synchronous max output (32,768).
    let carbon = registry
        .get("gemini-4-carbon")
        .expect("gemini-4-carbon must exist");
    assert!(carbon.is_selectable());
    assert_eq!(
        carbon.provider_capabilities.context_window_tokens,
        Some(1_048_576)
    );
    assert_eq!(carbon.provider_capabilities.max_output_tokens, Some(32_768));
    assert_eq!(carbon.orbit_capabilities.gateway_max_output_tokens, 8192);
    assert!(!carbon.orbit_capabilities.multimodal_input_operational);
    assert!(
        !carbon
            .orbit_capabilities
            .reasoning_level_control_operational
    );

    // 3. Other Gemini 4 / companion models remain unchanged at 65,536 max output and 1,048,576 context.
    for unchanged_id in ["gemini-4-neon", "gemini-helium", "gemini-4-hydrogen"] {
        let entry = registry
            .get(unchanged_id)
            .expect("expected Gemini model in registry");
        assert!(entry.is_selectable());
        assert_eq!(
            entry.provider_capabilities.context_window_tokens,
            Some(1_048_576)
        );
        assert_eq!(
            entry.provider_capabilities.max_output_tokens,
            Some(65_536),
            "expected {unchanged_id} max_output_tokens to remain 65,536"
        );
        assert_eq!(entry.orbit_capabilities.gateway_max_output_tokens, 8192);
    }

    // 4. ORBIT's existing global gateway output cap remains strictly 8,192 for both models.
    assert_eq!(MAX_OUTPUT_TOKENS, 8192);
    for (provider, model_id) in [
        (AiProvider::Google, "gemini-4-carbon"),
        (AiProvider::Nvidia, "nvidia/nemotron-3.5-super-vl-120b-a12b"),
    ] {
        let mut at_cap = sample_request(provider);
        at_cap.model = model_id.to_owned();
        at_cap.max_output_tokens = 8192;
        assert!(validate_request(&at_cap).is_ok());

        let mut over_cap = sample_request(provider);
        over_cap.model = model_id.to_owned();
        over_cap.max_output_tokens = 8193;
        assert!(matches!(
            validate_request(&over_cap),
            Err(AiGatewayError::InvalidRequest)
        ));
    }
}

#[test]
fn provider_transport_incompatibility_and_unverified_adapters_fail_closed() {
    let registry = builtin_registry();
    for entry in registry.selectable_models() {
        assert_eq!(
            entry.transport,
            expected_transport_for_provider(entry.provider)
        );
        assert!(entry.adapter_compatibility_verified);
    }

    // Mismatched transport (NVIDIA model tagged with Gemini transport) and unverified adapter
    // must never be selectable and must fail validation with IncompatibleTransport.
    let mut wrong_transport = *registry
        .get("nvidia/nemotron-3.5-bolt-e4b")
        .expect("bolt exists");
    wrong_transport.id = "nvidia/wrong-transport-test";
    wrong_transport.transport = ProviderTransport::GeminiInteractionsV1Beta;

    let mut unverified_adapter = *registry.get("gemini-4-neon").expect("neon exists");
    unverified_adapter.id = "gemini-unverified-adapter-test";
    unverified_adapter.adapter_compatibility_verified = false;

    let custom = ModelRegistry::from_entries(vec![wrong_transport, unverified_adapter])
        .expect("non-selectable incompatible entries should construct for fail-closed check");

    assert_eq!(custom.selectable_models().count(), 0);

    let mut req_wrong = sample_request(AiProvider::Nvidia);
    req_wrong.model = "nvidia/wrong-transport-test".to_owned();
    assert!(matches!(
        validate_request_with_registry(&req_wrong, &custom),
        Err(AiGatewayError::UnsupportedModel(
            ModelRegistryError::IncompatibleTransport
        ))
    ));

    let mut req_unverified = sample_request(AiProvider::Google);
    req_unverified.model = "gemini-unverified-adapter-test".to_owned();
    assert!(matches!(
        validate_request_with_registry(&req_unverified, &custom),
        Err(AiGatewayError::UnsupportedModel(
            ModelRegistryError::IncompatibleTransport
        ))
    ));
}

#[test]
fn catalog_initialization_and_rejected_requests_perform_zero_network_access() {
    let gateway = AiGateway::new().expect("gateway initializes offline without API keys");
    assert_eq!(gateway.registry().selectable_models().count(), 10);

    // `AiGateway::complete` rejects unregistered/deprecated/mismatched models before loading
    // credentials or attempting any network traffic.
    for (provider, model, expected) in [
        (
            AiProvider::Google,
            "gemini-4-argon",
            ModelRegistryError::UnknownModel,
        ),
        (
            AiProvider::Nvidia,
            "nvidia/nemotron-3-super-120b-a12b",
            ModelRegistryError::ModelDeprecated,
        ),
        (
            AiProvider::Google,
            "nvidia/nemotron-3.5-bolt-e4b",
            ModelRegistryError::ProviderMismatch,
        ),
    ] {
        let mut request = sample_request(provider);
        request.model = model.to_owned();
        let err = tauri::async_runtime::block_on(gateway.complete(request))
            .expect_err("disallowed model must fail before credential store or network");
        assert!(
            matches!(err, AiGatewayError::UnsupportedModel(code) if code == expected),
            "expected UnsupportedModel({expected:?}), got {err:?}"
        );
    }
}

#[test]
fn registry_metadata_and_validation_errors_never_leak_secrets_or_echo_untrusted_model_ids() {
    let secret_like_model = "sk-fake-secret-value-0123456789";
    let mut unknown_req = sample_request(AiProvider::Google);
    unknown_req.model = secret_like_model.to_owned();
    let unknown_err = validate_request(&unknown_req).expect_err("secret-like id must fail");
    assert!(matches!(
        unknown_err,
        AiGatewayError::UnsupportedModel(ModelRegistryError::UnknownModel)
    ));
    assert!(!unknown_err.to_string().contains(secret_like_model));
    assert!(!format!("{unknown_err:?}").contains(secret_like_model));

    let secret_with_spaces = "Bearer sk-fake-secret-value-9876543210";
    let mut invalid_req = sample_request(AiProvider::Nvidia);
    invalid_req.model = secret_with_spaces.to_owned();
    let invalid_err = validate_request(&invalid_req).expect_err("malformed secret must fail");
    assert!(matches!(invalid_err, AiGatewayError::InvalidRequest));
    assert!(!invalid_err.to_string().contains("sk-fake-secret"));
    assert!(!format!("{invalid_err:?}").contains("sk-fake-secret"));

    let serialized = serde_json::to_string(builtin_registry().all_entries())
        .expect("registry metadata serializes cleanly");
    let lower = serialized.to_ascii_lowercase();
    for forbidden in ["api_key", "apikey", "bearer", "authorization", "secret"] {
        assert!(
            !lower.contains(forbidden),
            "registry metadata serialization must not contain {forbidden:?}"
        );
    }
}

// ───────────────────────── Secure Native Inference (ANTIGRAVITY-04) ─────────────────────────

struct AlwaysVerifiedAuthMock;

impl UserPresenceVerifier for AlwaysVerifiedAuthMock {
    fn check_availability(&self) -> VerifierAvailability {
        VerifierAvailability::Available
    }

    fn request_verification(&self, _anchor: WindowAnchor, _prompt: &str) -> VerificationOutcome {
        VerificationOutcome::Verified
    }
}

struct MockApiKeyLoader {
    keys: Mutex<BTreeMap<&'static str, Result<String, AiGatewayError>>>,
    load_calls: AtomicUsize,
}

impl MockApiKeyLoader {
    fn new() -> Self {
        Self {
            keys: Mutex::new(BTreeMap::new()),
            load_calls: AtomicUsize::new(0),
        }
    }

    fn with_keys(google: Option<&str>, nvidia: Option<&str>) -> Arc<Self> {
        let loader = Arc::new(Self::new());
        if let Some(key) = google {
            loader.set_key(AiProvider::Google, Ok(key.to_owned()));
        }
        if let Some(key) = nvidia {
            loader.set_key(AiProvider::Nvidia, Ok(key.to_owned()));
        }
        loader
    }

    fn set_key(&self, provider: AiProvider, result: Result<String, AiGatewayError>) {
        self.keys
            .lock()
            .unwrap()
            .insert(provider.keyring_id(), result);
    }

    fn load_call_count(&self) -> usize {
        self.load_calls.load(Ordering::SeqCst)
    }
}

impl ApiKeyLoader for MockApiKeyLoader {
    fn load_key(&self, provider: AiProvider) -> Result<Zeroizing<String>, AiGatewayError> {
        self.load_calls.fetch_add(1, Ordering::SeqCst);
        let guard = self.keys.lock().unwrap();
        match guard.get(provider.keyring_id()) {
            Some(Ok(key)) => Ok(Zeroizing::new(key.clone())),
            Some(Err(AiGatewayError::CredentialStoreUnavailable)) => {
                Err(AiGatewayError::CredentialStoreUnavailable)
            }
            Some(Err(AiGatewayError::UnsupportedCredentialPlatform)) => {
                Err(AiGatewayError::UnsupportedCredentialPlatform)
            }
            Some(Err(AiGatewayError::MissingCredential)) | None => {
                Err(AiGatewayError::MissingCredential)
            }
            Some(Err(_)) => Err(AiGatewayError::CredentialStoreUnavailable),
        }
    }
}

fn make_auth_controller() -> (Arc<AuthSessionController>, Arc<VirtualClock>) {
    let clock = Arc::new(VirtualClock::new());
    let auth = Arc::new(AuthSessionController::new(
        Arc::new(AlwaysVerifiedAuthMock),
        Arc::clone(&clock) as Arc<dyn Clock>,
    ));
    (auth, clock)
}

fn unlock_with(auth: &AuthSessionController, capabilities: &[NativeCapability]) {
    tauri::async_runtime::block_on(auth.unlock(
        WindowAnchor::test_valid(),
        UnlockRequestDto {
            capabilities: capabilities.to_vec(),
        },
    ))
    .expect("unlock should succeed");
}

fn build_http_response(status: u16, reason: &str, body: &str) -> Vec<u8> {
    format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    )
    .into_bytes()
}

fn spawn_counting_loopback_server(
    responses: Vec<(u16, &'static str, String)>,
) -> (
    String,
    Arc<AtomicUsize>,
    Arc<Mutex<Vec<String>>>,
    thread::JoinHandle<()>,
) {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback inference server");
    let addr = listener.local_addr().expect("read loopback addr");
    let hit_count = Arc::new(AtomicUsize::new(0));
    let captured_requests = Arc::new(Mutex::new(Vec::new()));
    let hits_bg = Arc::clone(&hit_count);
    let captured_bg = Arc::clone(&captured_requests);

    let handle = thread::spawn(move || {
        for (status, reason, body) in responses {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).unwrap_or(0);
                let raw_req = String::from_utf8_lossy(&buf[..n]).into_owned();
                captured_bg.lock().unwrap().push(raw_req);
                hits_bg.fetch_add(1, Ordering::SeqCst);
                let raw_resp = build_http_response(status, reason, &body);
                let _ = stream.write_all(&raw_resp);
                let _ = stream.flush();
            }
        }
    });

    (
        format!("http://{addr}/endpoint"),
        hit_count,
        captured_requests,
        handle,
    )
}

fn spawn_stalled_loopback_server(
    expected_connections: usize,
    response_body: String,
) -> (
    String,
    mpsc::Receiver<String>,
    mpsc::Sender<()>,
    Arc<AtomicUsize>,
    thread::JoinHandle<()>,
) {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind stalled loopback server");
    let addr = listener.local_addr().expect("read stalled loopback addr");
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let release_rx = Arc::new(Mutex::new(release_rx));
    let hit_count = Arc::new(AtomicUsize::new(0));
    let hits_bg = Arc::clone(&hit_count);

    let handle = thread::spawn(move || {
        let mut workers = Vec::with_capacity(expected_connections);
        for _ in 0..expected_connections {
            if let Ok((mut stream, _)) = listener.accept() {
                let entered_tx = entered_tx.clone();
                let release_rx = Arc::clone(&release_rx);
                let body = response_body.clone();
                let hits = Arc::clone(&hits_bg);
                workers.push(thread::spawn(move || {
                    let mut buf = [0u8; 4096];
                    let n = stream.read(&mut buf).unwrap_or(0);
                    let raw_req = String::from_utf8_lossy(&buf[..n]).into_owned();
                    hits.fetch_add(1, Ordering::SeqCst);
                    let _ = entered_tx.send(raw_req);
                    let _ = release_rx
                        .lock()
                        .unwrap()
                        .recv_timeout(Duration::from_secs(5));
                    let raw_resp = build_http_response(200, "OK", &body);
                    let _ = stream.write_all(&raw_resp);
                    let _ = stream.flush();
                }));
            }
        }
        for w in workers {
            let _ = w.join();
        }
    });

    (
        format!("http://{addr}/stalled"),
        entered_rx,
        release_tx,
        hit_count,
        handle,
    )
}

fn gemini_ok_body(text: &str) -> String {
    json!({
        "id": "interaction_test_01",
        "output_text": text,
        "usage": {
            "total_input_tokens": 14,
            "total_output_tokens": 9,
            "total_tokens": 23
        }
    })
    .to_string()
}

fn nvidia_ok_body(model: &str, text: &str) -> String {
    json!({
        "id": "chatcmpl_test_01",
        "model": model,
        "choices": [{
            "message": { "role": "assistant", "content": text }
        }],
        "usage": {
            "prompt_tokens": 11,
            "completion_tokens": 6,
            "total_tokens": 17
        }
    })
    .to_string()
}

#[test]
fn csp_policy_and_production_html_have_no_unsafe_inline_scripts() {
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let tauri_conf_raw = std::fs::read_to_string(manifest_dir.join("tauri.conf.json"))
        .expect("read tauri.conf.json");
    let tauri_conf: serde_json::Value =
        serde_json::from_str(&tauri_conf_raw).expect("parse tauri.conf.json");
    let csp = tauri_conf["app"]["security"]["csp"]
        .as_str()
        .expect("app.security.csp must be present");

    let directives: BTreeMap<&str, &str> = csp
        .split(';')
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .map(|part| {
            let mut split = part.splitn(2, char::is_whitespace);
            let name = split.next().expect("directive name");
            let value = split.next().unwrap_or("").trim();
            (name, value)
        })
        .collect();

    // `script-src` MUST be strictly `'self'` (no `'unsafe-inline'`, no `'unsafe-eval'`, no remote origins).
    let script_src = directives
        .get("script-src")
        .copied()
        .expect("script-src directive must exist");
    assert_eq!(script_src, "'self'");
    assert!(!script_src.contains("unsafe-inline"));
    assert!(!script_src.contains("unsafe-eval"));

    // Preserve required style-src and ensure other directives are not weakened.
    assert_eq!(directives.get("default-src"), Some(&"'self'"));
    assert_eq!(directives.get("style-src"), Some(&"'self' 'unsafe-inline'"));
    assert_eq!(directives.get("img-src"), Some(&"'self' data: blob:"));
    assert_eq!(directives.get("font-src"), Some(&"'self'"));
    assert_eq!(directives.get("connect-src"), Some(&"'self' blob:"));
    assert_eq!(directives.get("worker-src"), Some(&"'self'"));
    assert_eq!(directives.get("frame-src"), Some(&"'none'"));
    assert_eq!(directives.get("base-uri"), Some(&"'self'"));

    let repo_root = manifest_dir.parent().expect("repo root");
    let public_init = repo_root.join("public").join("theme-init.js");
    let dist_init = repo_root.join("dist").join("theme-init.js");
    assert!(
        public_init.is_file(),
        "public/theme-init.js must exist to replace inline init script"
    );
    assert!(
        dist_init.is_file(),
        "dist/theme-init.js must be emitted by npm run build"
    );

    for html_path in [
        repo_root.join("index.html"),
        repo_root.join("dist").join("index.html"),
    ] {
        let html = std::fs::read_to_string(&html_path)
            .unwrap_or_else(|e| panic!("failed to read {}: {e}", html_path.display()));
        let mut cursor = html.as_str();
        let mut script_count = 0usize;
        while let Some(open_idx) = cursor.find("<script") {
            let after_open = &cursor[open_idx..];
            let gt_idx = after_open
                .find('>')
                .expect("script opening tag must close with '>'");
            let open_tag = &after_open[..=gt_idx];
            let rest = &after_open[gt_idx + 1..];
            let close_idx = rest
                .find("</script>")
                .expect("script tag must have closing </script>");
            let inner_body = rest[..close_idx].trim();

            assert!(
                open_tag.contains("src=\"/"),
                "script tag in {} must load a local 'self' asset, got {open_tag}",
                html_path.display()
            );
            assert!(
                inner_body.is_empty(),
                "inline script body is forbidden in {}: found {inner_body:?}",
                html_path.display()
            );
            script_count += 1;
            cursor = &rest[close_idx + "</script>".len()..];
        }
        assert!(
            script_count >= 2,
            "expected theme-init.js and module entry script in {}",
            html_path.display()
        );
    }
}

#[test]
fn ai_chat_complete_request_rejects_unknown_fields_and_command_metadata_has_no_secret_args() {
    let valid_json = json!({
        "provider": "google",
        "model": "gemini-4-neon",
        "messages": [{ "role": "user", "content": "Hello" }],
        "max_output_tokens": 256,
        "temperature": 0.2
    });
    assert!(serde_json::from_value::<AiChatRequest>(valid_json).is_ok());

    for (extra_key, extra_val) in [
        ("profile", json!("advanced")),
        ("isAdvanced", json!(true)),
        ("endpoint", json!("https://attacker.example/v1")),
        ("base_url", json!("https://attacker.example")),
        ("api_key", json!("sk-fake-secret-0123456789")),
        ("token", json!("forged-token")),
        ("thinking_level", json!("high")),
        ("images", json!(["data:image/png;base64,AAAA"])),
    ] {
        let mut obj = json!({
            "provider": "google",
            "model": "gemini-4-neon",
            "messages": [{ "role": "user", "content": "Hello" }],
            "max_output_tokens": 256,
            "temperature": 0.2
        });
        obj.as_object_mut()
            .unwrap()
            .insert(extra_key.to_owned(), extra_val);
        assert!(
            serde_json::from_value::<AiChatRequest>(obj).is_err(),
            "AiChatRequest must reject unknown field {extra_key:?}"
        );
    }

    let bad_message = json!({
        "provider": "google",
        "model": "gemini-4-neon",
        "messages": [{ "role": "user", "content": "Hello", "image_url": "https://evil.example/x.png" }],
        "max_output_tokens": 256,
        "temperature": 0.2
    });
    assert!(serde_json::from_value::<AiChatRequest>(bad_message).is_err());

    let [meta] = ai_command_metadata_for_test();
    assert_eq!(meta.name, "ai_chat_complete");
    assert_eq!(meta.arguments, &["window", "service", "request"]);
    for forbidden in [
        "api_key", "apiKey", "secret", "endpoint", "base_url", "token",
    ] {
        assert!(!meta.arguments.contains(&forbidden));
    }
}

#[test]
fn inference_rejects_locked_session_and_missing_ai_inference_capability_without_touching_vault_or_budget(
) {
    let (auth, _clock) = make_auth_controller();
    let loader = MockApiKeyLoader::with_keys(
        Some("fake-google-key-0123456789"),
        Some("fake-nvidia-key-0123456789"),
    );
    let gateway = Arc::new(AiGateway::new().expect("gateway"));
    let service = AiInferenceService::new(
        Arc::clone(&auth),
        gateway,
        Arc::clone(&loader) as Arc<dyn ApiKeyLoader>,
    );

    // 1. Locked session fails closed with Locked, zero key loads, zero budget mutations.
    let err = tauri::async_runtime::block_on(service.complete(sample_request(AiProvider::Google)))
        .expect_err("locked session must fail");
    assert_eq!(err, AiInferenceError::Locked);
    assert_eq!(loader.load_call_count(), 0);
    assert_eq!(auth.snapshot_budget_counts_for_test(), (None, 0));

    // 2. Session unlocked with ONLY AiProviderManage fails with CapabilityDenied, zero key loads, zero budget mutations.
    unlock_with(&auth, &[NativeCapability::AiProviderManage]);
    let (_, last_used_before, _) = auth.snapshot_timestamps_for_test();
    let cap_err =
        tauri::async_runtime::block_on(service.complete(sample_request(AiProvider::Google)))
            .expect_err("missing AiInference capability must fail");
    assert_eq!(cap_err, AiInferenceError::CapabilityDenied);
    assert_eq!(loader.load_call_count(), 0);
    assert_eq!(auth.snapshot_timestamps_for_test().1, last_used_before);
    assert_eq!(
        auth.snapshot_budget_counts_for_test(),
        (Some((0, 0, 0, 0)), 0)
    );
}

#[test]
fn inference_rejects_invalid_model_provider_and_bounds_before_budget_or_credentials() {
    let (auth, _clock) = make_auth_controller();
    unlock_with(&auth, &[NativeCapability::AiInference]);
    let loader = MockApiKeyLoader::with_keys(
        Some("fake-google-key-0123456789"),
        Some("fake-nvidia-key-0123456789"),
    );
    let gateway = Arc::new(AiGateway::new().expect("gateway"));
    let service = AiInferenceService::new(
        Arc::clone(&auth),
        gateway,
        Arc::clone(&loader) as Arc<dyn ApiKeyLoader>,
    );

    let cases = [
        (
            AiProvider::Google,
            "nvidia/nemotron-3.5-bolt-e4b",
            AiInferenceError::UnsupportedModel,
        ),
        (
            AiProvider::Nvidia,
            "gemini-4-neon",
            AiInferenceError::UnsupportedModel,
        ),
        (
            AiProvider::Google,
            "gemini-4-argon",
            AiInferenceError::UnsupportedModel,
        ),
        (
            AiProvider::Nvidia,
            "nvidia/nemotron-3-super-120b-a12b",
            AiInferenceError::UnsupportedModel,
        ),
    ];

    for (provider, model, expected_err) in cases {
        let mut req = sample_request(provider);
        req.model = model.to_owned();
        let err = tauri::async_runtime::block_on(service.complete(req))
            .expect_err("invalid model/provider must fail");
        assert_eq!(err, expected_err);
    }

    let mut over_cap = sample_request(AiProvider::Google);
    over_cap.max_output_tokens = MAX_OUTPUT_TOKENS + 1;
    assert_eq!(
        tauri::async_runtime::block_on(service.complete(over_cap)).unwrap_err(),
        AiInferenceError::InvalidRequest
    );

    assert_eq!(loader.load_call_count(), 0);
    assert_eq!(
        auth.snapshot_budget_counts_for_test(),
        (Some((0, 0, 0, 0)), 0)
    );
}

#[test]
fn inference_handles_missing_and_unavailable_credentials_without_network_and_releases_concurrency()
{
    let (auth, _clock) = make_auth_controller();
    unlock_with(&auth, &[NativeCapability::AiInference]);
    let loader = Arc::new(MockApiKeyLoader::new());
    loader.set_key(AiProvider::Google, Err(AiGatewayError::MissingCredential));
    loader.set_key(
        AiProvider::Nvidia,
        Err(AiGatewayError::CredentialStoreUnavailable),
    );

    let (url, hits, _captured, _handle) = spawn_counting_loopback_server(Vec::new());
    let gateway =
        Arc::new(AiGateway::new_loopback_for_test(url.clone(), url).expect("loopback gateway"));
    let service = AiInferenceService::new(
        Arc::clone(&auth),
        gateway,
        Arc::clone(&loader) as Arc<dyn ApiKeyLoader>,
    );

    assert_eq!(
        tauri::async_runtime::block_on(service.complete(sample_request(AiProvider::Google)))
            .unwrap_err(),
        AiInferenceError::MissingCredential
    );
    assert_eq!(
        tauri::async_runtime::block_on(service.complete(sample_request(AiProvider::Nvidia)))
            .unwrap_err(),
        AiInferenceError::CredentialStoreUnavailable
    );
    assert_eq!(hits.load(Ordering::SeqCst), 0);
    assert_eq!(loader.load_call_count(), 2);

    // Concurrency slot is always released (`in_flight == 0`).
    let (budget, count_24h) = auth.snapshot_budget_counts_for_test();
    assert_eq!(budget.unwrap().2, 0);
    assert_eq!(count_24h, 2);
}

#[test]
fn inference_end_to_end_loopback_succeeds_for_google_and_nvidia_and_updates_last_used_at() {
    let (auth, clock) = make_auth_controller();
    unlock_with(
        &auth,
        &[
            NativeCapability::AiInference,
            NativeCapability::AiProviderManage,
        ],
    );
    let (_, initial_last_used, initial_step_up) = auth.snapshot_timestamps_for_test();
    clock.advance(Duration::from_secs(45));

    let google_secret = "fake-google-secret-key-alpha-012345";
    let nvidia_secret = "fake-nvidia-secret-key-beta-6789012";
    let loader = MockApiKeyLoader::with_keys(Some(google_secret), Some(nvidia_secret));

    let (google_url, google_hits, google_reqs, google_handle) =
        spawn_counting_loopback_server(vec![(200, "OK", gemini_ok_body("Hello from Gemini!"))]);
    let (nvidia_url, nvidia_hits, nvidia_reqs, nvidia_handle) =
        spawn_counting_loopback_server(vec![(
            200,
            "OK",
            nvidia_ok_body("nvidia/nemotron-3.5-bolt-e4b", "Hello from NVIDIA!"),
        )]);

    let gateway =
        Arc::new(AiGateway::new_loopback_for_test(google_url, nvidia_url).expect("loopback"));
    let service = AiInferenceService::new(
        Arc::clone(&auth),
        gateway,
        Arc::clone(&loader) as Arc<dyn ApiKeyLoader>,
    );

    let g_resp =
        tauri::async_runtime::block_on(service.complete(sample_request(AiProvider::Google)))
            .expect("Google loopback inference succeeds");
    assert_eq!(g_resp.provider, AiProvider::Google);
    assert_eq!(g_resp.model, "gemini-4-neon");
    assert_eq!(g_resp.text, "Hello from Gemini!");
    assert_eq!(g_resp.usage.output_tokens, Some(9));
    let g_json = serde_json::to_string(&g_resp).expect("serialize response");
    assert!(!g_json.contains(google_secret));

    let mut n_req = sample_request(AiProvider::Nvidia);
    n_req.model = "nvidia/nemotron-3.5-bolt-e4b".to_owned();
    let n_resp = tauri::async_runtime::block_on(service.complete(n_req))
        .expect("NVIDIA loopback inference succeeds");
    assert_eq!(n_resp.provider, AiProvider::Nvidia);
    assert_eq!(n_resp.model, "nvidia/nemotron-3.5-bolt-e4b");
    assert_eq!(n_resp.text, "Hello from NVIDIA!");
    let n_json = serde_json::to_string(&n_resp).expect("serialize response");
    assert!(!n_json.contains(nvidia_secret));

    google_handle.join().expect("google loopback finished");
    nvidia_handle.join().expect("nvidia loopback finished");
    assert_eq!(google_hits.load(Ordering::SeqCst), 1);
    assert_eq!(nvidia_hits.load(Ordering::SeqCst), 1);

    // Verify expected provider auth headers were transmitted to the provider endpoints.
    let g_raw = &google_reqs.lock().unwrap()[0];
    assert!(g_raw.to_ascii_lowercase().contains("x-goog-api-key:"));
    let n_raw = &nvidia_reqs.lock().unwrap()[0];
    assert!(n_raw
        .to_ascii_lowercase()
        .contains("authorization: bearer "));

    // `last_used_at` advanced, while `step_up_verified_at` was NOT extended.
    let (_, updated_last_used, updated_step_up) = auth.snapshot_timestamps_for_test();
    assert!(updated_last_used > initial_last_used);
    assert_eq!(updated_step_up, initial_step_up);
}

#[test]
fn inference_enforces_rate_limits_budget_exhaustion_and_no_refund_on_provider_failure() {
    let (auth, clock) = make_auth_controller();
    unlock_with(&auth, &[NativeCapability::AiInference]);
    let loader = MockApiKeyLoader::with_keys(Some("fake-google-key-0123456789"), None);

    // 1. Provider HTTP 500 failure must NOT refund reserved session requests or output tokens.
    let mut responses = vec![(
        500,
        "Internal Server Error",
        r#"{"error":"boom"}"#.to_owned(),
    )];
    for _ in 1..MAX_REQUESTS_PER_MINUTE {
        responses.push((200, "OK", gemini_ok_body("ok")));
    }
    // Plus 13 more requests after advancing 60s to exhaust the 200,000 output token budget
    // (12 * 8192 = 98,304 + 12 * 8192 = 196,608; 25th request of 8192 exceeds 200,000!).
    for _ in 0..MAX_REQUESTS_PER_MINUTE {
        responses.push((200, "OK", gemini_ok_body("ok")));
    }

    let (url, hits, _reqs, handle) = spawn_counting_loopback_server(responses);
    let gateway = Arc::new(AiGateway::new_loopback_for_test(url.clone(), url).expect("loopback"));
    let service = AiInferenceService::new(
        Arc::clone(&auth),
        gateway,
        Arc::clone(&loader) as Arc<dyn ApiKeyLoader>,
    );

    let mut req = sample_request(AiProvider::Google);
    req.max_output_tokens = MAX_OUTPUT_TOKENS; // 8,192

    // First request returns HTTP 500 -> ProviderRejected { status: 500 }, budget NOT refunded!
    assert_eq!(
        tauri::async_runtime::block_on(service.complete(req.clone())).unwrap_err(),
        AiInferenceError::ProviderRejected { status: 500 }
    );
    let (budget_after_fail, count_24h) = auth.snapshot_budget_counts_for_test();
    assert_eq!(budget_after_fail, Some((1, 8192, 0, 1)));
    assert_eq!(count_24h, 1);

    // Remaining 11 requests fill the 12/min rate limit window.
    for _ in 1..MAX_REQUESTS_PER_MINUTE {
        tauri::async_runtime::block_on(service.complete(req.clone()))
            .expect("within 12/min window");
    }

    // 13th request in same 60s window fails locally without hitting loopback server.
    let rate_err = tauri::async_runtime::block_on(service.complete(req.clone()))
        .expect_err("13th request within 60s must be rate limited");
    assert!(matches!(
        rate_err,
        AiInferenceError::RateLimitedLocal { retry_after_secs } if retry_after_secs >= 1
    ));
    assert_eq!(hits.load(Ordering::SeqCst), MAX_REQUESTS_PER_MINUTE);

    // Advance 60s -> next 12 requests succeed (total reserved: 24 * 8192 = 196,608 tokens).
    clock.advance(RATE_LIMIT_WINDOW);
    for _ in 0..MAX_REQUESTS_PER_MINUTE {
        tauri::async_runtime::block_on(service.complete(req.clone()))
            .expect("second minute batch succeeds");
    }
    clock.advance(RATE_LIMIT_WINDOW);

    // 25th request asking for 8,192 tokens exceeds 200,000 session token budget -> SessionBudgetExhausted!
    assert_eq!(
        tauri::async_runtime::block_on(service.complete(req.clone())).unwrap_err(),
        AiInferenceError::SessionBudgetExhausted
    );
    let status = tauri::async_runtime::block_on(auth.status());
    assert_eq!(
        status.remaining_session_output_tokens,
        Some(MAX_SESSION_OUTPUT_TOKENS - 24 * u64::from(MAX_OUTPUT_TOKENS))
    );
    assert_eq!(
        status.remaining_session_requests,
        Some(MAX_SESSION_REQUESTS - 24)
    );

    handle.join().expect("server thread finished");
    assert_eq!(hits.load(Ordering::SeqCst), 24);
}

#[test]
fn inference_enforces_250_requests_per_24h_across_reunlocks_and_100_per_session() {
    let (auth, clock) = make_auth_controller();
    let loader = MockApiKeyLoader::with_keys(Some("fake-google-key-0123456789"), None);
    let responses = (0..MAX_REQUESTS_PER_24H)
        .map(|_| (200, "OK", gemini_ok_body("ok")))
        .collect();
    let (url, hits, _reqs, handle) = spawn_counting_loopback_server(responses);
    let gateway = Arc::new(AiGateway::new_loopback_for_test(url.clone(), url).expect("loopback"));
    let service = AiInferenceService::new(
        Arc::clone(&auth),
        gateway,
        Arc::clone(&loader) as Arc<dyn ApiKeyLoader>,
    );

    let mut req = sample_request(AiProvider::Google);
    req.max_output_tokens = 100;

    let mut total = 0usize;
    while total < MAX_REQUESTS_PER_24H {
        unlock_with(&auth, &[NativeCapability::AiInference]);
        let batch = (MAX_REQUESTS_PER_24H - total).min(MAX_SESSION_REQUESTS as usize);
        for i in 0..batch {
            if i > 0 && i % MAX_REQUESTS_PER_MINUTE == 0 {
                clock.advance(RATE_LIMIT_WINDOW);
            }
            tauri::async_runtime::block_on(service.complete(req.clone()))
                .expect("within session and 24h cap");
            total += 1;
        }
        if total < MAX_REQUESTS_PER_24H {
            clock.advance(RATE_LIMIT_WINDOW);
            assert_eq!(
                tauri::async_runtime::block_on(service.complete(req.clone())).unwrap_err(),
                AiInferenceError::SessionBudgetExhausted
            );
            let _ = tauri::async_runtime::block_on(auth.lock());
        }
    }

    // 251st request within 24h fails with RateLimitedLocal even after advancing 60s and re-unlocking.
    clock.advance(RATE_LIMIT_WINDOW);
    let _ = tauri::async_runtime::block_on(auth.lock());
    unlock_with(&auth, &[NativeCapability::AiInference]);
    assert!(matches!(
        tauri::async_runtime::block_on(service.complete(req)),
        Err(AiInferenceError::RateLimitedLocal { retry_after_secs }) if retry_after_secs >= 1
    ));

    handle.join().expect("24h loopback server finished");
    assert_eq!(hits.load(Ordering::SeqCst), MAX_REQUESTS_PER_24H);
}

#[test]
fn inference_enforces_max_2_concurrent_requests_and_releases_slot_on_task_abort_without_refund() {
    let (auth, _clock) = make_auth_controller();
    unlock_with(&auth, &[NativeCapability::AiInference]);
    let loader = MockApiKeyLoader::with_keys(Some("fake-google-key-0123456789"), None);

    // 3 accepted connections total: 2 initial concurrent + 1 replacement after aborting task 1.
    let (url, entered_rx, release_tx, hits, handle) =
        spawn_stalled_loopback_server(3, gemini_ok_body("concurrent-ok"));
    let gateway = Arc::new(AiGateway::new_loopback_for_test(url.clone(), url).expect("loopback"));
    let service = Arc::new(AiInferenceService::new(
        Arc::clone(&auth),
        gateway,
        Arc::clone(&loader) as Arc<dyn ApiKeyLoader>,
    ));

    let s1 = Arc::clone(&service);
    let t1 = tauri::async_runtime::spawn(async move {
        s1.complete(sample_request(AiProvider::Google)).await
    });
    let s2 = Arc::clone(&service);
    let t2 = tauri::async_runtime::spawn(async move {
        s2.complete(sample_request(AiProvider::Google)).await
    });

    // Wait until both concurrent requests have reached the loopback server.
    entered_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("request 1 reached server");
    entered_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("request 2 reached server");
    assert_eq!(
        auth.snapshot_budget_counts_for_test().0.unwrap().2,
        MAX_CONCURRENT_REQUESTS
    );

    // 3rd simultaneous request MUST fail immediately with RateLimitedLocal without hitting server.
    assert_eq!(
        tauri::async_runtime::block_on(service.complete(sample_request(AiProvider::Google)))
            .unwrap_err(),
        AiInferenceError::RateLimitedLocal {
            retry_after_secs: 1
        }
    );
    assert_eq!(hits.load(Ordering::SeqCst), 2);

    // Abort/drop task 1 -> `InferenceLease::drop` frees concurrency slot (2 -> 1) WITHOUT refunding budget!
    t1.abort();
    assert!(tauri::async_runtime::block_on(t1).is_err());
    let (budget_after_abort, count_24h) = auth.snapshot_budget_counts_for_test();
    assert_eq!(budget_after_abort, Some((2, 2048, 1, 2)));
    assert_eq!(count_24h, 2);

    // A 3rd request can now occupy the freed concurrency slot.
    let s3 = Arc::clone(&service);
    let t3 = tauri::async_runtime::spawn(async move {
        s3.complete(sample_request(AiProvider::Google)).await
    });
    entered_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("request 3 entered freed slot");

    // Release all stalled connections.
    for _ in 0..3 {
        let _ = release_tx.send(());
    }
    assert_eq!(
        tauri::async_runtime::block_on(t2)
            .expect("t2 joined")
            .expect("t2 succeeded")
            .text,
        "concurrent-ok"
    );
    assert_eq!(
        tauri::async_runtime::block_on(t3)
            .expect("t3 joined")
            .expect("t3 succeeded")
            .text,
        "concurrent-ok"
    );
    handle.join().expect("stalled server joined");
    assert_eq!(
        auth.snapshot_budget_counts_for_test(),
        (Some((3, 3072, 0, 3)), 3)
    );
}

#[test]
fn inference_cancels_locally_on_lock_downgrade_and_window_close_without_delivering_or_refunding() {
    #[derive(Clone, Copy)]
    enum RevokeTrigger {
        Lock,
        Downgrade,
        WindowCloseRequested,
        WindowDestroyed,
    }

    for trigger in [
        RevokeTrigger::Lock,
        RevokeTrigger::Downgrade,
        RevokeTrigger::WindowCloseRequested,
        RevokeTrigger::WindowDestroyed,
    ] {
        let (auth, _clock) = make_auth_controller();
        unlock_with(
            &auth,
            &[
                NativeCapability::AiInference,
                NativeCapability::AiProviderManage,
            ],
        );
        let loader = MockApiKeyLoader::with_keys(Some("fake-google-key-0123456789"), None);
        let (url, entered_rx, release_tx, _hits, handle) =
            spawn_stalled_loopback_server(1, gemini_ok_body("SHOULD_NEVER_BE_DELIVERED"));
        let gateway =
            Arc::new(AiGateway::new_loopback_for_test(url.clone(), url).expect("loopback"));
        let service = Arc::new(AiInferenceService::new(
            Arc::clone(&auth),
            gateway,
            Arc::clone(&loader) as Arc<dyn ApiKeyLoader>,
        ));

        let svc_bg = Arc::clone(&service);
        let req_task = tauri::async_runtime::spawn(async move {
            svc_bg.complete(sample_request(AiProvider::Google)).await
        });

        entered_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("in-flight request reached loopback server");

        // Trigger revocation while the server is STILL STALLED (before release_tx is sent).
        match trigger {
            RevokeTrigger::Lock => {
                let _ = tauri::async_runtime::block_on(auth.lock());
            }
            RevokeTrigger::Downgrade => {
                let retained = BTreeSet::from([NativeCapability::AiProviderManage]);
                auth.downgrade_to(&retained);
            }
            RevokeTrigger::WindowCloseRequested => {
                auth.on_window_close_requested();
            }
            RevokeTrigger::WindowDestroyed => {
                auth.on_window_destroyed();
            }
        }

        // The inference future MUST terminate immediately (before server release) with SessionRevoked!
        let outcome = tauri::async_runtime::block_on(req_task).expect("task joined cleanly");
        assert_eq!(outcome.unwrap_err(), AiInferenceError::SessionRevoked);

        // 24h counter is NOT refunded (and for Downgrade, session budget is NOT refunded).
        let (budget, count_24h) = auth.snapshot_budget_counts_for_test();
        assert_eq!(count_24h, 1);
        if matches!(trigger, RevokeTrigger::Downgrade) {
            assert_eq!(budget, Some((1, 1024, 0, 1)));
        }

        // Release server thread cleanly.
        let _ = release_tx.send(());
        handle.join().expect("server thread cleaned up");
    }
}

#[test]
fn inference_rejects_stale_response_when_session_expires_before_delivery() {
    for expiry_duration in [IDLE_TTL, ABSOLUTE_TTL] {
        let (auth, clock) = make_auth_controller();
        unlock_with(&auth, &[NativeCapability::AiInference]);
        let loader = MockApiKeyLoader::with_keys(Some("fake-google-key-0123456789"), None);
        let (url, entered_rx, release_tx, _hits, handle) =
            spawn_stalled_loopback_server(1, gemini_ok_body("STALE_EXPIRED_RESPONSE"));
        let gateway =
            Arc::new(AiGateway::new_loopback_for_test(url.clone(), url).expect("loopback"));
        let service = Arc::new(AiInferenceService::new(
            Arc::clone(&auth),
            gateway,
            Arc::clone(&loader) as Arc<dyn ApiKeyLoader>,
        ));

        let svc_bg = Arc::clone(&service);
        let req_task = tauri::async_runtime::spawn(async move {
            svc_bg.complete(sample_request(AiProvider::Google)).await
        });

        entered_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("request in flight");

        // Expire session on virtual clock WITHOUT calling status() or lock(), then let HTTP return 200 OK.
        clock.advance(expiry_duration);
        let _ = release_tx.send(());

        let result = tauri::async_runtime::block_on(req_task).expect("task joined");
        assert_eq!(result.unwrap_err(), AiInferenceError::SessionExpired);

        // Session must now be Locked with epoch incremented and response never delivered.
        assert_eq!(auth.epoch(), 2);
        let _ = handle.join();
    }
}

#[test]
fn inference_errors_and_responses_never_leak_api_keys_even_when_provider_echoes_secret() {
    let secret = "sk-super-secret-loopback-key-987654321";
    let (auth, _clock) = make_auth_controller();
    unlock_with(&auth, &[NativeCapability::AiInference]);
    let loader = MockApiKeyLoader::with_keys(Some(secret), Some(secret));

    let echoed_body = format!(r#"{{"error":{{"message":"invalid key {secret}"}}}}"#);
    let (google_url, _gh, _gr, google_handle) = spawn_counting_loopback_server(vec![
        (401, "Unauthorized", echoed_body.clone()),
        (429, "Too Many Requests", echoed_body.clone()),
    ]);
    let (nvidia_url, _nh, _nr, nvidia_handle) = spawn_counting_loopback_server(vec![(
        502,
        "Bad Gateway",
        format!("upstream failed for Bearer {secret}"),
    )]);

    let gateway =
        Arc::new(AiGateway::new_loopback_for_test(google_url, nvidia_url).expect("loopback"));
    let service = AiInferenceService::new(
        Arc::clone(&auth),
        gateway,
        Arc::clone(&loader) as Arc<dyn ApiKeyLoader>,
    );

    let err_401 =
        tauri::async_runtime::block_on(service.complete(sample_request(AiProvider::Google)))
            .unwrap_err();
    assert_eq!(err_401, AiInferenceError::Unauthorized);

    let err_429 =
        tauri::async_runtime::block_on(service.complete(sample_request(AiProvider::Google)))
            .unwrap_err();
    assert_eq!(err_429, AiInferenceError::ProviderRateLimited);

    let err_502 =
        tauri::async_runtime::block_on(service.complete(sample_request(AiProvider::Nvidia)))
            .unwrap_err();
    assert_eq!(err_502, AiInferenceError::ProviderRejected { status: 502 });

    for err in [err_401, err_429, err_502] {
        let display = err.to_string();
        let debug = format!("{err:?}");
        let json_str = serde_json::to_string(&err).expect("serialize AiInferenceError");
        for text in [display, debug, json_str] {
            assert!(!text.contains(secret));
            assert!(!text.contains("upstream failed"));
        }
    }

    google_handle.join().expect("google server joined");
    nvidia_handle.join().expect("nvidia server joined");
}
