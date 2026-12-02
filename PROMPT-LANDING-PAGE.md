# Test prompts: the landing page and its cards

Two prompts written to be pasted into a chat, unedited. The first tests the Leka
landing page (a separate checkout, `/Users/aldi.fhr/Documents/Projects/landing-page`:
React 19 + Vite + Tailwind 4, one page in `src/App.jsx`) and its card blocks. The
second tests the chat cards of this repository in a thread.

## A. Landing page, and every card on it

For a chat whose project folder is the landing page checkout.

```
Test this landing page (Leka, a single-page React 19 + Vite + Tailwind 4 site: index.html,
src/App.jsx, src/main.jsx) and prove every card block on it holds up. Report only; do not
redesign anything.

Run it
- `npm install` if node_modules is missing, then `npm run dev` in the background (Vite on
  http://localhost:5173). Do not start another browser; look at the page with the web
  inspector.
- Look at it at phone (375) and desktop (1440) viewports, and at 768 too.

The page, top to bottom
- Skip link "Skip to main content" appears on the first Tab and jumps to #isi.
- Header: brand link to #atas, desktop nav (Benefits / How it works / Order) scrolls to
  #keunggulan / #cara-kerja / #pesan; the mobile menu (#menu-ponsel) opens, closes on
  Escape, returns focus to its toggle, and every link in it scrolls somewhere real.
- Hero (#atas): heading, body, primary CTA; the Purifier illustration is an svg with
  role="img" and an aria-label, and its strokes use the CSS colour tokens
  (--color-air, --color-moss, --color-line), not raw hex.
- #pesan: the email CTA uses the RESERVE_MAIL address and is a mailto: link, not a dead
  #anchor.
- Footer: the Produk and Dukungan nav columns, every href resolving (#keunggulan,
  #cara-kerja, #pesan, mailto), and the copyright year being the current one.
- Console: no errors and no React warnings on load or while scrolling.

The cards (the part that matters here)
Four card blocks exist. Check each one, and check them against each other:
1. Benefit cards in #keunggulan — the `benefits` array, three `border-t border-line pt-5`
   items inside a `sm:grid-cols-3` <dl>.
2. Step cards in #cara-kerja — the `stages` array, three `border-t-2 border-moss/40` items
   with the numbered <span>, inside a `sm:grid-cols-3` <ol>.
3. The maintenance panel at the end of #cara-kerja — `rounded-3xl border bg-surface`, its
   text plus the "Lihat paket saringan" button.
4. The price panel in #pesan — `rounded-3xl border bg-paper`, the "Harga" label, the
   headline and the "Pesan lewat email" button.

For every card, answer:
- Do all cards of one group look like the same component (border colour and weight, top
  padding, title and body type scale, spacing)? Name any card that drifts.
- Are the three grid cards aligned (equal top edge, titles on one baseline, bodies starting
  at the same y) at 375, 768 and 1440? Screenshot each width.
- Does any title, body or button label wrap badly, clip, overflow or get cut at 375?
- Are the in-card buttons and links at least 44 px tall, keyboard reachable, with a visible
  focus ring?
- Is the body text readable against its panel: text-ink-soft on bg-surface, text-air and
  text-surface on bg-moss-deep? Give the contrast ratio if you measure it.
- The cards animate in with framer-motion `whileInView`, once, at 25% visibility. Scroll
  fast past them, then reload and scroll from the bottom up: does any card stay invisible
  (opacity 0) or animate twice? Repeat with prefers-reduced-motion: reduce — every card
  must be visible with no motion.
- Is the copy real and consistent (no lorem ipsum, no placeholder price)? List every place
  where an English heading sits next to Indonesian body or UI copy — do not rewrite them.

Deliver
- Findings ordered by severity (broken, then visual, then polish), each with the section id,
  the class or line in src/App.jsx, and a screenshot.
- Fix only what is clearly broken and small (a clipped card, a dead anchor, a missing focus
  ring, a card that never appears), then re-check the same widths and say what changed.
- Say what you did not check. Do not touch copy, layout direction or the design tokens
  without asking.
```

## B. Chat cards in a thread (this repository)

```
Verify that every chat card kind shows up in a thread, before and after a real run.

1. Run the guard: `node --import tsx --test tests/unit/threadCards.test.mjs` in apps/web.
   It walks CARD_PLACEMENT in apps/web/lib/threadCards.ts: assignment, push, changes, plan,
   side_effect and options must draw in the thread, qa and verification only in the task
   thread, and a kind from a newer backend must draw nothing without hiding its row.
2. Read apps/web/lib/threadCards.ts and confirm it agrees with
   apps/web/components/chat/cards/ChatCard.tsx and
   apps/web/components/chat/MessageList.tsx: no card kind the backend stores
   (apps/api/functions/schema.ts, messages.card.kind) may be without a renderer.
3. Typecheck: `node node_modules/typescript/bin/tsc --noEmit -p apps/web/tsconfig.json`.
4. Then prove it in the running app: start the stack, open a thread, and get one message of
   each kind into it (a task that assigns work, a code change, a plan review, a push, plus a
   QA and a verification card in the task thread, and a show_options review). Look at both
   the thread and the task thread: every card renders, none leaves an empty agent row, and
   the options card lets you pick and send.
5. Report what you checked, what you ran, and what you could not check (a live agent run
   costs quota; say so instead of claiming it).
```
