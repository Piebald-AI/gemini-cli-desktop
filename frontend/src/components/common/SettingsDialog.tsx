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
import {
  GeminiAuthMethod,
  LLxprtApiFormat,
  LLxprtProvider,
  LLxprtRegion,
} from "@/types/backend";
import {
  filterProviderModels,
  getMiniMaxEndpoint,
  MINIMAX_DEFAULT_MODEL,
  MINIMAX_MODELS,
} from "@/utils/providerConfig";
import { supportedLanguages, languageNames } from "@/i18n";
import {
  ATLASCLOUD_DEFAULT_MODEL,
  RUNCRATE_DEFAULT_MODEL,
  MORSE_DEFAULT_MODEL,
  LITELLM_DEFAULT_BASE_URL,
  MODEL_PLACEHOLDERS,
  OPPER_DEFAULT_MODEL,
  API_ROUTE_DEFAULT_MODEL,
  CHEAPER_INFERENCE_DEFAULT_MODEL,
  STANDARDCOMPUTE_DEFAULT_MODEL,
  supportsModelFetch,
} from "@/utils/providerConfig";

import { isAPIRouteChatModel } from "@/utils/apiRouteModels";
import {
  fetchLiteLLMCatalogue,
  liteLLMCatalogueUrl,
  liteLLMChatModels,
  liteLLMProxyRoot,
} from "@/utils/litellmModels";
import {
  insecureEndpointWarning,
  isInsecureEndpoint,
} from "@/utils/endpointSecurity";

