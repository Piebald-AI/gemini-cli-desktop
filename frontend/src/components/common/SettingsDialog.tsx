import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Info, RefreshCw, ChevronsUpDown, Check } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useBackend, useBackendConfig } from "@/contexts/BackendContext";
import { GeminiAuthMethod, LLxprtConfig } from "@/types/backend";
import { supportedLanguages, languageNames } from "@/i18n";
import {
  getLLxprtProvider,
  LLXPRT_PROVIDER_PICKER_ORDER,
  providerLabel,
  resolveConnection,
  selectionUpdates,
} from "@/providers/llxprt";
import custom from "@/providers/llxprt/custom";
import { fetchCatalogModels } from "@/providers/llxprt/catalog";
import { baseUrlError, modelIdError } from "@/providers/llxprt/validation";
import type { CatalogModel as ProviderModel } from "@/providers/llxprt/types";
import {
  insecureEndpointWarning,
  isInsecureEndpoint,
} from "@/utils/endpointSecurity";

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onModelChange?: (model: string) => void;
}

export const SettingsDialog: React.FC<SettingsDialogProps> = ({
  open,
  onOpenChange,
  onModelChange,
}) => {
  const { t, i18n } = useTranslation();
  const { selectedBackend, switchBackend } = useBackend();
  const { config: qwenConfig, updateConfig: updateQwenConfig } =
    useBackendConfig("qwen");
  const { config: geminiConfig, updateConfig: updateGeminiConfig } =
    useBackendConfig("gemini");
  const { config: llxprtConfig, updateConfig: updateLLxprtConfig } =
    useBackendConfig("llxprt");
  // Loading resets unknown ids, so the fallback is only a type guard
  const llxprtProvider =
    getLLxprtProvider(llxprtConfig.provider) ?? LLXPRT_PROVIDER_PICKER_ORDER[0];

  // State for provider model fetching
  const [providerModels, setProviderModels] = useState<ProviderModel[]>([]);
  const [isFetchingModels, setIsFetchingModels] = useState(false);
  const [comboboxOpen, setComboboxOpen] = useState(false);
  const comboboxRef = useRef<HTMLDivElement>(null);
  // Identifies the latest model fetch so a slow response for a previous
  // provider or API key is discarded instead of being shown for the current one
  const modelFetchIdRef = useRef(0);
  const modelFetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Close combobox when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        comboboxRef.current &&
        !comboboxRef.current.contains(event.target as Node)
      ) {
        setComboboxOpen(false);
      }
    };

    if (comboboxOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => {
        document.removeEventListener("mousedown", handleClickOutside);
      };
    }
  }, [comboboxOpen]);

  // Model cache with timestamp, keyed by provider. Each entry records the full
  // API key it was fetched with so a different key never reuses its models.
  const [modelCache, setModelCache] = useState<
    Record<
      string,
      {
        apiKey: string;
        models: ProviderModel[];
        fetchedAt: number;
      }
    >
  >({});

  const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes
  const REQUEST_TIMEOUT = 10000; // 10 seconds

  const canFetchModels = llxprtProvider.catalog !== undefined;
  const apiKeyOptional = llxprtProvider.apiKey?.optional === true;
  const typedModel = llxprtConfig.model.trim();
  const modelProblem = typedModel ? modelIdError(typedModel) : undefined;
  const typedBaseUrl = llxprtConfig.baseUrl.trim();
  const baseUrlProblem =
    llxprtProvider.editableBaseUrl && typedBaseUrl
      ? baseUrlError(typedBaseUrl)
      : undefined;

  // Fetch models from the provider API with enhanced error handling and caching
  const fetchProviderModels = useCallback(async () => {
    const qwen = selectedBackend === "qwen";
    const provider = qwen ? custom : llxprtProvider;
    const { apiKey } = qwen ? qwenConfig : llxprtConfig;
    const name = provider.name;

    if (!apiKey && !provider.apiKey?.optional) {
      toast.error(`Please enter your ${name} API key first`);
      return;
    }

    const baseUrl = qwen
      ? qwenConfig.baseUrl
      : (resolveConnection(llxprtConfig).baseUrl ?? "");
    if (qwen && (qwenConfig.useOAuth || baseUrlError(baseUrl))) {
      toast.error("Enter a valid Qwen Code base URL first.");
      return;
    }
    const fetchId = ++modelFetchIdRef.current;
    const isCurrentFetch = () => fetchId === modelFetchIdRef.current;

    // Check cache first. Entries only match the exact API key they were
    // fetched with. Self-hosted endpoints each serve their own models.
    const cacheKey = qwen
      ? `qwen-code:${baseUrl}`
      : provider.catalog?.cachePerEndpoint
        ? `${provider.id}:${baseUrl}`
        : provider.id;
    const cached = modelCache[cacheKey];
    if (
      cached &&
      cached.apiKey === apiKey &&
      Date.now() - cached.fetchedAt < CACHE_DURATION
    ) {
      setProviderModels(cached.models);
      toast.success(`Loaded ${cached.models.length} models from cache`);
      return;
    }

    setIsFetchingModels(true);

    try {
      // Create abort controller for timeout
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

      // Warn, but still send: a LAN server over HTTP may be deliberate
      if (apiKey && isInsecureEndpoint(baseUrl, document.baseURI)) {
        toast.warning(insecureEndpointWarning(name));
      }

      const models = await fetchCatalogModels(provider, {
        baseUrl,
        apiKey,
        signal: controller.signal,
      }).finally(() => clearTimeout(timeoutId));

      // Provider or API key changed while the request was in flight
      if (!isCurrentFetch()) {
        return;
      }

      if (models.length === 0) {
        toast.warning("No models found. This may be a temporary issue.");
        return;
      }

      setProviderModels(models);

      // Update cache
      setModelCache((prev) => ({
        ...prev,
        [cacheKey]: {
          apiKey,
          models,
          fetchedAt: Date.now(),
        },
      }));

      toast.success(`Loaded ${models.length} models from ${name}`);
    } catch (error) {
      if (!isCurrentFetch()) {
        return;
      }

      console.error(`Error fetching ${name} models:`, error);

      if (error instanceof Error) {
        if (error.name === "AbortError") {
          toast.error(
            "Request timed out. Please check your internet connection."
          );
        } else {
          toast.error(error.message);
        }
      } else {
        toast.error("Failed to fetch models. Please try again.");
      }
    } finally {
      if (isCurrentFetch()) {
        setIsFetchingModels(false);
      }
    }
  }, [
    selectedBackend,
    qwenConfig,
    llxprtConfig,
    llxprtProvider,
    modelCache,
    CACHE_DURATION,
    REQUEST_TIMEOUT,
  ]);

  // Debounce to prevent spam clicking
  const debouncedFetchModels = useMemo(() => {
    return () => {
      if (modelFetchTimerRef.current) clearTimeout(modelFetchTimerRef.current);
      modelFetchTimerRef.current = setTimeout(() => {
        fetchProviderModels();
      }, 300);
    };
  }, [fetchProviderModels]);

  // Drop pending and in flight model fetches when the provider or API key
  // changes, discard models fetched with the previous credentials, and clear
  // the debounce timer on unmount
  useEffect(() => {
    modelFetchIdRef.current++;
    if (modelFetchTimerRef.current) clearTimeout(modelFetchTimerRef.current);
    setIsFetchingModels(false);
    setProviderModels([]);
    setComboboxOpen(false);
    return () => {
      if (modelFetchTimerRef.current) clearTimeout(modelFetchTimerRef.current);
    };
  }, [
    selectedBackend,
    qwenConfig.apiKey,
    qwenConfig.baseUrl,
    qwenConfig.useOAuth,
    llxprtConfig.provider,
    llxprtConfig.apiKey,
    llxprtConfig.baseUrl,
  ]);

  const selectQwenModel = (value: string) => {
    updateQwenConfig({ model: value });
    onModelChange?.(value || "qwen/qwen3-coder:free");
  };

  // Derive translations directly where needed; remove unused variable to satisfy TS

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-auto">
        <DialogHeader>
          <DialogTitle>{t("common.settingsTab")}</DialogTitle>
        </DialogHeader>

        <div className="space-y-6 py-2">
          {/* Language Selector */}
          <div>
            <label className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2 block">
              {t("conversations.language")}
            </label>
            <Select
              value={i18n.language}
              onValueChange={(value) => {
                i18n.changeLanguage(value);
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder={t("conversations.selectLanguage")} />
              </SelectTrigger>
              <SelectContent>
                {supportedLanguages.map((lang) => (
                  <SelectItem key={lang} value={lang}>
                    {languageNames[lang]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Backend Selector */}
          <div>
            <label className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2 block">
              {t("conversations.backend")}
            </label>
            <Select
              value={selectedBackend}
              onValueChange={(value) => {
                switchBackend(value as "gemini" | "qwen" | "llxprt");
                // No-op for model change here; model is handled below
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder={t("conversations.selectBackend")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="gemini">{t("backend.geminiCli")}</SelectItem>
                <SelectItem value="qwen">{t("backend.qwenCode")}</SelectItem>
                <SelectItem value="llxprt">LLxprt Code</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Qwen Code Configuration */}
          {selectedBackend === "qwen" && (
            <div className="space-y-3 p-3 border border-gray-200 dark:border-gray-700 rounded-md">
              <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300">
                {t("backend.qwenConfiguration")}
              </h4>

              {/* OAuth Checkbox */}
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="oauth-checkbox"
                  checked={qwenConfig.useOAuth}
                  onCheckedChange={(checked) =>
                    updateQwenConfig({ useOAuth: checked === true })
                  }
                />
                <label
                  htmlFor="oauth-checkbox"
                  className="text-sm font-medium text-gray-700 dark:text-gray-300 cursor-pointer"
                >
                  {t("conversations.oauth")}
                </label>
              </div>

              {!qwenConfig.useOAuth && (
                <>
                  <div>
                    <label className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1 block">
                      {t("conversations.apiKey")}
                    </label>
                    <Input
                      type="password"
                      value={qwenConfig.apiKey}
                      onChange={(e) =>
                        updateQwenConfig({
                          apiKey: e.target.value,
                        })
                      }
                      placeholder={t("conversations.apiKey")}
                    />
                  </div>

                  <div>
                    <label className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1 block">
                      {t("conversations.baseUrl")}
                    </label>
                    <Input
                      type="text"
                      value={qwenConfig.baseUrl}
                      onChange={(e) =>
                        updateQwenConfig({
                          baseUrl: e.target.value,
                        })
                      }
                      placeholder="https://openrouter.ai/api/v1"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-medium text-gray-600 dark:text-gray-400">
                        {t("conversations.model")}
                      </label>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={debouncedFetchModels}
                        disabled={
                          isFetchingModels ||
                          !qwenConfig.apiKey ||
                          !qwenConfig.baseUrl
                        }
                        className="h-6 text-xs"
                      >
                        <RefreshCw
                          className={`h-3 w-3 mr-1 ${isFetchingModels ? "animate-spin" : ""}`}
                        />
                        {isFetchingModels ? "Loading..." : "Fetch Models"}
                      </Button>
                    </div>
                    {providerModels.length > 0 && (
                      <select
                        aria-label="Fetched Qwen Code models"
                        className="mb-2 w-full rounded-md border bg-background p-2 text-sm"
                        value={
                          providerModels.some((m) => m.id === qwenConfig.model)
                            ? qwenConfig.model
                            : ""
                        }
                        onChange={(e) => selectQwenModel(e.target.value)}
                      >
                        <option disabled value="">
                          Select a model...
                        </option>
                        {providerModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name === m.id ? m.id : `${m.name} (${m.id})`}
                          </option>
                        ))}
                      </select>
                    )}
                    <Input
                      type="text"
                      value={qwenConfig.model}
                      onChange={(e) => selectQwenModel(e.target.value)}
                      placeholder="qwen/qwen3-coder:free"
                    />
                  </div>

                  {/* YOLO Mode Checkbox */}
                  <div className="flex items-center space-x-2">
                    <Checkbox
                      id="qwen-yolo-checkbox"
                      checked={qwenConfig.yolo || false}
                      onCheckedChange={(checked) => {
                        updateQwenConfig({ yolo: checked === true });
                      }}
                    />
                    <label
                      htmlFor="qwen-yolo-checkbox"
                      className="text-sm font-medium text-gray-700 dark:text-gray-300 cursor-pointer"
                    >
                      {t("conversations.yoloMode")}
                    </label>
                  </div>
                </>
              )}

              {/* YOLO Mode Checkbox for OAuth */}
              {qwenConfig.useOAuth && (
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="qwen-oauth-yolo-checkbox"
                    checked={qwenConfig.yolo || false}
                    onCheckedChange={(checked) => {
                      updateQwenConfig({ yolo: checked === true });
                    }}
                  />
                  <label
                    htmlFor="qwen-oauth-yolo-checkbox"
                    className="text-sm font-medium text-gray-700 dark:text-gray-300 cursor-pointer"
                  >
                    {t("conversations.yoloMode")}
                  </label>
                </div>
              )}
            </div>
          )}

          {/* Gemini Configuration */}
          {selectedBackend === "gemini" && (
            <div className="space-y-3">
              <div>
                <label className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2 block">
                  {t("conversations.model")}
                </label>
                <div className="flex items-center gap-2">
                  <Select
                    value={geminiConfig.defaultModel || "gemini-2.5-flash"}
                    onValueChange={(value) => {
                      updateGeminiConfig({ defaultModel: value });
                      onModelChange?.(value);
                    }}
                  >
                    <SelectTrigger
                      className="w-full"
                      aria-label={t("accessibility.selectGeminiModel")}
                    >
                      <SelectValue
                        placeholder={t("conversations.selectModel")}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="gemini-3.1-pro-preview">
                        {t("backend.geminiModels.pro31")}
                      </SelectItem>
                      <SelectItem value="gemini-3-pro-preview">
                        {t("backend.geminiModels.pro3")}
                      </SelectItem>
                      <SelectItem value="gemini-3-flash-preview">
                        {t("backend.geminiModels.flash3")}
                      </SelectItem>
                      <SelectItem value="gemini-2.5-pro">
                        {t("backend.geminiModels.pro")}
                      </SelectItem>
                      <SelectItem value="gemini-2.5-flash">
                        {t("backend.geminiModels.flash")}
                      </SelectItem>
                      <SelectItem value="gemini-2.5-flash-lite">
                        {t("backend.geminiModels.flashLite")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  {geminiConfig.defaultModel &&
                    [
                      "gemini-3.1-pro-preview",
                      "gemini-3-pro-preview",
                      "gemini-3-flash-preview",
                    ].includes(geminiConfig.defaultModel) && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            aria-label={t("backend.gemini3ProRequirement")}
                            className="inline-flex h-4 w-4 items-center justify-center rounded-sm text-blue-500 transition-colors hover:text-blue-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                          >
                            <Info className="h-4 w-4" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>
                          <p>{t("backend.gemini3ProRequirement")}</p>
                        </TooltipContent>
                      </Tooltip>
                    )}
                </div>
              </div>

              {/* Gemini Authentication Configuration */}
              <div className="space-y-3 mt-2">
                {/* Authentication Method Selector */}
                <div>
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2 block">
                    {t("conversations.authMethod")}
                  </label>
                  <Select
                    value={geminiConfig.authMethod}
                    onValueChange={(value) =>
                      updateGeminiConfig({
                        authMethod: value as GeminiAuthMethod,
                      })
                    }
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue
                        placeholder={t("conversations.selectAuthMethod")}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="oauth-personal">
                        <div className="flex flex-col">
                          <span>{t("backend.googleOAuth")}</span>
                        </div>
                      </SelectItem>
                      <SelectItem value="gemini-api-key">
                        <div className="flex flex-col">
                          <span>{t("backend.apiKey")}</span>
                        </div>
                      </SelectItem>
                      <SelectItem value="vertex-ai">
                        <div className="flex flex-col">
                          <span>{t("backend.vertexAi")}</span>
                        </div>
                      </SelectItem>
                      <SelectItem value="cloud-shell">
                        <div className="flex flex-col">
                          <span>{t("backend.cloudShell")}</span>
                        </div>
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {/* API Key input - only show for API Key auth */}
                {geminiConfig.authMethod === "gemini-api-key" && (
                  <div>
                    <label className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2 block">
                      {t("conversations.apiKey")}
                    </label>
                    <Input
                      type="password"
                      value={geminiConfig.apiKey || ""}
                      onChange={(e) =>
                        updateGeminiConfig({ apiKey: e.target.value })
                      }
                      placeholder={t("backend.enterApiKey")}
                    />
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                      {t("conversations.getApiKeyFrom")}{" "}
                      <a
                        href="https://aistudio.google.com/apikey"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-500 hover:underline"
                      >
                        {t("backend.googleAiStudio")}
                      </a>
                    </p>
                  </div>
                )}

                {/* Vertex AI configuration - only show for Vertex AI auth */}
                {geminiConfig.authMethod === "vertex-ai" && (
                  <>
                    <div>
                      <label className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2 block">
                        {t("conversations.gcpProjectId")}
                      </label>
                      <Input
                        type="text"
                        value={geminiConfig.vertexProject || ""}
                        onChange={(e) =>
                          updateGeminiConfig({
                            vertexProject: e.target.value,
                          })
                        }
                        placeholder={t("backend.enterProjectId")}
                      />
                    </div>
                    <div>
                      <label className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2 block">
                        {t("conversations.locationRegion")}
                      </label>
                      <Input
                        type="text"
                        value={geminiConfig.vertexLocation || ""}
                        onChange={(e) =>
                          updateGeminiConfig({
                            vertexLocation: e.target.value,
                          })
                        }
                        placeholder={t("backend.enterLocation")}
                      />
                    </div>
                  </>
                )}

                {/* OAuth information */}
                {geminiConfig.authMethod === "oauth-personal" && (
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {t("conversations.oauthLimits")}
                  </p>
                )}

                {/* Cloud Shell information */}
                {geminiConfig.authMethod === "cloud-shell" && (
                  <p className="text-sm text-gray-500 dark:text-gray-400">
                    {t("conversations.cloudShellInfo")}
                  </p>
                )}

                {/* YOLO Mode Checkbox */}
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="yolo-checkbox"
                    checked={geminiConfig.yolo || false}
                    onCheckedChange={(checked) => {
                      updateGeminiConfig({ yolo: checked === true });
                    }}
                  />
                  <label
                    htmlFor="yolo-checkbox"
                    className="text-sm font-medium text-gray-700 dark:text-gray-300 cursor-pointer"
                  >
                    {t("conversations.yoloMode")}
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* LLxprt Code Configuration */}
          {selectedBackend === "llxprt" && (
            <div className="space-y-3 p-3 border border-gray-200 dark:border-gray-700 rounded-md">
              <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300">
                LLxprt Code Configuration
              </h4>

              {/* Provider Selector */}
              <div>
                <label className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1 block">
                  {t("conversations.provider")}
                </label>
                <Select
                  value={llxprtConfig.provider}
                  onValueChange={(value) => {
                    const provider = getLLxprtProvider(value);
                    if (!provider) return;
                    const updates = selectionUpdates(provider);
                    if (updates.model) onModelChange?.(updates.model);
                    // Fetched model lists are provider specific
                    setProviderModels([]);
                    updateLLxprtConfig(updates);
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select Provider" />
                  </SelectTrigger>
                  <SelectContent>
                    {LLXPRT_PROVIDER_PICKER_ORDER.map((provider) => (
                      <SelectItem key={provider.id} value={provider.id}>
                        {providerLabel(provider)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* API Key */}
              <div>
                <label className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1 block">
                  {t("conversations.apiKey")}
                </label>
                <Input
                  type="password"
                  value={llxprtConfig.apiKey}
                  onChange={(e) =>
                    updateLLxprtConfig({
                      apiKey: e.target.value,
                    })
                  }
                  placeholder={apiKeyOptional ? "sk-... (optional)" : "sk-..."}
                />
              </div>

              {/* Provider-specific settings */}
              {llxprtProvider.options && (
                <div className="space-y-3 rounded-md border border-gray-200 p-3 dark:border-gray-700">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {llxprtProvider.options.map((option) => (
                      <div key={option.key}>
                        <label className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1 block">
                          {t(option.labelKey)}
                        </label>
                        <Select
                          value={
                            llxprtConfig[option.key] ?? option.defaultValue
                          }
                          onValueChange={(value) => {
                            const changed = {
                              [option.key]: value,
                            } as Partial<LLxprtConfig>;
                            updateLLxprtConfig({
                              ...changed,
                              baseUrl:
                                resolveConnection({
                                  ...llxprtConfig,
                                  ...changed,
                                }).baseUrl ?? "",
                            });
                          }}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {option.choices.map((choice) => (
                              <SelectItem
                                key={choice.value}
                                value={choice.value}
                              >
                                {t(choice.labelKey)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    ))}
                  </div>
                  {llxprtProvider.endpointLabelKey && (
                    <div>
                      <label className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1 block">
                        {t(llxprtProvider.endpointLabelKey)}
                      </label>
                      <Input
                        type="text"
                        readOnly
                        value={resolveConnection(llxprtConfig).baseUrl ?? ""}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Model */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-gray-600 dark:text-gray-400">
                    {t("conversations.model")}
                  </label>
                  {canFetchModels && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={debouncedFetchModels}
                      disabled={
                        isFetchingModels ||
                        (!llxprtConfig.apiKey && !apiKeyOptional)
                      }
                      className="h-6 text-xs"
                    >
                      <RefreshCw
                        className={`h-3 w-3 mr-1 ${isFetchingModels ? "animate-spin" : ""}`}
                      />
                      {isFetchingModels ? "Loading..." : "Fetch Models"}
                    </Button>
                  )}
                </div>

                {canFetchModels && providerModels.length > 0 ? (
                  <div className="relative" ref={comboboxRef}>
                    <Button
                      type="button"
                      variant="outline"
                      role="combobox"
                      aria-expanded={comboboxOpen}
                      className="w-full justify-between"
                      onClick={() => setComboboxOpen(!comboboxOpen)}
                    >
                      {llxprtConfig.model
                        ? providerModels.find(
                            (m) => m.id === llxprtConfig.model
                          )?.name || llxprtConfig.model
                        : "Select a model..."}
                      <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                    </Button>
                    {comboboxOpen && (
                      <div className="absolute z-50 mt-1 w-full rounded-md border bg-popover text-popover-foreground shadow-md outline-none animate-in">
                        <Command>
                          <CommandInput placeholder="Search models..." />
                          <CommandList>
                            <CommandEmpty>No model found.</CommandEmpty>
                            <CommandGroup>
                              {providerModels.map((model) => (
                                <CommandItem
                                  key={model.id}
                                  value={model.name}
                                  onSelect={() => {
                                    updateLLxprtConfig({ model: model.id });
                                    onModelChange?.(model.id);
                                    setComboboxOpen(false);
                                  }}
                                >
                                  <Check
                                    className={cn(
                                      "mr-2 h-4 w-4",
                                      llxprtConfig.model === model.id
                                        ? "opacity-100"
                                        : "opacity-0"
                                    )}
                                  />
                                  <div className="flex flex-col gap-1">
                                    <span className="font-medium text-sm">
                                      {model.name}
                                    </span>
                                    {model.description && (
                                      <span className="text-xs text-muted-foreground leading-tight">
                                        {model.description.slice(0, 100)}
                                        {model.description.length > 100
                                          ? "..."
                                          : ""}
                                      </span>
                                    )}
                                  </div>
                                </CommandItem>
                              ))}
                            </CommandGroup>
                          </CommandList>
                        </Command>
                      </div>
                    )}
                  </div>
                ) : (
                  <Input
                    type="text"
                    value={llxprtConfig.model}
                    list={
                      llxprtProvider.suggestedModels
                        ? `${llxprtProvider.id}-models`
                        : undefined
                    }
                    onChange={(e) => {
                      const value = e.target.value;
                      updateLLxprtConfig({ model: value });
                      onModelChange?.(value || "claude-sonnet-5-5");
                    }}
                    placeholder={llxprtProvider.modelPlaceholder}
                  />
                )}
                {modelProblem && (
                  <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                    {modelProblem}
                  </p>
                )}
              </div>

              {llxprtProvider.suggestedModels && (
                <datalist id={`${llxprtProvider.id}-models`}>
                  {llxprtProvider.suggestedModels.map((model) => (
                    <option key={model} value={model} />
                  ))}
                </datalist>
              )}

              {/* Base URL (custom endpoints and self-hosted proxies) */}
              {llxprtProvider.editableBaseUrl && (
                <div>
                  <label className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1 block">
                    {t("conversations.baseUrl")}
                  </label>
                  <Input
                    type="text"
                    value={llxprtConfig.baseUrl}
                    onChange={(e) => {
                      const baseUrl = e.target.value;
                      updateLLxprtConfig({
                        baseUrl,
                        ...llxprtProvider.onBaseUrlChange?.(
                          llxprtConfig.baseUrl,
                          baseUrl
                        ),
                      });
                    }}
                    placeholder={llxprtProvider.baseUrlPlaceholder}
                  />
                  {baseUrlProblem && (
                    <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                      {baseUrlProblem}
                    </p>
                  )}
                </div>
              )}

              {/* Info text */}
              <p className="text-xs text-gray-500 dark:text-gray-400">
                LLxprt Code supports multiple AI providers. Most providers are
                pre-configured - just add your API key and model. Select
                &quot;Custom&quot; for self-hosted or other OpenAI-compatible
                endpoints.
              </p>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};
