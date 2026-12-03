/**
 * The repository's own Markdown, as the Docs page lists it. The text itself is
 * imported `?raw` by the page, straight from the checkout at build time, so this
 * module stays plain data a unit test can read without a bundler.
 *
 * A study lands here when it is written: the newest one opens first, because
 * someone who just finished reading the analysis is who opens this page.
 */
export type RepoDoc = {
  /** The page's selected document; stable when a title is reworded. */
  id: string;
  /** Heading in the list; documents keep the order they are written in below. */
  group: string;
  title: string;
  /** One line on what the document covers. */
  description: string;
  /** File at the repository root, as it is named on disk. */
  file: string;
};

export const repoDocs: RepoDoc[] = [
  {
    id: "gap-openmausbot",
    group: "Gap studies",
    title: "Fhara against OpenMausBot",
    description: "What the chat app's computers, voice and engines offer Fhara, and the one-file engine registry.",
    file: "GAP-OPENMAUSBOT.MD",
  },
  {
    id: "gap-capability",
    group: "Gap studies",
    title: "Fhara capability gaps",
    description: "What is still missing in tools, permissions, the orchestrator and the product, with the code as evidence.",
    file: "GAP-CAPABILITY.MD",
  },
  {
    id: "gap-threadbear",
    group: "Gap studies",
    title: "Fhara against Threadbear",
    description: "What Threadbear does that Fhara could take, and what it should leave alone.",
    file: "GAP-THREADBEAR.MD",
  },
  {
    id: "gap-t3code",
    group: "Gap studies",
    title: "Fhara against T3 Code",
    description: "Where Fhara stands against T3 Code, and the distribution and access gap.",
    file: "GAP.MD",
  },
  {
    id: "readme",
    group: "Overview",
    title: "Read me",
    description: "What runs here, how to set it up, and the commands worth knowing.",
    file: "README.md",
  },
  {
    id: "agents",
    group: "Contributing",
    title: "Repository guidance",
    description: "The rules, the non-negotiables, and the narrowest check to run per change.",
    file: "AGENTS.md",
  },
  {
    id: "prompt-landing-page",
    group: "Prompts",
    title: "Landing page and card test prompts",
    description: "Two prompts to paste into a chat: the Leka landing page with its cards, and the chat cards here.",
    file: "PROMPT-LANDING-PAGE.md",
  },
];

/** The study that opens first: the one written most recently. */
export const defaultRepoDocId = "gap-openmausbot";

/** The list's groups in the order they first appear, each keeping its documents' order. */
export function repoDocGroups(docs: RepoDoc[] = repoDocs): { group: string; docs: RepoDoc[] }[] {
  const groups: { group: string; docs: RepoDoc[] }[] = [];
  for (const doc of docs) {
    const existing = groups.find((entry) => entry.group === doc.group);
    if (existing) existing.docs.push(doc);
    else groups.push({ group: doc.group, docs: [doc] });
  }
  return groups;
}

/** The document named by `id`, else the default one, so the page always has something to show. */
export function repoDocById(id: string | null | undefined, docs: RepoDoc[] = repoDocs): RepoDoc {
  return docs.find((doc) => doc.id === id) ?? docs.find((doc) => doc.id === defaultRepoDocId) ?? docs[0];
}
