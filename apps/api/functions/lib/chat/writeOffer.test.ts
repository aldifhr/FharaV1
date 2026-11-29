import { describe, expect, test } from "vitest";
import { findOfferedTask, wantsCodeInChat } from "./intent";
import { offerForReply, planWriteOffer } from "./writeOffer";
import { collectRepoEvidence, findUnverifiedRefs } from "./refCheck";
import { buildPlanningGuidance } from "../prompts/chat";

const team = [
  { _id: "cto", name: "CTO", role: "cto" },
  { _id: "fe", name: "Frontend", role: "frontend" },
  { _id: "be", name: "Backend", role: "backend" },
  { _id: "qa", name: "QA", role: "qa" },
];
const intent = { kind: "task", subtype: "implementation" };
const plan = (speaker: (typeof team)[number], text: string, extra: Partial<Parameters<typeof planWriteOffer>[0]> = {}) =>
  planWriteOffer({ speaker, isCto: speaker.role === "cto", addressed: true, team, text, taskIntent: intent, optionPick: false, ...extra });

describe("wantsCodeInChat", () => {
  test("only an explicit ask to see the code", () => {
    expect(wantsCodeInChat("tampilkan kodenya di sini")).toBe(true);
    expect(wantsCodeInChat("show me the code for a bold heading")).toBe(true);
    expect(wantsCodeInChat("contoh kode bold.html")).toBe(true);
    expect(wantsCodeInChat("tolong buatkan bold.html dengan teks Hello World")).toBe(false);
  });
});

describe("planWriteOffer", () => {
  test("an @mentioned code role takes its own request", () => {
    const p = plan(team[1], "tolong buatkan bold.html");
    expect(p.offer).toMatchObject({ kind: "implementation", assigneeAgentId: "fe" });
    expect(p.assignee?.name).toBe("Frontend");
  });
  test("the CTO hands an HTML file to the role the classifier routed it to", () => {
    expect(plan(team[0], "buatkan file ultimate.html", { route: { role: "frontend" } }).offer).toMatchObject({ kind: "implementation", assigneeAgentId: "fe" });
  });
  test("a non-code role takes the route's role; with no route the offer names nobody", () => {
    expect(plan(team[3], "buatkan landing.html", { route: { role: "frontend" } }).offer?.assigneeAgentId).toBe("fe");
    // A read-only route (QA, the CTO) never owns write work: the CTO assigns it in the task.
    expect(plan(team[3], "buatkan landing.html", { route: { role: "qa" } }).offer?.assigneeAgentId).toBeUndefined();
    expect(plan(team[0], "buatkan landing.html", { route: { role: "cto" } }).offer?.assigneeAgentId).toBeUndefined();
    // Plan 021: no file name or keyword names the assignee - the CTO assigns
    // the task's owner in the worker when the classifier returned no role.
    expect(plan(team[0], "buatkan landing.html").offer?.assigneeAgentId).toBeUndefined();
    expect(plan(team[0], "tambahkan tes untuk main.js").offer).toEqual({
      kind: "implementation",
      hint: { source: "offer", kind: "implementation", files: ["main.js"] },
    });
  });
  test("no offer for chat, option picks, or a teammate the user did not address", () => {
    expect(plan(team[1], "bold.html?", { taskIntent: { kind: "chat" } }).offer).toBeNull();
    expect(plan(team[0], "buat x.html", { optionPick: true }).offer).toBeNull();
    expect(plan(team[1], "buat x.html", { addressed: false }).offer).toBeNull();
  });
  test("a run request keeps its commands and no assignee", () => {
    expect(plan(team[0], "tolong jalankan tes", { taskIntent: { kind: "task", subtype: "testing", runCommands: ["npm run test"] } }).offer).toEqual({
      kind: "testing",
      commands: ["npm run test"],
      hint: { source: "offer", kind: "testing" },
    });
  });
});

