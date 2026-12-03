---
name: motion-design
description: Build motion that feels right, in the order the decision matters — whether it should animate, its purpose, the cheapest tool, GPU-only properties, curve and duration or spring, interruption, and exit. Use when adding an animation, transition or gesture to a component.
license: MIT
---
<!-- Source: github.com/emilkowalski/skills skills/animate/SKILL.md (MIT, Copyright (c) Emil Kowalski). Modified by Fhara: condensed to fit the inline skill prompt budget; recipes and reference tables left upstream. See THIRD_PARTY_NOTICES.md. -->

# Motion design

Two failures, the first worse: animating something that should not animate, and animating the right thing with the wrong ingredients. Never offer motion options; decide, state the reason in one line, write the code.

**Gate on frequency.** Keyboard-initiated or 100+/day (command palette, shortcuts): no animation, ever. Tens/day (hover, list navigation): imperceptible only. Occasional (modal, drawer, toast): standard. Rare or first-time (onboarding, success): delight lives here. Then name the purpose — feedback, spatial consistency, state indication, bridging a jarring change, explanation, or delight at the rare tier only. No name, no animation. Data the person reads or acts on does not move for style.

**Cheapest tool that works.** Class or attribute change: CSS transition. Mount entry without JS: `@starting-style`. Predetermined motion that must stay smooth while the page is busy: CSS animation. Programmatic with CSS performance: `element.animate()`. Springs, layout, exit, gesture values: Motion. CSS wins under load because `transform` and `opacity` run on the compositor.

**Properties.** `transform` and `opacity` only; `clip-path`, and measured `height` for accordions, are the exceptions. Never `scale(0)`: enter from `scale(0.95)` with `opacity: 0`. Anchor `transform-origin` at the trigger for popovers, dropdowns, menus and tooltips; modals stay centered. Percentages in `translate()` follow the element's own size. Set `transform` on the element, never a parent CSS variable.

**Curve and time.** Entering or exiting: `ease-out`. Moving on screen: `ease-in-out`. Hover and colour: `ease`. Constant motion: `linear`. Never `ease-in` on UI — it delays the moment the user watches. Built-in easings are too weak: `cubic-bezier(0.23, 1, 0.32, 1)` out, `cubic-bezier(0.77, 0, 0.175, 1)` in-out, `cubic-bezier(0.32, 0.72, 0, 1)` for sheets. Durations: press 100–160ms, tooltip 125–200ms, dropdown 150–250ms, modal or drawer 200–500ms; UI stays under 300ms, those last two exempt. Use the codebase's tokens and extend them rather than forking a second scale.

**Springs** for drag with momentum, anything that should feel alive, and gestures the user can interrupt: `{ type: "spring", duration: 0.5, bounce: 0.2 }`, bounce at 0.1–0.3 and out of most UI.

**Interrupt and exit.** Transitions, not keyframes, for anything fired twice in a second: transitions retarget, keyframes restart. Springs for gestures because they carry velocity. Exit the way it entered. Be asymmetric when the user decides: slow on the deliberate phase, snappy on the system's answer.

**Ship the guards with it.** `prefers-reduced-motion` keeps same timing with opacity only, fewer and gentler rather than zero. Movement on hover sits behind `@media (hover: hover) and (pointer: fine)`. A component-shaped need (toast, drawer, command menu) means picking a library first, not hand-rolling focus management.

Never ship `transition: all`, `scale(0)` or a pure fade as an entrance, `ease-in` on UI, animation on a keyboard shortcut, a UI duration over 300ms with no stated reason, center origin on a trigger-anchored popover, keyframes on a toast or toggle, animated layout properties, ungated hover motion, or a group entering at once where 30–80ms of stagger belongs.

Report the gate result, the ingredients in one line each, and what needs a feel check the code cannot settle.
