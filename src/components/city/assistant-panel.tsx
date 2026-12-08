"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AgentInterface,
  ToolLabelsProvider,
  openAIMessageFormat,
  type ChatLLM,
  type ChatStorage,
  type Thread,
} from "@openuidev/react-ui"
import { BuiltinActionType, type ActionEvent } from "@openuidev/react-lang"
import { listen } from "@tauri-apps/api/event"
import { open as openExternal } from "@tauri-apps/plugin-shell"
import {
  ArrowUpRightIcon,
  CollapseIcon,
  ExpandIcon,
  RefreshCwIcon,
  PulseIcon,
  SparkleIcon,
  XIcon,
} from "@/components/ui/icons"
import { AppIcon } from "@/components/ui/app-icon"
import { LogoMark } from "@/components/logo"
import { Loader } from "@/components/ui/loader"
import { Chip } from "@/components/base/badges/chip"
import { StatusDot } from "@/components/base/badges/status-dot"
import { Button as BuiButton } from "@/components/base/buttons/button"
import { AssistantTrace } from "./assistant-trace"
import { library } from "@/lib/openui"
import { codecityDark, codecityLight } from "@/lib/openui-theme"
import { useResolvedTheme } from "@/lib/settings"
import {
  cancelOpenUiChat,
  clearOpenUiApiKey,
  createOpenUiThread,
  deleteOpenUiThread,
  discoverOpenUiModels,
  getOpenUiMessages,
  getOpenUiStatus,
  isTauri,
  listOpenUiThreads,
  setOpenUiConfig,
  startOpenUiChat,
  updateOpenUiThread,
  type OpenUiStatus,
} from "@/lib/tauri"
import { useCityStore } from "./use-city-store"
import { useEditorStore } from "./use-editor-store"

interface OpenUiChunkEvent {
  kind: "chunk" | "tool_start" | "tool_result" | "error" | "done"
  data?: unknown
  text?: string
  id?: string
  arguments?: string
  content?: string
  name?: string
  errorType?: string
  message?: string
}

interface ProviderPreset {
  id: string
  label: string
  badge: string
  provider: "demo" | "direct" | "gateway"
  baseUrl?: string
  model?: string
  keyPlaceholder?: string
  needsKey: boolean
  hint: string
}

const PRESETS: ProviderPreset[] = [
  {
    id: "hermes",
    label: "Hermes Agent",
    badge: "Local",
    provider: "direct",
    baseUrl: "http://127.0.0.1:8642/v1",
    model: "hermes-agent",
    keyPlaceholder: "Optional Hermes bearer token",
    needsKey: false,
    hint: "Connects to your local Hermes Gateway (127.0.0.1:8642) and renders interactive OpenUI & BoardUI artifacts for your codebase.",
  },
  {
    id: "qwen-talos",
    label: "Qwen (Talos)",
    badge: "Cloud",
    provider: "direct",
    baseUrl: "https://token-plan.maas.qwencloudapi.com/compatible-mode/v1",
    model: "qwen3.8-flash",
    keyPlaceholder: "Optional (read from ~/.hermes/config.yaml)",
    needsKey: false,
    hint: "Qwen cloud endpoint Talos runs on. The key is read from your Hermes config, nothing to paste.",
  },
  {
    id: "demo",
    label: "Built-in Demo",
    badge: "Offline",
    provider: "demo",
    needsKey: false,
    hint: "Instant offline mode: queries your real project snapshot in Rust and streams live OpenUI Mermaid diagrams, hotspots, and clickable file cards.",
  },
  {
    id: "qwen-local",
    label: "Local OpenAI",
    badge: "Local",
    provider: "direct",
    baseUrl: "http://127.0.0.1:8080/v1",
    model: "qwen2.5-coder",
    keyPlaceholder: "Optional (not needed for local)",
    needsKey: false,
    hint: "Works with llama-server (:8080), LM Studio (:1234), or Ollama (:11434). No API key needed.",
  },
  {
    id: "gemini",
    label: "Gemini",
    badge: "API Key",
    provider: "direct",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-flash",
    keyPlaceholder: "Paste GEMINI_API_KEY…",
    needsKey: true,
    hint: "Direct Google Gemini OpenAI-compatible API (gemini-2.5-flash, gemini-2.5-pro). Stored in OS keychain.",
  },
  {
    id: "gateway",
    label: "OpenUI Gateway",
    badge: "BYOK",
    provider: "gateway",
    keyPlaceholder: "Paste THESYS_API_KEY…",
    needsKey: true,
    hint: "Routes through api.thesys.dev with live UI Autofix, 15+ providers, and BYOK on the free tier.",
  },
]

