import type { Metadata } from "next"

/**
 * Private tree — never indexed (Step 16, D-088). A layout (not the
 * page) so the directive cascades to /messages/[id] too.
 */
export const metadata: Metadata = { robots: { index: false } }

export default function MessagesLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>
}
