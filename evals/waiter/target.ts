import type { AiProviderName } from "@/lib/ai/config";

/**
 * Which provider, key and models an evaluation run uses, resolved from
 * the environment. Pure and unit-tested (tests/unit/eval-target.test.ts);
 * waiter.eval.ts is the only caller.
 *
 * Until Dec 2026 the suite was OpenRouter-only, which stopped measuring
 * the production waiter the day production flipped to Anthropic: a pass
 * on OpenRouter says nothing about the provider guests actually talk
 * to. The resolution therefore prefers Anthropic — production's
 * provider — whenever its key is present, and EVAL_PROVIDER pins the
 * choice explicitly. An explicit provider whose key is missing resolves
 * to null (the suite skips) rather than silently evaluating the other
 * provider and reporting it as the one asked for.
 */

export interface EvalTarget {
  provider: AiProviderName;
  apiKey: string;
  models: string[];
}

/**
 * The model a run uses when EVAL_MODELS is unset: each provider's first
 * default in defaultModelsByProvider (src/lib/ai/config.ts). Keep in
 * step with that list — the same hand-mirror discipline as runner.ts.
 */
const DEFAULT_MODELS: Record<AiProviderName, string> = {
  anthropic: "claude-opus-5",
  openrouter: "dots-studio/dots-3-note-preview:free",
};

const KEY_ENV: Record<
  AiProviderName,
  "ANTHROPIC_API_KEY" | "OPENROUTER_API_KEY"
> = {
  anthropic: "ANTHROPIC_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
};

export interface EvalEnv {
  EVAL_PROVIDER?: string;
  EVAL_MODELS?: string;
  ANTHROPIC_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
}

function parseModels(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
}

export function resolveEvalTarget(env: EvalEnv): EvalTarget | null {
  const explicit =
    env.EVAL_PROVIDER === "anthropic" || env.EVAL_PROVIDER === "openrouter"
      ? env.EVAL_PROVIDER
      : null;

  const provider: AiProviderName | null =
    explicit ??
    (env.ANTHROPIC_API_KEY
      ? "anthropic"
      : env.OPENROUTER_API_KEY
        ? "openrouter"
        : null);
  if (!provider) return null;

  const apiKey = env[KEY_ENV[provider]];
  if (!apiKey) return null;

  const models = parseModels(env.EVAL_MODELS);
  return {
    provider,
    apiKey,
    models: models.length ? models : [DEFAULT_MODELS[provider]],
  };
}