/**
 * Stream adapter for the desktop backend. The Rust side emits one JSON event per line
 * (text deltas, tool start, tool result, done); this maps them onto the AG-UI events
 * OpenUI renders, so tool calls show up in the timeline with their real results and
 * each round of text after a tool call becomes its own segment.
 */
type StreamEvent = Record<string, unknown> & { type: string }
const codecityStreamProtocol = {
  async *parse(response: Response): AsyncGenerator<StreamEvent> {
    const reader = response.body?.getReader()
    if (!reader) return
    const decoder = new TextDecoder()
    let buffer = ""
    let messageId = crypto.randomUUID()
    let textOpen = false

    const endText = function* () {
      if (textOpen) {
        yield { type: "TEXT_MESSAGE_END", messageId }
        textOpen = false
        messageId = crypto.randomUUID()
      }
    }

    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let nl: number
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim()
        buffer = buffer.slice(nl + 1)
        if (!line) continue
        let ev: OpenUiChunkEvent
        try {
          ev = JSON.parse(line) as OpenUiChunkEvent
        } catch {
          continue
        }
        if (ev.kind === "chunk") {
          const content = (ev.data as { choices?: { delta?: { content?: string } }[] })?.choices?.[0]
            ?.delta?.content
          if (!content) continue
          if (!textOpen) {
            yield { type: "TEXT_MESSAGE_START", messageId, role: "assistant" }
            textOpen = true
          }
          yield { type: "TEXT_MESSAGE_CONTENT", messageId, delta: content }
        } else if (ev.kind === "tool_start" && ev.id) {
          yield* endText()
          yield { type: "TOOL_CALL_START", toolCallId: ev.id, toolCallName: ev.name ?? "tool" }
          if (ev.arguments) yield { type: "TOOL_CALL_ARGS", toolCallId: ev.id, delta: ev.arguments }
          yield { type: "TOOL_CALL_END", toolCallId: ev.id }
        } else if (ev.kind === "tool_result" && ev.id) {
          yield {
            type: "TOOL_CALL_RESULT",
            toolCallId: ev.id,
            messageId: crypto.randomUUID(),
            role: "tool",
            content: ev.content ?? "",
          }
        } else if (ev.kind === "done") {
          yield* endText()
        }
      }
    }
    yield* endText()
  },
} as unknown as ChatLLM["streamProtocol"]

/** Plain-language labels for the codebase tools in the timeline. */
const TOOL_LABELS = {
  overview: { running: "Reading the project overview", done: "Read the project overview", failed: "Overview failed" },
  hubs: { running: "Finding complexity hubs", done: "Found complexity hubs", failed: "Hub search failed" },
  explain: { running: "Explaining the file", done: "Explained the file", failed: "Explain failed" },
  get_source: { running: "Reading source", done: "Read source", failed: "Couldn't read source" },
  find_callers: { running: "Finding callers", done: "Found callers", failed: "Caller search failed" },
  find_callees: { running: "Finding callees", done: "Found callees", failed: "Callee search failed" },
  find_path: { running: "Tracing the dependency path", done: "Traced the dependency path", failed: "Path trace failed" },
  search: { running: "Searching the codebase", done: "Searched the codebase", failed: "Search failed" },
  list_files: { running: "Listing files", done: "Listed files", failed: "Couldn't list files" },
  grep: { running: "Searching file contents", done: "Searched file contents", failed: "Content search failed" },
}

const STARTERS = [
  {
    displayText: "Map core architecture",
    prompt: "Give me an architecture overview of this project with a Mermaid diagram and key entrypoint file cards.",
  },
  {
    displayText: "Find top complexity hubs",
    prompt: "Find the top 6 highest-complexity and highest-fan-in files and render a breakdown chart plus clickable file cards.",
  },
  {
    displayText: "Trace startup flow",
    prompt: "Trace the main application startup flow across files and explain each step visually.",
  },
  {
    displayText: "Highlight audit risks",
    prompt: "Inspect the largest and most coupled modules and summarize potential maintainability or security hotspots.",
  },
]

