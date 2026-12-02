import { Plus } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import { useNewProject } from "@/components/NewProject";
import OverviewLedger from "@/components/overview/OverviewLedger";

/**
 * The workspace overview: one ledger sheet for every project, with no project
 * filter — the sheet is the whole workspace's totals. A project's own home
 * (`/project/:projectId`) renders the same sheet scoped to that project.
 */
export default function Home() {
  const { openNewProject } = useNewProject();

  return (
    <AppShell
      hideSidebar
      maxWidth="max-w-[1240px] min-[112.5rem]:max-w-[1440px]"
      mainClassName="px-6 py-7 max-[979px]:px-4 max-[979px]:py-6"
    >
      <OverviewLedger
        action={
          <button
            type="button"
            onClick={openNewProject}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-field bg-brand px-2.5 text-[12.5px] font-medium text-brand-ink outline-none transition-colors hover:bg-brand-hover focus-visible:ring-2 focus-visible:ring-brand/40"
          >
            <Plus size={14} aria-hidden="true" /> New project
          </button>
        }
      />
    </AppShell>
  );
}
