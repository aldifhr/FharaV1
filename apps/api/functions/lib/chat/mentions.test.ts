import { describe, expect, test } from "vitest";
import { mentionTargets } from "./mentions";

const team = [
  { _id: "cto", name: "Carmen", role: "cto" },
  { _id: "be", name: "Budi", role: "Backend Developer" },
  { _id: "fe", name: "Eir", role: "frontend" },
  { _id: "ops", name: "Dewi", role: "devops" },
];

describe("mentionTargets", () => {
  test("a @Role typed by hand resolves through the role registry", () => {
    expect(mentionTargets("@Backend apa tujuan project ini?", team).map((a) => a._id)).toEqual(["be"]);
    expect(mentionTargets("@DevOps cek CI", team).map((a) => a._id)).toEqual(["ops"]);
    // A retired alias and a role title resolve the same way as a picked chip.
    expect(mentionTargets("@support tolong cek", team).map((a) => a._id)).toEqual(["be"]);
    expect(mentionTargets("@Backend Developer halo", team).map((a) => a._id)).toEqual(["be"]);
  });

  test("an @Name picks that agent, and an id already picked is not repeated", () => {
    expect(mentionTargets("@Eir lihat halaman About", team).map((a) => a._id)).toEqual(["fe"]);
    expect(mentionTargets("@Frontend dan @Eir", team, [team[2]!])).toEqual([]);
  });

  test("prose with no mention, or an unknown name, picks nobody", () => {
    expect(mentionTargets("apa kabar?", team)).toEqual([]);
    expect(mentionTargets("@Wizard halo", team)).toEqual([]);
    expect(mentionTargets("me@example.com", team)).toEqual([]);
  });

  test("a label the menu inserts verbatim is read whole, slash and space included", () => {
    const wide = [
      { _id: "ui", name: "Nadia", role: "designer" },
      { _id: "be", name: "Budi Santoso", role: "Backend Developer" },
      { _id: "fe", name: "Eir", role: "frontend" },
    ];
    // `roleLabel("designer")` is "UI/UX Designer" and the mention menu writes it
    // into the draft: a token scan stopped at the slash and addressed nobody.
    expect(mentionTargets("@UI/UX Designer bikin mockup", wide).map((a) => a._id)).toEqual(["ui"]);
    expect(mentionTargets("@UI/UX tolong", wide).map((a) => a._id)).toEqual(["ui"]);
    expect(mentionTargets("@Backend Developer, tolong cek", wide).map((a) => a._id)).toEqual(["be"]);
    expect(mentionTargets("@Budi Santoso tolong cek", wide).map((a) => a._id)).toEqual(["be"]);
    expect(mentionTargets("ping @Backend, lalu @Eir.", wide).map((a) => a._id)).toEqual(["be", "fe"]);
    expect(mentionTargets("@**Eir** lihat", wide).map((a) => a._id)).toEqual(["fe"]);
    // A file mention and the agent roll are separate namespaces.
    expect(mentionTargets("@src/hello.tsx lihat", wide)).toEqual([]);
  });
});
