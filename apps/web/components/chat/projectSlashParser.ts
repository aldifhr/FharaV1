export interface ProjectSlashCommand {
  command: string;
  rest: string;
}

export function parseProjectSlash(text: string): ProjectSlashCommand | null {
  const input = text.trimStart();
  if (!input.startsWith("/")) return null;

  let boundary = 1;
  while (boundary < input.length && input[boundary].trim().length > 0) boundary += 1;
  const command = input.slice(1, boundary).toLowerCase();
  if (!command) return null;

  return { command, rest: input.slice(boundary).trim() };
}

export function collapseWhitespace(value: string): string {
  let result = "";
  let addSpace = false;
  for (const character of value.trim()) {
    if (character.trim().length === 0) {
      addSpace = result.length > 0;
      continue;
    }
    if (addSpace) result += " ";
    result += character;
    addSpace = false;
  }
  return result;
}
