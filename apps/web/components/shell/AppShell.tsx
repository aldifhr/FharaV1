
import type { ReactNode } from "react";
import Sidebar from "@/components/Sidebar";

export default function AppShell({
  projectId,
  children,
  maxWidth = "max-w-[1280px]",
  mainClassName = "px-6 py-8 max-[979px]:px-4 max-[979px]:py-6",
  hideSidebar = false,
}: {
  projectId?: string;
  children: ReactNode;
  maxWidth?: string;
  mainClassName?: string;
  /**
   * The Overview drops the navigation column on a wide window and lets the sheet
   * take the whole width; the icon rail stays, so switching project is one
   * click away. The page's own project index filters the sheet.
   */
  hideSidebar?: boolean;
}) {
  return (
    <div className="flex h-screen overflow-hidden bg-canvas text-ink max-[979px]:h-auto max-[979px]:min-h-screen max-[979px]:flex-col">
      <Sidebar projectId={projectId} hidden={hideSidebar} />
      <main className={`min-w-0 flex-1 overflow-y-auto bg-dots shell-scroll ${mainClassName}`}>
        <div className={`mx-auto w-full ${maxWidth}`}>{children}</div>
      </main>
    </div>
  );
}
