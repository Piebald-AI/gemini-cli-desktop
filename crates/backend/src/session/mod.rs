use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader as AsyncBufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::mpsc;
use tokio::time::{Duration, sleep};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

/// RAII guard that automatically clears environment variables when dropped.
/// This ensures credentials don't persist in the process environment after a session ends.
#[derive(Debug)]
struct EnvVarGuard {
    var_name: String,
}

impl EnvVarGuard {
    fn new(var_name: impl Into<String>, value: impl AsRef<str>) -> Self {
        let var_name = var_name.into();
        // SAFETY: We're setting an environment variable that will be read by child processes.
        // This is safe because:
        // 1. We're the only code setting this specific variable
        // 2. The child process inherits but doesn't modify parent env
        // 3. The EnvVarGuard ensures cleanup on drop
        // 4. Multiple sessions use different variable names based on provider
        unsafe {
            std::env::set_var(&var_name, value.as_ref());
        }
        Self { var_name }
    }
}

impl Drop for EnvVarGuard {
    fn drop(&mut self) {
        // SAFETY: Removing the variable we previously set. Safe for same reasons as setting.
        unsafe {
            std::env::remove_var(&self.var_name);
        }
        println!(
            "🔒 [CLEANUP] Cleared environment variable: {}",
            self.var_name
        );
    }
}

/// Manages environment variables for a session with automatic cleanup.
///
/// Credentials for LLxprt are kept in `vars` and applied directly to the child
/// `Command` via [`SessionEnvironment::apply_to`]. They are never written to the
/// parent process environment, so concurrent sessions cannot observe or clobber
/// each other's API keys and endpoints.
///
/// `_guards` remains for backends that still rely on process-global variables.
#[derive(Debug, Default)]
pub(crate) struct SessionEnvironment {
    _guards: Vec<EnvVarGuard>,
    /// Session-scoped variables applied to the spawned child process only.
    vars: Vec<(String, String)>,
    /// Variables that must not be inherited by the child process from the
    /// parent environment.
    removed: Vec<&'static str>,
}

/// Endpoint variables LLxprt reads. An inherited value could redirect the
/// session's API key to an endpoint the user did not configure.
const LLXPRT_ENDPOINT_VARS: [&str; 2] = ["OPENAI_BASE_URL", "ANTHROPIC_BASE_URL"];

/// Where a local LiteLLM proxy listens when the user leaves the address empty.
const LITELLM_DEFAULT_BASE_URL: &str = "http://localhost:4000/v1";

impl SessionEnvironment {
    /// Applies the session-scoped environment to a child `Command`.
    ///
    /// Variables in `removed` are stripped from the inherited environment, then
    /// each session value is set with `Command::env`. Both affect only the
    /// spawned process, avoiding the races inherent in `std::env::set_var`.
    fn apply_to(&self, cmd: &mut Command) {
        for name in &self.removed {
            cmd.env_remove(name);
        }
        for (key, value) in &self.vars {
            cmd.env(key, value);
        }
    }

