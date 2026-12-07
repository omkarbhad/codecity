import { WindowFrame } from "@/components/window-frame"

export default function BrowseLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return <WindowFrame>{children}</WindowFrame>
}
