"use client"

import { useCallback, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  RiArrowUpLine,
  RiBuilding2Line,
  RiEyeLine,
  RiEyeOffLine,
  RiFolderOpenLine,
  RiAlertLine,
} from "@remixicon/react"
import { SidebarInset } from "@codecity/ui/components/sidebar"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@codecity/ui/components/dialog"
import { AppSidebar } from "@/components/dashboard/app-sidebar"
import { FileIcon } from "@/components/city/file-icons"
import { LogoMark } from "@/components/logo"
import { Breadcrumb, BreadcrumbItem } from "@/components/base/breadcrumb/breadcrumb"
import { Button as BuiButton } from "@/components/base/buttons/button"
import { Chip } from "@/components/base/badges/chip"
import { Counter } from "@/components/base/badges/counter"
import { SearchField } from "@/components/base/search-field/search-field"
import {
  browseLocalDir,
  enqueueAnalysis,
  estimateFolderSize,
  isTauri,
  openLocalFileInViewer,
  type FolderEstimate,
} from "@/lib/tauri"

function formatSize(bytes: number): string {
  if (bytes <= 0) return "—"
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export default function BrowsePage() {
  const router = useRouter()
  const queryClient = useQueryClient()
  const [currentDir, setCurrentDir] = useState<string | undefined>(undefined)
  const [query, setQuery] = useState("")
  const [showHidden, setShowHidden] = useState(false)
  const [checkingPath, setCheckingPath] = useState<string | null>(null)
  const [pendingWarning, setPendingWarning] = useState<FolderEstimate | null>(null)
  const [enqueueing, setEnqueueing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const { data, isLoading, isError } = useQuery({
    queryKey: ["browse-local-dir", currentDir ?? ""],
    enabled: isTauri(),
    queryFn: () => browseLocalDir(currentDir),
    staleTime: 10_000,
  })

  const filteredEntries = useMemo(() => {
    const entries = data?.entries ?? []
    const needle = query.trim().toLowerCase()
    return entries.filter((e) => {
      if (!showHidden && e.isHidden) return false
      if (needle && !e.name.toLowerCase().includes(needle)) return false
      return true
    })
  }, [data?.entries, query, showHidden])

  const breadcrumbs = useMemo(() => {
    if (!data?.path || !data.home) return []
    const home = data.home.replace(/\/$/, "")
    const full = data.path.replace(/\/$/, "")
    const crumbs: { label: string; path: string }[] = [{ label: "~", path: home }]
    if (full.startsWith(`${home}/`)) {
      const rest = full.slice(home.length + 1).split("/").filter(Boolean)
      let acc = home
      for (const seg of rest) {
        acc = `${acc}/${seg}`
        crumbs.push({ label: seg, path: acc })
      }
    }
    return crumbs
  }, [data?.path, data?.home])

  const startCityAnalysis = useCallback(
    async (folderPath: string) => {
      setEnqueueing(true)
      setError(null)
      try {
        const res = await enqueueAnalysis(folderPath)
        await queryClient.invalidateQueries({ queryKey: ["projects"] })
        setPendingWarning(null)
        router.push(`/analyze?id=${encodeURIComponent(res.projectId)}`)
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not analyze folder")
      } finally {
        setEnqueueing(false)
      }
    },
    [queryClient, router]
  )

  const handleViewAsCity = useCallback(
    async (folderPath: string) => {
      setCheckingPath(folderPath)
      setError(null)
      try {
        const estimate = await estimateFolderSize(folderPath)
        if (estimate.isLarge) {
          setPendingWarning(estimate)
        } else {
          await startCityAnalysis(folderPath)
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not inspect folder size")
      } finally {
        setCheckingPath(null)
      }
    },
    [startCityAnalysis]
  )

  const handleOpenFile = useCallback(
    async (filePath: string) => {
      setError(null)
      try {
        const canonical = await openLocalFileInViewer(filePath)
        if (canonical) {
          router.push(`/file?path=${encodeURIComponent(canonical)}`)
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not open file")
      }
    },
    [router]
  )

  const navigateTo = useCallback((nextPath: string) => {
    setCurrentDir(nextPath)
    setQuery("")
    setError(null)
  }, [])

  const folderName = data?.path ? data.path.split("/").filter(Boolean).pop() ?? "Home" : "Files"

  return (
    <>
      <AppSidebar />
      <SidebarInset className="flex min-h-0 flex-1 flex-col overflow-hidden bg-(--bg-deep) p-2 pl-0">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[18px] border border-(--border-pixel) bg-(--bg)">
          {/* Header */}
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-(--border-pixel) px-6 py-4">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-[10px] border border-(--border-pixel) bg-(--bg-card) text-(--cream)">
                <RiFolderOpenLine className="size-4.5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="truncate text-[18px] font-semibold tracking-[-0.02em] text-(--cream)">
                    File explorer
                  </h1>
                  {data && <Counter color="neutral">{filteredEntries.length}</Counter>}
                </div>
                <p className="truncate text-[12px] text-(--muted)">
                  Browse local folders, inspect any file, or launch any folder as a 3D City
                </p>
              </div>
            </div>

            {data?.path && (
              <BuiButton
                type="button"
                variant="primary"
                size="small"
                disabled={checkingPath !== null || enqueueing}
                onClick={() => void handleViewAsCity(data.path)}
              >
                <LogoMark className="size-3.5 rounded-[3px]" />
                {checkingPath === data.path ? "Checking size…" : `View "${folderName}" as City`}
              </BuiButton>
            )}
          </header>

          {/* Shortcuts + Breadcrumb + Filter toolbar */}
          <div className="flex shrink-0 flex-col gap-2.5 border-b border-(--border-pixel) bg-(--bg-card)/40 px-6 py-3">
            {data?.shortcuts && data.shortcuts.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {data.shortcuts.map((s) => {
                  const active = data.path === s.path
                  return (
                    <button
                      key={s.path}
                      type="button"
                      onClick={() => navigateTo(s.path)}
                      className={`h-7 rounded-lg border px-2.5 text-[12px] font-medium transition-colors ${
                        active
                          ? "border-primary/50 bg-primary/10 text-(--cream)"
                          : "border-(--border-pixel) bg-(--bg) text-(--cream-dark) hover:border-(--border-light) hover:text-(--cream)"
                      }`}
                    >
                      {s.label}
                    </button>
                  )
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                <button
                  type="button"
                  disabled={!data?.parent}
                  onClick={() => data?.parent && navigateTo(data.parent)}
                  title="Parent folder"
                  aria-label="Go to parent folder"
                  className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-(--border-pixel) bg-(--bg) text-(--muted) transition-colors hover:border-(--border-light) hover:text-(--cream) disabled:pointer-events-none disabled:opacity-35"
                >
                  <RiArrowUpLine className="size-3.5" />
                </button>

                <div className="min-w-0 flex-1 overflow-hidden">
                  <Breadcrumb aria-label="Current folder">
                    {breadcrumbs.map((crumb, idx) => {
                      const isLast = idx === breadcrumbs.length - 1
                      return (
                        <BreadcrumbItem
                          key={crumb.path}
                          current={isLast}
                          onClick={isLast ? undefined : () => navigateTo(crumb.path)}
                        >
                          {crumb.label}
                        </BreadcrumbItem>
                      )
                    })}
                  </Breadcrumb>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <SearchField
                  aria-label="Filter files in folder"
                  placeholder="Filter folder…"
                  size="small"
                  shape="pill"
                  value={query}
                  onChange={setQuery}
                  className="w-[190px]"
                  fieldClassName="!h-7 !text-[12px]"
                />
                <button
                  type="button"
                  onClick={() => setShowHidden((v) => !v)}
                  aria-pressed={showHidden}
                  title={showHidden ? "Hide dotfiles" : "Show dotfiles"}
                  className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors ${
                    showHidden
                      ? "border-primary/40 bg-primary/10 text-(--cream)"
                      : "border-(--border-pixel) bg-(--bg) text-(--muted) hover:border-(--border-light) hover:text-(--cream)"
                  }`}
                >
                  {showHidden ? <RiEyeLine className="size-3.5" /> : <RiEyeOffLine className="size-3.5" />}
                  Hidden
                </button>
              </div>
            </div>
          </div>

          {error && (
            <div className="mx-6 mt-3 flex items-center gap-2 rounded-lg border border-(--sev-high)/30 bg-(--sev-high)/10 px-3 py-2 text-[12px] text-(--sev-high)">
              <RiAlertLine className="size-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Directory entries */}
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2 scroll-thin">
            {isLoading && (
              <div className="px-4 py-12 text-center text-[12.5px] text-(--muted)">
                Loading folder…
              </div>
            )}
            {isError && (
              <div className="px-4 py-12 text-center text-[12.5px] text-(--sev-high)">
                Could not load this directory.
              </div>
            )}
            {!isLoading && !isError && filteredEntries.length === 0 && (
              <div className="px-4 py-12 text-center text-[12.5px] text-(--muted)">
                {query ? "No files or folders match your filter." : "This folder is empty."}
              </div>
            )}
            {!isLoading && filteredEntries.length > 0 && (
              <div className="divide-y divide-(--border-pixel)/60">
                {filteredEntries.map((entry) => (
                  <div
                    key={entry.path}
                    onClick={() => {
                      if (entry.isDir) navigateTo(entry.path)
                      else void handleOpenFile(entry.path)
                    }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault()
                        if (entry.isDir) navigateTo(entry.path)
                        else void handleOpenFile(entry.path)
                      }
                    }}
                    className="group flex h-10 cursor-pointer items-center gap-3 rounded-lg px-3 transition-colors hover:bg-(--bg-card)"
                  >
                    <FileIcon name={entry.name} folder={entry.isDir} className="size-4 shrink-0" />
                    <span
                      className={`min-w-0 flex-1 truncate text-[13px] ${
                        entry.isDir ? "font-medium text-(--cream)" : "text-(--cream-dark)"
                      } ${entry.isHidden ? "opacity-65" : ""}`}
                    >
                      {entry.name}
                    </span>

                    {entry.isRepo && (
                      <Chip variant="caption" color="neutral" className="shrink-0 py-0 text-[10.5px]">
                        Project
                      </Chip>
                    )}

                    {!entry.isDir && (
                      <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-(--muted)">
                        {formatSize(entry.size)}
                      </span>
                    )}

                    {entry.isDir && (
                      <button
                        type="button"
                        disabled={checkingPath !== null || enqueueing}
                        onClick={(e) => {
                          e.stopPropagation()
                          void handleViewAsCity(entry.path)
                        }}
                        title={`View ${entry.name} as a 3D City`}
                        className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-(--border-pixel) bg-(--bg) px-2.5 text-[11.5px] font-medium text-(--cream-dark) opacity-0 transition-all hover:border-primary/50 hover:text-primary group-hover:opacity-100 focus:opacity-100 disabled:opacity-50"
                      >
                        <RiBuilding2Line className="size-3.5" />
                        {checkingPath === entry.path ? "Checking…" : "View as City"}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </SidebarInset>

      {/* Large-folder warning dialog */}
      <Dialog open={pendingWarning !== null} onOpenChange={(open) => { if (!open && !enqueueing) setPendingWarning(null) }}>
        <DialogContent className="max-w-[440px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-[15px]">
              <RiAlertLine className="size-4.5 text-(--sev-med)" />
              Large folder warning
            </DialogTitle>
            <DialogDescription className="pt-1 text-[13px] leading-relaxed">
              {pendingWarning?.reason ??
                "This folder is large and may take extra time and memory to render as a 3D City."}
            </DialogDescription>
          </DialogHeader>

          {pendingWarning && (
            <div className="rounded-lg border border-(--border-pixel) bg-(--bg-card) px-3 py-2.5 text-[12px]">
              <div className="truncate font-mono text-(--cream)" title={pendingWarning.path}>
                {pendingWarning.path}
              </div>
              <div className="mt-1 flex items-center gap-3 text-(--muted)">
                <span>
                  {pendingWarning.fileCount.toLocaleString()}
                  {pendingWarning.capped ? "+" : ""} files
                </span>
                <span>·</span>
                <span>{formatSize(pendingWarning.totalBytes)}</span>
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 pt-2">
            <BuiButton
              type="button"
              variant="secondary"
              size="small"
              disabled={enqueueing}
              onClick={() => setPendingWarning(null)}
            >
              Cancel
            </BuiButton>
            <BuiButton
              type="button"
              variant="primary"
              size="small"
              disabled={enqueueing}
              onClick={() => pendingWarning && void startCityAnalysis(pendingWarning.path)}
            >
              {enqueueing ? "Starting…" : "Analyze anyway"}
            </BuiButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