    /// Looks up a session-scoped variable by name.
    #[cfg(test)]
    fn var(&self, name: &str) -> Option<&str> {
        self.vars
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.as_str())
    }

    /// Builds the environment for an LLxprt session.
    ///
    /// Provider credentials are returned as session-scoped variables rather than
    /// being written to the parent process environment.
    fn setup_llxprt(config: &LLxprtConfig) -> Result<Self> {
        let mut vars: Vec<(String, String)> = Vec::new();

        println!(
            "🔧 [HANDSHAKE] Setting up LLxprt Code environment for provider: {}",
            config.provider
        );
        println!("🔧 [HANDSHAKE] Using API key (security delegated to CLI)");

        let base_url = config.effective_base_url();

        // Reject command syntax before the launch code passes the URL and
        // model as quoted arguments. Model ids come from the user or from a
        // proxy's alias list, so neither is trusted.
        if let Some(c) = base_url.and_then(unsupported_llxprt_url_char) {
            anyhow::bail!("Base URL contains an unsupported character: {c:?}");
        }
        if let Some(c) = config
            .model
            .chars()
            .find(|&c| unsupported_llxprt_arg_char(c))
        {
            anyhow::bail!("Model contains an unsupported character: {c:?}");
        }

        let mut push = |name: &str, value: &str| {
            vars.push((name.to_string(), value.to_string()));
            println!("🔧 [HANDSHAKE] Set {name} (session-scoped)");
        };

        match llxprt_provider_name(config) {
            "anthropic" => {
                push("ANTHROPIC_API_KEY", &config.api_key);
                if let Some(url) = base_url {
                    push("ANTHROPIC_BASE_URL", url);
                }
            }
            "openai" | "openrouter" | "requesty" | "opper" | "api-route" | "atlascloud"
            | "cheaperinference" | "runcrate" | "standardcompute" | "morse" | "litellm" => {
                // Set even when empty (a LiteLLM proxy without auth), so an
                // inherited OpenAI key never reaches the configured endpoint.
                push("OPENAI_API_KEY", &config.api_key);
                if let Some(url) = base_url {
                    push("OPENAI_BASE_URL", url);
                }
            }
            "gemini" | "google" => {
                push("GEMINI_API_KEY", &config.api_key);
            }
            "qwen" => {
                push("QWEN_API_KEY", &config.api_key);
            }
            "groq" => {
                push("GROQ_API_KEY", &config.api_key);
            }
            "together" => {
                push("TOGETHER_API_KEY", &config.api_key);
            }
            "xai" => {
                push("X_API_KEY", &config.api_key);
            }
            other => {
                // For custom providers, use OPENAI_API_KEY and OPENAI_BASE_URL
                println!("🔧 [HANDSHAKE] Using OpenAI-compatible variables for provider '{other}'");
                push("OPENAI_API_KEY", &config.api_key);
                if let Some(url) = base_url {
                    push("OPENAI_BASE_URL", url);
                }
            }
        }

        // Strip inherited endpoints before applying the session's own endpoint.
        Ok(Self {
            _guards: Vec::new(),
            vars,
            removed: LLXPRT_ENDPOINT_VARS.to_vec(),
        })
    }

    fn setup_qwen(config: &QwenConfig) -> Result<Self> {
        let mut guards = Vec::new();

        println!("🔧 [HANDSHAKE] Setting up Qwen Code environment");
        println!("🔧 [HANDSHAKE] Using API key (security delegated to CLI)");

        guards.push(EnvVarGuard::new("OPENAI_API_KEY", &config.api_key));
        guards.push(EnvVarGuard::new("OPENAI_BASE_URL", &config.base_url));
        guards.push(EnvVarGuard::new("OPENAI_MODEL", &config.model));

        println!("🔧 [HANDSHAKE] Set OPENAI_BASE_URL");
        println!("🔧 [HANDSHAKE] Set OPENAI_MODEL: {}", config.model);

        Ok(Self {
            _guards: guards,
            vars: Vec::new(),
            removed: Vec::new(),
        })
    }

    fn setup_gemini(auth: &GeminiAuthConfig) -> Result<Self> {
        let mut guards = Vec::new();

        match auth.method.as_str() {
            "gemini-api-key" => {
                if let Some(api_key) = &auth.api_key {
                    guards.push(EnvVarGuard::new("GEMINI_API_KEY", api_key));
                    println!("🔧 [HANDSHAKE] Set GEMINI_API_KEY");
                } else {
                    println!("⚠️ [HANDSHAKE] No API key provided for gemini-api-key auth method");
                }
            }
            "vertex-ai" => {
                if let Some(project) = &auth.vertex_project {
                    guards.push(EnvVarGuard::new("GOOGLE_CLOUD_PROJECT", project));
                    println!("🔧 [HANDSHAKE] Set GOOGLE_CLOUD_PROJECT: {}", project);
                }
                if let Some(location) = &auth.vertex_location {
                    guards.push(EnvVarGuard::new("GOOGLE_CLOUD_LOCATION", location));
                    println!("🔧 [HANDSHAKE] Set GOOGLE_CLOUD_LOCATION: {}", location);
                }
            }
            _ => {
                println!(
                    "🔧 [HANDSHAKE] Using auth method: {} (no env vars needed)",
                    auth.method
                );
            }
        }

        Ok(Self {
            _guards: guards,
            vars: Vec::new(),
            removed: Vec::new(),
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QwenConfig {
    pub api_key: String,
    pub base_url: String,
    pub model: String,
    pub yolo: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GeminiAuthConfig {
    pub method: String, // "oauth-personal", "gemini-api-key", "vertex-ai", or "cloud-shell"
    pub api_key: Option<String>,
    pub vertex_project: Option<String>,
    pub vertex_location: Option<String>,
    pub yolo: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LLxprtConfig {
    pub provider: String, // "openai", "anthropic", "gemini", "qwen", "openrouter", "requesty", etc.
    pub api_key: String,
    pub model: String,
    pub base_url: Option<String>, // For custom/self-hosted providers
}

impl LLxprtConfig {
    fn effective_base_url(&self) -> Option<&str> {
        // Runcrate, Morse, and LiteLLM use LLxprt's OpenAI provider, so always supply an endpoint
        // to keep their credentials away from the OpenAI default.
        // A LiteLLM proxy is self-hosted; `litellm --config` listens on :4000.
        self.base_url
            .as_deref()
            .map(str::trim)
            .filter(|url| !url.is_empty())
            .or(match self.provider.as_str() {
                "runcrate" => Some("https://api.runcrate.ai/v1"),
                "standardcompute" => Some("https://api.stdcmpt.com/v1"),
                "morse" => Some("https://inference.trymorse.ai/v1"),
                "litellm" => Some(LITELLM_DEFAULT_BASE_URL),
                _ => None,
            })
    }
}

/// Reject command syntax and characters that could break Windows argument quoting.
fn unsupported_llxprt_arg_char(c: char) -> bool {
    c.is_whitespace() || c.is_control() || "`$&|;<>()\"\\^*?{}".contains(c)
}

// Quoted model aliases can contain `!` with delayed expansion disabled.
// Keep the stricter blacklist for base URLs.
fn unsupported_llxprt_url_char(value: &str) -> Option<char> {
    value
        .chars()
        .find(|&c| c == '!' || unsupported_llxprt_arg_char(c))
}

#[cfg(not(windows))]
fn quote_sh_arg(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

/// Builds the command after `setup_llxprt` has validated the effective URL
/// and the model. Both are also passed quoted, so neither is parsed as shell
/// syntax even if validation is bypassed.
fn llxprt_command(config: &LLxprtConfig) -> Command {
    let provider = llxprt_provider_name(config);
    let mut args = format!("llxprt --experimental-acp --provider {provider}");
    // An empty model would otherwise swallow the next flag as its value.
    let model = Some(config.model.as_str()).filter(|model| !model.is_empty());
    let base_url = config.effective_base_url();

    #[cfg(windows)]
    {
        let mut command = Command::new("cmd.exe");
        command.args(["/D", "/V:OFF", "/C"]);
        // cmd expands each reference once and leaves percent signs and other
        // metacharacters in the value intact. Keep delayed expansion off and
        // avoid CALL reparsing.
        let mut pass = |flag: &str, var: &str, value: &str| {
            command.env(var, value);
            args.push_str(&format!(" {flag} \"%{var}%\""));
        };
        if let Some(model) = model {
            pass("--model", "PIEBALD_LLXPRT_MODEL", model);
        }
        if let Some(url) = base_url {
            pass("--baseurl", "PIEBALD_LLXPRT_BASE_URL", url);
        }
        command.raw_arg(args);
        command.creation_flags(CREATE_NO_WINDOW);
        command
    }

    #[cfg(not(windows))]
    {
        if let Some(model) = model {
            args.push_str(" --model ");
            args.push_str(&quote_sh_arg(model));
        }
        if let Some(url) = base_url {
            args.push_str(" --baseurl ");
            args.push_str(&quote_sh_arg(url));
        }
        let mut command = Command::new("sh");
        command.args(["-lc", &args]);
        command
    }
}

fn llxprt_provider_name(config: &LLxprtConfig) -> &str {
    match config.provider.as_str() {
        "openrouter" | "minimax" | "requesty" | "opper" | "api-route" | "atlascloud"
        | "cheaperinference" | "runcrate" | "standardcompute" | "morse" | "litellm" => "openai",
        "minimax-anthropic" => "anthropic",
        provider => provider,
    }
}

use crate::acp::{
    AuthenticateParams, ClientCapabilities, ContentBlock, FileSystemCapabilities, InitializeParams,
    InitializeResult, SessionNewParams, SessionNewResult, SessionPromptResult,
    SessionRequestPermissionParams, SessionUpdate, SessionUpdateParams,
};
use crate::cli::StreamAssistantMessageChunkParams;
use crate::events::{
    CliIoPayload, CliIoType, EventEmitter, GeminiOutputPayload, GeminiThoughtPayload,
    InternalEvent, SessionProgressPayload, SessionProgressStage,
};
use crate::rpc::{FileRpcLogger, JsonRpcRequest, JsonRpcResponse, NoOpRpcLogger, RpcLogger};
use anyhow::{Context, Result};

pub struct PersistentSession {
    pub conversation_id: String,
    pub acp_session_id: Option<String>,
    pub pid: Option<u32>,
    pub created_at: u64,
    pub is_alive: bool,
    pub stdin: Option<ChildStdin>,
    pub message_sender: Option<mpsc::UnboundedSender<String>>,
    pub rpc_logger: Arc<dyn RpcLogger>,
    pub child: Option<Child>,
    pub working_directory: String,
    pub backend_type: String,
    /// Environment variable guards that automatically clean up on drop
    pub(crate) _environment: Option<SessionEnvironment>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ProcessStatus {
    pub conversation_id: String,
    pub pid: Option<u32>,
    pub created_at: u64,
    pub is_alive: bool,
    pub backend_type: String,
}

impl From<&PersistentSession> for ProcessStatus {
    fn from(session: &PersistentSession) -> Self {
        Self {
            conversation_id: session.conversation_id.clone(),
            pid: session.pid,
            created_at: session.created_at,
            is_alive: session.is_alive,
            backend_type: session.backend_type.clone(),
        }
    }
}

pub type ProcessMap = Arc<Mutex<HashMap<String, PersistentSession>>>;

pub struct SessionManager {
    processes: ProcessMap,
}

impl SessionManager {
    pub fn new() -> Self {
        Self {
            processes: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn get_process_statuses(&self) -> Result<Vec<ProcessStatus>> {
        let processes = self
            .processes
            .lock()
            .map_err(|_| anyhow::anyhow!("Failed to lock processes mutex"))?;

        let statuses: Vec<ProcessStatus> = processes.values().map(ProcessStatus::from).collect();

        println!(
            "📊 [STATUS-CHECK] Current process statuses ({} sessions):",
            statuses.len()
        );
        for status in &statuses {
            println!(
                "📊 [STATUS-CHECK]   - {}: {} {} (PID: {:?}, created: {})",
                status.conversation_id,
                if status.is_alive {
                    "ACTIVE"
                } else {
                    "INACTIVE"
                },
                status.backend_type.to_uppercase(),
                status.pid,
                status.created_at
            );
        }

        Ok(statuses)
    }

    pub fn kill_process(&self, conversation_id: &str) -> Result<()> {
        let mut processes = self
            .processes
            .lock()
            .map_err(|_| anyhow::anyhow!("Failed to lock processes mutex"))?;

        if let Some(session) = processes.get_mut(conversation_id) {
            if let Some(mut child) = session.child.take() {
                drop(child.kill());
            } else if let Some(pid) = session.pid {
                let output = {
                    #[cfg(windows)]
                    {
                        use std::os::windows::process::CommandExt;
                        use std::process::Command as StdCommand;

                        let mut cmd = StdCommand::new("taskkill");
                        cmd.args(["/PID", &pid.to_string(), "/F"]);
                        #[cfg(windows)]
                        cmd.creation_flags(CREATE_NO_WINDOW);
                        cmd.output().context("Failed to kill process")?
                    }
                    #[cfg(not(windows))]
                    {
                        use std::process::Command as StdCommand;

                        StdCommand::new("kill")
                            .args(["-9", &pid.to_string()])
                            .output()
                            .context("Failed to kill process")?
                    }
                };

                if !output.status.success() {
                    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
                    let stderr_lower = stderr.to_lowercase();
                    #[cfg(windows)]
                    {
                        // Treat "not found" as success to make kill idempotent in tests and runtime
                        if stderr_lower.contains("not found") {
                            // Consider the process already gone
                        } else {
                            anyhow::bail!("Failed to kill process {pid}: {stderr}");
                        }
                    }
                    #[cfg(not(windows))]
                    {
                        if stderr_lower.contains("no such process") {
                            // Consider the process already gone
                        } else {
                            anyhow::bail!("Failed to kill process {pid}: {stderr}");
                        }
                    }
                }
            }

            session.is_alive = false;
            session.pid = None;
            session.stdin = None;
            session.message_sender = None;
        }

        Ok(())
    }

    pub(crate) fn get_processes(&self) -> &ProcessMap {
        &self.processes
    }
}

impl Default for SessionManager {
    fn default() -> Self {
        Self::new()
    }
}

// Helper function to send JSON-RPC request and read response
async fn send_jsonrpc_request<E: EventEmitter>(
    request: &JsonRpcRequest,
    stdin: &mut ChildStdin,
    reader: &mut AsyncBufReader<ChildStdout>,
    session_id: &str,
    emitter: &E,
    rpc_logger: &Arc<dyn RpcLogger>,
) -> Result<Option<JsonRpcResponse>> {
    let request_json = serde_json::to_string(request).context("Failed to serialize request")?;

    println!("🔍 RAW INPUT TO GEMINI CLI: {request_json}");
    let _ = rpc_logger.log_rpc(&request_json);

    // Send request
    stdin
        .write_all(request_json.as_bytes())
        .await
        .context("Failed to write request")?;
    stdin
        .write_all(if cfg!(windows) { b"\r\n" } else { b"\n" })
        .await
        .context("Failed to write newline")?;
    stdin.flush().await.context("Failed to flush")?;

    let _ = emitter.emit(
        &format!("cli-io-{session_id}"),
        CliIoPayload {
            io_type: CliIoType::Input,
            data: request_json,
        },
    );

    // Read response - keep reading lines until we get valid JSON
    println!("⏳ Waiting for response from CLI...");
    let mut line = String::new();
    let trimmed_line = loop {
        line.clear();
        if let Err(e) = reader.read_line(&mut line).await {
            anyhow::bail!("Failed to read response: {e}");
        }
        println!("Read line from CLI: '{}'", line.trim());

        let trimmed = line.trim();
        println!("🔍 RAW OUTPUT FROM GEMINI CLI: {trimmed}");

        let _ = rpc_logger.log_rpc(trimmed);

        let _ = emitter.emit(
            &format!("cli-io-{session_id}"),
            CliIoPayload {
                io_type: CliIoType::Output,
                data: trimmed.to_string(),
            },
        );

        // Skip non-JSON lines like "Data collection is disabled."
        if trimmed.is_empty() || (!trimmed.starts_with('{') && !trimmed.starts_with('[')) {
            println!("🔍 Skipping non-JSON line: {trimmed}");
            continue;
        }

        // Try to parse as JSON - if it fails, continue reading
        if serde_json::from_str::<serde_json::Value>(trimmed).is_ok() {
            // Valid JSON found
            break trimmed.to_string();
        } else {
            println!("🔍 Line is not valid JSON, continuing: {trimmed}");
            continue;
        }
    };

    let response = serde_json::from_str::<JsonRpcResponse>(&trimmed_line)
        .context("Failed to parse response")?;

    if let Some(error) = &response.error {
        anyhow::bail!("CLI Error: {error:?}");
    }

    Ok(Some(response))
}

/// Parameters for initializing a session
pub struct SessionParams {
    pub session_id: String,
    pub working_directory: String,
    pub model: String,
    pub backend_config: Option<QwenConfig>,
    pub gemini_auth: Option<GeminiAuthConfig>,
    pub llxprt_config: Option<LLxprtConfig>,
}

pub async fn initialize_session<E: EventEmitter + 'static>(
    params: SessionParams,
    emitter: E,
    session_manager: &SessionManager,
) -> Result<(mpsc::UnboundedSender<String>, Arc<dyn RpcLogger>)> {
    let SessionParams {
        session_id,
        working_directory,
        model,
        backend_config,
        gemini_auth,
        llxprt_config,
    } = params;
    let (backend_type, cli_name) = if llxprt_config.is_some() {
        ("llxprt", "LLxprt Code")
    } else if backend_config.is_some() {
        ("qwen", "Qwen Code")
    } else {
        ("gemini", "Gemini CLI")
    };

    // Create event forwarding system early so we can use it for progress events
    let (event_tx, mut event_rx) = mpsc::unbounded_channel::<InternalEvent>();
    let _session_id_for_events = session_id.clone();
    let emitter_for_events = emitter.clone();

    // Start event forwarding task
    tokio::spawn(async move {
        while let Some(internal_event) = event_rx.recv().await {
            println!("📨 Processing internal_event: {internal_event:?}");
            match internal_event {
                InternalEvent::CliIo {
                    session_id,
                    payload,
                } => {
                    let _ = emitter_for_events.emit(&format!("cli-io-{session_id}"), payload);
                }
                InternalEvent::GeminiOutput {
                    session_id,
                    payload,
                } => {
                    let _ =
                        emitter_for_events.emit(&format!("ai-output-{session_id}"), payload.text);
                }
                InternalEvent::GeminiThought {
                    session_id,
                    payload,
                } => {
                    let _ = emitter_for_events
                        .emit(&format!("ai-thought-{session_id}"), payload.thought);
                }
                #[allow(deprecated)]
                InternalEvent::ToolCall { .. } => {
                    // No-op: Use AcpSessionUpdate instead
                }
                #[allow(deprecated)]
                InternalEvent::ToolCallUpdate { .. } => {
                    // No-op: Use AcpSessionUpdate instead
                }
                #[allow(deprecated)]
                InternalEvent::ToolCallConfirmation { .. } => {
                    // No-op: Use AcpPermissionRequest instead
                }
                InternalEvent::GeminiTurnFinished { session_id } => {
                    let _ =
                        emitter_for_events.emit(&format!("ai-turn-finished-{session_id}"), true);
                }
                InternalEvent::Error {
                    session_id,
                    payload,
                } => {
                    let _ =
                        emitter_for_events.emit(&format!("ai-error-{session_id}"), payload.error);
                }
                InternalEvent::SessionProgress {
                    session_id,
                    payload,
                } => {
                    let _ =
                        emitter_for_events.emit(&format!("session-progress-{session_id}"), payload);
                }
                // Pure ACP events - emit directly with new event names
                InternalEvent::AcpSessionUpdate { session_id, update } => {
                    println!(
                        "🔧 [EDIT-DEBUG] Emitting acp-session-update-{session_id} event: {update:?}"
                    );
                    let emit_result = emitter_for_events
                        .emit(&format!("acp-session-update-{session_id}"), update);
                    if emit_result.is_err() {
                        println!(
                            "🔧 [EDIT-DEBUG] Failed to emit acp-session-update event: {emit_result:?}"
                        );
                    }
                }
                InternalEvent::AcpPermissionRequest {
                    session_id,
                    request_id,
                    request,
                } => {
                    println!(
                        "🔧 [REQUEST-DEBUG] Emitting acp-permission-request-{session_id} event: {request:?}"
                    );
                    let emit_result = emitter_for_events.emit(
                        &format!("acp-permission-request-{session_id}"),
                        serde_json::json!({
                            "request_id": request_id,
                            "request": request
                        }),
                    );
                    if emit_result.is_err() {
                        println!(
                            "🔧 [REQUEST-DEBUG] Failed to emit acp-permission-request event: {emit_result:?}"
                        );
                    }
                }
            }
        }
    });
    println!("🚀 [HANDSHAKE] Starting {cli_name} session initialization for: {session_id}");
    println!("🚀 [HANDSHAKE] Working directory: {working_directory}");
    println!("🚀 [HANDSHAKE] Model: {model}");
    println!(
        "🚀 [HANDSHAKE] Backend config present: {}",
        backend_config.is_some()
    );
    println!(
        "🚀 [HANDSHAKE] Gemini auth config present: {}",
        gemini_auth.is_some()
    );
    if let Some(auth) = &gemini_auth {
        println!("🚀 [HANDSHAKE] Auth method: {}", auth.method);
    }

    // Set up the environment before the first progress event so invalid
    // configuration can fail without leaving startup progress shown.
    let session_env = {
        if let Some(config) = &llxprt_config {
            Some(SessionEnvironment::setup_llxprt(config)?)
        } else if let Some(config) = &backend_config {
            Some(SessionEnvironment::setup_qwen(config)?)
        } else if let Some(auth) = &gemini_auth {
            Some(SessionEnvironment::setup_gemini(auth)?)
        } else {
            None
        }
    };

    // Emit starting progress
    let _ = event_tx.send(InternalEvent::SessionProgress {
        session_id: session_id.clone(),
        payload: SessionProgressPayload {
            stage: SessionProgressStage::Starting,
            message: format!("Starting {} session initialization", cli_name),
            progress_percent: Some(5),
            details: Some(format!("Working directory: {}", working_directory)),
        },
    });

    let rpc_logger: Arc<dyn RpcLogger> =
        match FileRpcLogger::new(Some(&working_directory), Some(cli_name)) {
            Ok(logger) => {
                println!("📝 [HANDSHAKE] RPC logging enabled for session: {session_id}");
                let _ = logger.cleanup_old_logs();
                Arc::new(logger)
            }
            Err(e) => {
                println!(
                    "⚠️ [HANDSHAKE] Failed to create RPC logger for session {session_id}: {e}"
                );
                Arc::new(NoOpRpcLogger)
            }
        };

    let (message_tx, message_rx) = mpsc::unbounded_channel::<String>();

    // Build command based on backend type
    let mut cmd = {
        if let Some(config) = &llxprt_config {
            llxprt_command(config)
        } else if let Some(config) = &backend_config {
            let yolo_flag = config.yolo.unwrap_or(false);

            #[cfg(windows)]
            {
                let mut args = vec!["/C", "qwen"];
                if yolo_flag {
                    args.push("--yolo");
                }
                args.push("--experimental-acp");

                let command_display = if yolo_flag {
                    "cmd.exe /C qwen --yolo --experimental-acp"
                } else {
                    "cmd.exe /C qwen --experimental-acp"
                };
                println!("🔧 [HANDSHAKE] Creating Windows Qwen command: {command_display}");
                let mut c = Command::new("cmd.exe");
                c.args(args);
                #[cfg(windows)]
                c.creation_flags(CREATE_NO_WINDOW);
                c
            }
            #[cfg(not(windows))]
            {
                let qwen_command = if yolo_flag {
                    "qwen --yolo --experimental-acp".to_string()
                } else {
                    "qwen --experimental-acp".to_string()
                };
                println!(
                    "🔧 [HANDSHAKE] Creating Unix Qwen command: sh -lc '{}'",
                    qwen_command
                );
                let mut c = Command::new("sh");
                c.args(["-lc", &qwen_command]);
                c
            }
        } else {
            // Gemini CLI

            #[cfg(windows)]
            {
                let yolo_flag = gemini_auth.as_ref().and_then(|a| a.yolo).unwrap_or(false);
                // Use the working gemini executable path instead of just "gemini"
                let gemini_path = r"gemini";
                let mut args = vec!["/C", gemini_path, "--model", &model];
                if yolo_flag {
                    args.push("--yolo");
                }
                args.push("--experimental-acp");

                let command_display = if yolo_flag {
                    format!("cmd.exe /C {gemini_path} --model {model} --yolo --experimental-acp")
                } else {
                    format!("cmd.exe /C {gemini_path} --model {model} --experimental-acp")
                };
                println!("🔧 [HANDSHAKE] Creating Windows Gemini command: {command_display}");

                let mut c = Command::new("cmd.exe");
                c.args(args);
                // Force unbuffered output for Python-based CLIs
                c.env("PYTHONUNBUFFERED", "1");
                #[cfg(windows)]
                c.creation_flags(CREATE_NO_WINDOW);
                c
            }
            #[cfg(not(windows))]
            {
                let yolo_flag = gemini_auth.as_ref().and_then(|a| a.yolo).unwrap_or(false);
                let gemini_command = if yolo_flag {
                    format!("gemini --model {model} --yolo --experimental-acp")
                } else {
                    format!("gemini --model {model} --experimental-acp")
                };
                println!(
                    "🔧 [HANDSHAKE] Creating Unix Gemini command: sh -lc '{}'",
                    gemini_command
                );
                let mut c = Command::new("sh");
                c.args(["-lc", &gemini_command]);
                c
            }
        }
    };

    // Apply session-scoped credentials directly to the child process so that
    // concurrent sessions cannot observe or overwrite each other's values.
    if let Some(env) = &session_env {
        env.apply_to(&mut cmd);
    }

    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if !working_directory.is_empty() {
        println!("🗂️ [HANDSHAKE] Setting working directory to: {working_directory}");
        cmd.current_dir(&working_directory);
    }

    // Pre-flight check: Test if CLI is available
    let _ = event_tx.send(InternalEvent::SessionProgress {
        session_id: session_id.clone(),
        payload: SessionProgressPayload {
            stage: SessionProgressStage::ValidatingCli,
            message: format!("Validating {} CLI availability", cli_name),
            progress_percent: Some(15),
            details: Some("Testing CLI installation and connectivity".to_string()),
        },
    });
    println!("🔍 [PRECHECK] Testing CLI availability...");

    let needs_cli_check = backend_type == "gemini" || backend_type == "llxprt";

    if needs_cli_check {
        let cli_name_test = if backend_type == "gemini" {
            "gemini"
        } else {
            "llxprt"
        };
        let test_result = if cfg!(windows) {
            #[cfg(windows)]
            {
                std::process::Command::new("cmd.exe")
                    .args(["/C", cli_name_test, "--version"])
                    .creation_flags(CREATE_NO_WINDOW)
                    .output()
            }
            #[cfg(not(windows))]
            {
                std::process::Command::new(cli_name_test)
                    .arg("--version")
                    .output()
            }
        } else {
            std::process::Command::new(cli_name_test)
                .arg("--version")
                .output()
        };

        match test_result {
            Ok(output) => {
                if output.status.success() {
                    println!(
                        "✅ [PRECHECK] {} CLI is available and responding",
                        cli_name_test
                    );
                } else {
                    let stderr = String::from_utf8_lossy(&output.stderr);
                    println!(
                        "❌ [PRECHECK] {} CLI returned error: {}",
                        cli_name_test, stderr
                    );
                    anyhow::bail!(
                        "{} CLI test failed. Please ensure:\n1. {} is properly installed\n2. You have an active internet connection\n3. Authentication is configured correctly\n\nError: {}",
                        cli_name_test,
                        cli_name_test,
                        stderr
                    )
                }
            }
            Err(e) => {
                println!("❌ [PRECHECK] Cannot execute {} CLI: {}", cli_name_test, e);
                let install_cmd = if backend_type == "llxprt" {
                    "npm install -g llxprt"
                } else {
                    "pip install google-generativeai"
                };
                anyhow::bail!(
                    "{} CLI not found or not executable. Please ensure:\n1. {} is installed (run: {})\n2. '{}' command is in your PATH\n3. You have proper permissions to execute it\n\nError: {}",
                    cli_name_test,
                    cli_name_test,
                    install_cmd,
                    cli_name_test,
                    e
                )
            }
        }
    } else {
        println!("🔍 [PRECHECK] Skipping CLI check for Qwen (uses API directly)");
    }

    let _ = event_tx.send(InternalEvent::SessionProgress {
        session_id: session_id.clone(),
        payload: SessionProgressPayload {
            stage: SessionProgressStage::SpawningProcess,
            message: format!("Spawning {} process", cli_name),
            progress_percent: Some(25),
            details: Some("Starting CLI subprocess with configured parameters".to_string()),
        },
    });
    println!("🔄 [HANDSHAKE] Spawning CLI process...");
    let mut child = cmd.spawn().map_err(|e| {
        println!("❌ [HANDSHAKE] Failed to spawn {} process: {e}", cli_name);
        #[cfg(windows)]
        {
            anyhow::anyhow!(
                "Session initialization failed: Failed to run {} command via cmd: {e}",
                cli_name
            )
        }
        #[cfg(not(windows))]
        {
            anyhow::anyhow!(
                "Session initialization failed: Failed to run {} command via shell: {e}",
                cli_name
            )
        }
    })?;

    println!("✅ [HANDSHAKE] CLI process spawned successfully");

    let pid = child.id();
    println!("🔗 [HANDSHAKE] CLI process PID: {pid:?}");

    let mut stdin = child
        .stdin
        .take()
        .context("Failed to get stdin from child process")?;
    let stdout = child
        .stdout
        .take()
        .context("Failed to get stdout from child process")?;
    let stderr = child
        .stderr
        .take()
        .context("Failed to get stderr from child process")?;

    let mut reader = AsyncBufReader::new(stdout);
    let mut stderr_reader = AsyncBufReader::new(stderr);

    // Spawn a task to log stderr
    let session_id_for_stderr = session_id.clone();
    let emitter_for_stderr = emitter.clone();
    tokio::spawn(async move {
        let mut line = String::new();
        loop {
            match stderr_reader.read_line(&mut line).await {
                Ok(0) => break,
                Ok(_) => {
                    println!("🔍 STDERR from CLI: {}", line.trim());
                    let _ = emitter_for_stderr.emit(
                        &format!("cli-io-{}", session_id_for_stderr),
                        CliIoPayload {
                            io_type: CliIoType::Error,
                            data: line.clone(),
                        },
                    );
                    line.clear();
                }
                Err(_) => break,
            }
        }
    });
    println!("📡 [HANDSHAKE] Set up stdin/stdout/stderr communication channels");

    // Step 1: Initialize
    let _ = event_tx.send(InternalEvent::SessionProgress {
        session_id: session_id.clone(),
        payload: SessionProgressPayload {
            stage: SessionProgressStage::Initializing,
            message: "Initializing ACP protocol".to_string(),
            progress_percent: Some(40),
            details: Some("Establishing communication protocol with CLI".to_string()),
        },
    });
    println!("🤝 [HANDSHAKE] Step 1/3: Sending initialize request");
    let init_params = InitializeParams {
        protocol_version: 1,
        client_capabilities: ClientCapabilities {
            fs: FileSystemCapabilities {
                read_text_file: false,
                write_text_file: false,
            },
        },
    };
    println!("🤝 [HANDSHAKE] Initialize params: protocol_version=1");

    let init_request = JsonRpcRequest {
        jsonrpc: "2.0".to_string(),
        id: 1,
        method: "initialize".to_string(),
        params: serde_json::to_value(init_params).context("Failed to serialize init params")?,
    };

    // { "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": 1, "clientCapabilities": { "fs": { "readTextFile": true, "writeTextFile": true } } } }

    // The initialize message may end up getting sent before Gemini has fully started up, so we'll
    // loop and sleep for a short time until we get a JSON response back from Gemini.
    let init_response;
    let mut retries = 0;
    // Increased from 5 to 20 retries to allow for longer Gemini startup times
    const MAX_RETRIES: u32 = 20;
    loop {
        retries += 1;
        if retries == MAX_RETRIES {
            anyhow::bail!("Max number of retries reached");
        }
        let init_response_result = send_jsonrpc_request(
            &init_request,
            &mut stdin,
            &mut reader,
            &session_id,
            &emitter,
            &rpc_logger,
        )
        .await
        .map_err(|e| {
            println!("❌ [HANDSHAKE] Initialize request failed: {e}");
            e
        });

        // `None` indicates that we haven't gotten any JSON response from Gemini yet.
        match init_response_result {
            Ok(None) => {
                println!("No response received yet; sending again");
                sleep(Duration::from_secs(2)).await;
            }
            Ok(Some(res)) => {
                init_response = res;
                break;
            }
            Err(e) => return Err(e),
        }
    }

    let _init_result: InitializeResult =
        serde_json::from_value(init_response.result.unwrap_or_default())
            .context("Failed to parse init result")?;

    println!("✅ [HANDSHAKE] Step 1/3: Initialize completed successfully for: {session_id}");

    // Step 2: Create new session
    let _ = event_tx.send(InternalEvent::SessionProgress {
        session_id: session_id.clone(),
        payload: SessionProgressPayload {
            stage: SessionProgressStage::CreatingSession,
            message: "Creating ACP session".to_string(),
            progress_percent: Some(80),
            details: Some("Establishing working directory and session context".to_string()),
        },
    });
    println!("📁 [HANDSHAKE] Step 2/3: Creating new ACP session");
    let session_params = SessionNewParams {
        cwd: working_directory.clone(),
        mcp_servers: vec![], // No MCP servers for now
    };
    println!("📁 [HANDSHAKE] Session params: cwd={working_directory}, mcp_servers=[]");

    let session_request = JsonRpcRequest {
        jsonrpc: "2.0".to_string(),
        id: 3,
        method: "session/new".to_string(),
        params: serde_json::to_value(session_params)
            .context("Failed to serialize session params")?,
    };

    let mut session_response = send_jsonrpc_request(
        &session_request,
        &mut stdin,
        &mut reader,
        &session_id,
        &emitter,
        &rpc_logger,
    )
    .await;

    if let Err(e) = session_response {
        let msg = e.to_string();
        if msg.contains("Authentication required") {
            println!("⚠️ [HANDSHAKE] Session creation request failed - needs auth");
            // Step 3: Authenticate - choose method based on configuration
            let _ = event_tx.send(InternalEvent::SessionProgress {
                session_id: session_id.clone(),
                payload: SessionProgressPayload {
                    stage: SessionProgressStage::Authenticating,
                    message: "Authenticating with AI service".to_string(),
                    progress_percent: Some(65),
                    details: Some(
                        "Verifying credentials and establishing authenticated session".to_string(),
                    ),
                },
            });
            println!("🔐 [HANDSHAKE] Step 3/3: Determining authentication method");
            let auth_method_id = if let Some(auth) = &gemini_auth {
                println!("🔐 [HANDSHAKE] Using provided auth method: {}", auth.method);
                auth.method.clone()
            } else if llxprt_config.is_some() {
                println!("🔐 [HANDSHAKE] Using gemini-api-key auth for LLxprt backend");
                // LLxprt uses API key auth
                "gemini-api-key".to_string()
            } else if backend_config.is_some() {
                println!("🔐 [HANDSHAKE] Using gemini-api-key auth for Qwen backend");
                // Qwen uses API key auth
                "gemini-api-key".to_string()
            } else {
                println!("🔐 [HANDSHAKE] Using default oauth-personal auth method");
                // Default to OAuth for Gemini if no config provided
                "oauth-personal".to_string()
            };

            let auth_params = AuthenticateParams {
                method_id: auth_method_id.clone(),
            };
            println!("🔐 [HANDSHAKE] Sending authenticate request with method: {auth_method_id}");

            let auth_request = JsonRpcRequest {
                jsonrpc: "2.0".to_string(),
                id: 2,
                method: "authenticate".to_string(),
                params: serde_json::to_value(auth_params)
                    .context("Failed to serialize auth params")?,
            };

            let _auth_response = send_jsonrpc_request(
                &auth_request,
                &mut stdin,
                &mut reader,
                &session_id,
                &emitter,
                &rpc_logger,
            )
            .await
            .map_err(|e| {
                println!("❌ [HANDSHAKE] Authentication request failed: {e}");
                e
            })?;

            println!(
                "✅ [HANDSHAKE] Step 3/3: Authentication completed successfully for: {session_id}"
            );

            session_response = send_jsonrpc_request(
                &session_request,
                &mut stdin,
                &mut reader,
                &session_id,
                &emitter,
                &rpc_logger,
            )
            .await;
        } else {
            println!("❌ [HANDSHAKE] Session creation request failed: {msg}");
            return Err(e);
        }
    };

    let session_response = session_response?;

    let session_result: SessionNewResult = if let Some(result) = session_response {
        serde_json::from_value(result.result.unwrap_or_default())
            .context("Failed to parse session result")?
    } else {
        anyhow::bail!(
            "No valid JSON response received from Gemini CLI initialize request. This usually indicates:\n1. Gemini CLI is not properly installed or not in PATH\n2. Authentication failed (check API keys or OAuth setup)\n3. Network connectivity issues\n4. CLI process crashed or failed to start\n\nPlease check the console output above for more details."
        );
    };

    println!(
        "✅ [HANDSHAKE] Step 3/3: ACP session created successfully with ID: {}",
        session_result.session_id
    );

    {
        println!("💾 [HANDSHAKE] Storing session in process manager");
        let processes = session_manager.get_processes();
        let mut processes = processes.lock().map_err(|_| {
            println!("❌ [HANDSHAKE] Failed to lock processes mutex");
            anyhow::anyhow!("Session initialization failed: Failed to lock processes")
        })?;

        let persistent_session = PersistentSession {
            conversation_id: session_id.clone(),
            acp_session_id: Some(session_result.session_id.clone()),
            pid,
            created_at: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs(),
            is_alive: true,
            stdin: Some(stdin),
            message_sender: Some(message_tx.clone()),
            rpc_logger: rpc_logger.clone(),
            child: Some(child),
            working_directory: working_directory.clone(),
            backend_type: backend_type.to_string(),
            _environment: session_env,
        };

        processes.insert(session_id.clone(), persistent_session);
        println!(
            "💾 [HANDSHAKE] {} session stored successfully - marking as ALIVE",
            backend_type.to_uppercase()
        );
        println!(
            "💾 [HANDSHAKE] Session details: conversation_id={}, backend={}, acp_session_id={}, pid={:?}, is_alive=true",
            session_id,
            backend_type.to_uppercase(),
            session_result.session_id,
            pid
        );
    }

    // Emit session ready progress
    let _ = event_tx.send(InternalEvent::SessionProgress {
        session_id: session_id.clone(),
        payload: SessionProgressPayload {
            stage: SessionProgressStage::Ready,
            message: "Session ready".to_string(),
            progress_percent: Some(100),
            details: Some(format!(
                "Session {} is now active and ready for use",
                session_result.session_id
            )),
        },
    });

    // Emit real-time status change - session became active
    if let Ok(statuses) = session_manager.get_process_statuses() {
        println!("📡 [STATUS-WS] Emitting process status change after session became active");
        let _ = emitter.emit("process-status-changed", &statuses);
    }

    let session_id_clone = session_id.clone();
    let processes_clone = session_manager.get_processes().clone();

    tokio::spawn(async move {
        // Ensure the I/O loop does not block forever if the CLI becomes silent.
        // The internal handler itself reads line-by-line and will exit on EOF.
        println!("🔄 [HANDSHAKE] Starting I/O handler task for session: {session_id_clone}");
        handle_session_io_internal(
            session_id_clone,
            reader,
            message_rx,
            processes_clone,
            event_tx,
        )
        .await;
        println!("💀 [HANDSHAKE] I/O handler task exited for session!");
    });

    Ok((message_tx, rpc_logger))
}

async fn handle_session_io_internal(
    session_id: String,
    mut reader: AsyncBufReader<ChildStdout>,
    mut message_rx: mpsc::UnboundedReceiver<String>,
    processes: ProcessMap,
    event_tx: mpsc::UnboundedSender<InternalEvent>,
) {
    println!("🔄 [IO-HANDLER] Starting I/O handler loop for session: {session_id}");
    let mut line_buffer = String::new();

    loop {
        println!("🔄 [IO-HANDLER] Waiting for message or CLI output for session: {session_id}");
        tokio::select! {
            message = message_rx.recv() => {
                if let Some(message_json) = message {
                    let stdin_opt = {
                        let mut processes_guard = processes.lock().unwrap();
                        if let Some(session) = processes_guard.get_mut(&session_id) {
                            session.stdin.take()
                        } else {
                            None
                        }
                    };

                    if let Some(mut stdin) = stdin_opt {

                        if let Ok(processes_guard) = processes.lock()
                            && let Some(session) = processes_guard.get(&session_id)
                        {
                            let _ = session.rpc_logger.log_rpc(&message_json);
                        }

                        if let Err(e) = stdin.write_all(message_json.as_bytes()).await {
                            eprintln!("Failed to write to stdin: {e}");
                            break;
                        }
                        if let Err(e) = stdin.write_all(if cfg!(windows) { b"\r\n" } else { b"\n" }).await {
                            eprintln!("Failed to write newline: {e}");
                            break;
                        }
                        if let Err(e) = stdin.flush().await {
                            eprintln!("Failed to flush stdin: {e}");
                            break;
                        }



                        let _ = event_tx.send(InternalEvent::CliIo {
                            session_id: session_id.clone(),
                            payload: CliIoPayload {
                                io_type: CliIoType::Input,
                                data: message_json,
                            },
                        });

                        {
                            let mut processes_guard = processes.lock().unwrap();
                            if let Some(session) = processes_guard.get_mut(&session_id) {
                                session.stdin = Some(stdin);
                            }
                        }
                    }
                } else {
                    println!("Message receiver closed for session: {session_id}");
                    break;
                }
            }

            result = reader.read_line(&mut line_buffer) => {
                match result {
                    Ok(0) => {
                        println!("💀 [SESSION-LIFECYCLE] CLI process closed (EOF) for session: {session_id}");
                        println!("💀 [SESSION-LIFECYCLE] This will cause session to become INACTIVE");
                        break;
                    }
                    Ok(bytes_read) => {
                        println!("📥 [SESSION-LIFECYCLE] Read {bytes_read} bytes from CLI for session: {session_id}");
                        let line = line_buffer.trim().to_string();

                        if let Ok(processes_guard) = processes.lock()
                            && let Some(session) = processes_guard.get(&session_id)
                        {
                            let _ = session.rpc_logger.log_rpc(&line);
                        }

                        let _ = event_tx.send(InternalEvent::CliIo {
                            session_id: session_id.clone(),
                            payload: CliIoPayload {
                                io_type: CliIoType::Output,
                                data: line.clone(),
                            },
                        });

                        let line_preview = line.chars().take(100).collect::<String>();
                        println!("🔧 [EDIT-DEBUG] Processing CLI output line: {line_preview}");

                        handle_cli_output_line(
                            &session_id,
                            &line,
                            &event_tx,
                            &processes,
                        ).await;

                        println!("🔧 [EDIT-DEBUG] Finished processing CLI line");

                        line_buffer.clear();
                    }
                    Err(e) => {
                        println!("💀 [SESSION-LIFECYCLE] Error reading from CLI for session {session_id}: {e}");
                        println!("💀 [SESSION-LIFECYCLE] This will cause session to become INACTIVE");
                        break;
                    }
                }
            }
        }
    }

    {
        println!(
            "💀 [SESSION-LIFECYCLE] I/O handler exiting, marking session as INACTIVE: {session_id}"
        );
        let mut processes_guard = processes.lock().unwrap();
        if let Some(session) = processes_guard.get_mut(&session_id) {
            println!("💀 [SESSION-LIFECYCLE] Setting is_alive=false for session: {session_id}");
            session.is_alive = false;
            session.stdin = None;
            session.message_sender = None;
        } else {
            println!(
                "⚠️ [SESSION-LIFECYCLE] Session {session_id} not found in processes map when trying to mark inactive"
            );
        }
    }

    println!("🛑 [SESSION-LIFECYCLE] Session I/O handler finished for: {session_id}");
}

pub async fn send_response_to_cli(
    session_id: &str,
    request_id: u32,
    result: Option<serde_json::Value>,
    error: Option<crate::rpc::JsonRpcError>,
    processes: &ProcessMap,
) {
    let response = JsonRpcResponse {
        jsonrpc: "2.0".to_string(),
        id: request_id,
        result,
        error,
    };

    let response_json = serde_json::to_string(&response).unwrap();

    if let Ok(processes_guard) = processes.lock()
        && let Some(session) = processes_guard.get(session_id)
    {
        let _ = session.rpc_logger.log_rpc(&response_json);
    }

    if let Some(sender) = {
        let mut processes_guard = processes.lock().unwrap();
        processes_guard
            .get_mut(session_id)
            .and_then(|s| s.message_sender.clone())
    } {
        let _ = sender.send(response_json);
    }
}

async fn handle_cli_output_line(
    session_id: &str,
    line: &str,
    event_tx: &mpsc::UnboundedSender<InternalEvent>,
    _processes: &ProcessMap,
) {
    println!("🔧 [EDIT-DEBUG] handle_cli_output_line called for session: {session_id}");
    println!("🔧 [EDIT-DEBUG] Line content: {line}");

    if let Ok(json_value) = serde_json::from_str::<serde_json::Value>(line) {
        println!("🔧 [EDIT-DEBUG] Successfully parsed JSON from line");
        if let Some(method) = json_value.get("method").and_then(|m| m.as_str()) {
            match method {
                "streamAssistantMessageChunk" => {
                    if let Ok(params) = serde_json::from_value::<StreamAssistantMessageChunkParams>(
                        json_value.get("params").cloned().unwrap_or_default(),
                    ) {
                        if let Some(thought) = params.chunk.thought {
                            let _ = event_tx.send(InternalEvent::GeminiThought {
                                session_id: session_id.to_string(),
                                payload: GeminiThoughtPayload { thought },
                            });
                        }
                        if let Some(text) = params.chunk.text {
                            let _ = event_tx.send(InternalEvent::GeminiOutput {
                                session_id: session_id.to_string(),
                                payload: GeminiOutputPayload { text },
                            });
                        }
                    }
                }
                "session/update" => {
                    if let Ok(params) = serde_json::from_value::<SessionUpdateParams>(
                        json_value.get("params").cloned().unwrap_or_default(),
                    ) {
                        match params.update {
                            SessionUpdate::AgentMessageChunk { content } => {
                                match content {
                                    ContentBlock::Text { text } => {
                                        let _ = event_tx.send(InternalEvent::GeminiOutput {
                                            session_id: session_id.to_string(),
                                            payload: GeminiOutputPayload { text },
                                        });
                                    }
                                    _ => {
                                        // Handle other content types as needed
                                        println!("Received non-text content block: {content:?}");
                                    }
                                }
                            }
                            SessionUpdate::AgentThoughtChunk { content } => {
                                match content {
                                    ContentBlock::Text { text } => {
                                        let _ = event_tx.send(InternalEvent::GeminiThought {
                                            session_id: session_id.to_string(),
                                            payload: GeminiThoughtPayload { thought: text },
                                        });
                                    }
                                    _ => {
                                        // Handle other content types as needed
                                        println!(
                                            "Received non-text thought content block: {content:?}"
                                        );
                                    }
                                }
                            }
                            SessionUpdate::ToolCall {
                                tool_call_id,
                                status,
                                title,
                                content,
                                locations,
                                kind,
                                server_name,
                                tool_name,
                            } => {
                                println!(
                                    "🔧 [EDIT-DEBUG] Backend received ToolCall from CLI: tool_call_id={tool_call_id}, status={status:?}, title={title}"
                                );

                                // Emit pure ACP SessionUpdate event - no legacy conversion
                                let emit_result = event_tx.send(InternalEvent::AcpSessionUpdate {
                                    session_id: session_id.to_string(),
                                    update: SessionUpdate::ToolCall {
                                        tool_call_id: tool_call_id.clone(),
                                        status: status.clone(),
                                        title: title.clone(),
                                        content: content.clone(),
                                        locations: locations.clone(),
                                        kind: kind.clone(),
                                        server_name: server_name.clone(),
                                        tool_name: tool_name.clone(),
                                    },
                                });

                                if emit_result.is_err() {
                                    println!(
                                        "🔧 [EDIT-DEBUG] Failed to send ToolCall event: {emit_result:?}"
                                    );
                                } else {
                                    println!(
                                        "🔧 [EDIT-DEBUG] Successfully sent ToolCall event for: {tool_call_id}"
                                    );
                                }
                            }
                            SessionUpdate::ToolCallUpdate {
                                tool_call_id,
                                status,
                                content,
                                server_name,
                                tool_name,
                            } => {
                                println!(
                                    "🔧 [EDIT-DEBUG] Backend received ToolCallUpdate from CLI: tool_call_id={tool_call_id}, status={status:?}"
                                );
                                println!(
                                    "🔧 [EDIT-DEBUG] ToolCallUpdate has content: {} items",
                                    content.len()
                                );

                                // Emit pure ACP SessionUpdate event - no legacy conversion
                                let _ = event_tx.send(InternalEvent::AcpSessionUpdate {
                                    session_id: session_id.to_string(),
                                    update: SessionUpdate::ToolCallUpdate {
                                        tool_call_id: tool_call_id.clone(),
                                        status: status.clone(),
                                        content: content.clone(),
                                        server_name: server_name.clone(),
                                        tool_name: tool_name.clone(),
                                    },
                                });
                                println!(
                                    "🔧 [EDIT-DEBUG] Sent AcpSessionUpdate event for ToolCallUpdate: {tool_call_id}"
                                );
                            }
                        }
                    }
                }
                "session/request_permission" => {
                    println!("🔔 BACKEND: Received session/request_permission from CLI");
                    println!("🔔 BACKEND: JSON value: {json_value:?}");
                    // First try to parse and log what fails
                    let params_value = json_value.get("params").cloned().unwrap_or_default();
                    println!(
                        "🔔 BACKEND: Trying to parse params: {}",
                        serde_json::to_string_pretty(&params_value)
                            .unwrap_or("failed to stringify".to_string())
                    );

                    if let Ok(params) =
                        serde_json::from_value::<SessionRequestPermissionParams>(params_value)
                        && let Some(id) = json_value.get("id").and_then(|i| i.as_u64())
                    {
                        println!("🔔 BACKEND: Successfully parsed permission request with id={id}");
                        println!(
                            "🔔 BACKEND: Tool call ID in request: {}",
                            params.tool_call.tool_call_id
                        );
                        // Emit pure ACP permission request - no legacy conversion
                        let _ = event_tx.send(InternalEvent::AcpPermissionRequest {
                            session_id: session_id.to_string(),
                            request_id: id,
                            request: params,
                        });
                        println!(
                            "🔔 BACKEND: Sent InternalEvent::AcpPermissionRequest to event_tx"
                        );
                    } else {
                        // Try to get the specific parsing error
                        let parse_result = serde_json::from_value::<SessionRequestPermissionParams>(
                            json_value.get("params").cloned().unwrap_or_default(),
                        );
                        println!(
                            "❌ BACKEND: Failed to parse session/request_permission params: {:?}",
                            parse_result.err()
                        );
                    }
                }
                _ => {}
            }
        } else if json_value.get("result").is_some() {
            // Handle JSON-RPC responses (as opposed to notifications)
            if let Ok(result) = serde_json::from_value::<SessionPromptResult>(
                json_value.get("result").cloned().unwrap_or_default(),
            ) && result.stop_reason == "end_turn"
            {
                let _ = event_tx.send(InternalEvent::GeminiTurnFinished {
                    session_id: session_id.to_string(),
                });
            }
        }

        // ACP protocol handles request/response cycles through standard JSON-RPC
        // No need for special message tracking like the old sendUserMessage system
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    // use crate::events::MockEventEmitter; // Unused import removed
    use serde_json::json;
    // use std::sync::atomic::{AtomicU32, Ordering}; // Unused imports removed
    use std::sync::Arc;
    use std::time::Duration;
    use tokio::time::timeout;

    #[test]
    fn test_persistent_session_struct() {
        let session = PersistentSession {
            conversation_id: "test-id".to_string(),
            acp_session_id: None,
            pid: Some(12345),
            created_at: 1640995200,
            is_alive: true,
            stdin: None,
            message_sender: None,
            rpc_logger: Arc::new(NoOpRpcLogger),
            child: None,
            working_directory: ".".to_string(),
            backend_type: "gemini".to_string(),
            _environment: None,
        };

        assert_eq!(session.conversation_id, "test-id");
        assert_eq!(session.pid, Some(12345));
        assert_eq!(session.created_at, 1640995200);
        assert!(session.is_alive);
        assert!(session.stdin.is_none());
        assert!(session.message_sender.is_none());
        assert!(session.child.is_none());
    }

    #[test]
    fn test_process_status_serialization() {
        let status = ProcessStatus {
            conversation_id: "test-id".to_string(),
            pid: Some(12345),
            created_at: 1640995200,
            is_alive: true,
            backend_type: "gemini".to_string(),
        };

        let json = serde_json::to_string(&status).unwrap();
        let deserialized: ProcessStatus = serde_json::from_str(&json).unwrap();

        assert_eq!(status.conversation_id, deserialized.conversation_id);
        assert_eq!(status.pid, deserialized.pid);
        assert_eq!(status.created_at, deserialized.created_at);
        assert_eq!(status.is_alive, deserialized.is_alive);
    }

    #[test]
    fn test_process_status_from_persistent_session() {
        let session = PersistentSession {
            conversation_id: "test-session".to_string(),
            acp_session_id: None,
            pid: Some(9876),
            created_at: 1640995300,
            is_alive: false,
            stdin: None,
            message_sender: None,
            rpc_logger: Arc::new(NoOpRpcLogger),
            child: None,
            working_directory: ".".to_string(),
            backend_type: "gemini".to_string(),
            _environment: None,
        };

        let status = ProcessStatus::from(&session);
        assert_eq!(status.conversation_id, "test-session");
        assert_eq!(status.pid, Some(9876));
        assert_eq!(status.created_at, 1640995300);
        assert!(!status.is_alive);
    }

    #[test]
    fn test_session_manager_new() {
        let manager = SessionManager::new();
        let statuses = manager.get_process_statuses().unwrap();
        assert!(statuses.is_empty());
    }

    #[test]
    fn test_session_manager_default() {
        let manager = SessionManager::default();
        let statuses = manager.get_process_statuses().unwrap();
        assert!(statuses.is_empty());
    }

    #[test]
    fn test_session_manager_get_process_statuses() {
        let manager = SessionManager::new();

        // Add a session directly to processes
        {
            let mut processes = manager.processes.lock().unwrap();
            processes.insert(
                "test-session".to_string(),
                PersistentSession {
                    conversation_id: "test-session".to_string(),
                    acp_session_id: None,
                    pid: Some(12345),
                    created_at: 1640995200,
                    is_alive: true,
                    stdin: None,
                    message_sender: None,
                    rpc_logger: Arc::new(NoOpRpcLogger),
                    child: None,
                    working_directory: ".".to_string(),
                    backend_type: "gemini".to_string(),
                    _environment: None,
                },
            );
        }

        let statuses = manager.get_process_statuses().unwrap();
        assert_eq!(statuses.len(), 1);
        assert_eq!(statuses[0].conversation_id, "test-session");
        assert_eq!(statuses[0].pid, Some(12345));
        assert!(statuses[0].is_alive);
    }

    #[test]
    fn test_session_manager_kill_process_nonexistent() {
        let manager = SessionManager::new();

        // Killing a non-existent process should not error
        let result = manager.kill_process("nonexistent");
        assert!(result.is_ok());
    }

    #[test]
    fn test_session_manager_kill_process_no_child_no_pid() {
        let manager = SessionManager::new();

        // Add a session with no child and no pid
        {
            let mut processes = manager.processes.lock().unwrap();
            processes.insert(
                "test-session".to_string(),
                PersistentSession {
                    conversation_id: "test-session".to_string(),
                    acp_session_id: None,
                    pid: None,
                    created_at: 1640995200,
                    is_alive: true,
                    stdin: None,
                    message_sender: None,
                    rpc_logger: Arc::new(NoOpRpcLogger),
                    child: None,
                    working_directory: ".".to_string(),
                    backend_type: "gemini".to_string(),
                    _environment: None,
                },
            );
        }

        let result = manager.kill_process("test-session");
        assert!(result.is_ok());

        // Verify the session state was updated
        let statuses = manager.get_process_statuses().unwrap();
        assert_eq!(statuses.len(), 1);
        assert!(!statuses[0].is_alive);
        assert!(statuses[0].pid.is_none());
    }

    #[test]
    fn test_session_manager_get_processes() {
        let manager = SessionManager::new();
        let processes = manager.get_processes();
        assert!(processes.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn test_send_response_to_cli_no_session() {
        let processes: ProcessMap = Arc::new(Mutex::new(HashMap::new()));

        // Should not panic when session doesn't exist
        send_response_to_cli(
            "nonexistent",
            123,
            Some(json!({"status": "ok"})),
            None,
            &processes,
        )
        .await;
    }

    #[tokio::test]
    async fn test_send_response_to_cli_with_session() {
        let processes: ProcessMap = Arc::new(Mutex::new(HashMap::new()));
        let (tx, mut rx) = mpsc::unbounded_channel::<String>();

        // Add session with message sender
        {
            let mut guard = processes.lock().unwrap();
            guard.insert(
                "test-session".to_string(),
                PersistentSession {
                    conversation_id: "test-session".to_string(),
                    acp_session_id: None,
                    pid: Some(12345),
                    created_at: 1640995200,
                    is_alive: true,
                    stdin: None,
                    message_sender: Some(tx),
                    rpc_logger: Arc::new(NoOpRpcLogger),
                    child: None,
                    working_directory: ".".to_string(),
                    backend_type: "gemini".to_string(),
                    _environment: None,
                },
            );
        }

        send_response_to_cli(
            "test-session",
            123,
            Some(json!({"status": "ok"})),
            None,
            &processes,
        )
        .await;

        // Verify the response was sent
        let response = timeout(Duration::from_millis(100), rx.recv())
            .await
            .unwrap()
            .unwrap();
        let parsed: JsonRpcResponse = serde_json::from_str(&response).unwrap();
        assert_eq!(parsed.id, 123);
        assert_eq!(parsed.result, Some(json!({"status": "ok"})));
    }

    #[tokio::test]
    async fn test_handle_cli_output_line_invalid_json() {
        let (tx, _rx) = mpsc::unbounded_channel::<InternalEvent>();

        // Should not panic on invalid JSON
        let processes = Arc::new(Mutex::new(HashMap::new()));
        handle_cli_output_line("test-session", "invalid json", &tx, &processes).await;
    }

    #[tokio::test]
    async fn test_handle_cli_output_line_stream_assistant_message_chunk() {
        let (tx, mut rx) = mpsc::unbounded_channel::<InternalEvent>();

        let input = json!({
            "method": "streamAssistantMessageChunk",
            "params": {
                "chunk": {
                    "text": "Hello world",
                    "thought": "I should respond"
                }
            }
        })
        .to_string();

        let processes = Arc::new(Mutex::new(HashMap::new()));
        handle_cli_output_line("test-session", &input, &tx, &processes).await;

        // Should receive both thought and output events
        let event1 = timeout(Duration::from_millis(100), rx.recv())
            .await
            .unwrap()
            .unwrap();
        let event2 = timeout(Duration::from_millis(100), rx.recv())
            .await
            .unwrap()
            .unwrap();

        match (&event1, &event2) {
            (
                InternalEvent::GeminiThought {
                    session_id,
                    payload,
                },
                InternalEvent::GeminiOutput { .. },
            )
            | (
                InternalEvent::GeminiOutput { .. },
                InternalEvent::GeminiThought {
                    session_id,
                    payload,
                },
            ) => {
                assert_eq!(session_id, "test-session");
                assert_eq!(payload.thought, "I should respond");
            }
            _ => panic!(
                "Expected thought and output events, got: {:?}, {:?}",
                event1, event2
            ),
        }
    }

    #[tokio::test]
    async fn test_handle_cli_output_line_end_turn_response() {
        let (tx, mut rx) = mpsc::unbounded_channel::<InternalEvent>();

        let input = json!({
            "jsonrpc": "2.0",
            "id": 1000,
            "result": {
                "stopReason": "end_turn"
            }
        })
        .to_string();

        let processes = Arc::new(Mutex::new(HashMap::new()));
        handle_cli_output_line("test-session", &input, &tx, &processes).await;

        // Should receive a turn finished event
        let event = timeout(Duration::from_millis(100), rx.recv())
            .await
            .unwrap()
            .unwrap();

        match event {
            InternalEvent::GeminiTurnFinished { session_id } => {
                assert_eq!(session_id, "test-session");
            }
            _ => panic!("Expected GeminiTurnFinished event, got: {:?}", event),
        }
    }

    #[tokio::test]
    async fn test_handle_cli_output_line_non_end_turn_response() {
        let (tx, mut rx) = mpsc::unbounded_channel::<InternalEvent>();

        let input = json!({
            "jsonrpc": "2.0",
            "id": 1000,
            "result": {
                "stopReason": "max_tokens"
            }
        })
        .to_string();

        let processes = Arc::new(Mutex::new(HashMap::new()));
        handle_cli_output_line("test-session", &input, &tx, &processes).await;

        // Should not receive any events for non-end_turn responses
        let result = timeout(Duration::from_millis(100), rx.recv()).await;
        assert!(
            result.is_err(),
            "Should not receive events for non-end_turn responses"
        );
    }

    #[tokio::test]
    async fn test_handle_cli_output_line_unknown_method() {
        let (tx, _rx) = mpsc::unbounded_channel::<InternalEvent>();

        let input = json!({
            "method": "unknownMethod",
            "params": {}
        })
        .to_string();

        // Should not panic or produce events for unknown methods
        let processes = Arc::new(Mutex::new(HashMap::new()));
        handle_cli_output_line("test-session", &input, &tx, &processes).await;
    }

    #[test]
    fn test_json_rpc_request_creation() {
        let request = JsonRpcRequest {
            jsonrpc: "2.0".to_string(),
            id: 1,
            method: "initialize".to_string(),
            params: json!({"protocolVersion": "0.0.9"}),
        };

        let serialized = serde_json::to_string(&request).unwrap();
        let deserialized: JsonRpcRequest = serde_json::from_str(&serialized).unwrap();

        assert_eq!(request.jsonrpc, deserialized.jsonrpc);
        assert_eq!(request.id, deserialized.id);
        assert_eq!(request.method, deserialized.method);
        assert_eq!(request.params, deserialized.params);
    }

    #[test]
    fn test_json_rpc_response_creation() {
        let response = JsonRpcResponse {
            jsonrpc: "2.0".to_string(),
            id: 1,
            result: Some(json!({"status": "initialized"})),
            error: None,
        };

        let serialized = serde_json::to_string(&response).unwrap();
        let deserialized: JsonRpcResponse = serde_json::from_str(&serialized).unwrap();

        assert_eq!(response.jsonrpc, deserialized.jsonrpc);
        assert_eq!(response.id, deserialized.id);
        assert_eq!(response.result, deserialized.result);
        assert!(deserialized.error.is_none());
    }

    // Integration tests for critical session management functions
    // These tests address the integration test gaps identified in the audit

    #[tokio::test]
    async fn test_initialize_session_integration() {
        use crate::events::MockEventEmitter;
        use crate::test_utils::{EnvGuard, TestDirManager};
        use tempfile::TempDir;

        let mut env_guard = EnvGuard::new();
        let temp_dir = TempDir::new().unwrap();
        env_guard.set_temp_home(&temp_dir);

        let test_dir_manager = TestDirManager::new().unwrap();
        let working_dir = test_dir_manager
            .create_unique_subdir("test_session")
            .unwrap();

        let emitter = MockEventEmitter::new();
        let session_manager = SessionManager::new();

        // Test session initialization with mock emitter
        // Note: This will fail if gemini CLI is not installed, but tests the integration logic
        let result = initialize_session(
            SessionParams {
                session_id: "test-session-123".to_string(),
                working_directory: working_dir.to_string_lossy().to_string(),
                model: "gemini-2.5-flash".to_string(),
                backend_config: None,
                gemini_auth: None,
                llxprt_config: None,
            },
            emitter.clone(),
            &session_manager,
        )
        .await;

        // The result may fail due to missing CLI, but we can test the error handling
        match result {
            Ok((sender, _logger)) => {
                // If successful, verify the session was created
                let statuses = session_manager.get_process_statuses().unwrap();
                assert_eq!(statuses.len(), 1);
                assert_eq!(statuses[0].conversation_id, "test-session-123");
                assert!(statuses[0].is_alive);

                // Test that we can send a message (will be queued)
                let test_message = "test message";
                let send_result = sender.send(test_message.to_string());
                assert!(send_result.is_ok());
            }
            Err(e) => {
                // Expected if gemini CLI is not available
                // Verify it's the expected error type
                let error_msg = e.to_string();
                if error_msg.contains("Session initialization failed") {
                    // This is expected when CLI is not available
                    println!("Session init failed as expected (CLI not available): {e}");
                } else {
                    panic!("Unexpected error: {}", e);
                }
            }
        }

        // Verify events were emitted during initialization attempt
        assert!(emitter.total_events() > 0);
        assert!(emitter.has_event("cli-io-test-session-123"));
    }

    #[tokio::test]
    async fn test_session_manager_integration() {
        use crate::rpc::NoOpRpcLogger;
        use std::sync::Arc;

        let session_manager = SessionManager::new();

        // Test adding a mock session
        {
            let mut processes = session_manager.processes.lock().unwrap();
            processes.insert(
                "integration-test".to_string(),
                PersistentSession {
                    conversation_id: "integration-test".to_string(),
                    acp_session_id: None,
                    pid: Some(12345),
                    created_at: 1640995200,
                    is_alive: true,
                    stdin: None,
                    message_sender: None,
                    rpc_logger: Arc::new(NoOpRpcLogger),
                    child: None,
                    working_directory: ".".to_string(),
                    backend_type: "gemini".to_string(),
                    _environment: None,
                },
            );
        }

        // Test process status retrieval
        let statuses = session_manager.get_process_statuses().unwrap();
        assert_eq!(statuses.len(), 1);
        assert_eq!(statuses[0].conversation_id, "integration-test");
        assert!(statuses[0].is_alive);

        // Test process killing
        let kill_result = session_manager.kill_process("integration-test");
        assert!(kill_result.is_ok());

        // Verify process was marked as not alive
        let statuses_after_kill = session_manager.get_process_statuses().unwrap();
        assert_eq!(statuses_after_kill.len(), 1);
        assert!(!statuses_after_kill[0].is_alive);
    }

    #[tokio::test]
    async fn test_send_response_to_cli_integration() {
        use crate::rpc::{JsonRpcResponse, NoOpRpcLogger};
        use std::sync::Arc;
        use tokio::sync::mpsc;

        let processes: ProcessMap = Arc::new(Mutex::new(HashMap::new()));
        let (tx, mut rx) = mpsc::unbounded_channel::<String>();

        // Set up a mock session with message sender
        {
            let mut guard = processes.lock().unwrap();
            guard.insert(
                "integration-test".to_string(),
                PersistentSession {
                    conversation_id: "integration-test".to_string(),
                    acp_session_id: None,
                    pid: Some(12345),
                    created_at: 1640995200,
                    is_alive: true,
                    stdin: None,
                    message_sender: Some(tx),
                    rpc_logger: Arc::new(NoOpRpcLogger),
                    child: None,
                    working_directory: ".".to_string(),
                    backend_type: "gemini".to_string(),
                    _environment: None,
                },
            );
        }

        // Test sending a response
        send_response_to_cli(
            "integration-test",
            123,
            Some(serde_json::json!({"status": "success"})),
            None,
            &processes,
        )
        .await;

        // Verify the response was sent
        let response_json = rx.recv().await.unwrap();
        let response: JsonRpcResponse = serde_json::from_str(&response_json).unwrap();

        assert_eq!(response.id, 123);
        assert_eq!(
            response.result,
            Some(serde_json::json!({"status": "success"}))
        );
        assert!(response.error.is_none());
    }

    #[test]
    fn test_session_thread_safety() {
        use crate::rpc::NoOpRpcLogger;
        use std::sync::Arc;
        use std::thread;

        let session_manager = SessionManager::new();
        let session_manager = Arc::new(session_manager);

        let mut handles = vec![];

        // Spawn multiple threads that add and remove sessions
        for i in 0..10 {
            let manager = Arc::clone(&session_manager);
            let handle = thread::spawn(move || {
                let session_id = format!("thread-session-{}", i);

                // Add session
                {
                    let mut processes = manager.processes.lock().unwrap();
                    processes.insert(
                        session_id.clone(),
                        PersistentSession {
                            conversation_id: session_id.clone(),
                            acp_session_id: None,
                            // Use None for PID to avoid trying to kill non-existent processes
                            // This tests thread safety of the data structures, not process killing
                            pid: None,
                            created_at: 1640995200 + i as u64,
                            is_alive: true,
                            stdin: None,
                            message_sender: None,
                            rpc_logger: Arc::new(NoOpRpcLogger),
                            child: None,
                            working_directory: ".".to_string(),
                            backend_type: "gemini".to_string(),
                            _environment: None,
                        },
                    );
                }

                // Get status
                let statuses = manager.get_process_statuses().unwrap();
                assert!(statuses.iter().any(|s| s.conversation_id == session_id));

                // Kill session (marks as not alive without trying to kill a real process)
                manager.kill_process(&session_id).unwrap();
            });
            handles.push(handle);
        }

        // Wait for all threads to complete
        for handle in handles {
            handle.join().unwrap();
        }

        // Verify final state
        let final_statuses = session_manager.get_process_statuses().unwrap();
        assert_eq!(final_statuses.len(), 10);

        // All sessions should be marked as not alive
        for status in final_statuses {
            assert!(!status.is_alive);
        }
    }

    #[test]
    fn test_process_map_thread_safety() {
        use std::thread;

        let processes: ProcessMap = Arc::new(Mutex::new(HashMap::new()));
        let processes_clone = processes.clone();

        let handle = thread::spawn(move || {
            let mut guard = processes_clone.lock().unwrap();
            guard.insert(
                "thread-test".to_string(),
                PersistentSession {
                    conversation_id: "thread-test".to_string(),
                    acp_session_id: None,
                    pid: Some(999),
                    created_at: 1640995200,
                    is_alive: true,
                    stdin: None,
                    message_sender: None,
                    rpc_logger: Arc::new(NoOpRpcLogger),
                    child: None,
                    working_directory: ".".to_string(),
                    backend_type: "gemini".to_string(),
                    _environment: None,
                },
            );
        });

        handle.join().unwrap();

        let guard = processes.lock().unwrap();
        assert!(guard.contains_key("thread-test"));
        assert_eq!(guard.get("thread-test").unwrap().pid, Some(999));
    }

    #[test]
    fn test_skip_non_json_lines() {
        // Test that we correctly identify non-JSON lines that should be skipped
        let non_json_lines = vec![
            "Data collection is disabled.",
            "",
            "Warning: Something happened",
            "Loading...",
            "debug: info",
        ];

        for line in non_json_lines {
            // These should be identified as non-JSON and skipped
            let is_json_candidate = !line.trim().is_empty()
                && (line.trim().starts_with('{') || line.trim().starts_with('['));
            assert!(
                !is_json_candidate,
                "Line '{}' should be skipped as non-JSON",
                line
            );
        }

        // Test valid JSON lines
        let json_lines = vec![
            r#"{"jsonrpc": "2.0", "id": 1, "result": {}}"#,
            r#"[{"type": "test"}]"#,
            r#"{"method": "test"}"#,
        ];

        for line in json_lines {
            let is_json_candidate = !line.trim().is_empty()
                && (line.trim().starts_with('{') || line.trim().starts_with('['));
            assert!(
                is_json_candidate,
                "Line '{}' should be considered as potential JSON",
                line
            );

            // Verify it's actually parseable JSON
            assert!(
                serde_json::from_str::<serde_json::Value>(line.trim()).is_ok(),
                "Line '{}' should be valid JSON",
                line
            );
        }
    }

    #[test]
    fn test_session_manager_stress_add_remove() {
        let manager = SessionManager::new();

        // Add multiple sessions
        {
            let mut processes = manager.processes.lock().unwrap();
            for i in 0..10 {
                processes.insert(
                    format!("session-{}", i),
                    PersistentSession {
                        conversation_id: format!("session-{}", i),
                        acp_session_id: None,
                        pid: Some(1000 + i as u32),
                        created_at: 1640995200 + i as u64,
                        is_alive: true,
                        stdin: None,
                        message_sender: None,
                        rpc_logger: Arc::new(NoOpRpcLogger),
                        child: None,
                        working_directory: ".".to_string(),
                        backend_type: "gemini".to_string(),
                        _environment: None,
                    },
                );
            }
        }

        let statuses = manager.get_process_statuses().unwrap();
        assert_eq!(statuses.len(), 10);

        // Kill some sessions
        for i in 0..5 {
            manager.kill_process(&format!("session-{}", i)).unwrap();
        }

        let statuses = manager.get_process_statuses().unwrap();
        assert_eq!(statuses.len(), 10); // All still there but some not alive
        let alive_count = statuses.iter().filter(|s| s.is_alive).count();
        assert_eq!(alive_count, 5);
    }

    #[test]
    fn test_llxprt_config_creation() {
        let config = LLxprtConfig {
            provider: "anthropic".to_string(),
            api_key: "sk-ant-test".to_string(),
            model: "claude-3-5-sonnet-20241022".to_string(),
            base_url: None,
        };

        assert_eq!(config.provider, "anthropic");
        assert_eq!(config.api_key, "sk-ant-test");
        assert_eq!(config.model, "claude-3-5-sonnet-20241022");
        assert!(config.base_url.is_none());
    }

    #[test]
    fn test_llxprt_config_serialization() {
        let config = LLxprtConfig {
            provider: "openai".to_string(),
            api_key: "sk-test".to_string(),
            model: "gpt-4o".to_string(),
            base_url: Some("https://api.example.com/v1".to_string()),
        };

        let json = serde_json::to_string(&config).unwrap();
        let deserialized: LLxprtConfig = serde_json::from_str(&json).unwrap();

        assert_eq!(config.provider, deserialized.provider);
        assert_eq!(config.api_key, deserialized.api_key);
        assert_eq!(config.model, deserialized.model);
        assert_eq!(config.base_url, deserialized.base_url);
    }

    #[test]
    fn test_llxprt_config_optional_base_url() {
        let config_with_url = LLxprtConfig {
            provider: "openrouter".to_string(),
            api_key: "sk-or-test".to_string(),
            model: "meta-llama/llama-2-70b".to_string(),
            base_url: Some("https://openrouter.ai/api/v1".to_string()),
        };

        let config_without_url = LLxprtConfig {
            provider: "openai".to_string(),
            api_key: "sk-test".to_string(),
            model: "gpt-4o".to_string(),
            base_url: None,
        };

        assert!(config_with_url.base_url.is_some());
        assert!(config_without_url.base_url.is_none());
    }

    // ==================== SECURITY TESTS ====================

    #[test]
    #[serial_test::serial]
    fn test_environment_cleanup_on_drop() {
        // Set up a unique test var to avoid conflicts
        let test_var = format!("TEST_API_KEY_{}", std::process::id());

        // Ensure it's not set initially
        unsafe {
            std::env::remove_var(&test_var);
        }
        assert!(std::env::var(&test_var).is_err());

        {
            let _guard = EnvVarGuard::new(&test_var, "secret_value");
            // Variable should be set within this scope
            assert_eq!(std::env::var(&test_var).unwrap(), "secret_value");
        } // guard dropped here

        // Give a moment for cleanup
        std::thread::sleep(std::time::Duration::from_millis(10));

        // Variable should be cleared after drop
        assert!(
            std::env::var(&test_var).is_err(),
            "Environment variable should be cleared after guard drops"
        );
    }

    #[test]
    #[serial_test::serial]
    fn test_session_environment_llxprt_anthropic() {
        let test_var = "ANTHROPIC_API_KEY";
        unsafe {
            std::env::remove_var(test_var);
        }

        let config = LLxprtConfig {
            provider: "anthropic".to_string(),
            api_key: "sk-ant-test-key-12345".to_string(),
            model: "claude-3-5-sonnet-20241022".to_string(),
            base_url: None,
        };

        let env = SessionEnvironment::setup_llxprt(&config).unwrap();
        assert_eq!(env.var(test_var), Some("sk-ant-test-key-12345"));

        // The credential must never leak into the parent process environment.
        assert!(
            std::env::var(test_var).is_err(),
            "API key must not be set process-globally"
        );
    }

    #[test]
    #[serial_test::serial]
    fn test_session_environment_llxprt_openrouter_with_base_url() {
        let key_var = "OPENAI_API_KEY";
        let url_var = "OPENAI_BASE_URL";
        unsafe {
            std::env::remove_var(key_var);
        }
        unsafe {
            std::env::remove_var(url_var);
        }

        let config = LLxprtConfig {
            provider: "openrouter".to_string(),
            api_key: "sk-or-test".to_string(),
            model: "anthropic/claude-3.5-sonnet".to_string(),
            base_url: Some("https://openrouter.ai/api/v1".to_string()),
        };

        let env = SessionEnvironment::setup_llxprt(&config).unwrap();
        assert_eq!(env.var(key_var), Some("sk-or-test"));
        assert_eq!(env.var(url_var), Some("https://openrouter.ai/api/v1"));

        // Nothing may leak into the parent process environment.
        assert!(std::env::var(key_var).is_err());
        assert!(std::env::var(url_var).is_err());
    }

    #[test]
    #[serial_test::serial]
    fn test_session_environment_llxprt_requesty_with_base_url() {
        let key_var = "OPENAI_API_KEY";
        let url_var = "OPENAI_BASE_URL";
        unsafe {
            std::env::remove_var(key_var);
        }
        unsafe {
            std::env::remove_var(url_var);
        }

        let config = LLxprtConfig {
            provider: "requesty".to_string(),
            api_key: "sk-requesty-test".to_string(),
            model: "openai/gpt-4o-mini".to_string(),
            base_url: Some("https://router.requesty.ai/v1".to_string()),
        };

        let env = SessionEnvironment::setup_llxprt(&config).unwrap();
        assert_eq!(env.var(key_var), Some("sk-requesty-test"));
        assert_eq!(env.var(url_var), Some("https://router.requesty.ai/v1"));

        // Nothing may leak into the parent process environment.
        assert!(std::env::var(key_var).is_err());
        assert!(std::env::var(url_var).is_err());
    }

    #[test]
    #[serial_test::serial]
    fn test_session_environment_llxprt_opper_with_base_url() {
        let key_var = "OPENAI_API_KEY";
        let url_var = "OPENAI_BASE_URL";
        unsafe {
            std::env::remove_var(key_var);
        }
        unsafe {
            std::env::remove_var(url_var);
        }

        let config = LLxprtConfig {
            provider: "opper".to_string(),
            api_key: "op-test".to_string(),
            model: "claude-sonnet-4-6".to_string(),
            base_url: Some("https://api.opper.ai/v3/compat".to_string()),
        };

        let env = SessionEnvironment::setup_llxprt(&config).unwrap();
        assert_eq!(env.var(key_var), Some("op-test"));
        assert_eq!(env.var(url_var), Some("https://api.opper.ai/v3/compat"));

        // Nothing may leak into the parent process environment.
        assert!(std::env::var(key_var).is_err());
        assert!(std::env::var(url_var).is_err());
    }

    #[test]
    #[serial_test::serial]
    fn test_session_environment_llxprt_api_route_with_base_url() {
        let key_var = "OPENAI_API_KEY";
        let url_var = "OPENAI_BASE_URL";
        unsafe {
            std::env::remove_var(key_var);
        }
        unsafe {
            std::env::remove_var(url_var);
        }

        let config = LLxprtConfig {
            provider: "api-route".to_string(),
            api_key: "api-route-test-key".to_string(),
            model: "gpt-6.1-sol".to_string(),
            base_url: Some("https://global.api-route.com/v1".to_string()),
        };

        assert_eq!(llxprt_provider_name(&config), "openai");

        let env = SessionEnvironment::setup_llxprt(&config).unwrap();
        assert_eq!(env.var(key_var), Some("api-route-test-key"));
        assert_eq!(env.var(url_var), Some("https://global.api-route.com/v1"));

        // Nothing may leak into the parent process environment.
        assert!(std::env::var(key_var).is_err());
        assert!(std::env::var(url_var).is_err());
    }

    #[test]
    #[serial_test::serial]
    fn test_session_environment_llxprt_atlascloud_with_base_url() {
        let key_var = "OPENAI_API_KEY";
        let url_var = "OPENAI_BASE_URL";
        unsafe {
            std::env::remove_var(key_var);
        }
        unsafe {
            std::env::remove_var(url_var);
        }

        let config = LLxprtConfig {
            provider: "atlascloud".to_string(),
            api_key: "atlas-test".to_string(),
            model: "deepseek-ai/deepseek-v4-flash".to_string(),
            base_url: Some("https://api.atlascloud.ai/v1".to_string()),
        };

        let env = SessionEnvironment::setup_llxprt(&config).unwrap();
        assert_eq!(env.var(key_var), Some("atlas-test"));
        assert_eq!(env.var(url_var), Some("https://api.atlascloud.ai/v1"));

        // Nothing may leak into the parent process environment.
        assert!(std::env::var(key_var).is_err());
        assert!(std::env::var(url_var).is_err());
    }

    #[test]
    #[serial_test::serial]
    fn test_session_environment_llxprt_cheaperinference_with_base_url() {
        let key_var = "OPENAI_API_KEY";
        let url_var = "OPENAI_BASE_URL";
        unsafe {
            std::env::remove_var(key_var);
        }
        unsafe {
            std::env::remove_var(url_var);
        }

        let config = LLxprtConfig {
            provider: "cheaperinference".to_string(),
            api_key: "ci-test".to_string(),
            model: "gpt-5.4-mini".to_string(),
            base_url: Some("https://api.cheaperinference.com/v1".to_string()),
        };

        let env = SessionEnvironment::setup_llxprt(&config).unwrap();
        assert_eq!(env.var(key_var), Some("ci-test"));
        assert_eq!(
            env.var(url_var),
            Some("https://api.cheaperinference.com/v1")
        );

        // Nothing may leak into the parent process environment.
        assert!(std::env::var(key_var).is_err());
        assert!(std::env::var(url_var).is_err());
    }

    #[test]
    #[serial_test::serial]
    fn test_session_environment_llxprt_runcrate_with_base_url() {
        let key_var = "OPENAI_API_KEY";
        let url_var = "OPENAI_BASE_URL";
        unsafe {
            std::env::remove_var(key_var);
        }
        unsafe {
            std::env::remove_var(url_var);
        }

        let config = LLxprtConfig {
            provider: "runcrate".to_string(),
            api_key: "runcrate-test".to_string(),
            model: "deepseek-ai/DeepSeek-V4.1-Flash".to_string(),
            base_url: Some("https://runcrate-proxy.example.com/v1".to_string()),
        };

        assert_eq!(llxprt_provider_name(&config), "openai");
        let env = SessionEnvironment::setup_llxprt(&config).unwrap();
        assert_eq!(env.var(key_var), Some("runcrate-test"));
        assert_eq!(
            env.var(url_var),
            Some("https://runcrate-proxy.example.com/v1")
        );

        // Nothing may leak into the parent process environment.
        assert!(std::env::var(key_var).is_err());
        assert!(std::env::var(url_var).is_err());
    }

    #[test]
    fn test_session_environment_llxprt_runcrate_defaults_to_runcrate_endpoint() {
        for base_url in [None, Some(String::new()), Some(" \t".to_string())] {
            let config = LLxprtConfig {
                provider: "runcrate".to_string(),
                api_key: "runcrate-test".to_string(),
                model: "deepseek-ai/DeepSeek-V4.1-Flash".to_string(),
                base_url,
            };

            let env = SessionEnvironment::setup_llxprt(&config).unwrap();
            assert_eq!(env.var("OPENAI_API_KEY"), Some("runcrate-test"));
            assert_eq!(
                env.var("OPENAI_BASE_URL"),
                Some("https://api.runcrate.ai/v1")
            );
        }
    }

    #[test]
    #[serial_test::serial]
    fn test_session_environment_llxprt_standardcompute_with_base_url() {
        let key_var = "OPENAI_API_KEY";
        let url_var = "OPENAI_BASE_URL";
        unsafe {
            std::env::remove_var(key_var);
        }
        unsafe {
            std::env::remove_var(url_var);
        }

        let config = LLxprtConfig {
            provider: "standardcompute".to_string(),
            api_key: "standardcompute-test-key".to_string(),
            model: "StandardCompute".to_string(),
            base_url: Some("https://api.stdcmpt.com/v1".to_string()),
        };

        assert_eq!(llxprt_provider_name(&config), "openai");

        let env = SessionEnvironment::setup_llxprt(&config).unwrap();
        assert_eq!(env.var(key_var), Some("standardcompute-test-key"));
        assert_eq!(env.var(url_var), Some("https://api.stdcmpt.com/v1"));

        // Nothing may leak into the parent process environment.
        assert!(std::env::var(key_var).is_err());
        assert!(std::env::var(url_var).is_err());
    }

    #[test]
    fn test_session_environment_llxprt_standardcompute_defaults_to_official_endpoint() {
        for base_url in [None, Some("   ".to_string())] {
            let config = LLxprtConfig {
                provider: "standardcompute".to_string(),
                api_key: "standardcompute-test-key".to_string(),
                model: "StandardCompute".to_string(),
                base_url,
            };
            let env = SessionEnvironment::setup_llxprt(&config).unwrap();
            assert_eq!(
                env.var("OPENAI_BASE_URL"),
                Some("https://api.stdcmpt.com/v1")
            );
        }
    }

    #[tokio::test]
    async fn test_llxprt_command_passes_base_url_verbatim() {
        let dir = tempfile::tempdir().unwrap();
        #[cfg(windows)]
        std::fs::write(dir.path().join("llxprt.cmd"), "@echo %~7\r\n").unwrap();
        #[cfg(not(windows))]
        {
            // An unquoted IPv6 URL would match this path as a glob.
            let glob_match = dir.path().join("http:/1:8000");
            std::fs::create_dir_all(&glob_match).unwrap();
            std::fs::write(glob_match.join("v1"), "").unwrap();
        }

        for url in [
            "http://[::1]:8000/v1",
            "https://gateway.example/tenant%2Fteam/v1",
            "https://gateway.example/tenant%2Fteam%20name/v1",
            "https://gateway.example/team's/v1",
        ] {
            let config = LLxprtConfig {
                provider: "custom".to_string(),
                api_key: "test-key".to_string(),
                model: "test-model".to_string(),
                base_url: Some(format!(" {url} ")),
            };
            let env = SessionEnvironment::setup_llxprt(&config).unwrap();
            assert_eq!(env.var("OPENAI_BASE_URL"), Some(url));

            let mut command = llxprt_command(&config);
            env.apply_to(&mut command);
            #[cfg(not(windows))]
            let mut command = {
                let script = command
                    .as_std()
                    .get_args()
                    .nth(1)
                    .unwrap()
                    .to_str()
                    .unwrap();
                let mut shell = Command::new("sh");
                shell.args([
                    "-c",
                    &format!("llxprt() {{ printf '%s\\n' \"$7\"; }}; {script}"),
                ]);
                shell
            };
            command.current_dir(dir.path());

            let output = command.output().await.unwrap();
            assert!(output.status.success(), "{:?}", output);
            assert_eq!(String::from_utf8(output.stdout).unwrap().trim_end(), url);
        }
    }

    #[tokio::test]
    async fn test_llxprt_command_passes_model_verbatim() {
        let dir = tempfile::tempdir().unwrap();
        #[cfg(windows)]
        std::fs::write(dir.path().join("llxprt.cmd"), "@echo %~5\r\n").unwrap();

        for (model, validated) in [
            ("openai/gpt-4o", true),
            ("gpt-4o:free", true),
            ("team's-model", true),
            ("chat%PATH%", true),
            ("chat!", true),
            // Rejected by setup_llxprt; the quoting must hold on its own.
            ("chat$(id)", false),
            ("chat`id`", false),
        ] {
            let config = LLxprtConfig {
                provider: "litellm".to_string(),
                api_key: String::new(),
                model: model.to_string(),
                base_url: None,
            };
            assert_eq!(
                SessionEnvironment::setup_llxprt(&config).is_ok(),
                validated,
                "{model}"
            );

            let command = llxprt_command(&config);
            #[cfg(windows)]
            let mut command = command;
            #[cfg(not(windows))]
            let mut command = {
                let script = command
                    .as_std()
                    .get_args()
                    .nth(1)
                    .unwrap()
                    .to_str()
                    .unwrap();
                let mut shell = Command::new("sh");
                shell.args([
                    "-c",
                    &format!("llxprt() {{ printf '%s\\n' \"$5\"; }}; {script}"),
                ]);
                shell
            };
            command.current_dir(dir.path());

            let output = command.output().await.unwrap();
            assert!(output.status.success(), "{:?}", output);
            assert_eq!(String::from_utf8(output.stdout).unwrap().trim_end(), model);
        }
    }

    #[test]
    fn test_session_environment_llxprt_rejects_shell_syntax_in_model() {
        for model in [
            "chat$(id)",
            "chat`id`",
            "chat;id",
            "chat&calc",
            "chat|cat",
            "chat>out",
            "chat\"",
            "chat^",
            "chat model",
            "chat\nid",
        ] {
            let config = LLxprtConfig {
                provider: "litellm".to_string(),
                api_key: String::new(),
                model: model.to_string(),
                base_url: None,
            };
            assert!(
                SessionEnvironment::setup_llxprt(&config).is_err(),
                "{model:?} should be rejected"
            );
        }
    }

    #[test]
    fn test_session_environment_llxprt_rejects_shell_syntax_in_base_url() {
        for base_url in [
            "https://api.stdcmpt.com/v1&touch /tmp/sc",
            "https://api.stdcmpt.com/v1;id",
            "https://api.stdcmpt.com/v1!",
            "https://$(id).example.com/v1",
            "https://api.stdcmpt.com/`id`",
            "https://api.stdcmpt.com/v1|cat",
            "https://api.stdcmpt.com/v1\"",
            "https://api.stdcmpt.com/v1\nextra",
        ] {
            let config = LLxprtConfig {
                provider: "standardcompute".to_string(),
                api_key: "standardcompute-test-key".to_string(),
                model: "StandardCompute".to_string(),
                base_url: Some(base_url.to_string()),
            };
            assert!(
                SessionEnvironment::setup_llxprt(&config).is_err(),
                "{base_url} should be rejected"
            );
        }

        let config = LLxprtConfig {
            provider: "openrouter".to_string(),
            api_key: "openrouter-test-key".to_string(),
            model: "openai/gpt-5.5".to_string(),
            base_url: Some(" https://openrouter.ai/api/v1 ".to_string()),
        };
        assert!(SessionEnvironment::setup_llxprt(&config).is_ok());
    }

    #[test]
    #[serial_test::serial]
    fn test_session_environment_llxprt_morse_with_base_url() {
        let key_var = "OPENAI_API_KEY";
        let url_var = "OPENAI_BASE_URL";
        unsafe {
            std::env::remove_var(key_var);
        }
        unsafe {
            std::env::remove_var(url_var);
        }

        let config = LLxprtConfig {
            provider: "morse".to_string(),
            api_key: "morse-test".to_string(),
            model: "z-ai/glm-5.3-flash-uncensored".to_string(),
            base_url: Some("https://morse-proxy.example.com/v1".to_string()),
        };

        assert_eq!(llxprt_provider_name(&config), "openai");
        let env = SessionEnvironment::setup_llxprt(&config).unwrap();
        assert_eq!(env.var(key_var), Some("morse-test"));
        assert_eq!(env.var(url_var), Some("https://morse-proxy.example.com/v1"));

        // Nothing may leak into the parent process environment.
        assert!(std::env::var(key_var).is_err());
        assert!(std::env::var(url_var).is_err());
    }

    #[test]
    fn test_session_environment_llxprt_morse_defaults_to_morse_endpoint() {
        for base_url in [None, Some(String::new()), Some(" \t".to_string())] {
            let config = LLxprtConfig {
                provider: "morse".to_string(),
                api_key: "morse-test".to_string(),
                model: "z-ai/glm-5.3-flash-uncensored".to_string(),
                base_url,
            };

            let env = SessionEnvironment::setup_llxprt(&config).unwrap();
            assert_eq!(env.var("OPENAI_API_KEY"), Some("morse-test"));
            assert_eq!(
                env.var("OPENAI_BASE_URL"),
                Some("https://inference.trymorse.ai/v1")
            );
        }
    }

    #[test]
    #[serial_test::serial]
    fn test_session_environment_llxprt_litellm_with_base_url() {
        let config = LLxprtConfig {
            provider: "litellm".to_string(),
            api_key: "sk-litellm-virtual".to_string(),
            model: "claude-sonnet".to_string(),
            base_url: Some(" https://litellm.internal.example.com/v1 ".to_string()),
        };

        assert_eq!(llxprt_provider_name(&config), "openai");
        let env = SessionEnvironment::setup_llxprt(&config).unwrap();
        assert_eq!(env.var("OPENAI_API_KEY"), Some("sk-litellm-virtual"));
        assert_eq!(
            env.var("OPENAI_BASE_URL"),
            Some("https://litellm.internal.example.com/v1")
        );
        assert_eq!(
            config.effective_base_url(),
            Some("https://litellm.internal.example.com/v1")
        );

        // Nothing may leak into the parent process environment.
        assert!(std::env::var("OPENAI_API_KEY").is_err());
        assert!(std::env::var("OPENAI_BASE_URL").is_err());
    }

    #[test]
    fn test_session_environment_llxprt_litellm_defaults_to_local_proxy() {
        for base_url in [None, Some(String::new()), Some("  ".to_string())] {
            let config = LLxprtConfig {
                provider: "litellm".to_string(),
                api_key: String::new(),
                model: "gpt-4.1-mini".to_string(),
                base_url,
            };

            let env = SessionEnvironment::setup_llxprt(&config).unwrap();
            assert_eq!(env.var("OPENAI_BASE_URL"), Some("http://localhost:4000/v1"));
            // A proxy without auth gets an empty key, which also replaces any
            // OPENAI_API_KEY the app inherited.
            assert_eq!(env.var("OPENAI_API_KEY"), Some(""));
            assert_eq!(
                config.effective_base_url(),
                Some("http://localhost:4000/v1")
            );
        }
    }

    #[test]
    #[serial_test::serial]
    fn test_session_environment_llxprt_minimax_endpoints() {
        let cases = [
            (
                "minimax",
                "openai",
                "mm-open",
                "https://api.minimaxi.com/v1",
                "OPENAI_API_KEY",
                "OPENAI_BASE_URL",
                "ANTHROPIC_API_KEY",
                "ANTHROPIC_BASE_URL",
            ),
            (
                "minimax-anthropic",
                "anthropic",
                "mm-anth",
                "https://api.minimaxi.com/anthropic",
                "ANTHROPIC_API_KEY",
                "ANTHROPIC_BASE_URL",
                "OPENAI_API_KEY",
                "OPENAI_BASE_URL",
            ),
        ];

        for (provider, llxprt_provider, api_key, url, key_var, url_var, other_key, other_url) in
            cases
        {
            unsafe {
                std::env::remove_var(key_var);
                std::env::remove_var(url_var);
                std::env::remove_var(other_key);
                std::env::remove_var(other_url);
            }

            let config = LLxprtConfig {
                provider: provider.to_string(),
                api_key: api_key.to_string(),
                model: "MiniMax-M3".to_string(),
                base_url: Some(url.to_string()),
            };

            assert_eq!(llxprt_provider_name(&config), llxprt_provider);

            let env = SessionEnvironment::setup_llxprt(&config).unwrap();
            assert_eq!(env.var(key_var), Some(api_key));
            assert_eq!(env.var(url_var), Some(url));
            // The opposite provider's variables must not be set at all.
            assert_eq!(env.var(other_key), None);
            assert_eq!(env.var(other_url), None);

            // Credentials stay out of the parent process environment.
            assert!(std::env::var(key_var).is_err());
            assert!(std::env::var(url_var).is_err());
        }
    }

    #[test]
    #[serial_test::serial]
    fn test_session_environment_qwen() {
        let key_var = "OPENAI_API_KEY";
        let url_var = "OPENAI_BASE_URL";
        let model_var = "OPENAI_MODEL";
        unsafe {
            std::env::remove_var(key_var);
        }
        unsafe {
            std::env::remove_var(url_var);
        }
        unsafe {
            std::env::remove_var(model_var);
        }

        let config = QwenConfig {
            api_key: "qwen-test-key".to_string(),
            base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1".to_string(),
            model: "qwen-max".to_string(),
            yolo: None,
        };

        {
            let _env = SessionEnvironment::setup_qwen(&config).unwrap();
            assert_eq!(std::env::var(key_var).unwrap(), "qwen-test-key");
            assert_eq!(
                std::env::var(url_var).unwrap(),
                "https://dashscope.aliyuncs.com/compatible-mode/v1"
            );
            assert_eq!(std::env::var(model_var).unwrap(), "qwen-max");
        }

        std::thread::sleep(std::time::Duration::from_millis(10));
        assert!(std::env::var(key_var).is_err());
        assert!(std::env::var(url_var).is_err());
        assert!(std::env::var(model_var).is_err());
    }

    #[test]
    #[serial_test::serial]
    fn test_session_environment_gemini_api_key() {
        let test_var = "GEMINI_API_KEY";
        unsafe {
            std::env::remove_var(test_var);
        }

        let auth = GeminiAuthConfig {
            method: "gemini-api-key".to_string(),
            api_key: Some("gemini-test-key".to_string()),
            vertex_project: None,
            vertex_location: None,
            yolo: None,
        };

        {
            let _env = SessionEnvironment::setup_gemini(&auth).unwrap();
            assert_eq!(std::env::var(test_var).unwrap(), "gemini-test-key");
        }

        std::thread::sleep(std::time::Duration::from_millis(10));
        assert!(std::env::var(test_var).is_err());
    }

    #[test]
    #[serial_test::serial]
    fn test_session_environment_gemini_vertex_ai() {
        let project_var = "GOOGLE_CLOUD_PROJECT";
        let location_var = "GOOGLE_CLOUD_LOCATION";
        unsafe {
            std::env::remove_var(project_var);
        }
        unsafe {
            std::env::remove_var(location_var);
        }

        let auth = GeminiAuthConfig {
            method: "vertex-ai".to_string(),
            api_key: None,
            vertex_project: Some("test-project".to_string()),
            vertex_location: Some("us-central1".to_string()),
            yolo: None,
        };

        {
            let _env = SessionEnvironment::setup_gemini(&auth).unwrap();
            assert_eq!(std::env::var(project_var).unwrap(), "test-project");
            assert_eq!(std::env::var(location_var).unwrap(), "us-central1");
        }

        std::thread::sleep(std::time::Duration::from_millis(10));
        assert!(std::env::var(project_var).is_err());
        assert!(std::env::var(location_var).is_err());
    }

    #[test]
    #[serial_test::serial]
    fn test_multiple_sessions_environment_isolation() {
        // Two concurrent sessions using the SAME variable names must keep
        // independent values. Previously both wrote to the process environment,
        // so the second session clobbered the first one's credentials.
        let config1 = LLxprtConfig {
            provider: "openai".to_string(),
            api_key: "key1".to_string(),
            model: "model1".to_string(),
            base_url: Some("https://one.example.com/v1".to_string()),
        };

        let config2 = LLxprtConfig {
            provider: "minimax".to_string(),
            api_key: "key2".to_string(),
            model: "model2".to_string(),
            base_url: Some("https://api.minimaxi.com/v1".to_string()),
        };

        let env1 = SessionEnvironment::setup_llxprt(&config1).unwrap();
        let env2 = SessionEnvironment::setup_llxprt(&config2).unwrap();

        // Both map OPENAI_API_KEY, yet neither value is affected by the other.
        assert_eq!(env1.var("OPENAI_API_KEY"), Some("key1"));
        assert_eq!(env2.var("OPENAI_API_KEY"), Some("key2"));
        assert_eq!(
            env1.var("OPENAI_BASE_URL"),
            Some("https://one.example.com/v1")
        );
        assert_eq!(
            env2.var("OPENAI_BASE_URL"),
            Some("https://api.minimaxi.com/v1")
        );

        // And neither session touched the parent process environment.
        assert!(std::env::var("OPENAI_API_KEY").is_err());
        assert!(std::env::var("OPENAI_BASE_URL").is_err());
    }

    #[test]
    #[serial_test::serial]
    fn test_llxprt_credentials_applied_to_command_only() {
        let config = LLxprtConfig {
            provider: "minimax-anthropic".to_string(),
            api_key: "mm-secret".to_string(),
            model: "MiniMax-M3".to_string(),
            base_url: Some("https://api.minimaxi.com/anthropic".to_string()),
        };

        let env = SessionEnvironment::setup_llxprt(&config).unwrap();

        // Applying to a Command must not mutate the parent environment.
        let mut cmd = Command::new("cmd");
        env.apply_to(&mut cmd);

        assert!(std::env::var("ANTHROPIC_API_KEY").is_err());
        assert!(std::env::var("ANTHROPIC_BASE_URL").is_err());
        assert_eq!(env.var("ANTHROPIC_API_KEY"), Some("mm-secret"));
        assert_eq!(
            env.var("ANTHROPIC_BASE_URL"),
            Some("https://api.minimaxi.com/anthropic")
        );
    }

    /// Returns how `cmd` will set `name` in the child: `None` if untouched,
    /// `Some(None)` if removed, `Some(Some(v))` if set to `v`.
    fn command_env(cmd: &Command, name: &str) -> Option<Option<String>> {
        cmd.as_std()
            .get_envs()
            .find(|(key, _)| *key == std::ffi::OsStr::new(name))
            .map(|(_, value)| value.map(|v| v.to_string_lossy().into_owned()))
    }

    #[test]
    fn test_llxprt_strips_inherited_endpoints_without_base_url() {
        let config = LLxprtConfig {
            provider: "minimax".to_string(),
            api_key: "mm-key".to_string(),
            model: "MiniMax-M3".to_string(),
            base_url: None,
        };

        let env = SessionEnvironment::setup_llxprt(&config).unwrap();
        let mut cmd = Command::new("cmd");
        env.apply_to(&mut cmd);

        // No endpoint configured: inherited values must be removed, not passed through.
        assert_eq!(command_env(&cmd, "OPENAI_BASE_URL"), Some(None));
        assert_eq!(command_env(&cmd, "ANTHROPIC_BASE_URL"), Some(None));
        assert_eq!(
            command_env(&cmd, "OPENAI_API_KEY"),
            Some(Some("mm-key".to_string()))
        );
    }

    #[test]
    fn test_llxprt_configured_endpoint_survives_removal() {
        let config = LLxprtConfig {
            provider: "openai".to_string(),
            api_key: "k".to_string(),
            model: "m".to_string(),
            base_url: Some("https://api.minimax.io/v1".to_string()),
        };

        let env = SessionEnvironment::setup_llxprt(&config).unwrap();
        let mut cmd = Command::new("cmd");
        env.apply_to(&mut cmd);

        // The configured endpoint is set; the other provider's endpoint is stripped.
        assert_eq!(
            command_env(&cmd, "OPENAI_BASE_URL"),
            Some(Some("https://api.minimax.io/v1".to_string()))
        );
        assert_eq!(command_env(&cmd, "ANTHROPIC_BASE_URL"), Some(None));
    }

    #[test]
    #[serial_test::serial]
    fn test_qwen_does_not_strip_endpoint_vars() {
        let config = QwenConfig {
            api_key: "qwen-key".to_string(),
            base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1".to_string(),
            model: "qwen-max".to_string(),
            yolo: None,
        };

        // Qwen still relies on its process-level OPENAI_BASE_URL, so apply_to
        // must leave that variable alone for Qwen sessions.
        let env = SessionEnvironment::setup_qwen(&config).unwrap();
        let mut cmd = Command::new("cmd");
        env.apply_to(&mut cmd);
        assert_eq!(command_env(&cmd, "OPENAI_BASE_URL"), None);
        assert_eq!(command_env(&cmd, "ANTHROPIC_BASE_URL"), None);
    }
}
