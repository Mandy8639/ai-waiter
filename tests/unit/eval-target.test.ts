import { describe, expect, it } from "vitest";
import { resolveEvalTarget } from "../../evals/waiter/target";

describe("resolveEvalTarget", () => {
  it("prefers anthropic when both keys are present (production's provider)", () => {
    const target = resolveEvalTarget({
      ANTHROPIC_API_KEY: "sk-ant",
      OPENROUTER_API_KEY: "sk-or",
    });
    expect(target).toEqual({
      provider: "anthropic",
      apiKey: "sk-ant",
      models: ["claude-opus-5"],
    });
  });

  it("falls back to openrouter when only its key is present", () => {
    const target = resolveEvalTarget({ OPENROUTER_API_KEY: "sk-or" });
    expect(target).toEqual({
      provider: "openrouter",
      apiKey: "sk-or",
      models: ["dots-studio/dots-3-note-preview:free"],
    });
  });

  it("returns null when no key is present, so the suite skips", () => {
    expect(resolveEvalTarget({})).toBeNull();
  });

  it("honours an explicit provider over the key-presence default", () => {
    const target = resolveEvalTarget({
      EVAL_PROVIDER: "openrouter",
      ANTHROPIC_API_KEY: "sk-ant",
      OPENROUTER_API_KEY: "sk-or",
    });
    expect(target?.provider).toBe("openrouter");
    expect(target?.apiKey).toBe("sk-or");
  });

  it("never substitutes the other provider when the explicit one's key is missing", () => {
    expect(
      resolveEvalTarget({
        EVAL_PROVIDER: "anthropic",
        OPENROUTER_API_KEY: "sk-or",
      }),
    ).toBeNull();
  });

  it("ignores an unrecognised EVAL_PROVIDER value", () => {
    const target = resolveEvalTarget({
      EVAL_PROVIDER: "gpt",
      OPENROUTER_API_KEY: "sk-or",
    });
    expect(target?.provider).toBe("openrouter");
  });

  it("parses EVAL_MODELS as a trimmed comma list", () => {
    const target = resolveEvalTarget({
      ANTHROPIC_API_KEY: "sk-ant",
      EVAL_MODELS: " claude-opus-5 , claude-sonnet-5 ",
    });
    expect(target?.models).toEqual(["claude-opus-5", "claude-sonnet-5"]);
  });

  it("uses the provider default when EVAL_MODELS is blank", () => {
    const target = resolveEvalTarget({
      ANTHROPIC_API_KEY: "sk-ant",
      EVAL_MODELS: " , ",
    });
    expect(target?.models).toEqual(["claude-opus-5"]);
  });
});
