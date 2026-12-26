//! LLxprt Code sessions: validating the configuration and building the CLI
//! command and environment.
//!
//! The backend knows nothing about provider presets (Requesty, MiniMax,
//! LiteLLM, ...). The frontend resolves each preset to one of the providers
//! the LLxprt CLI implements natively plus a base URL; this module only
//! allowlists those native providers and checks the model and URL before
//! they reach a shell. See `frontend/src/providers/llxprt/`.

use super::SessionEnvironment;
use anyhow::{Context, Result, anyhow, bail};
use serde::{Deserialize, Serialize};
use tokio::process::Command;

#[cfg(windows)]
use super::CREATE_NO_WINDOW;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LLxprtConfig {
    /// The LLxprt CLI provider (`--provider`), one of [`CLI_PROVIDERS`].
    pub provider: String,
    pub api_key: String,
    pub model: String,
    /// Passed as `--baseurl`; `None` uses the CLI's built-in endpoint.
    pub base_url: Option<String>,
}

/// A provider the LLxprt CLI implements natively.
#[derive(Debug)]
struct CliProvider {
    name: &'static str,
    api_key_var: &'static str,
    /// Set to the base URL, for providers whose SDK reads one.
    base_url_var: Option<&'static str>,
}

/// The only values accepted for `--provider`. Keep in sync with
/// `LLXPRT_CLI_PROVIDERS` in `frontend/src/providers/llxprt/types.ts`.
const CLI_PROVIDERS: [CliProvider; 7] = [
    CliProvider {
        name: "anthropic",
        api_key_var: "ANTHROPIC_API_KEY",
        base_url_var: Some("ANTHROPIC_BASE_URL"),
    },
    CliProvider {
        name: "gemini",
        api_key_var: "GEMINI_API_KEY",
        base_url_var: None,
    },
    CliProvider {
        name: "groq",
        api_key_var: "GROQ_API_KEY",
        base_url_var: None,
    },
    CliProvider {
        name: "openai",
        api_key_var: "OPENAI_API_KEY",
        base_url_var: Some("OPENAI_BASE_URL"),
    },
    CliProvider {
        name: "qwen",
        api_key_var: "QWEN_API_KEY",
        base_url_var: None,
    },
    CliProvider {
        name: "together",
        api_key_var: "TOGETHER_API_KEY",
        base_url_var: None,
    },
    CliProvider {
        name: "xai",
        api_key_var: "X_API_KEY",
        base_url_var: None,
    },
];

/// Endpoint variables LLxprt reads. An inherited value could redirect the
/// session's API key to an endpoint the user did not configure.
const ENDPOINT_VARS: [&str; 2] = ["OPENAI_BASE_URL", "ANTHROPIC_BASE_URL"];

const MAX_MODEL_ID_LEN: usize = 256;
const MAX_BASE_URL_LEN: usize = 2048;

/// Characters a model id may contain after its leading letter or digit.
/// None of them means anything to `sh` inside single quotes or to `cmd.exe`
/// inside double quotes.
const MODEL_ID_CHARS: &str = "._:/@+=,~![]-";

/// URL characters without query, fragment or credentials (`? # & @`) and
/// without anything a shell would interpret. `%` stays for
/// percent-encoding, `[ ]` for IPv6 hosts.
const BASE_URL_CHARS: &str = "._~:/%[]+=,-";

/// Accepts an empty model (the CLI then uses its default) or one that
/// starts with an ASCII letter or digit, so it can never be read as a flag,
/// followed by [`MODEL_ID_CHARS`]. Mirrors `modelIdError` in the frontend.
fn validate_model(model: &str) -> Result<()> {
    if model.is_empty() {
        return Ok(());
    }
    if model.len() > MAX_MODEL_ID_LEN {
        bail!("Model id is longer than {MAX_MODEL_ID_LEN} characters");
    }
    let mut chars = model.chars();
    let starts_well = chars.next().is_some_and(|c| c.is_ascii_alphanumeric());
    if !starts_well || !chars.all(|c| c.is_ascii_alphanumeric() || MODEL_ID_CHARS.contains(c)) {
        bail!("Model id {model:?} contains unsupported characters");
    }
    Ok(())
}

/// Accepts an http(s) URL with a host, made of [`BASE_URL_CHARS`]. Mirrors
/// `baseUrlError` in the frontend.
fn validate_base_url(base_url: &str) -> Result<()> {
    if base_url.len() > MAX_BASE_URL_LEN {
        bail!("Base URL is longer than {MAX_BASE_URL_LEN} characters");
    }
    if let Some(c) = base_url
        .chars()
        .find(|&c| !(c.is_ascii_alphanumeric() || BASE_URL_CHARS.contains(c)))
    {
        bail!("Base URL contains an unsupported character: {c:?}");
    }
    let url = url::Url::parse(base_url).context("Base URL is not a valid URL")?;
    if !matches!(url.scheme(), "http" | "https") {
        bail!("Base URL must use http or https");
    }
    if url.host_str().is_none_or(str::is_empty) {
        bail!("Base URL must name a host");
    }
    Ok(())
}

