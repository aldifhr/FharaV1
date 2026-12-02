/**
 * Markdown for the Docs page, read from the checkout.
 *
 * The gap studies link files inside this repository (`apps/api/AGENTS.md`, say).
 * Those files have no page in the app, and the renderer's URL guard refuses a
 * relative target: it draws the link's label followed by a "[blocked]" badge, so
 * the reader gets noise where the document meant to name a path. Dropping the
 * target leaves exactly the text the author wrote. An absolute link (http, https,
 * mailto) or a fragment stays a link, because the guard opens those.
 */
export function unlinkUnreachableLinks(markdown: string): string {
  let fenced = false;
  const lines: string[] = [];
  for (const line of markdown.split("\n")) {
    const trimmed = line.trimStart();
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      fenced = !fenced;
      lines.push(line);
    } else {
      // A code block keeps its text, brackets and all: a fenced sample is not a link.
      lines.push(fenced ? line : unlinkLine(line));
    }
  }
  return lines.join("\n");
}

/** `[label](target)` becomes `label` when the app cannot open `target`. */
function unlinkLine(line: string): string {
  let kept = "";
  let index = 0;
  while (index < line.length) {
    const open = line.indexOf("[", index);
    if (open < 0) return kept + line.slice(index);
    // An image (`![alt](src)`) is left alone; only the link form is rewritten.
    if (open > 0 && line[open - 1] === "!") {
      kept += line.slice(index, open + 1);
      index = open + 1;
      continue;
    }
    const close = line.indexOf("]", open + 1);
    // No `](target)` here: keep the text as it is and look after the bracket.
    const end = close < 0 || line[close + 1] !== "(" ? -1 : line.indexOf(")", close + 2);
    if (end < 0 || isOpenable(line.slice(close + 2, end).trim())) {
      kept += line.slice(index, open + 1);
      index = open + 1;
      continue;
    }
    kept += line.slice(index, open) + line.slice(open + 1, close);
    index = end + 1;
  }
  return kept;
}

/** The targets the renderer opens as they are. */
function isOpenable(target: string): boolean {
  const lower = target.toLowerCase();
  return (
    target.startsWith("#") ||
    lower.startsWith("http://") ||
    lower.startsWith("https://") ||
    lower.startsWith("mailto:")
  );
}
