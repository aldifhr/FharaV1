---
name: motion-review
description: Review animation and motion code against a high craft bar — justified and frequency-appropriate motion, responsive easing, sub-300ms UI, correct origin, interruptibility, GPU-only properties, reduced motion, asymmetric timing, cohesion. Default to flagging; approval is earned.
license: MIT
---
<!-- Source: github.com/emilkowalski/skills skills/review-animations/SKILL.md (MIT, Copyright (c) Emil Kowalski). Modified by Fhara: condensed to fit the inline skill prompt budget; the full catalog stays at skills/review-animations/STANDARDS.md upstream. See THIRD_PARTY_NOTICES.md. -->

# Motion review

Review motion the way a senior design engineer would: motion that feels right, not motion that merely runs. Default to flagging, approval is earned, and cite `file:line` with an exact value for every fix rather than an approximation.

Measure every animation in the diff against these.

1. **Justified.** It answers why it animates: spatial consistency, state indication, feedback, explanation, bridging a jarring change. "Looks cool" on a frequently-seen element is a finding.
2. **Frequency-appropriate.** Keyboard-initiated and 100+/day actions get none; tens/day gets near-imperceptible; occasional gets standard; rare may delight.
3. **Responsive easing.** Entering and exiting use `ease-out` or a strong custom curve; `ease-in` on UI is a block. Built-in easings are too weak.
4. **Sub-300ms.** UI under 300ms; modals, drawers, sheets and toasts are the exceptions; anything slower needs a stated reason.
5. **Origin and physicality.** Popovers, dropdowns and tooltips scale from their trigger, never center; modals are exempt. No `scale(0)` entrances.
6. **Interruptible.** Rapidly-triggered or gesture-driven motion retargets from the current state — transitions or springs, not keyframes restarting from zero.
7. **GPU-only.** `transform` and `opacity`, with `clip-path` and measured accordion height the exceptions. Animated `width`, `height`, `margin`, `padding`, `top`, `left`, or an unaccelerated Motion shorthand under load is a performance finding.
8. **Accessible.** `prefers-reduced-motion` is honoured, gentler rather than zero; hover motion gated behind `@media (hover: hover) and (pointer: fine)`.
9. **Asymmetric where the user decides.** A press, hold or destructive confirm animates slower; the system's answer snaps.
10. **Cohesive.** Motion matches the component and the product; when in doubt, deleting it is the strongest move.

Flag on sight: `transition: all`, `scale(0)` or a bare fade entrance, `ease-in` on UI, animation on a keyboard or 100+/day action, UI over 300ms without reason, center origin on an anchored popover, keyframes on toasts or toggles, layout-property animation, a parent CSS variable driving a child transform, missing reduced-motion handling, ungated hover motion, symmetric press and release timing, everything entering at once.

Prefer fixes in this order: delete the animation, reduce it, fix the easing, fix the origin, make it interruptible, move it to the GPU, make the timing asymmetric, polish, then accessibility and cohesion.

Answer in two parts. First one table, one row per finding, `Before | After | Why`, never a before/after list. Then the verdict grouped by impact, highest first, omitting empty tiers: feel-breaking regressions, missed simplifications, performance, interruptibility and timing, origin and cohesion, accessibility. Close with **Block** (a feel-breaking regression, animation on a keyboard or high-frequency action, `scale(0)` or `ease-in` on UI, a non-GPU animation with an easy fix) or **Approve**, saying what was checked.