impl LLxprtConfig {
    fn base_url(&self) -> Option<&str> {
        self.base_url
            .as_deref()
            .map(str::trim)
            .filter(|url| !url.is_empty())
    }

    /// Checks everything that reaches the command line and returns the CLI
    /// provider. The provider must be one of [`CLI_PROVIDERS`] exactly;
    /// model ids and URLs come from the user or from a catalogue, so
    /// neither is trusted.
    fn validate(&self) -> Result<&'static CliProvider> {
        let provider = CLI_PROVIDERS
            .iter()
            .find(|provider| provider.name == self.provider)
            .ok_or_else(|| anyhow!("Unsupported LLxprt provider: {:?}", self.provider))?;
        validate_model(&self.model)?;
        if let Some(url) = self.base_url() {
            validate_base_url(url)?;
        }
        Ok(provider)
    }
}

impl SessionEnvironment {
    /// Builds the environment for an LLxprt session.
    ///
    /// Provider credentials are returned as session-scoped variables rather than
    /// being written to the parent process environment.
    pub(super) fn setup_llxprt(config: &LLxprtConfig) -> Result<Self> {
        let provider = config.validate()?;
        println!(
            "🔧 [HANDSHAKE] Setting up LLxprt Code environment for provider: {}",
            provider.name
        );
        println!("🔧 [HANDSHAKE] Using API key (security delegated to CLI)");

        // Set even when empty (a proxy without auth), so an inherited key
        // never reaches the configured endpoint.
        let mut vars = vec![(provider.api_key_var.to_string(), config.api_key.clone())];
        if let (Some(var), Some(url)) = (provider.base_url_var, config.base_url()) {
            vars.push((var.to_string(), url.to_string()));
        }
        for (name, _) in &vars {
            println!("🔧 [HANDSHAKE] Set {name} (session-scoped)");
        }

        // Strip inherited endpoints before applying the session's own endpoint.
        Ok(Self {
            _guards: Vec::new(),
            vars,
            removed: ENDPOINT_VARS.to_vec(),
        })
    }
}