interface ProviderModel {
  id: string;
  name: string;
  description: string;
}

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
  const minimaxApiFormat = llxprtConfig.apiFormat ?? "openai";
  const minimaxRegion = llxprtConfig.region ?? "global";

  // State for provider model fetching (OpenRouter, Requesty, Opper, Atlas Cloud, Runcrate, Morse)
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

  const canFetchModels = supportsModelFetch(llxprtConfig.provider);

  // Fetch models from the provider API with enhanced error handling and caching
  const fetchProviderModels = useCallback(async () => {
    const isRequesty = llxprtConfig.provider === "requesty";
    const isOpper = llxprtConfig.provider === "opper";
    const isAPIRoute = llxprtConfig.provider === "api-route";
    const isAtlasCloud = llxprtConfig.provider === "atlascloud";
    const isCheaperInference = llxprtConfig.provider === "cheaperinference";
    const isRuncrate = llxprtConfig.provider === "runcrate";
    const isStandardCompute = llxprtConfig.provider === "standardcompute";
    const isMorse = llxprtConfig.provider === "morse";
    const isLiteLLM = llxprtConfig.provider === "litellm";
    const providerLabel = isRequesty
      ? "Requesty"
      : isOpper
        ? "Opper"
        : isAPIRoute
          ? "API Route"
          : isAtlasCloud
            ? "Atlas Cloud"
            : isCheaperInference
              ? "Cheaper Inference"
              : isRuncrate
                ? "Runcrate"
                : isStandardCompute
                  ? "Standard Compute"
                  : isMorse
                    ? "Morse"
                    : isLiteLLM
                      ? "LiteLLM"
                      : "OpenRouter";

    // A LiteLLM proxy without a master key takes requests without one
    if (!llxprtConfig.apiKey && !isLiteLLM) {
      toast.error(`Please enter your ${providerLabel} API key first`);
      return;
    }

    const fetchId = ++modelFetchIdRef.current;
    const isCurrentFetch = () => fetchId === modelFetchIdRef.current;

    // Check cache first. Entries only match the exact API key they were
    // fetched with.
    // Every LiteLLM proxy serves its own aliases, so cache per proxy
    const liteLLMBaseUrl =
      llxprtConfig.baseUrl.trim() || LITELLM_DEFAULT_BASE_URL;
    const proxyRoot = isLiteLLM ? liteLLMProxyRoot(liteLLMBaseUrl) : "";
    const cacheKey = isLiteLLM ? `litellm:${proxyRoot}` : llxprtConfig.provider;
    const cached = modelCache[cacheKey];
    if (
      cached &&
      cached.apiKey === llxprtConfig.apiKey &&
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

      const headers = {
        Authorization: `Bearer ${llxprtConfig.apiKey}`,
      };

      let response: Response;
      if (isLiteLLM) {
        // Warn, but still send: a LAN server over HTTP may be deliberate
        if (
          llxprtConfig.apiKey &&
          isInsecureEndpoint(
            liteLLMCatalogueUrl(liteLLMBaseUrl),
            document.baseURI
          )
        ) {
          toast.warning(insecureEndpointWarning(providerLabel));
        }
        response = await fetchLiteLLMCatalogue(
          liteLLMBaseUrl,
          llxprtConfig.apiKey,
          controller.signal
        );
      } else if (isRequesty) {
        // Curated managed policies first, full catalog as fallback
        response = await fetch("https://router.requesty.ai/v1/models/managed", {
          headers,
          signal: controller.signal,
        });
        if (!response.ok) {
          response = await fetch("https://router.requesty.ai/v1/models", {
            headers,
            signal: controller.signal,
          });
        }
      } else if (isAPIRoute) {
        response = await fetch("https://global.api-route.com/v1/models", {
          headers,
          signal: controller.signal,
        });
      } else if (isOpper) {
        response = await fetch("https://api.opper.ai/v3/compat/models", {
          headers,
          signal: controller.signal,
        });
      } else if (isAtlasCloud) {
        response = await fetch("https://api.atlascloud.ai/v1/models", {
          headers,
          signal: controller.signal,
        });
      } else if (isCheaperInference) {
        response = await fetch("https://api.cheaperinference.com/v1/models", {
          headers,
          signal: controller.signal,
        });
      } else if (isRuncrate) {
        response = await fetch("https://api.runcrate.ai/v1/models", {
          headers,
          signal: controller.signal,
        });
      } else if (isStandardCompute) {
        response = await fetch("https://api.stdcmpt.com/v1/models", {
          headers,
          signal: controller.signal,
        });
      } else if (isMorse) {
        response = await fetch("https://inference.trymorse.ai/v1/models", {
          headers,
          signal: controller.signal,
        });
      } else {
        response = await fetch("https://openrouter.ai/api/v1/models", {
          headers,
          signal: controller.signal,
        });
      }

      clearTimeout(timeoutId);

      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          throw new Error(
            `Invalid API key. Please check your ${providerLabel} API key.`
          );
        } else if (response.status === 429) {
          throw new Error(
            "Rate limit exceeded. Please try again in a few minutes."
          );
        } else {
          throw new Error(`Failed to fetch models: ${response.statusText}`);
        }
      }

      const data = await response.json();
      const catalogue = isLiteLLM
        ? liteLLMChatModels(data)
        : Array.isArray(data)
          ? data
          : data.data || [];
      // API Route and Runcrate also list image/video/embedding models; only
      // offer chat models here.
      const modelArray = isAPIRoute
        ? catalogue.filter(isAPIRouteChatModel)
        : isRuncrate
          ? catalogue.filter(
              (model: { output_modalities?: unknown }) =>
                !Array.isArray(model.output_modalities) ||
                model.output_modalities.includes("text")
            )
          : catalogue;

      // Provider or API key changed while the request was in flight
      if (!isCurrentFetch()) {
        return;
      }

      if (modelArray.length === 0) {
        toast.warning("No models found. This may be a temporary issue.");
        return;
      }

      const models: ProviderModel[] = filterProviderModels(
        llxprtConfig.provider,
        modelArray.map(
          (model: { id: string; name?: string; description?: string }) => ({
            id: model.id,
            name: model.name || model.id,
            description: model.description || "",
          })
        )
      );

      setProviderModels(models);

      // Update cache
      setModelCache((prev) => ({
        ...prev,
        [cacheKey]: {
          apiKey: llxprtConfig.apiKey,
          models,
          fetchedAt: Date.now(),
        },
      }));

      toast.success(`Loaded ${models.length} models from ${providerLabel}`);
    } catch (error) {
      if (!isCurrentFetch()) {
        return;
      }

      console.error(`Error fetching ${providerLabel} models:`, error);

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
    llxprtConfig.provider,
    llxprtConfig.apiKey,
    llxprtConfig.baseUrl,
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
  }, [llxprtConfig.provider, llxprtConfig.apiKey, llxprtConfig.baseUrl]);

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
                    <label className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1 block">
                      {t("conversations.model")}
                    </label>
                    <Input
                      type="text"
                      value={qwenConfig.model}
                      onChange={(e) => {
                        const value = e.target.value;
                        updateQwenConfig({ model: value });
                        onModelChange?.(value || "qwen/qwen3-coder:free");
                      }}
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
                    // Auto-fill base URL for providers that need it
                    // Always clear the API key so the previous provider's
                    // key is never sent to the new provider
                    const updates: Partial<typeof llxprtConfig> = {
                      provider: value as LLxprtProvider,
                      apiKey: "",
                    };

                    if (value === "minimax") {
                      const apiFormat: LLxprtApiFormat = "openai";
                      const region: LLxprtRegion = "global";
                      updates.apiFormat = apiFormat;
                      updates.region = region;
                      updates.baseUrl = getMiniMaxEndpoint(region, apiFormat);
                      updates.model = MINIMAX_DEFAULT_MODEL;
                      onModelChange?.(MINIMAX_DEFAULT_MODEL);
                    } else if (value === "openrouter") {
                      updates.baseUrl = "https://openrouter.ai/api/v1";
                    } else if (value === "requesty") {
                      updates.baseUrl = "https://router.requesty.ai/v1";
                    } else if (value === "api-route") {
                      updates.baseUrl = "https://global.api-route.com/v1";
                      updates.model = API_ROUTE_DEFAULT_MODEL;
                      onModelChange?.(API_ROUTE_DEFAULT_MODEL);
                    } else if (value === "opper") {
                      updates.baseUrl = "https://api.opper.ai/v3/compat";
                      updates.model = OPPER_DEFAULT_MODEL;
                      onModelChange?.(OPPER_DEFAULT_MODEL);
                    } else if (value === "atlascloud") {
                      updates.baseUrl = "https://api.atlascloud.ai/v1";
                      updates.model = ATLASCLOUD_DEFAULT_MODEL;
                      onModelChange?.(ATLASCLOUD_DEFAULT_MODEL);
                    } else if (value === "cheaperinference") {
                      updates.baseUrl = "https://api.cheaperinference.com/v1";
                      updates.model = CHEAPER_INFERENCE_DEFAULT_MODEL;
                      onModelChange?.(CHEAPER_INFERENCE_DEFAULT_MODEL);
                    } else if (value === "runcrate") {
                      updates.baseUrl = "https://api.runcrate.ai/v1";
                      updates.model = RUNCRATE_DEFAULT_MODEL;
                      onModelChange?.(RUNCRATE_DEFAULT_MODEL);
                    } else if (value === "standardcompute") {
                      updates.baseUrl = "https://api.stdcmpt.com/v1";
                      updates.model = STANDARDCOMPUTE_DEFAULT_MODEL;
                      onModelChange?.(STANDARDCOMPUTE_DEFAULT_MODEL);
                    } else if (value === "morse") {
                      updates.baseUrl = "https://inference.trymorse.ai/v1";
                      updates.model = MORSE_DEFAULT_MODEL;
                      onModelChange?.(MORSE_DEFAULT_MODEL);
                    } else if (value === "litellm") {
                      // Aliases differ per proxy: clear the previous
                      // provider's model so one is picked from Fetch Models
                      updates.baseUrl = LITELLM_DEFAULT_BASE_URL;
                      updates.model = "";
                    } else if (
                      [
                        "anthropic",
                        "openai",
                        "gemini",
                        "qwen",
                        "groq",
                        "together",
                        "xai",
                      ].includes(value)
                    ) {
                      // Clear base URL for providers that don't need it
                      updates.baseUrl = "";
                    }

                    // Fetched model lists are provider specific
                    setProviderModels([]);
                    updateLLxprtConfig(updates);
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select Provider" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="anthropic">
                      Anthropic (Claude)
                    </SelectItem>
                    <SelectItem value="openai">OpenAI (GPT)</SelectItem>
                    <SelectItem value="openrouter">
                      OpenRouter (Multi-provider)
                    </SelectItem>
                    <SelectItem value="requesty">
                      Requesty (Multi-provider)
                    </SelectItem>
                    <SelectItem value="opper">
                      Opper (Multi-provider)
                    </SelectItem>
                    <SelectItem value="api-route">
                      API Route (Multi-provider)
                    </SelectItem>
                    <SelectItem value="atlascloud">
                      Atlas Cloud (Multi-provider)
                    </SelectItem>
                    <SelectItem value="cheaperinference">
                      Cheaper Inference (Multi-provider)
                    </SelectItem>
                    <SelectItem value="runcrate">
                      Runcrate (Open-weight models)
                    </SelectItem>
                    <SelectItem value="standardcompute">
                      Standard Compute (Multi-provider)
                    </SelectItem>
                    <SelectItem value="morse">
                      Morse (Uncensored + private)
                    </SelectItem>
                    <SelectItem value="litellm">
                      LiteLLM (Self-hosted proxy)
                    </SelectItem>
                    <SelectItem value="gemini">Google Gemini</SelectItem>
                    <SelectItem value="qwen">Qwen/Alibaba Cloud</SelectItem>
                    <SelectItem value="groq">Groq</SelectItem>
                    <SelectItem value="together">Together AI</SelectItem>
                    <SelectItem value="xai">xAI (Grok)</SelectItem>
                    <SelectItem value="minimax">MiniMax</SelectItem>
                    <SelectItem value="custom">
                      Custom OpenAI-compatible
                    </SelectItem>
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
                  placeholder={
                    llxprtConfig.provider === "litellm"
                      ? "sk-... (optional)"
                      : "sk-..."
                  }
                />
              </div>

              {/* MiniMax endpoint configuration */}
              {llxprtConfig.provider === "minimax" && (
                <div className="space-y-3 rounded-md border border-gray-200 p-3 dark:border-gray-700">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1 block">
                        {t("conversations.minimaxApiCompatibility")}
                      </label>
                      <Select
                        value={minimaxApiFormat}
                        onValueChange={(value) => {
                          const apiFormat = value as LLxprtApiFormat;
                          updateLLxprtConfig({
                            apiFormat,
                            baseUrl: getMiniMaxEndpoint(
                              minimaxRegion,
                              apiFormat
                            ),
                          });
                        }}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="openai">
                            {t("conversations.minimaxApiFormatOpenai")}
                          </SelectItem>
                          <SelectItem value="anthropic">
                            {t("conversations.minimaxApiFormatAnthropic")}
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <label className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1 block">
                        {t("conversations.minimaxRegion")}
                      </label>
                      <Select
                        value={minimaxRegion}
                        onValueChange={(value) => {
                          const region = value as LLxprtRegion;
                          updateLLxprtConfig({
                            region,
                            baseUrl: getMiniMaxEndpoint(
                              region,
                              minimaxApiFormat
                            ),
                          });
                        }}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="global">
                            {t("conversations.minimaxRegionGlobal")}
                          </SelectItem>
                          <SelectItem value="cn">
                            {t("conversations.minimaxRegionCn")}
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div>
                    <label className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1 block">
                      {t("conversations.minimaxEndpointUrl")}
                    </label>
                    <Input
                      type="text"
                      readOnly
                      value={getMiniMaxEndpoint(
                        minimaxRegion,
                        minimaxApiFormat
                      )}
                    />
                  </div>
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
                        (!llxprtConfig.apiKey &&
                          llxprtConfig.provider !== "litellm")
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
                      llxprtConfig.provider === "minimax"
                        ? "minimax-models"
                        : undefined
                    }
                    onChange={(e) => {
                      const value = e.target.value;
                      updateLLxprtConfig({ model: value });
                      onModelChange?.(value || "claude-sonnet-5-5");
                    }}
                    placeholder={
                      llxprtConfig.provider === "anthropic"
                        ? "claude-sonnet-5-5"
                        : llxprtConfig.provider === "openai"
                          ? "gpt-4o"
                          : llxprtConfig.provider === "openrouter"
                            ? "anthropic/claude-sonnet-4.5"
                            : llxprtConfig.provider === "requesty"
                              ? MODEL_PLACEHOLDERS.requesty
                              : llxprtConfig.provider === "opper"
                                ? MODEL_PLACEHOLDERS.opper
                                : llxprtConfig.provider === "api-route"
                                  ? MODEL_PLACEHOLDERS["api-route"]
                                  : llxprtConfig.provider === "atlascloud"
                                    ? MODEL_PLACEHOLDERS.atlascloud
                                    : llxprtConfig.provider ===
                                        "cheaperinference"
                                      ? MODEL_PLACEHOLDERS.cheaperinference
                                      : llxprtConfig.provider === "runcrate"
                                        ? MODEL_PLACEHOLDERS.runcrate
                                        : llxprtConfig.provider ===
                                            "standardcompute"
                                          ? MODEL_PLACEHOLDERS.standardcompute
                                          : llxprtConfig.provider === "morse"
                                            ? MODEL_PLACEHOLDERS.morse
                                            : llxprtConfig.provider ===
                                                "litellm"
                                              ? MODEL_PLACEHOLDERS.litellm
                                              : llxprtConfig.provider ===
                                                  "gemini"
                                                ? MODEL_PLACEHOLDERS.gemini
                                                : llxprtConfig.provider ===
                                                    "qwen"
                                                  ? "qwen-max"
                                                  : llxprtConfig.provider ===
                                                      "groq"
                                                    ? "llama-3.3-70b-versatile"
                                                    : llxprtConfig.provider ===
                                                        "together"
                                                      ? "meta-llama/Llama-3-70b-chat-hf"
                                                      : llxprtConfig.provider ===
                                                          "xai"
                                                        ? "grok-beta"
                                                        : llxprtConfig.provider ===
                                                            "minimax"
                                                          ? MINIMAX_DEFAULT_MODEL
                                                          : "model-name"
                    }
                  />
                )}
              </div>

              {llxprtConfig.provider === "minimax" && (
                <datalist id="minimax-models">
                  {MINIMAX_MODELS.map((model) => (
                    <option key={model} value={model} />
                  ))}
                </datalist>
              )}

              {/* Base URL (custom endpoints and LiteLLM proxies) */}
              {(llxprtConfig.provider === "custom" ||
                llxprtConfig.provider === "litellm") && (
                <div>
                  <label className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1 block">
                    {t("conversations.baseUrl")}
                  </label>
                  <Input
                    type="text"
                    value={llxprtConfig.baseUrl}
                    onChange={(e) => {
                      const baseUrl = e.target.value;
                      // Aliases differ per proxy: drop the model when the
                      // proxy changes, but not on edits within the same root
                      const rootOf = (url: string) =>
                        liteLLMProxyRoot(
                          url.trim() || LITELLM_DEFAULT_BASE_URL
                        );
                      const proxyChanged =
                        llxprtConfig.provider === "litellm" &&
                        rootOf(baseUrl) !== rootOf(llxprtConfig.baseUrl);
                      updateLLxprtConfig(
                        proxyChanged ? { baseUrl, model: "" } : { baseUrl }
                      );
                    }}
                    placeholder={
                      llxprtConfig.provider === "litellm"
                        ? LITELLM_DEFAULT_BASE_URL
                        : "https://api.example.com/v1"
                    }
                  />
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
