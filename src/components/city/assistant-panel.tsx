"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AgentInterface,
  openAIAdapter,
  openAIMessageFormat,
  type ChatLLM,
  type ChatStorage,
  type Thread,
} from "@openuidev/react-ui"
import { useResolvedTheme } from "@/lib/settings"
import { codecityDark, codecityLight } from "@/lib/openui-theme"
import { BuiltinActionType, type ActionEvent } from "@openuidev/react-lang"
import { listen } from "@tauri-apps/api/event"
import { open as openExternal } from "@tauri-apps/plugin-shell"
import {
  ArrowUpRightIcon,
  CollapseIcon,
  ExpandIcon,
  KeyIcon,
  SparkleIcon,
  XIcon,
} from "@/components/ui/icons"
import { AppIcon } from "@/components/ui/app-icon"
import { library } from "@/lib/openui"
import {
  cancelOpenUiChat,
  clearOpenUiApiKey,
  createOpenUiThread,
  deleteOpenUiThread,
  getOpenUiMessages,
  getOpenUiStatus,
  isTauri,
  listOpenUiThreads,
  setOpenUiApiKey,
  startOpenUiChat,
  updateOpenUiThread,
  type OpenUiStatus,
} from "@/lib/tauri"
import { useCityStore } from "./use-city-store"
import { useEditorStore } from "./use-editor-store"

interface OpenUiChunkEvent {
  kind: "chunk" | "tool" | "error" | "done"
  data?: unknown
  name?: string
  errorType?: string
  message?: string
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
  const [selectedModel, setSelectedModel] = useState("openai/gpt-5")
  const [keyDrawerOpen, setKeyDrawerOpen] = useState(false)
  const [apiKeyInput, setApiKeyInput] = useState("")
  const [savingKey, setSavingKey] = useState(false)
  const [keyError, setKeyError] = useState<string | null>(null)
  const [activeTool, setActiveTool] = useState<string | null>(null)
  const modelRef = useRef(selectedModel)
  modelRef.current = selectedModel

  const refreshStatus = useCallback(async () => {
    const next = await getOpenUiStatus()
    setStatus(next)
    if (next.models.length > 0 && !next.models.some((m) => m.id === modelRef.current)) {
      setSelectedModel(next.defaultModel || next.models[0].id)
    }
  }, [])

  useEffect(() => {
    void refreshStatus()
  }, [refreshStatus])

