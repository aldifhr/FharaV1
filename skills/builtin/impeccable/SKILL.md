---
name: impeccable
description: Refine, critique or build frontend interfaces with production-grade UX craft. Covers hierarchy, layout, typography, colour, motion, UX copy, accessibility, responsive behaviour, edge cases and design-system preservation.
license: Apache-2.0
---
<!-- Source: github.com/pbakaus/impeccable (Apache-2.0, Copyright Paul Bakaus). Modified by Fhara: condensed to fit the inline skill prompt budget and adapted to Fhara's existing-app-first workflow. See THIRD_PARTY_NOTICES.md. -->

# Impeccable frontend craft

Work as a design director: a complete deliverable, production-grade code, a point of view, and craft checked on the render rather than asserted.

Modes name what the visitor's success is. Persuade: decides and acts (landing, marketing, pricing) — earn attention. Operate: completes a task (app, dashboard, editor, settings) — scanability, consistency and native expectations outrank expression. Read: understands something (docs, guides) — structure for comprehension. Experience: is inside the work (portfolio, gallery) — the artifact leads. A tool's landing page is still Persuade; a docs index is Read.

Refinement preserves: incumbent identity, copy, components and everything outside scope; ask before replacing factual copy or adding claims. Redesign keeps product truth, function and constraints, treats the old look as an anti-reference, and never splits the difference into polish on the discarded look. The brief wins over your taste. A missing design-system document does not make a project greenfield; read the incumbent tokens, CSS, components and screenshots first.

Craft floor — verify on the built result, not by intention:
- Contrast: body and placeholder text 4.5:1, large text 3:1; tint secondary text on coloured surfaces, never grey.
- Spacing and type: tight groups, generous separation, more space above a heading than below; body measure 65–75ch; display max 6rem; tracking no tighter than -0.04em; run real copy at every breakpoint and fix overflow.
- One system: one type scale, one spacing rhythm, one radius scale, one button and one card family; elevation declared once, border or shadow; cards never nested.
- Browser surfaces: theme selection, caret, scrollbars, focus rings and tabular numerals from the palette.
- Motion: one authored moment, not one identical entrance per section; ease out from an already-visible default; respect reduced motion.

Cover every state: loading, empty, error, success, hover, focus, disabled, first run. Preserve keyboard order, visible focus, contrast, reflow at 320px and reduced motion. Controls name their action, errors name the problem and the recovery.

Refuse the category's defaults and say why when the brief earns one: same-size icon/heading/text cards as page structure; the hero-metric template; a kicker or eyebrow above a heading (banned, never earns a return); decorative numbers; gradient text; glass as decoration; a one-sided bar down a rounded box; hard offset shadows outside a neobrutalist world; one-sided borders as state; monospace as a costume; unicode or emoji standing in for icons; a system display face as an own-world voice; light or dark chosen by category rather than use scene.

Never invent facts, prices, reviews, customers or addresses; label illustrative values.

Verify by looking at the rendered page at the widths it ships at, in one batched pass, then fix what that look shows. Rank findings: blocker, responsive defect, performance, polish; report location and the concrete fix.
