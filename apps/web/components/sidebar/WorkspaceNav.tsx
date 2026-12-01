
import { useState } from "react";
import { Home, Inbox, LayoutDashboard, MoreHorizontal } from "lucide-react";
import { projectHref } from "@/lib/threadTree";
import { sidebarNavLinks, type NavLink } from "./navLinks";
import { InboxNav, NavRow } from "./SidebarNav";

/**
 * The rows of the workspace column: where you can go inside the project the
 * rail has open. The four secondary destinations stay behind "More" so the
 * list reads as one column instead of two half-full ones.
 */
export default function WorkspaceNav({
  pathname,
  projectId,
  tab,
  onNavigate,
}: {
  pathname: string;
  projectId?: string;
  tab?: string | null;
  onNavigate?: () => void;
}) {
  const [more, setMore] = useState(false);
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
    pick(development, "Orchestrator test"),
  ].filter((item): item is NavLink => Boolean(item));
  const link = (item: NavLink) => (
    <NavRow key={item.label} icon={item.icon} label={item.label} href={item.href} active={item.active} onClick={onNavigate} />
  );

  return (
    <div className="flex flex-col gap-px">
      {/* Home always exists and follows the scope: the project's workspace
          when one is selected, the combined Overview otherwise. */}
      <NavRow
        icon={Home}
        label="Home"
        href={projectId ? projectHref(projectId) : "/"}
        active={
          projectId
            ? (pathname === projectHref(projectId) || pathname === `/workspace/${projectId}`) && tab !== "tasks"
            : pathname === "/"
        }
        onClick={onNavigate}
      />
      {projectId && (
        <NavRow
          icon={LayoutDashboard}
          label="Board"
          href={`/tasks?project=${encodeURIComponent(projectId)}`}
          active={pathname === "/tasks"}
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
