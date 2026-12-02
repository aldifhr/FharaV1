import { describe, expect, it } from "vitest";
import { stripOptionsReoffer } from "./strip";

describe("stripOptionsReoffer: a pick is final, so its reply never re-opens the options", () => {
  it("drops the block and keeps the plan around it", () => {
    const reply = "Saya buat hero editorial.\n\n[options]\nA|Editorial premium|x|plain\nB|Produk dalam konteks|y|plain\n[/options]";
    expect(stripOptionsReoffer(reply)).toBe("Saya buat hero editorial.");
    const leading = "[options]\nA|x|y|plain\nB|z|w|plain\n[/options]\n\nRencana: hero editorial, tipografi tegas.";
    expect(stripOptionsReoffer(leading)).toBe("Rencana: hero editorial, tipografi tegas.");
  });

  it("keeps a reply that offers nothing as written", () => {
    const plan = "Saya buat hero editorial: tipografi tegas, ruang kosong luas.";
    expect(stripOptionsReoffer(plan)).toBe(plan);
    // A pick in a sentence is not a block.
    expect(stripOptionsReoffer("I choose A: Editorial premium.")).toBe("I choose A: Editorial premium.");
  });

  it("drops an unclosed block too", () => {
    expect(stripOptionsReoffer("Rencana: hero editorial.\n\n[options]\nA|Editorial premium")).toBe("Rencana: hero editorial.");
  });
});
