
import { useState } from "react";
import { Home, Inbox, ListChecks, MoreHorizontal } from "lucide-react";
import { projectHref } from "@/lib/threadTree";
import { homeRowActive } from "@/lib/sidebarActiveRow";
import { useOptionalWorkspace } from "@/app/WorkspaceContext";
import { sidebarNavLinks, type NavLink } from "./navLinks";
import { InboxNav, NavRow } from "./SidebarNav";

/**
 * The rows of the workspace column: where you can go inside the project the
 * rail has open. Home is the project's thread list (a thread inside it is lit by
 * the list's own row); Tasks is the project's central task management (board,
 * list and detail). The four secondary destinations stay behind "More" so the
 * list reads as one column instead of two half-full ones.
 */
export default function WorkspaceNav({
  pathname,
  projectId,
  onNavigate,
}: {
  pathname: string;
  projectId?: string;
  onNavigate?: () => void;
}) {
  const [more, setMore] = useState(false);
  const workspace = useOptionalWorkspace();
  const { build, development, observe } = sidebarNavLinks({ pathname, projectId });
  const pick = (list: NavLink[], label: string) => list.find((item) => item.label === label);
  const primary = [pick(development, "Runs"), pick(development, "Pull requests"), pick(observe, "Activity")].filter(
    (item): item is NavLink => Boolean(item),
  );
  const secondary = [
    pick(observe, "Audit log"),
    pick(observe, "Improve"),
    pick(build, "Library"),
    pick(build, "Memory"),
    pick(build, "Docs"),
    pick(development, "Orchestrator test"),
  ].filter((item): item is NavLink => Boolean(item));
  const link = (item: NavLink) => (
    <NavRow key={item.label} icon={item.icon} label={item.label} href={item.href} active={item.active} onClick={onNavigate} />
  );

  return (
    <div className="flex flex-col gap-px">
      {/* Home always exists and follows the scope: the project's thread list
          when one is selected, the combined Overview otherwise. A thread has its
          own address and its own lit row in the list, so opening one leaves
          Home unlit (lib/sidebarActiveRow.ts). */}
      <NavRow
        icon={Home}
        label="Home"
        href={projectId ? projectHref(projectId) : "/"}
        active={homeRowActive({ pathname, projectId, threadOpen: Boolean(workspace?.selectedThread) })}
        onClick={onNavigate}
      />
      {/* Central task management: the project's board, list and task detail. */}
      {projectId && (
        <NavRow
          icon={ListChecks}
          label="Tasks"
          href={`${projectHref(projectId)}/tasks`}
          active={pathname === `${projectHref(projectId)}/tasks`}
          onClick={onNavigate}
        />
      )}
      <InboxNav
        icon={Inbox}
        active={pathname === "/inbox"}
        rail={false}
        href={projectId ? `/inbox?project=${projectId}` : "/inbox"}
        projectId={projectId}
        onNavigate={onNavigate}
      />
      {primary.map(link)}
      <NavRow
        icon={MoreHorizontal}
        label={more ? "Less" : "More"}
        onClick={() => setMore((value) => !value)}
        expanded={more}
      />
      {more && secondary.map(link)}
    </div>
  );
}