#[cfg(not(windows))]
fn quote_sh_arg(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

/// Builds the LLxprt command. Validates again, so a command can never be
/// built from an unchecked configuration: the provider comes from
/// [`CLI_PROVIDERS`], never from the request, and the model and URL are
/// passed quoted, so neither is parsed as shell syntax.
pub(super) fn llxprt_command(config: &LLxprtConfig) -> Result<Command> {
    let provider = config.validate()?.name;
    let mut args = format!("llxprt --experimental-acp --provider {provider}");
    // An empty model would otherwise swallow the next flag as its value.
    let model = Some(config.model.as_str()).filter(|model| !model.is_empty());
    let base_url = config.base_url();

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
        Ok(command)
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
        Ok(command)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Accept/reject cases shared with the frontend's validation tests.
    const VALIDATION_CASES: &str =
        include_str!("../../../../frontend/src/providers/llxprt/validation-cases.json");

    #[derive(Deserialize)]
    struct Cases {
        valid: Vec<String>,
        invalid: Vec<String>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct ValidationCases {
        models: Cases,
        base_urls: Cases,
    }

    fn validation_cases() -> ValidationCases {
        serde_json::from_str(VALIDATION_CASES).unwrap()
    }

    fn config(provider: &str, model: &str, base_url: Option<&str>) -> LLxprtConfig {
        LLxprtConfig {
            provider: provider.to_string(),
            api_key: "test-key".to_string(),
            model: model.to_string(),
            base_url: base_url.map(str::to_string),
        }
    }

    /// Every variable LLxprt sessions use, as set in this process. Compare
    /// before and after: the developer may have real values exported. Use
    /// `assert!` rather than `assert_eq!`, which would print those keys.
    fn parent_env() -> Vec<Option<std::ffi::OsString>> {
        CLI_PROVIDERS
            .iter()
            .map(|provider| provider.api_key_var)
            .chain(ENDPOINT_VARS)
            .map(std::env::var_os)
            .collect()
    }

    /// Returns how `cmd` will set `name` in the child: `None` if untouched,
    /// `Some(None)` if removed, `Some(Some(v))` if set to `v`.
    fn command_env(cmd: &Command, name: &str) -> Option<Option<String>> {
        cmd.as_std()
            .get_envs()
            .find(|(key, _)| *key == std::ffi::OsStr::new(name))
            .map(|(_, value)| value.map(|v| v.to_string_lossy().into_owned()))
    }

    /// Runs the command against a stand-in `llxprt` that prints argument
    /// `position`, and returns what it printed.
    async fn printed_arg(config: &LLxprtConfig, position: u8) -> String {
        let dir = tempfile::tempdir().unwrap();
        #[cfg(windows)]
        std::fs::write(
            dir.path().join("llxprt.cmd"),
            format!("@echo %~{position}\r\n"),
        )
        .unwrap();
        #[cfg(not(windows))]
        {
            // An unquoted IPv6 URL would match this path as a glob.
            let glob_match = dir.path().join("http:/1:8000");
            std::fs::create_dir_all(&glob_match).unwrap();
            std::fs::write(glob_match.join("v1"), "").unwrap();
        }

        let env = SessionEnvironment::setup_llxprt(config).unwrap();
        let mut command = llxprt_command(config).unwrap();
        env.apply_to(&mut command);
        // Found through PATH, since `NoDefaultCurrentDirectoryInExePath`
        // keeps cmd from searching the current directory
        #[cfg(windows)]
        command.env(
            "PATH",
            std::env::join_paths(std::iter::once(dir.path().to_path_buf()).chain(
                std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()),
            ))
            .unwrap(),
        );
        #[cfg(not(windows))]
        let mut command = {
            let script = command
                .as_std()
                .get_args()
                .nth(1)
                .unwrap()
                .to_str()
                .unwrap()
                .to_string();
            let mut shell = Command::new("sh");
            shell.args([
                "-c",
                &format!("llxprt() {{ printf '%s\\n' \"${position}\"; }}; {script}"),
            ]);
            shell
        };
        command.current_dir(dir.path());

        let output = command.output().await.unwrap();
        assert!(output.status.success(), "{output:?}");
        String::from_utf8(output.stdout)
            .unwrap()
            .trim_end()
            .to_string()
    }

    #[test]
    fn config_round_trips_through_json() {
        for base_url in [None, Some("https://api.example.com/v1")] {
            let config = config("openai", "gpt-4", base_url);
            let json = serde_json::to_string(&config).unwrap();
            let back: LLxprtConfig = serde_json::from_str(&json).unwrap();
            assert_eq!(back.provider, config.provider);
            assert_eq!(back.api_key, config.api_key);
            assert_eq!(back.model, config.model);
            assert_eq!(back.base_url, config.base_url);
        }
    }

    #[test]
    fn cli_providers_match_the_frontend() {
        let types = include_str!("../../../../frontend/src/providers/llxprt/types.ts");
        let start = types.find("LLXPRT_CLI_PROVIDERS = [").unwrap();
        let list = &types[start..start + types[start..].find(']').unwrap()];
        let mut frontend: Vec<&str> = list.split('"').skip(1).step_by(2).collect();
        frontend.sort_unstable();
        let backend: Vec<&str> = CLI_PROVIDERS.iter().map(|p| p.name).collect();
        assert_eq!(frontend, backend);
    }

    #[test]
    #[serial_test::serial]
    fn each_cli_provider_gets_its_key_and_endpoint_variables() {
        let url = "https://gateway.example/v1";
        let before = parent_env();
        for provider in &CLI_PROVIDERS {
            let env =
                SessionEnvironment::setup_llxprt(&config(provider.name, "m", Some(url))).unwrap();
            assert_eq!(env.var(provider.api_key_var), Some("test-key"));
            for var in ENDPOINT_VARS {
                let expected = (provider.base_url_var == Some(var)).then_some(url);
                assert_eq!(env.var(var), expected, "{} {var}", provider.name);
            }
            // The credential must never leak into the parent process environment.
            assert!(
                parent_env() == before,
                "{} changed the parent environment",
                provider.name
            );
        }
    }

    #[test]
    fn rejects_providers_the_cli_does_not_implement() {
        for provider in [
            "",
            "OpenAI",
            " openai",
            "openai ",
            "custom",
            "requesty",
            "minimax",
            "minimax-anthropic",
            "openai; touch /tmp/pwned",
            "openai && calc",
            "openai --yolo",
            "$(id)",
            "`id`",
        ] {
            let config = config(provider, "m", Some("https://gateway.example/v1"));
            assert!(
                SessionEnvironment::setup_llxprt(&config).is_err(),
                "{provider:?}"
            );
            assert!(llxprt_command(&config).is_err(), "{provider:?}");
        }
    }

    #[test]
    fn model_ids_follow_the_shared_cases() {
        let cases = validation_cases().models;
        assert!(!cases.valid.is_empty() && !cases.invalid.is_empty());
        for model in &cases.valid {
            assert!(
                validate_model(model).is_ok(),
                "{model:?} should be accepted"
            );
        }
        for model in &cases.invalid {
            assert!(
                validate_model(model).is_err(),
                "{model:?} should be rejected"
            );
            let config = config("openai", model, None);
            assert!(SessionEnvironment::setup_llxprt(&config).is_err());
            assert!(llxprt_command(&config).is_err());
        }
        assert!(validate_model(&"a".repeat(MAX_MODEL_ID_LEN)).is_ok());
        assert!(validate_model(&"a".repeat(MAX_MODEL_ID_LEN + 1)).is_err());
    }

    #[test]
    fn base_urls_follow_the_shared_cases() {
        let cases = validation_cases().base_urls;
        assert!(!cases.valid.is_empty() && !cases.invalid.is_empty());
        for url in &cases.valid {
            assert!(validate_base_url(url).is_ok(), "{url:?} should be accepted");
        }
        for url in cases.invalid.iter().filter(|url| !url.trim().is_empty()) {
            assert!(
                validate_base_url(url).is_err(),
                "{url:?} should be rejected"
            );
            let config = config("openai", "m", Some(url));
            assert!(SessionEnvironment::setup_llxprt(&config).is_err());
            assert!(llxprt_command(&config).is_err());
        }
    }

    #[tokio::test]
    async fn every_accepted_model_reaches_the_cli_verbatim() {
        for model in validation_cases().models.valid {
            let config = config("openai", &model, None);
            assert_eq!(printed_arg(&config, 5).await, model);
        }
    }

    #[tokio::test]
    async fn every_accepted_base_url_reaches_the_cli_verbatim() {
        for url in validation_cases().base_urls.valid {
            let config = config("openai", "m", Some(&format!(" {url} ")));
            assert_eq!(printed_arg(&config, 7).await, url);
        }
    }

    #[test]
    fn an_empty_model_and_base_url_are_left_out() {
        let config = config("anthropic", "", Some("  "));
        let command = llxprt_command(&config).unwrap();
        let args: Vec<String> = command
            .as_std()
            .get_args()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect();
        let args = args.join(" ");
        assert!(args.contains("--provider anthropic"), "{args}");
        assert!(!args.contains("--model"), "{args}");
        assert!(!args.contains("--baseurl"), "{args}");
    }

    #[test]
    #[serial_test::serial]
    fn concurrent_sessions_keep_their_own_credentials() {
        // Two concurrent sessions using the SAME variable names must keep
        // independent values. Previously both wrote to the process environment,
        // so the second session clobbered the first one's credentials.
        let mut config1 = config("openai", "model1", Some("https://one.example.com/v1"));
        config1.api_key = "key1".to_string();
        let mut config2 = config("openai", "model2", Some("https://api.minimaxi.com/v1"));
        config2.api_key = "key2".to_string();

        let before = parent_env();
        let env1 = SessionEnvironment::setup_llxprt(&config1).unwrap();
        let env2 = SessionEnvironment::setup_llxprt(&config2).unwrap();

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
        assert!(parent_env() == before, "parent environment changed");
    }

    #[test]
    #[serial_test::serial]
    fn credentials_are_applied_to_the_command_only() {
        let config = config(
            "anthropic",
            "MiniMax-M3",
            Some("https://api.minimaxi.com/anthropic"),
        );
        let before = parent_env();
        let env = SessionEnvironment::setup_llxprt(&config).unwrap();

        // Applying to a Command must not mutate the parent environment.
        let mut cmd = Command::new("cmd");
        env.apply_to(&mut cmd);

        assert!(parent_env() == before, "parent environment changed");
        assert_eq!(
            command_env(&cmd, "ANTHROPIC_API_KEY"),
            Some(Some("test-key".to_string()))
        );
        assert_eq!(
            command_env(&cmd, "ANTHROPIC_BASE_URL"),
            Some(Some("https://api.minimaxi.com/anthropic".to_string()))
        );
        // The other provider's endpoint is stripped, not inherited.
        assert_eq!(command_env(&cmd, "OPENAI_BASE_URL"), Some(None));
    }

    #[test]
    fn inherited_endpoints_are_stripped_without_a_base_url() {
        let config = config("openai", "gpt-4o", None);
        let env = SessionEnvironment::setup_llxprt(&config).unwrap();
        let mut cmd = Command::new("cmd");
        env.apply_to(&mut cmd);

        // No endpoint configured: inherited values must be removed, not passed through.
        assert_eq!(command_env(&cmd, "OPENAI_BASE_URL"), Some(None));
        assert_eq!(command_env(&cmd, "ANTHROPIC_BASE_URL"), Some(None));
        assert_eq!(
            command_env(&cmd, "OPENAI_API_KEY"),
            Some(Some("test-key".to_string()))
        );
    }
}
