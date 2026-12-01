
/**
 * Project chat slash commands (Paradev C2/C3, plan audit/paradev-plan-2026-11-11.md
 * P-C). `runSlash` turns a sent "/command …" draft into its action and returns
 * true when it handled it. `/research <question>` is an explicit command like
 * `/task`: it creates the research task with the raw "/research …" line, so
 * the worker fan-out runs unchanged (never without a question). A skill
 * ("/<skill> [request]") is not handled here: `skillFor` gives the
 * `invokedSkills` the normal send path adds, so O3 routing (the topic owner)
 * is unchanged and the routed owner carries the skill. `slashEntries` feeds
 * the composer's "/" menu: project builtins, then this team's skills.
 */
import { useMemo, useRef } from "react";
import { useMutation, useQuery } from "@fhara/runtime/react";
import { useRouter } from "@/lib/spaRouter";
import { api } from "@fhara/runtime/api";
import { roleLabel } from "@/lib/agentRoles";
import { resolveRoleKey } from "@/api/functions/lib/roles";
import { skillInvocation, skillsUsedBy, slashMenuEntries } from "@/lib/slashMenu";
import type { PermissionMode } from "@/api/functions/lib/permissionModes";
import { useToast } from "../Toasts";
import { collapseWhitespace, parseProjectSlash } from "./projectSlashParser";
import { taskCreationAttempt } from "../taskCreationAttempt";

type TeamAgent = { _id: string; role: string };

export function useProjectSlash({
  projectId,
  agents,
  permissionMode,
  conversationId,
  pendingItems,
  mentions,
  createTask,
  sendMessage,
  setChatError,
  onSelectTask,
}: {
  projectId: string;
  agents: TeamAgent[];
  permissionMode: PermissionMode;
  conversationId?: string;
  pendingItems: any[];
  mentions: { attachMentionedFiles: (text: string) => Promise<string>; mentionedIds: string[] };
  createTask: (args: any) => Promise<unknown>;
  sendMessage: (args: any) => Promise<unknown>;
  setChatError: (error: string) => void;
  onSelectTask: (taskId: string) => void;
}) {
  const toast = useToast();
  const router = useRouter();
  const createMemory = useMutation(api.memories.create);
  const allSkills = useQuery(api.skills.list, {});

  const slashEntries = useMemo(
    () => slashMenuEntries("project", skillsUsedBy((allSkills ?? []) as any[], agents.map((a) => a._id))),
    [allSkills, agents],
  );

  const agentByRole = (...roles: string[]) => roles.map((key) => agents.find((a) => resolveRoleKey(a.role) === key)).find(Boolean);

  const setChatGoal = useMutation(api.conversations.setGoal);
  const pendingTaskAttempt = useRef<ReturnType<typeof taskCreationAttempt> | null>(null);

  const createTaskWithReceipt = async (args: any) => {
    const attempt = taskCreationAttempt(
      pendingTaskAttempt.current,
      projectId,
      String(args.command ?? "")
    );
    pendingTaskAttempt.current = attempt;
    const taskId = await createTask({ ...args, idempotencyKey: attempt.idempotencyKey });
    if (pendingTaskAttempt.current === attempt) pendingTaskAttempt.current = null;
    return taskId;
  };

  /** Slash commands. Returns true when the draft was handled. */
  const runSlash = async (text: string): Promise<boolean> => {
    const parsed = parseProjectSlash(text);
    if (!parsed) return false;
    const { command, rest } = parsed;
    if (!slashEntries.some((entry) => entry.entryKind === "command" && entry.name === command)) {
      return false;
    }
    if (command === "goal") {
      if (!conversationId) {
        setChatError("Open a project chat before setting a goal.");
        return true;
      }
      await setChatGoal({ conversationId: conversationId as never, goal: rest || undefined });
      toast("success", rest ? "Goal set" : "Goal cleared", rest ? rest.slice(0, 80) : undefined);
      return true;
    }
    if (command === "task") {
      if (!rest) {
        setChatError("Describe the task after /task.");
        return true;
      }
      const content = await mentions.attachMentionedFiles(rest);
      const assignees = mentions.mentionedIds;
      const taskId = await createTaskWithReceipt({
        projectId: projectId as never,
        permissionMode,
        command: content,
        ...(assignees.length ? { assignedAgentIds: assignees as never[] } : {}),
        ...(conversationId ? { conversationId } : {}),
      });
      toast("success", "Task created", rest.slice(0, 80));
      onSelectTask(taskId as string);
      return true;
    }
    if (command === "research") {
      if (!rest) {
        setChatError("Ask a question after /research.");
        return true;
      }
      const taskId = await createTaskWithReceipt({
        projectId: projectId as never,
        permissionMode,
        command: `/research ${rest}`,
        ...(conversationId ? { conversationId } : {}),
      });
      toast("success", "Research started", rest.slice(0, 80));
      onSelectTask(taskId as string);
      return true;
    }
    if (command === "memory") {
      // No note: open this project's Memory page.
      if (!rest) {
        router.push(`/memory?project=${encodeURIComponent(String(projectId))}`);
        return true;
      }
      await createMemory({
        scope: "project",
        projectId: projectId as never,
        title: collapseWhitespace(rest).slice(0, 60),
        content: rest,
        pinned: true,
      });
      toast("success", "Remembered", rest.slice(0, 80));
      return true;
    }
    if (command === "push") {
      const push = pendingItems.find((a: any) => a.kind === "git_push");
      if (push) onSelectTask(push.taskId);
      else toast("info", "No push is waiting", "A push shows up here once a task branch is ready.");
      return true;
    }
    if (command !== "qa" && command !== "review") return false;
    const agent = command === "qa" ? agentByRole("qa") : agentByRole("reviewer");
    if (!agent) {
      setChatError(`No ${command === "qa" ? "QA" : "reviewer"} on this project's team.`);
      return true;
    }
    const content =
      rest || (command === "qa" ? "Please QA the latest change and report what you checked." : "Please review the latest change and call out any risks.");
    await sendMessage({ projectId: projectId as any, content: `@${roleLabel(agent.role)} ${content}`, preferredAgentIds: [agent._id] as any, permissionMode });
    return true;
  };

  /** "/<skill> [request]" → `{ invokedSkills }` for messages.send; else null. */
  const skillFor = (text: string) => skillInvocation(text, slashEntries);

  return { runSlash, skillFor, slashEntries };
}
