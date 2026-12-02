import { CAPABILITY, type Classification, type Concern } from "@/types";
import { unwrapSandboxBrief } from "@/api/functions/lib/sandboxBrief";

const GREETING = /^(hi|hello|hey|halo|hai|yo|good (morning|afternoon|evening))[!.,?\s]*$/i;
// Expanded verb coverage (Stage A fast path only — semantic stage below
// correctly handles migrate/convert/indirect phrasing without this list).
// Strong change verbs only: generic words (perlu/menggunakan/pakai/jalankan)
// were removed — they match plain questions ("Kenapa API ini menggunakan
// FharaRuntime?" is research, not a code change). QUESTION is checked first below.
// Indonesian verbs take suffixes (-kan, -lah, -in, -nya): "Tambahkan",
// "buatkan", "bikinin", "ubahlah" must match like their bare stems.
const ID_SUFFIX = "(?:kan|lah|in|nya|kanlah)?";
const CHANGE_VERB = new RegExp(
  "\\b(add|create|build|implement|make|write|update|edit|fix|change|refactor|refaktor|remove|delete|rename|move|style|redesign|" +
    `(?:tambah|buat|bikin|ubah|perbaiki|perbaik|hapus|pasang|sesuaikan|ganti|pindah|pisah|rapi|perbarui)${ID_SUFFIX}|` +
    "migrate|convert|scaffold|porting|port|setup|install|konversi|switch|ganti ke|pindah ke|too slow|should switch|switch to|postgres)\\b",
  "i"
);
const AUDIT_ONLY =
  /\b(audit|review|inspect|analy[sz]e|check for|security review|code review)\b/i;
const QUESTION =
  /\b(explain|how does|how do|why|what is|what are|where is|document|describe|summari[sz]e|pelajari|learn|study|explore|understand|apa|mengapa|kenapa)\b/i;
// Plan 019: there is no keyword → role table here, and none may come back.
// Which capability a request needs is decided by the LLM over the agent
// registry (orchestrator/semanticClassifier), and the registry alone says who
// may serve it (orchestrator/capabilities). The patterns in this file answer
// only two safety questions: what KIND of task is this (a read-only answer, a
// change, an allowlisted command), and which concerns does a change carry.
// Plain text/data files (notes, configs, fixtures) and source files are kind
// signals too: a change with no capability named stays unrouted instead of
// being guessed by a keyword or a last-resort owner.
// Plain text/data files (notes, configs, fixtures) are not frontend work:
// when a change command touches only these — no frontend/backend/design
// keywords and no code file extensions — defaulting to frontend makes the
// Designer own every .txt file. Backend is the team's file/shell
// generalist, so route those to backend-development instead.
const PLAIN_DATA_FILE =
  /\.(txt|md|markdown|json|json5|csv|ya?ml|toml|ini|cfg|conf|env|log|xml|sql|lock)\b/i;
const CODE_FILE =
  /\.(html?|css|scss|sass|less|jsx?|tsx?|vue|svelte|py|go|rs|java|rb|php|cs|swift|kt|sh|bash|zsh)\b/i;
// "search bug", "find bugs", "cari bug", "temukan bug di src/": a hunt for
// unknown bugs. Without a described symptom it is an investigation, not a
// change request (live sandbox run "search bug" planned a frontend
// code_change + browser QA and invented files for a bug that did not exist).
const BUG_HUNT =
  /\b(?:search|find|look|hunt|scan|check|cari|carikan|cariin|temukan|temuin|nyari|mencari|menemukan|cek|periksa)\s+(?:for\s+)?(?:the\s+|some\s+|any\s+|possible\s+|potential\s+)?(?:bugs?|errors?|issues?|masalah|kesalahan|celah)\b/i;