  const handleSaveKey = useCallback(async () => {
    const trimmed = apiKeyInput.trim()
    if (!trimmed) {
      setKeyError("Paste a valid THESYS_API_KEY first.")
      return
    }
    setSavingKey(true)
    setKeyError(null)
    try {
      await setOpenUiApiKey(trimmed)
      setApiKeyInput("")
      setKeyDrawerOpen(false)
      await refreshStatus()
    } catch (err) {
      setKeyError(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingKey(false)
    }
  }, [apiKeyInput, refreshStatus])

  const handleClearKey = useCallback(async () => {
    setSavingKey(true)
    setKeyError(null)
    try {
      await clearOpenUiApiKey()
      await refreshStatus()
    } catch (err) {
      setKeyError(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingKey(false)
    }
  }, [refreshStatus])

  const llm = useMemo<ChatLLM>(() => {
    return {
      streamProtocol: openAIAdapter(),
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
                if (payload.kind === "tool" && payload.name) {
                  setActiveTool(payload.name)
                } else if (payload.kind === "chunk" && payload.data) {
                  setActiveTool(null)
                  controller.enqueue(
                    encoder.encode(`data: ${JSON.stringify(payload.data)}\n\n`)
                  )
                } else if (payload.kind === "error") {
                  setActiveTool(null)
                  closed = true
                  signal.removeEventListener("abort", onAbort)
                  cleanup()
                  controller.error(
                    new Error(payload.message || "OpenUI Gateway returned an error.")
                  )
                } else if (payload.kind === "done") {
                  setActiveTool(null)
                  closed = true
                  signal.removeEventListener("abort", onAbort)
                  cleanup()
                  controller.enqueue(encoder.encode("data: [DONE]\n\n"))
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
          headers: { "Content-Type": "text/event-stream" },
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
          // Filter out internal tool-call/tool-result messages so chat history renders cleanly.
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

  return (
    <div className="cc-openui-shell flex h-full min-h-0 flex-col bg-(--bg) text-(--cream)">
      {/* Compact native header */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-(--border-pixel) px-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <AppIcon icon={SparkleIcon} className="size-3.5 text-primary" />
          <span className="truncate text-[12.5px] font-medium text-(--fg-1)">Assistant</span>
          {activeTool && (
            <span className="truncate rounded bg-(--bg-raised) px-1.5 py-0.5 font-mono text-[10.5px] text-(--fg-3)">
              {activeTool}…
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {configured && status?.models && status.models.length > 0 && (
            <select
              aria-label="Model"
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              className="h-6 max-w-[148px] truncate rounded-md border border-(--border-pixel) bg-(--bg-card) px-1.5 text-[11px] text-(--fg-2) outline-none transition-colors hover:border-(--border-light) focus:border-(--border-light)"
            >
              {status.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          )}

          {desktop && (
            <button
              type="button"
              onClick={() => setKeyDrawerOpen((v) => !v)}
              title="OpenUI Gateway API key"
              aria-label="OpenUI Gateway API key"
              aria-pressed={keyDrawerOpen}
              className="flex size-6 items-center justify-center rounded-md text-(--fg-4) transition-colors hover:bg-(--bg-raised) hover:text-(--fg-1) aria-pressed:bg-(--bg-raised) aria-pressed:text-(--fg-1)"
            >
              <AppIcon icon={KeyIcon} className="size-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onToggleExpand}
            title={expanded ? "Dock to side panel" : "Expand full width"}
            aria-label={expanded ? "Dock to side panel" : "Expand full width"}
            className="flex size-6 items-center justify-center rounded-md text-(--fg-4) transition-colors hover:bg-(--bg-raised) hover:text-(--fg-1)"
          >
            <AppIcon icon={expanded ? CollapseIcon : ExpandIcon} className="size-3.5" />
          </button>

          <button
            type="button"
            onClick={onClose}
            title="Close Assistant (⌘J)"
            aria-label="Close Assistant"
            className="flex size-6 items-center justify-center rounded-md text-(--fg-4) transition-colors hover:bg-(--bg-raised) hover:text-(--fg-1)"
          >
            <AppIcon icon={XIcon} className="size-3.5" />
          </button>
        </div>
      </div>

      {/* Inline API key drawer (OS keychain) */}
      {keyDrawerOpen && desktop && (
        <div className="shrink-0 border-b border-(--border-pixel) bg-(--bg-card) px-3 py-2.5 text-[12px]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-(--fg-1)">OpenUI Gateway Key</span>
            {status?.configured && (
              <span className="rounded bg-(--sev-ok)/15 px-1.5 py-0.5 font-mono text-[10px] text-(--sev-ok)">
                {status.keySource === "env" ? "ENV" : "KEYCHAIN"}
              </span>
            )}
          </div>
          <p className="mt-1 text-[11.5px] leading-relaxed text-(--fg-4)">
            Stored in your OS keychain (never exposed to browser JS). Supports 15+ models and BYOK on the free tier.
          </p>
          <div className="mt-2 flex items-center gap-1.5">
            <input
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder="Paste THESYS_API_KEY…"
              className="h-7 min-w-0 flex-1 rounded-md border border-(--border-light) bg-(--bg) px-2 font-mono text-[11.5px] text-(--fg-1) outline-none focus:border-primary"
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleSaveKey()
              }}
            />
            <button
              type="button"
              disabled={savingKey}
              onClick={() => void handleSaveKey()}
              className="h-7 shrink-0 rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              Save
            </button>
            {status?.keySource === "keychain" && (
              <button
                type="button"
                disabled={savingKey}
                onClick={() => void handleClearKey()}
                className="h-7 shrink-0 rounded-md border border-(--border-light) px-2 text-[11.5px] text-(--fg-3) hover:bg-(--bg-raised) hover:text-(--fg-1)"
              >
                Clear
              </button>
            )}
          </div>
          {keyError && <p className="mt-1.5 text-[11px] text-(--sev-high)">{keyError}</p>}
        </div>
      )}

      {/* Main content */}
      {!desktop ? (
        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
          <div className="flex size-10 items-center justify-center rounded-xl border border-(--border-pixel) bg-(--bg-card)">
            <AppIcon icon={SparkleIcon} className="size-5 text-primary" />
          </div>
          <h3 className="mt-3 text-[13.5px] font-medium text-(--fg-1)">Desktop App Required</h3>
          <p className="mt-1.5 max-w-[260px] text-[12px] leading-relaxed text-(--fg-4)">
            CodeCity Assistant runs through the native desktop backend so your API key stays in your OS keychain.
          </p>
        </div>
      ) : !configured ? (
        <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto p-6">
          <div className="w-full max-w-[340px] rounded-xl border border-(--border-pixel) bg-(--bg-card) p-4">
            <div className="flex items-center gap-2">
              <div className="flex size-8 items-center justify-center rounded-lg bg-primary/15 text-primary">
                <AppIcon icon={SparkleIcon} className="size-4" />
              </div>
              <div>
                <h3 className="text-[13.5px] font-medium text-(--fg-1)">Connect OpenUI Gateway</h3>
                <p className="text-[11.5px] text-(--fg-4)">Interactive charts, Mermaid &amp; file cards</p>
              </div>
            </div>

            <p className="mt-3 text-[12px] leading-relaxed text-(--fg-3)">
              Routes through <span className="font-mono text-(--fg-2)">api.thesys.dev</span> with live UI Autofix, 15+ providers, and BYOK on the free tier. Your key stays in the OS keychain.
            </p>

            <div className="mt-3 rounded-lg border border-(--border-pixel) bg-(--bg) px-2.5 py-2 font-mono text-[11px] text-(--fg-2)">
              pnpm dlx @openuidev/cli@latest generate-api-key
            </div>

            <div className="mt-3 flex flex-col gap-2">
              <input
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder="Paste THESYS_API_KEY…"
                className="h-8 w-full rounded-md border border-(--border-light) bg-(--bg) px-2.5 font-mono text-[12px] text-(--fg-1) outline-none focus:border-primary"
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleSaveKey()
                }}
              />
              {keyError && <p className="text-[11px] text-(--sev-high)">{keyError}</p>}
              <button
                type="button"
                disabled={savingKey}
                onClick={() => void handleSaveKey()}
                className="h-8 w-full rounded-md bg-primary text-[12.5px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {savingKey ? "Saving…" : "Save to Keychain"}
              </button>
            </div>

            <div className="mt-3 flex items-center justify-between border-t border-(--border-pixel) pt-2.5 text-[11.5px]">
              <button
                type="button"
                onClick={() => void openSafeUrl("https://console.thesys.dev/keys")}
                className="inline-flex items-center gap-1 text-(--fg-3) transition-colors hover:text-(--fg-1)"
              >
                Thesys Console
                <AppIcon icon={ArrowUpRightIcon} className="size-3" />
              </button>
              <button
                type="button"
                onClick={() => void openSafeUrl("https://console.thesys.dev/byok")}
                className="inline-flex items-center gap-1 text-(--fg-3) transition-colors hover:text-(--fg-1)"
              >
                BYOK Setup
                <AppIcon icon={ArrowUpRightIcon} className="size-3" />
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-hidden">
          <AgentInterface
            key={projectId ?? "none"}
            llm={llm}
            storage={storage}
            componentLibrary={library}
            onAction={handleAction}
            theme={openuiTheme}
            agentName={`CodeCity · ${projectName}`}
            starters={STARTERS}
            starterVariant="short"
          >
            <AgentInterface.Welcome
              title={projectName}
              description="Explore architecture, call graphs, complexity hubs, and files with live interactive UI."
            />
          </AgentInterface>
        </div>
      )}
    </div>
  )
}