function extractTitle(firstMessage: { content?: unknown }): string {
  const c = firstMessage?.content
  let raw = ""
  if (typeof c === "string") {
    raw = c
  } else if (Array.isArray(c)) {
    raw = c
      .map((part) => (typeof part === "object" && part && "text" in part ? String((part as { text?: unknown }).text ?? "") : ""))
      .join(" ")
  }
  const clean = raw.replace(/\s+/g, " ").trim()
  if (!clean) return "New thread"
  return clean.length > 52 ? `${clean.slice(0, 51)}…` : clean
}

function toThread(rec: { id: string; title: string; createdAt: string }): Thread {
  const ts = Date.parse(rec.createdAt)
  return {
    id: rec.id,
    title: rec.title,
    createdAt: Number.isNaN(ts) ? Date.now() : ts,
  }
}

async function openSafeUrl(url: string) {
  if (!/^https:\/\//i.test(url)) return
  if (isTauri()) {
    await openExternal(url)
  } else {
    window.open(url, "_blank", "noopener,noreferrer")
  }
}

function guessPresetId(status: OpenUiStatus | null): string {
  if (!status || !status.configured) return "hermes"
  if (status.provider === "demo") return "demo"
  if (status.provider === "gateway") return "gateway"
  const u = status.baseUrl.toLowerCase()
  if (u.includes(":8642")) return "hermes"
  if (u.includes("qwencloudapi.com")) return "qwen-talos"
  if (u.includes("generativelanguage.googleapis.com")) return "gemini"
  return "qwen-local"
}

export interface AssistantPanelProps {
  projectId?: string
  projectName: string
  expanded: boolean
  onToggleExpand: () => void
  onClose: () => void
  onRunSecurityScan?: () => void
}

export function AssistantPanel({
  projectId,
  projectName,
  expanded,
  onToggleExpand,
  onClose,
  onRunSecurityScan,
}: AssistantPanelProps) {
  const [status, setStatus] = useState<OpenUiStatus | null>(null)
  const [selectedModel, setSelectedModel] = useState("hermes-agent")
  const [configOpen, setConfigOpen] = useState(false)
  const [traceOpen, setTraceOpen] = useState(false)
  const [presetId, setPresetId] = useState("hermes")
  const [baseUrlInput, setBaseUrlInput] = useState("http://127.0.0.1:8642/v1")
  const [modelInput, setModelInput] = useState("hermes-agent")
  const [apiKeyInput, setApiKeyInput] = useState("")
  const [showOptionalToken, setShowOptionalToken] = useState(false)
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([])
  const [discovering, setDiscovering] = useState(false)
  const [saving, setSaving] = useState(false)
  const [configError, setConfigError] = useState<string | null>(null)
  const modelRef = useRef(selectedModel)
  modelRef.current = selectedModel

  const activePreset = useMemo(
    () => PRESETS.find((p) => p.id === presetId) ?? PRESETS[0],
    [presetId]
  )

  const refreshStatus = useCallback(async () => {
    const next = await getOpenUiStatus()
    setStatus(next)
    setPresetId(guessPresetId(next))
    setBaseUrlInput(next.baseUrl)
    setModelInput(next.model)
    setSelectedModel(next.model || next.defaultModel)
  }, [])

  useEffect(() => {
    void refreshStatus()
  }, [refreshStatus])

  const selectPreset = useCallback((preset: ProviderPreset) => {
    setPresetId(preset.id)
    setConfigError(null)
    setDiscoveredModels([])
    setShowOptionalToken(false)
    if (preset.baseUrl) setBaseUrlInput(preset.baseUrl)
    if (preset.model) setModelInput(preset.model)
  }, [])

  const handleDiscover = useCallback(async () => {
    setDiscovering(true)
    setConfigError(null)
    try {
      const { models } = await discoverOpenUiModels(baseUrlInput, apiKeyInput || undefined)
      setDiscoveredModels(models)
      if (models.length > 0 && !models.includes(modelInput)) {
        setModelInput(models[0])
      }
      if (models.length === 0) {
        setConfigError("Server responded, but no models were listed. Type the model name manually.")
      }
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : String(err))
    } finally {
      setDiscovering(false)
    }
  }, [apiKeyInput, baseUrlInput, modelInput])

  const handleSaveConfig = useCallback(async () => {
    setSaving(true)
    setConfigError(null)
    try {
      if (activePreset.provider === "demo") {
        await setOpenUiConfig({ provider: "demo" })
      } else if (activePreset.provider === "gateway") {
        if (!apiKeyInput.trim() && !status?.hasGatewayKey) {
          setConfigError("Paste a valid THESYS_API_KEY first.")
          setSaving(false)
          return
        }
        await setOpenUiConfig({
          provider: "gateway",
          apiKey: apiKeyInput.trim() || undefined,
        })
      } else {
        const cleanUrl = baseUrlInput.trim()
        const cleanModel = modelInput.trim()
        if (!cleanUrl) {
          setConfigError("Enter a Base URL (e.g. http://127.0.0.1:8080/v1).")
          setSaving(false)
          return
        }
        if (!cleanModel) {
          setConfigError("Enter a model ID (e.g. qwen2.5-coder or gemini-2.5-flash).")
          setSaving(false)
          return
        }
        const isLocal = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])/i.test(cleanUrl)
        if (!isLocal && activePreset.id !== "qwen-talos" && !apiKeyInput.trim() && !status?.hasDirectKey) {
          setConfigError("An API key is required for remote endpoints.")
          setSaving(false)
          return
        }
        await setOpenUiConfig({
          provider: "direct",
          baseUrl: cleanUrl,
          model: cleanModel,
          apiKey: apiKeyInput.trim() || undefined,
        })
      }
      setApiKeyInput("")
      setConfigOpen(false)
      await refreshStatus()
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }, [activePreset.provider, apiKeyInput, baseUrlInput, modelInput, refreshStatus, status?.hasDirectKey, status?.hasGatewayKey])

  const handleClearKeys = useCallback(async () => {
    setSaving(true)
    setConfigError(null)
    try {
      await clearOpenUiApiKey()
      await refreshStatus()
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }, [refreshStatus])

  const llm = useMemo<ChatLLM>(() => {
    return {
      streamProtocol: codecityStreamProtocol,
      async send({ threadId, messages, signal }) {
        if (!projectId) {
          throw new Error("Open a project before starting an Assistant conversation.")
        }
        const apiMessages = openAIMessageFormat.toApi(messages)
        const lastMessage = Array.isArray(apiMessages)
          ? apiMessages[apiMessages.length - 1]
          : undefined
        if (!lastMessage) {
          throw new Error("Cannot send an empty message.")
        }

        const requestId =
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2)}`

        const encoder = new TextEncoder()
        let unlisten: (() => void) | null = null
        let closed = false

        const cleanup = () => {
          if (unlisten) {
            unlisten()
            unlisten = null
          }
        }

        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            const onAbort = () => {
              if (closed) return
              closed = true
              cleanup()
              void cancelOpenUiChat(requestId)
              try {
                controller.close()
              } catch {
                // already closed
              }
            }

            if (signal.aborted) {
              onAbort()
              return
            }
            signal.addEventListener("abort", onAbort, { once: true })

            try {
              unlisten = await listen<OpenUiChunkEvent>(`openui:chunk:${requestId}`, (event) => {
                if (closed) return
                const payload = event.payload
                const push = (ev: OpenUiChunkEvent) =>
                  controller.enqueue(encoder.encode(`${JSON.stringify(ev)}\n`))
                if (payload.kind === "tool_start" || payload.kind === "tool_result") {
                  push(payload)
                } else if (payload.kind === "chunk" && payload.data) {
                  const delta = (payload.data as { choices?: { delta?: { content?: string } }[] })
                    .choices?.[0]?.delta?.content
                  if (delta) {
                    push(payload)
                  }
                } else if (payload.kind === "error") {
                  closed = true
                  signal.removeEventListener("abort", onAbort)
                  cleanup()
                  controller.error(
                    new Error(payload.message || "Model request failed.")
                  )
                } else if (payload.kind === "done") {
                  closed = true
                  signal.removeEventListener("abort", onAbort)
                  cleanup()
                  push(payload)
                  controller.close()
                }
              })

              await startOpenUiChat({
                requestId,
                projectId,
                threadId,
                model: modelRef.current,
                userMessage: lastMessage,
              })
            } catch (err) {
              if (!closed) {
                closed = true
                signal.removeEventListener("abort", onAbort)
                cleanup()
                controller.error(err instanceof Error ? err : new Error(String(err)))
              }
            }
          },
          cancel() {
            if (!closed) {
              closed = true
              cleanup()
              void cancelOpenUiChat(requestId)
            }
          },
        })

        return new Response(stream, {
          status: 200,
          headers: { "Content-Type": "application/x-ndjson" },
        })
      },
    }
  }, [projectId])

  const storage = useMemo<ChatStorage | undefined>(() => {
    if (!projectId) return undefined
    return {
      thread: {
        async listThreads() {
          const rows = await listOpenUiThreads(projectId)
          return { threads: rows.map(toThread) }
        },
        async createThread(firstMessage) {
          const rec = await createOpenUiThread(projectId, extractTitle(firstMessage))
          return toThread(rec)
        },
        async getMessages(threadId) {
          const raw = await getOpenUiMessages(threadId)
          const visible = raw.filter((m) => {
            if (!m || typeof m !== "object") return false
            const role = (m as { role?: string }).role
            if (role === "tool") return false
            if (role === "assistant" && !(m as { content?: unknown }).content) return false
            return true
          })
          return openAIMessageFormat.fromApi(visible as never)
        },
        async updateThread(thread) {
          const rec = await updateOpenUiThread(thread.id, thread.title)
          return toThread(rec)
        },
        async deleteThread(id) {
          await deleteOpenUiThread(id)
        },
      },
    }
  }, [projectId])

  const handleAction = useCallback(
    (event: ActionEvent) => {
      if (event.type === BuiltinActionType.OpenUrl) {
        const url = typeof event.params?.url === "string" ? event.params.url : ""
        if (url) void openSafeUrl(url)
        return
      }
      if (event.type === "OpenFile") {
        const path = typeof event.params?.path === "string" ? event.params.path : ""
        if (path) {
          useEditorStore.getState().open(path)
          if (expanded) onToggleExpand()
        }
        return
      }
      if (event.type === "FocusBuilding") {
        const path = typeof event.params?.path === "string" ? event.params.path : ""
        if (path) {
          useEditorStore.getState().activate(null)
          useCityStore.getState().selectFile(path)
          if (expanded) onToggleExpand()
        }
        return
      }
      if (event.type === "RunSecurityScan") {
        onRunSecurityScan?.()
      }
    },
    [expanded, onToggleExpand, onRunSecurityScan]
  )

  const configured = status?.configured ?? false
  const desktop = isTauri()
  const resolvedTheme = useResolvedTheme()
  const openuiTheme = useMemo(
    () => ({ mode: resolvedTheme, lightTheme: codecityLight, darkTheme: codecityDark }),
    [resolvedTheme]
  )

  const renderProviderForm = (showCancel: boolean) => (
    <div className="space-y-3">
      {/* Provider preset selector */}
      <div className="grid grid-cols-2 gap-1.5">
        {PRESETS.map((p) => {
          const active = presetId === p.id
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => selectPreset(p)}
              className={`flex h-9 items-center justify-between gap-1.5 rounded-[10px] border px-2.5 text-left transition-colors ${
                active
                  ? "border-primary/60 bg-primary/10 text-(--cream)"
                  : "border-(--border-pixel) bg-(--bg) text-(--cream-dark) hover:border-(--border-light) hover:bg-(--bg-card) hover:text-(--cream)"
              }`}
            >
              <span className="truncate text-[12px] font-medium">{p.label}</span>
              <span
                className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                  active
                    ? "bg-primary/20 text-(--cream)"
                    : "bg-(--bg-raised) text-(--muted)"
                }`}
              >
                {p.badge}
              </span>
            </button>
          )
        })}
      </div>

      <p className="rounded-[10px] border border-(--border-pixel) bg-(--bg) px-3 py-2 text-[11.5px] leading-relaxed text-(--muted)">
        {activePreset.hint}
      </p>

      {activePreset.provider === "demo" ? null : activePreset.provider === "direct" ? (
        <div className="space-y-2.5">
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-[11.5px] font-medium text-(--cream-dark)">Base URL</label>
              {presetId === "qwen-local" && (
                <div className="flex items-center gap-1.5 text-[10.5px] text-(--muted)">
                  <button type="button" onClick={() => setBaseUrlInput("http://127.0.0.1:8080/v1")} className="rounded px-1 hover:bg-(--bg-raised) hover:text-(--cream)">
                    :8080
                  </button>
                  <button type="button" onClick={() => setBaseUrlInput("http://127.0.0.1:1234/v1")} className="rounded px-1 hover:bg-(--bg-raised) hover:text-(--cream)">
                    :1234
                  </button>
                  <button type="button" onClick={() => setBaseUrlInput("http://127.0.0.1:11434/v1")} className="rounded px-1 hover:bg-(--bg-raised) hover:text-(--cream)">
                    :11434
                  </button>
                </div>
              )}
            </div>
            <input
              type="text"
              value={baseUrlInput}
              onChange={(e) => setBaseUrlInput(e.target.value)}
              placeholder="http://127.0.0.1:8080/v1"
              className="h-8.5 w-full rounded-[9px] border border-(--border-light) bg-(--bg) px-2.5 font-mono text-[12px] text-(--cream) outline-none transition-colors focus:border-primary"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-[11.5px] font-medium text-(--cream-dark)">Model</label>
              <button
                type="button"
                disabled={discovering}
                onClick={() => void handleDiscover()}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-(--muted) transition-colors hover:bg-(--bg-raised) hover:text-(--cream) disabled:opacity-50"
              >
                <AppIcon icon={RefreshCwIcon} className={`size-3 ${discovering ? "animate-spin" : ""}`} />
                Detect models
              </button>
            </div>
            {discoveredModels.length > 0 ? (
              <select
                value={modelInput}
                onChange={(e) => setModelInput(e.target.value)}
                className="h-8.5 w-full rounded-[9px] border border-(--border-light) bg-(--bg) px-2 font-mono text-[12px] text-(--cream) outline-none transition-colors focus:border-primary"
              >
                {discoveredModels.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={modelInput}
                onChange={(e) => setModelInput(e.target.value)}
                placeholder={activePreset.model ?? "qwen2.5-coder"}
                className="h-8.5 w-full rounded-[9px] border border-(--border-light) bg-(--bg) px-2.5 font-mono text-[12px] text-(--cream) outline-none transition-colors focus:border-primary"
              />
            )}
          </div>

          {activePreset.needsKey || showOptionalToken ? (
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-[11.5px] font-medium text-(--cream-dark)">
                  {activePreset.needsKey ? "API Key" : "Auth token (optional)"}
                </label>
                {activePreset.needsKey && status?.hasDirectKey && (
                  <Chip variant="caption" color="lime" className="py-0 text-[10px]">
                    Saved
                  </Chip>
                )}
              </div>
              <input
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={
                  activePreset.needsKey && status?.hasDirectKey
                    ? "Saved in keychain (paste to replace)…"
                    : activePreset.keyPlaceholder
                }
                className="h-8.5 w-full rounded-[9px] border border-(--border-light) bg-(--bg) px-2.5 font-mono text-[12px] text-(--cream) outline-none transition-colors focus:border-primary"
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleSaveConfig()
                }}
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowOptionalToken(true)}
              className="text-[11.5px] text-(--muted) underline-offset-2 hover:text-(--cream) hover:underline"
            >
              + Add auth token (optional)
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="rounded-[9px] border border-(--border-pixel) bg-(--bg) px-2.5 py-2 font-mono text-[11px] text-(--cream-dark)">
            pnpm dlx @openuidev/cli@latest generate-api-key
          </div>
          <input
            type="password"
            value={apiKeyInput}
            onChange={(e) => setApiKeyInput(e.target.value)}
            placeholder={status?.hasGatewayKey ? "Saved in keychain (paste to replace)…" : "Paste THESYS_API_KEY…"}
            className="h-8.5 w-full rounded-[9px] border border-(--border-light) bg-(--bg) px-2.5 font-mono text-[12px] text-(--cream) outline-none transition-colors focus:border-primary"
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleSaveConfig()
            }}
          />
          <div className="flex items-center justify-between text-[11.5px]">
            <button
              type="button"
              onClick={() => void openSafeUrl("https://console.thesys.dev/keys")}
              className="inline-flex items-center gap-1 text-(--muted) hover:text-(--cream)"
            >
              Thesys Console <AppIcon icon={ArrowUpRightIcon} className="size-3" />
            </button>
            <button
              type="button"
              onClick={() => void openSafeUrl("https://console.thesys.dev/byok")}
              className="inline-flex items-center gap-1 text-(--muted) hover:text-(--cream)"
            >
              BYOK Setup <AppIcon icon={ArrowUpRightIcon} className="size-3" />
            </button>
          </div>
        </div>
      )}

      {configError && (
        <p className="rounded-[8px] border border-(--sev-high)/30 bg-(--sev-high)/10 px-2.5 py-1.5 text-[11.5px] text-(--sev-high)">
          {configError}
        </p>
      )}

      <div className="flex items-center gap-2 pt-1">
        {showCancel && (
          <BuiButton
            type="button"
            variant="secondary"
            size="small"
            disabled={saving}
            onClick={() => {
              setConfigError(null)
              setConfigOpen(false)
            }}
          >
            Cancel
          </BuiButton>
        )}
        <BuiButton
          type="button"
          variant="primary"
          size="small"
          disabled={saving}
          onClick={() => void handleSaveConfig()}
          className="flex-1"
        >
          {saving ? "Connecting…" : "Connect & Use"}
        </BuiButton>
        {activePreset.needsKey && (status?.hasDirectKey || status?.hasGatewayKey) && (
          <BuiButton
            type="button"
            variant="secondary"
            size="small"
            disabled={saving}
            onClick={() => void handleClearKeys()}
          >
            Clear key
          </BuiButton>
        )}
      </div>
    </div>
  )

  const modelControl = configured ? (
    status?.provider === "gateway" && status.models.length > 0 ? (
      <select
        aria-label="Model"
        value={selectedModel}
        onChange={(e) => setSelectedModel(e.target.value)}
        className="h-7 max-w-[140px] truncate rounded-lg border border-(--border-pixel) bg-(--bg-card) px-2 text-[11.5px] font-medium text-(--cream-dark) outline-none transition-colors hover:border-(--border-light)"
      >
        {status.models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
          </option>
        ))}
      </select>
    ) : (
      <button
        type="button"
        onClick={() => {
          setTraceOpen(false)
          setConfigOpen((v) => !v)
        }}
        title={
          status?.provider === "demo"
            ? "Built-in Demo — click to switch model or provider"
            : `${status?.baseUrl ?? ""} · ${status?.model ?? ""} — click to switch`
        }
        className={`inline-flex h-7 max-w-[132px] items-center gap-1.5 rounded-lg border px-2 text-[11.5px] font-medium transition-colors ${
          configOpen
            ? "border-primary/50 bg-primary/10 text-(--cream)"
            : "border-(--border-pixel) bg-(--bg-card) text-(--cream-dark) hover:border-(--border-light) hover:text-(--cream)"
        }`}
      >
        <StatusDot color="green" className="shrink-0" />
        <span className="truncate font-mono text-[11px]">
          {status?.provider === "demo" ? "Demo" : status?.model || "Model"}
        </span>
      </button>
    )
  ) : null

  const headerTitle = (
    <div className="flex min-w-0 items-center gap-1.5">
      <LogoMark className="size-4 shrink-0 rounded-[4px]" />
      <span className="truncate text-[12.5px] font-semibold text-(--cream)">Assistant</span>
    </div>
  )

  const sharedActionButtons = (
    <div className="flex shrink-0 items-center gap-0.5">
      {desktop && (
        <BuiButton
          variant="quiet"
          size="xs"
          iconOnly
          leadingIcon={PulseIcon}
          onClick={() => {
            setConfigOpen(false)
            setTraceOpen((v) => !v)
          }}
          title="Trace: timings per round and tool"
          aria-label="Trace"
          aria-pressed={traceOpen}
          className={traceOpen ? "bg-background-tertiary-default text-(--cream)" : undefined}
        />
      )}
      <BuiButton
        variant="quiet"
        size="xs"
        iconOnly
        leadingIcon={expanded ? CollapseIcon : ExpandIcon}
        onClick={onToggleExpand}
        title={expanded ? "Dock to side panel" : "Expand full width"}
        aria-label={expanded ? "Dock to side panel" : "Expand full width"}
      />
      <BuiButton
        variant="quiet"
        size="xs"
        iconOnly
        leadingIcon={XIcon}
        onClick={onClose}
        title="Close Assistant (⌘J)"
        aria-label="Close Assistant"
      />
    </div>
  )

  // When configured, OpenUI renders the single unified header (MobileHeader when docked, ThreadHeader when expanded).
  // When loading, unconfigured, or on web, we render our own matching 44px header bar.
  const showFallbackHeader = !desktop || status === null || !configured

  return (
    <div
      className={`cc-openui-shell relative flex h-full min-h-0 flex-col bg-(--bg) text-(--cream) ${
        expanded ? "cc-openui-expanded" : "cc-openui-docked"
      }`}
    >
      {showFallbackHeader && (
        <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-(--border-pixel) px-3">
          {headerTitle}
          {sharedActionButtons}
        </div>
      )}

      {/* Trace timeline overlay */}
      {traceOpen && desktop && (
        <AssistantTrace
          onClose={() => setTraceOpen(false)}
          className="absolute inset-x-0 top-11 bottom-0 z-30"
        />
      )}

      {/* Model & provider switcher overlay sheet */}
      {configOpen && desktop && configured && (
        <div className="absolute inset-x-0 top-11 bottom-0 z-30 flex flex-col overflow-hidden bg-(--bg)">
          <div className="flex h-10 shrink-0 items-center justify-between border-b border-(--border-pixel) px-3.5">
            <div className="flex items-center gap-2">
              <AppIcon icon={SparkleIcon} className="size-3.5 text-primary" />
              <span className="text-[12.5px] font-semibold text-(--cream)">Model & Provider</span>
            </div>
            <BuiButton
              variant="quiet"
              size="xs"
              iconOnly
              leadingIcon={XIcon}
              aria-label="Close provider settings"
              onClick={() => {
                setConfigError(null)
                setConfigOpen(false)
              }}
            />
          </div>
          <div className="scroll-thin min-h-0 flex-1 overflow-y-auto p-3.5">
            {renderProviderForm(true)}
          </div>
        </div>
      )}

      {/* Main content */}
      {!desktop ? (
        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
          <div className="flex size-10 items-center justify-center rounded-xl border border-(--border-pixel) bg-(--bg-card)">
            <AppIcon icon={SparkleIcon} className="size-5 text-primary" />
          </div>
          <h3 className="mt-3 text-[13.5px] font-semibold text-(--cream)">Desktop App Required</h3>
          <p className="mt-1.5 max-w-[260px] text-[12px] leading-relaxed text-(--muted)">
            CodeCity Assistant runs through the native desktop backend so your endpoints and keys stay local.
          </p>
        </div>
      ) : status === null ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <Loader size="sm" text="Loading Assistant…" />
        </div>
      ) : !configured ? (
        <div className="scroll-thin flex flex-1 flex-col items-center justify-center overflow-y-auto p-5">
          <div className="w-full max-w-[360px] rounded-[16px] border border-(--border-pixel) bg-(--bg-card) p-4 shadow-(--shadow-sm)">
            <div className="mb-3.5 flex items-center gap-2.5">
              <LogoMark className="size-8 shrink-0 rounded-[8px]" />
              <div className="min-w-0">
                <h3 className="text-[14px] font-semibold text-(--cream)">Connect Assistant</h3>
                <p className="text-[11.5px] text-(--muted)">Choose a local agent, cloud model, or offline demo</p>
              </div>
            </div>
            {renderProviderForm(false)}
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-hidden">
          <ToolLabelsProvider labels={TOOL_LABELS}>
            <AgentInterface
              key={`${projectId ?? "none"}-${status.provider}-${status.model}`}
              llm={llm}
              storage={storage}
              componentLibrary={library}
              onAction={handleAction}
              theme={openuiTheme}
              agentName={projectName}
              logoUrl="/brand/logo.png"
              starters={STARTERS}
              starterVariant="short"
            >
              <AgentInterface.Sidebar>
                <AgentInterface.SidebarHeader
                  logo={<LogoMark className="size-5 rounded-[5px]" />}
                  agentName={<span className="truncate text-[13px] font-semibold text-(--cream)">Assistant</span>}
                />
                <AgentInterface.SidebarContent>
                  <AgentInterface.NewChatButton />
                  <AgentInterface.SidebarSeparator />
                  <AgentInterface.ThreadList />
                </AgentInterface.SidebarContent>
              </AgentInterface.Sidebar>
              <AgentInterface.MobileHeader
                logo={null}
                agentName={headerTitle}
                actions={
                  <div className="flex items-center gap-1">
                    {modelControl}
                    {sharedActionButtons}
                  </div>
                }
              />
              <AgentInterface.ThreadHeader
                start={modelControl}
                end={sharedActionButtons}
              />
              <AgentInterface.Welcome
                image={<LogoMark className="size-10 rounded-[10px]" />}
                glowAnimation={false}
                title={projectName}
                description="Explore architecture, call graphs, complexity hubs, and files with live interactive UI."
              />
            </AgentInterface>
          </ToolLabelsProvider>
        </div>
      )}
    </div>
  )
}