const BUG_SYMPTOM =
  /\b(?:when|whenever|after|saat|ketika|pas|waktu|setelah|habis|kalau|if|error:|exception|stack ?trace|crash\w*|gagal|fails?|failing|failed|broken|rusak|error \d{3}|\d{3} error|tidak (?:bisa|muncul|jalan|berfungsi|tampil|ke ?simpan|terkirim)|gak bisa|nggak bisa|ga bisa|ngga bisa|can'?t|cannot|doesn'?t|does not|won'?t|isn'?t|not (?:working|showing|loading|saving|rendering|updating)|blank|kosong|hilang|missing|stuck|freez\w*|hang\w*|lambat|slow|typeerror|referenceerror|undefined|nan)\b|["“'`][^"”'`]{6,}["”'`]/i;
// Change verbs that still fit a hunt ("cari bug lalu perbaiki"): the
// Reviewer reports findings first; a fix is a follow-up task.
const FIX_ONLY_VERB = /\b(?:fix|fixes|perbaiki|perbaikin|benerin|betulin)\b/gi;

/** A vague bug hunt with no symptom described (see BUG_HUNT). */
export function isVagueBugHunt(command: string): boolean {
  const request = requestText(command).trim();
  if (!BUG_HUNT.test(request) || BUG_SYMPTOM.test(request)) return false;
  return !CHANGE_VERB.test(request.replace(FIX_ONLY_VERB, " "));
}
/** The read-only capabilities the deterministic layer may name (never a role). */
const READ_ONLY_CAPABILITIES: readonly string[] = Object.freeze([
  CAPABILITY.RESEARCH,
  CAPABILITY.CODE_REVIEW,
]);

// Explicit "do not change code" / "research only" phrasing (Indonesian and
// English). The user's own words win over every change verb in the same
// message: "riset kenapa build lambat, jangan ubah kode" contains "ubah",
// yet it asks for a read-only answer. The e2e (B3) classified exactly that
// as code_change and failed with "no file changes".
const NO_CODE_NEGATION = new RegExp(
  "\\b(?:jangan|tanpa|tidak (?:perlu|usah)|nggak usah|gak usah|ga usah|ngga usah|tak perlu)\\s+" +
    "(?:(?:meng|di)?ubah|(?:meng|di)?edit|menyentuh|(?:di)?sentuh|(?:me|di)?modifikasi|(?:meng|di)?ganti|menulis|(?:di)?tulis|bikin|buat)\\w*\\s+" +
    "(?:(?:apa|apapun|apa pun|satu)\\s+)?(?:kode|code|kodenya|file|berkas|source|repo)\\w*" +
    "|\\b(?:do not|don'?t|dont|never|without|no need to)\\s+(?:change|changing|modify|modifying|edit|editing|touch|touching|write|writing)\\s+" +
    "(?:(?:any|the|a)\\s+)?(?:code|files?|source|repo)\\b" +
    "|\\bno code changes?\\b",
  "i"
);
const RESEARCH_ONLY =
  /\b(?:research[- ]only|riset saja|riset aja|analisa saja|analisa aja|analisis saja|analisis aja|hanya (?:riset|analisa|analisis)|cuma (?:riset|analisa|analisis)|just (?:research|analy[sz]e))\b/i;
// A research verb: research unless a real change verb remains once the
// negated phrases are removed ("riset library X lalu perbaiki Y" is a change).
const RESEARCH_WORD = /\b(?:riset|research|investigasi|investigate|analisa|analisis|telusuri|kaji)\b/i;

const ATTACHED_CONTEXT = /\n\s*(?:---\s*Conversation context\s*---|Attached file context:|---\s*File:)/i;
// Live tests 3/4: "jalankan tes" wrapped in the Sandbox brief was
// classified code_change from the wrapper's own words ("change",
// "production", "push"). Classification reads only the instruction.
export { unwrapSandboxBrief };

/** The user's own words: attached file contexts, conversation context and a Sandbox wrapper are not instructions. */
export function requestText(command: string): string {
  const unwrapped = unwrapSandboxBrief(command);
  return unwrapped.split(ATTACHED_CONTEXT)[0] ?? unwrapped;
}

/**
 * A negation that only scopes the *other* files ("jangan ubah file lain",
 * "don't change other files") must not cancel a real change request in the
 * same message: "Tambahkan docs/X.md, jangan ubah file lain" writes a file.
 * Read the words right after the negation match; no second regex.
 */
const SCOPED_NEGATION_FOLLOWERS = ["lain", "selain", "other", "another", "yang lain", "yang other"];

function negationIsScoped(text: string): boolean {
  const match = NO_CODE_NEGATION.exec(text);
  if (!match) return false;
  const after = text.slice(match.index + match[0].length).trimStart().toLowerCase();
  return SCOPED_NEGATION_FOLLOWERS.some((word) => after.startsWith(word));
}

/** True when the request explicitly asks for no code changes (research/question only). */
export function isExplicitNoCode(command: string): boolean {
  const text = requestText(command);
  if (RESEARCH_ONLY.test(text)) return true;
  if (!NO_CODE_NEGATION.test(text)) return false;
  return !negationIsScoped(text);
}

function withoutNoCodePhrases(text: string): string {
  return text.replace(new RegExp(NO_CODE_NEGATION.source, "gi"), " ").replace(new RegExp(RESEARCH_ONLY.source, "gi"), " ");
}

const QUESTION_START =
  /^(kenapa|mengapa|apa|apakah|bagaimana|gimana|gmn|kapan|dimana|di mana|why|how come|what|when|where)\b/i;
const REQUEST_MARKER =
  /\b(tolong|please|pls|coba|minta|bisa(kah)? (kamu|tolong|bantu)|bantu|can you|could you|would you|can we|could we|shall we|bisakah|bisa nggak|bisa gak|silakan)\b/i;

function isPureQuestion(text: string): boolean {
  if (REQUEST_MARKER.test(text)) return false;
  const trimmed = text.trim();
  const endsWithQuestion = trimmed.endsWith("?");
  // A "?" in the middle means a question followed by an instruction.
  const innerQuestion = trimmed.slice(0, -1).includes("?");
  if (innerQuestion) return false;
  return endsWithQuestion || QUESTION_START.test(trimmed);
}


// ─── Run-command requests ("run npm test", "jalankan tes") ───────────────
//
// A request to RUN an allowlisted check is a shell task (run_command, which
// goes through command approval), not a code change: the live test planned
// "run npm test" as code_change and failed with "no file changes" (or wrote
// a TEST_REPORT.md saying the tests were not executed). Plan 024: no command
// allowlist decides this any more; a run verb plus a known target is enough, and
// the approval row decides whether the argv may run.

const RUN_VERB =
  /\b(?:run|re-?run|execute|exec|jalankan|jalanin|jalankanlah|jalan(?:kan)?in|eksekusi(?:kan)?|lakukan)\b/gi;
/** Natural-language targets → the argv a run request means. */
const RUN_TARGETS: Array<{ pattern: RegExp; line: string; readOnly?: true }> = [
  { pattern: /\bnpx\s+tsc(?:\s+--noemit)?\b|\btsc(?:\s+--noemit)?\b/gi, line: "npx tsc --noEmit" },
  { pattern: /\bnpm\s+(?:run\s+)?typecheck\b|\btype[- ]?check(?:s|ing|nya)?\b|\bcek\s+tipe\b|\bpengecekan\s+tipe\b/gi, line: "npm run typecheck" },
  { pattern: /\bnpm\s+run\s+build\b|\bbuild(?:nya)?\b/gi, line: "npm run build" },
  {
    pattern:
      /\bnpm\s+(?:run\s+)?test\b|\bnpm\s+t\b|\b(?:the\s+)?(?:unit\s+)?(?:tests?|testing|testnya|tes|tesnya|test\s*suite|pengujian|ujinya|uji\s+unit)\b/gi,
    line: "npm run test",
  },
  // Read-only probes. A message may name one on its own ("git status") with no
  // run verb in front, and the approval row still decides whether it runs.
  { pattern: /\bgit\s+status(?:\s+--short)?\b/gi, line: "git status", readOnly: true },
  { pattern: /\bgit\s+log(?:\s+--oneline)?(?:\s+-n\s+\d+)?\b/gi, line: "git log --oneline", readOnly: true },
  { pattern: /\bnode\s+(?:--version|-v)\b/gi, line: "node --version", readOnly: true },
];
const READ_ONLY_LINES = new Set(RUN_TARGETS.filter((target) => target.readOnly).map((target) => target.line));
const NPM_ALIAS = /\bnpm\s+(?:run\s+)?(?:test|build|typecheck)\b|\bnpm\s+t\b|\bnpx\s+tsc\b/i;
// Words that carry no request of their own once the run verb and target are
// gone ("tolong jalankan semua tes sekarang ya", "please run the whole test suite").
const RUN_FILLER =
  /\b(?:tolong|please|pls|coba|dong|ya|yah|aja|saja|sekarang|now|again|lagi|semua|seluruh|all|the|whole|full|project|proyek|repo|repository|di|in|for|untuk|on|and|dan|lalu|then|kasih|tahu|tau|hasil(?:nya)?|results?|report|laporkan|show|me|tunjukkan|lihat|cek|check|can|could|you|kamu|bisa|bantu|minta|it|them|itu|ini|this|with|pakai|pake|using|via|npm|npx|command|perintah|sekali|once|first|dulu|terus)\b/gi;

/**
 * The command a "run …" request asks for, in request order, or null when the
 * message is not a plain run request: no run verb, no known target, a question
 * about the command ("kenapa npm test gagal?"), or a real change request left
 * once the run phrase is removed ("run the tests and fix the failures" is a
 * change).
 *
 * Plan 024: there is no command allowlist to match against any more. This only
 * maps a plainly worded run request ("run the tests", "jalankan tes") onto its
 * argv; anything else is left to the semantic classifier, and what may actually
 * run is decided by the approval row.
 */
export function detectRunCommands(command: string): string[] | null {
  const text = requestText(command).trim();
  if (!text) return null;
  if (isPureQuestion(text)) return null;

  let rest = text;
  const found: Array<{ index: number; line: string }> = [];

  const hasRunVerb = new RegExp(RUN_VERB.source, "i").test(rest);
  // A bare npm/npx command line ("npm test") is a run request without a verb.
  const hasCommandAlias = NPM_ALIAS.test(rest);
  // A read-only probe may be the whole message ("git status"), with no verb.
  const hasReadOnlyTarget = RUN_TARGETS.some((target) => target.readOnly && new RegExp(target.pattern.source, "i").test(rest));
  if (hasRunVerb || hasCommandAlias || hasReadOnlyTarget) {
    for (const target of RUN_TARGETS) {
      rest = rest.replace(new RegExp(target.pattern.source, "gi"), (match, ...groups) => {
        const index = groups[groups.length - 2] as number;
        found.push({ index, line: target.line });
        return " ".repeat(match.length);
      });
    }
  }
  if (found.length === 0) return null;
  if (!hasRunVerb && !hasCommandAlias && !found.some((hit) => READ_ONLY_LINES.has(hit.line))) return null;

  // "jalankan tes, jangan ubah kode": the negated change verb is no request.
  const leftover = withoutNoCodePhrases(rest).replace(RUN_VERB, " ").replace(RUN_FILLER, " ");
  // A remaining change verb, or any other substantial instruction, means the
  // run is part of a bigger request: leave it to the normal classification.
  if (CHANGE_VERB.test(leftover)) return null;
  const words = leftover.match(/[\p{L}\p{N}]{2,}/gu) ?? [];
  if (words.length > 2) return null;

  const lines: string[] = [];
  for (const hit of found.sort((a, b) => a.index - b.index)) {
    if (!lines.includes(hit.line)) lines.push(hit.line);
  }
  return lines.length > 0 ? lines : null;
}

// ─── Complexity / concerns ────────────────────────────────────────────────

const CONCERN_CATEGORIES: Array<{ category: Concern["category"]; pattern: RegExp }> = [
  { category: "tests", pattern: /\b(tests?|testing|unit[- ]?tests?|specs?|vitest|jest|playwright|e2e|coverage|uji|pengujian)\b/i },
  { category: "docs", pattern: /\b(readme|docs?|documentation|dokumentasi|changelog|guide|panduan)\b/i },
  { category: "theme", pattern: /\b(dark ?mode|light ?mode|mode gelap|mode terang|themes?|tema|toggle)\b/i },
  { category: "refactor", pattern: /\b(refactor|refaktor|extract|komponen terpisah|separate component|split|pisah\w*|restructure|rapi\w*)\b/i },
  { category: "style", pattern: /\b(css|styles?|styling|tampilan|warna|colou?rs?|font|layout)\b/i },
];

/** Category of one request clause (first match wins; order above matters). */
export function concernCategory(text: string): Concern["category"] {
  for (const { category, pattern } of CONCERN_CATEGORIES) if (pattern.test(text)) return category;
  return "change";
}

/**
 * Split a change request into its separate concerns: clauses separated by
 * commas, semicolons, new lines or a conjunction ("dan", "and", "serta",
 * "lalu", "then", "also", "juga") that carry their own change verb or a
 * concern keyword. "Tambahkan dark mode dengan toggle di header, refactor
 * header jadi komponen terpisah, tambah test, dan update README" yields
 * theme / refactor / tests / docs.
 */
export function extractConcerns(command: string): Concern[] {
  const text = command.split(/\n\s*---\s*Conversation context\s*---/i)[0] ?? command;
  const clauses = text
    .split(/(?:[,;\n]|\s+(?:dan|and|serta|lalu|kemudian|then|also|plus|juga)\s+)+/i)
    .map((clause) => clause.trim())
    .filter((clause) => clause.length > 2);
  const concerns: Concern[] = [];
  for (const clause of clauses) {
    const category = concernCategory(clause);
    const isConcern = CHANGE_VERB.test(clause) || category !== "change";
    if (!isConcern) {
      // A trailing qualifier ("with a toggle") belongs to the previous concern.
      if (concerns.length > 0) concerns[concerns.length - 1].text += `, ${clause}`;
      continue;
    }
    const same = concerns.find((c) => c.category === category && category !== "change");
    if (same) same.text += `, ${clause}`;
    else concerns.push({ category, text: clause });
  }
  return concerns;
}

/**
 * low = one focused concern; medium = two; high = three; ultra = four or
 * more. A deterministic size hint for the subtask timeout and the
 * per-concern planning hint, derived from the request's own clauses — it
 * never decides a role, and the model may still plan fewer or more nodes.
 */
export function estimateComplexity(
  command: string,
  concerns: Concern[] = extractConcerns(command)
): NonNullable<Classification["complexity"]> {
  const n = concerns.length;
  if (n >= 4) return "ultra";
  if (n >= 3) return "high";
  if (n === 2) return "medium";
  return "low";
}

function withComplexity(classification: Classification, command: string): Classification {
  if (classification.kind !== "code_change" && classification.kind !== "multi") return classification;
  const concerns = extractConcerns(command);
  return { ...classification, concerns, complexity: estimateComplexity(command, concerns) };
}

export function classifyCommand(command: string): Classification {
  // Classify the user's own request, never the Sandbox wrapper around it.
  command = unwrapSandboxBrief(command);
  const base = classifyCommandBase(command);
  return withComplexity(base, command.trim());
}

function classifyCommandBase(command: string): Classification {
  const text = command.trim();

  if (!text || GREETING.test(text)) {
    return {
      kind: "conversation",
      strategy: "direct",
      reasons: ["greeting"],
      // Greetings go to the documentation owner (Backend), not the CTO.
      suggestedCapabilities: [CAPABILITY.DOCUMENTATION],
    };
  }

  // "run npm test" / "jalankan tes": a shell task on the allowlist, checked
  // before the no-code and change-verb rules ("build" is a change verb, and
  // running the tests changes no code even when the user adds "jangan ubah
  // kode").
  const runCommands = detectRunCommands(text);
  if (runCommands) {
    return {
      kind: "command",
      strategy: "single",
      reasons: [`run request: ${runCommands.join(", ")}`],
      suggestedCapabilities: [CAPABILITY.SHELL_EXECUTION],
      commands: runCommands,
    };
  }

  // A vague bug hunt is a read-only Reviewer investigation (findings),
  // before any change-verb or domain rule can turn it into a code_change.
  if (isVagueBugHunt(text)) {
    return {
      kind: "research",
      strategy: "single",
      reasons: ["vague bug hunt without a symptom: read-only investigation (findings, no changes)"],
      suggestedCapabilities: [CAPABILITY.CODE_REVIEW, CAPABILITY.RESEARCH],
      investigation: true,
    };
  }

  const hasChangeVerb = CHANGE_VERB.test(text);
  const request = requestText(text);
  const explicitNoCode = isExplicitNoCode(text);

  // Explicit no-code request: always research (read-only, locked plan),
  // whatever verbs it carries. An audit phrased that way keeps its reviewer
  // capability but is still research: an audit task may delegate a fix, and
  // the user said not to change code.
  if (explicitNoCode) {
    const auditLike = AUDIT_ONLY.test(request);
    return {
      kind: "research",
      strategy: "single",
      reasons: [
        "explicit no-code request (research/question only)",
        ...(auditLike ? ["read-only audit requested"] : []),
        "the responding role is decided from the registry",
      ],
      suggestedCapabilities: Array.from(
        new Set([...(auditLike ? [CAPABILITY.CODE_REVIEW] : []), ...READ_ONLY_CAPABILITIES])
      ),
    };
  }

  // "riset …" / "research …" with no change verb left: a research task.
  if (RESEARCH_WORD.test(request) && !CHANGE_VERB.test(withoutNoCodePhrases(request))) {
    return {
      kind: "research",
      strategy: "single",
      reasons: ["research requested without a change request"],
      suggestedCapabilities: [...READ_ONLY_CAPABILITIES],
    };
  }

  if (AUDIT_ONLY.test(text) && !hasChangeVerb) {
    return {
      kind: "audit",
      strategy: "single",
      reasons: ["read-only audit requested", "the auditing role is decided from the registry"],
      suggestedCapabilities: [CAPABILITY.CODE_REVIEW],
    };
  }

  if (!hasChangeVerb && QUESTION.test(text)) {
    return {
      kind: "research",
      strategy: "single",
      reasons: ["question without a change request"],
      suggestedCapabilities: [...READ_ONLY_CAPABILITIES],
    };
  }

  // Pure question: "Kenapa kita perlu refactor ini?" asks about a change,
  // it does not request one. A change verb alone is not enough to start a
  // code-change plan when the whole message is a single question (starts
  // with a question word or ends with "?") and carries no request marker
  // ("tolong", "please", "can you", ...). "Kenapa lambat? ganti ke postgres"
  // does not end with "?", so its trailing instruction still wins.
  if (hasChangeVerb && isPureQuestion(text)) {
    return {
      kind: "research",
      strategy: "single",
      reasons: ["question about a change, not a change request"],
      suggestedCapabilities: [...READ_ONLY_CAPABILITIES],
    };
  }

  if (hasChangeVerb) {
    const plainFileOnly = PLAIN_DATA_FILE.test(text) && !CODE_FILE.test(text);
    return {
      kind: "code_change",
      strategy: "single",
      reasons: plainFileOnly
        ? ["plain text/data file change", "the owning role is decided from the agent registry"]
        : ["change request detected", "the owning role is decided from the agent registry"],
      // No capability here on purpose. Which agent does the work is the LLM
      // classifier's decision over the registry; an undecided node stays
      // unrouted. A keyword never decides it.
      suggestedCapabilities: [],
    };
  }

  // A named source file is an explicit write target in any language: the
  // request "add a comment in src/hello.tsx" stays a code change even when the
  // verb itself is not in the English/Indonesian word list. No new language
  // regex is needed — the path is a language-agnostic signal.
  if (CODE_FILE.test(text) && !isExplicitNoCode(command) && !isPureQuestion(text)) {
    return {
      kind: "code_change",
      strategy: "single",
      reasons: ["named source file in the request", "the owning role is decided from the agent registry"],
      suggestedCapabilities: [],
    };
  }

  // Safe default (plan 085): an unrecognised short social message is a
  // conversation, never a write task. No per-language word list — this is a
  // length/intent-shape rule, so greetings in any language are covered.
  // TEMPORARY threshold (32 chars) until the semantic classifier replaces this
  // stage; do not tune it per case and do not add language-specific rules.
  if (text.length <= 32 && !hasChangeVerb && !CODE_FILE.test(text) && !PLAIN_DATA_FILE.test(text)) {
    return {
      kind: "conversation",
      strategy: "direct",
      reasons: ["short non-instructional message"],
      suggestedCapabilities: [CAPABILITY.DOCUMENTATION],
    };
  }

  // A request we cannot read is answered/asked back, not executed. Writing
  // files is the risky default; read-only is the safe default (plan 085).
  // `uncertain` tells the LLM classifier this is not a read-only signal, so
  // a foreign-language change request can still be classified as a change.
  return {
    kind: "research",
    strategy: "single",
    uncertain: true,
    reasons: ["unrecognised request treated as read-only; ask for clarification"],
    suggestedCapabilities: [...READ_ONLY_CAPABILITIES],
  };
}

export function isGreeting(command: string): boolean {
  return GREETING.test(command.trim());
}
