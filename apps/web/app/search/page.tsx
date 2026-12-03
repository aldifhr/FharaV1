
import { useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../../../api/functions/_generated/api";
import { Link } from "@/lib/spaRouter";
import AppShell from "@/components/shell/AppShell";
import AgentAvatar from "@/components/AgentAvatar";
import { agentName, agentRoleText } from "@/lib/agentRoles";

export default function SearchPage() {
  const [q, setQ] = useState("");
  const results = useQuery(api.search.global, { q });

  return (
    <AppShell maxWidth="max-w-2xl" mainClassName="p-6 max-[979px]:p-4">
          <h1 className="text-xl font-semibold">Search</h1>
          <p className="mt-1 text-[13px] text-ink-3">Search projects, tasks, and agents across projects.</p>
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search for a project, task, or agent…"
            className="mt-4 w-full rounded-card border border-line bg-panel px-3 py-2.5 text-[13px] text-ink outline-none placeholder:text-ink-3 focus-visible:border-line-strong"
          />

          {!q.trim() && <p className="mt-8 text-[13px] text-ink-3">Start typing to search.</p>}

          {q.trim() && results === undefined && <p className="mt-8 text-[13px] text-ink-3">Searching…</p>}

          {q.trim() && results && results.projects.length + results.tasks.length + results.agents.length === 0 && (
            <p className="mt-8 text-[13px] text-ink-3">No results for “{q}”.</p>
          )}

          {results && results.projects.length > 0 && (
            <section className="mt-6">
              <h2 className="text-caption">Project</h2>
              <div className="mt-2 grid gap-2">
                {results.projects.map((p) => (
                  <Link key={p._id} href={`/project/${p._id}`} className="rounded-card border border-line bg-panel p-3 transition-colors hover:bg-hover">
                    <p className="font-medium">{p.name}</p>
                    <p className="text-[12px] text-ink-3">{p.workspacePath}</p>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {results && results.tasks.length > 0 && (
            <section className="mt-6">
              <h2 className="text-caption">Task</h2>
              <div className="mt-2 grid gap-2">
                {results.tasks.map((t) => (
                  <Link key={t._id} href={`/project/${t.projectId}`} className="rounded-card border border-line bg-panel p-3 transition-colors hover:bg-hover">
                    <p className="font-medium">{t.title}</p>
                    <p className="text-[12px] text-ink-3">{t.projectName} · {t.status}</p>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {results && results.agents.length > 0 && (
            <section className="mt-6">
              <h2 className="text-caption">Agent</h2>
              <div className="mt-2 grid gap-2">
                {results.agents.map((a) => (
                  <div key={a._id} className="flex items-center gap-3 rounded-card border border-line bg-panel p-3">
                    <AgentAvatar name={agentName(a)} size={32} status={a.status} avatarParams={a.avatarParams} />
                    <div className="min-w-0">
                      <p className="font-medium">{agentName(a)}</p>
                      <p className="text-[12px] text-ink-3">{agentRoleText(a) ? `${agentRoleText(a)} · ${a.status}` : a.status}</p>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
    </AppShell>
  );
}