describe("offerForReply: budget hit and write fallback", () => {
  const qa = { _id: "qa", name: "QA", role: "qa" };
  const audit = (extra: Partial<Parameters<typeof planWriteOffer>[0]> = {}) =>
    planWriteOffer({ speaker: qa, isCto: false, addressed: true, team, text: "tolong audit semua file", taskIntent: { kind: "chat", subtype: "audit" }, optionPick: false, ...extra });

  test("a routed audit that spent its whole repo budget carries an audit offer (not implementation)", () => {
    const offer = offerForReply(audit(), "Saya membaca 25 file; sisanya belum.", { budgetHit: true });
    expect(offer).toMatchObject({ kind: "audit", hint: { kind: "audit", role: "qa" } });
    expect(offer?.assigneeAgentId).toBeUndefined();
  });

  test("no budget hit and no write need → no offer", () => {
    expect(offerForReply(audit(), "Temuan: 2 masalah di auth.ts:3.")).toBeNull();
    expect(offerForReply(audit(), "x", { budgetHit: false })).toBeNull();
  });

  test("a speaker the user did not address never offers, budget or not", () => {
    expect(offerForReply(audit({ addressed: false }), "x", { budgetHit: true })).toBeNull();
  });

  test("a reply that says it needs file writes offers an implementation, whatever the subtype", () => {
    const offer = offerForReply(audit(), "Chat can't change files. Want me to create a task for it?");
    expect(offer).toMatchObject({ kind: "implementation", hint: { kind: "implementation" } });
  });
});

describe("findOfferedTask with a teammate's stored offer", () => {
  const roleOf = (id: string | undefined) => team.find((a) => a._id === id)?.role;
  test("'gas' after @Frontend's offer starts it, assigned to Frontend", () => {
    const history = [
      { authorType: "user", content: "@Frontend tolong buatkan bold.html" },
      { authorType: "agent", agentId: "fe", content: "Siap, lewat task.", taskOffer: { kind: "implementation", assigneeAgentId: "fe" } },
      { authorType: "user", content: "gas" },
    ];
    const offer = findOfferedTask(history, roleOf);
    expect(offer?.command).toContain("bold.html");
    expect(offer?.assigneeAgentId).toBe("fe");
  });
  test("a teammate reply that only says 'create task' offers nothing", () => {
    const history = [
      { authorType: "user", content: "@Frontend apa itu flexbox" },
      { authorType: "agent", agentId: "fe", content: "Kalau mau, create task saja." },
      { authorType: "user", content: "gas" },
    ];
    expect(findOfferedTask(history, roleOf)).toBeNull();
  });
});

describe("buildPlanningGuidance for write requests", () => {
  const ti = { kind: "task", frontend: true, backend: false, testing: false, security: false };
  test("CTO: one line in the user's language, handing it to the assignee; no fixed English plan line", () => {
    const text = buildPlanningGuidance({ role: "cto" }, { isOrchestrator: true, taskIntent: ti, assigneeName: "Frontend" }).join("\n");
    expect(text).toContain("hand it to Frontend as a task");
    expect(text).toContain("entirely in the user's language");
    expect(text).not.toContain("To execute this plan");
    expect(text).not.toMatch(/Propose a brief plan/);
  });
  test("specialist: short reply, no code dump, unless the user asked for code", () => {
    const short = buildPlanningGuidance({ role: "frontend" }, { isOrchestrator: false, taskIntent: ti, assigneeName: "Frontend" }).join("\n");
    expect(short).toContain("Do not paste the file");
    expect(short).toContain("never tell the user to save or create the file themselves");
    const code = buildPlanningGuidance({ role: "frontend" }, { isOrchestrator: false, taskIntent: ti, codeInChat: true }).join("\n");
    expect(code).toContain("show it");
    expect(code).not.toContain("Do not paste the file");
  });
});

describe("Unverified refs skip files the user asked for", () => {
  test("a requested file is not an artifact claim", () => {
    const empty = collectRepoEvidence([]);
    expect(findUnverifiedRefs("Saya buat bold.html dan style.css.", empty, null, 8, "tolong buatkan bold.html")).toEqual(["style.css"]);
    expect(findUnverifiedRefs("Lihat bold.html:12.", empty, null, 8, "buatkan bold.html")).toEqual(["bold.html:12"]);
  });
});
