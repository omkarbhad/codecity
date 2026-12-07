"use client"

import "@/lib/suppress-three-warnings"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { ThemeProvider } from "@openuidev/react-ui"
import { useState } from "react"
import { ThemeApplier, useResolvedTheme } from "@/lib/settings"
import { OpenedFilesListener } from "@/lib/opened-files"
import { codecityDark, codecityLight } from "@/lib/openui-theme"

function OpenUIThemeBridge({ children }: { children: React.ReactNode }) {
  const mode = useResolvedTheme()
  return (
    <ThemeProvider mode={mode} lightTheme={codecityLight} darkTheme={codecityDark}>
      {children}
    </ThemeProvider>
  )
}

export function Providers({
  children,
}: {
  children: React.ReactNode
}) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 5 * 60 * 1000,
            gcTime: 10 * 60 * 1000,
            refetchOnWindowFocus: false,
          },
        },
      })
  )

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeApplier />
      <OpenedFilesListener />
      <OpenUIThemeBridge>{children}</OpenUIThemeBridge>
    </QueryClientProvider>
  )
}
