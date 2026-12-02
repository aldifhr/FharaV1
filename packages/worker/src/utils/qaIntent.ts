const NEGATIONS = new Set(["no", "not", "without", "don't", "jangan", "tanpa"]);
const RESPONSIVE_TERMS = new Set(["responsive", "responsif", "viewport", "viewports", "desktop", "tablet", "mobile"]);
const VISUAL_TERMS = new Set(["visual", "screenshot", "screenshots", "baseline", "baselines", "pixel", "pixels"]);

function commandWords(command: string): Array<{ value: string; start: number }> {
  const words: Array<{ value: string; start: number }> = [];
  let wordStart = -1;

  for (let index = 0; index <= command.length; index += 1) {
    const character = command[index]?.toLowerCase() ?? "";
    const isWordCharacter =
      (character >= "a" && character <= "z") ||
      (character >= "0" && character <= "9") ||
      character === "'";
    if (isWordCharacter) {
      if (wordStart < 0) wordStart = index;
      continue;
    }
    if (wordStart >= 0) {
      words.push({ value: command.slice(wordStart, index).toLowerCase(), start: wordStart });
      wordStart = -1;
    }
  }
  return words;
}

function prohibits(command: string, terms: Set<string>): boolean {
  const words = commandWords(command);
  for (let index = 0; index < words.length; index += 1) {
    if (!NEGATIONS.has(words[index].value)) continue;
    for (let next = index + 1; next < words.length; next += 1) {
      if (words[next].start - words[index].start > 160) break;
      if (terms.has(words[next].value)) return true;
    }
  }
  return false;
}

/**
 * The request FORBIDS screenshot/baseline comparison ("jangan ambil
 * screenshot", "tanpa viewport"). A prohibition is a guard: it may always
 * narrow the QA scope the plan asked for, and it never widens it.
 */
export function prohibitsVisualQa(command: string): boolean {
  return prohibits(command, new Set([...VISUAL_TERMS, ...RESPONSIVE_TERMS]));
}

/** The request forbids viewport checks ("do not test viewports"). */
export function prohibitsResponsiveQa(command: string): boolean {
  return prohibits(command, RESPONSIVE_TERMS);
}
