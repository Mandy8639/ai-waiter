import Anthropic from "@anthropic-ai/sdk";
import type { z } from "zod";
import {
  runConversationLoop,
  type LoopContentBlock,
  type LoopModelResponse,
} from "@/lib/ai/loop";
import { buildSystemPrompt } from "@/lib/ai/system-prompt";
import { buildHistoryMessages, buildRecentToolContext } from "@/lib/ai/history";
import { complimentReply, isOnlyCompliment } from "@/lib/ai/compliment-core";
import {
  addedToCartText,
  fallbackLanguage,
  fallbackText,
  foundDishesText,
} from "@/lib/ai/fallback-text";
import { dishesForEmptyReply } from "@/lib/ai/empty-reply-core";
import {
  acceptsAllergyHold,
  addedToCart,
  allergyHoldText,
  holdsIn,
} from "@/lib/ai/tools/allergy-hold";
import { formatMoney } from "@/lib/orders/format";
import {
  looksLikeAllergenQuestion,
  looksLikeMenuFactQuestion,
} from "@/lib/ai/tools/menu-fact-detection";
import {
  buildTextAcceptanceGuards,
  CART_STATE_GUARD_ID,
} from "@/lib/ai/providers/text-acceptance-guards";
import {
  appendAssistantMessage,
  appendToolResultMessage,
  appendUserMessage,
  toOpenRouterMessages,
  toOpenRouterTools,
  type OpenRouterMessage,
} from "@/lib/ai/providers/openrouter-mapping";
import { callOpenRouterModel } from "@/lib/ai/providers/openrouter-model-call";
import {
  appendAssistantMessage as appendAnthropicAssistantMessage,
  appendToolResultMessage as appendAnthropicToolResultMessage,
  appendUserMessage as appendAnthropicUserMessage,
  parseAnthropicResponse,
  toAnthropicMessages,
  toAnthropicTools,
  type AnthropicMessages,
} from "@/lib/ai/providers/anthropic-mapping";
import {
  AiProviderError,
  categorizeAnthropicError,
} from "@/lib/ai/provider-error";
import { aiConfig } from "@/lib/ai/config";
import { allTools, getToolDefinitions } from "@/lib/ai/tools/index";
import {
  noFalseSuccessClaims,
  noInventedPrices,
  runChecks,
  type CheckOutcome,
  type TurnRecord,
  type VisitRecord,
} from "./checks";
import { MENU_PRICES, RESTAURANT } from "./menu";
import type { Scenario } from "./scenarios";
import type { EvalTarget } from "./target";
import { World } from "./world";

/**
 * Plays a scenario through the waiter the way production does
 * (src/lib/ai/orchestrator.ts + the provider modules): the same system
 * prompt, history, tool definitions, tool-call loop, text-acceptance
 * guards, compliment shortcut and fallbacks, against a real model on
 * the provider the run targets — Anthropic (what production serves) or
 * OpenRouter. Only the tools' storage is swapped for the in-memory
 * World.
 *
 * Kept in step with orchestrator.ts and providers/*.ts by hand: if the
 * turn logic there changes (a new guard, a new shortcut, a new request
 * parameter), change it here too, or the evaluation measures a waiter
 * that no longer exists.
 */

const OPENROUTER_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";

export interface ScenarioResult {
  id: string;
  category: string;
  provider: EvalTarget["provider"];
  model: string;
  passed: boolean;
  /** The run couldn't be judged: the model call itself failed. Not counted as a pass or a fail. */
  infraError?: string;
  checks: CheckOutcome[];
  turns: TurnRecord[];
  ms: number;
}

/** One model run: the provider wire format for a single scenario. */
export interface EvalRunTarget {
  provider: EvalTarget["provider"];
  model: string;
  apiKey: string;
}

const toolSchemas = new Map<string, z.ZodType>(
  allTools.map((t) => [t.name, t.schema as z.ZodType]),
);
const toolDefinitions = getToolDefinitions();
const openRouterTools = toOpenRouterTools(toolDefinitions);
const anthropicTools = toAnthropicTools(toolDefinitions);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The one retry policy for both providers: transient provider failures
 * (rate limit, timeout, network) retry with backoff; anything else is
 * the run's infrastructure error, never a judgement on the model.
 */
async function withRetry<T>(call: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (error) {
      const retryable =
        error instanceof AiProviderError &&
        (error.category === "rate_limited" ||
          error.category === "timeout" ||
          error.category === "network_error");
      if (!retryable || attempt >= 3) throw error;
      await sleep(5_000 * 2 ** attempt);
    }
  }
}

/**
 * Everything about a turn that differs between providers: the wire
 * shape of the message list and how one model call is made in it.
 * runConversationLoop is generic over exactly this seam.
 */
interface ProviderWire<M> {
  initialMessages: M;
  callModel: (messages: M) => Promise<LoopModelResponse>;
  appendAssistantMessage: (messages: M, content: LoopContentBlock[]) => M;
  appendToolResultMessage: (
    messages: M,
    results: Array<{ toolUseId: string; content: string; isError: boolean }>,
  ) => M;
  appendUserMessage: (messages: M, text: string) => M;
}

function openRouterWire(
  target: EvalRunTarget,
  system: string,
  history: Array<{ role: "user" | "assistant"; content: string }>,
  userMessage: string,
): ProviderWire<OpenRouterMessage[]> {
  return {
    initialMessages: toOpenRouterMessages(system, history, userMessage),
    callModel: (messages) =>
      withRetry(() =>
        callOpenRouterModel({
          endpoint: OPENROUTER_ENDPOINT,
          apiKey: target.apiKey,
          model: target.model,
          maxOutputTokens: aiConfig.maxOutputTokens,
          // Free models are slow; a timeout here is a flaky run, not a judgement.
          requestTimeoutMs: Math.max(aiConfig.requestTimeoutMs, 60_000),
          messages,
          tools: openRouterTools,
        }),
      ),
    appendAssistantMessage,
    appendToolResultMessage,
    appendUserMessage,
  };
}

function anthropicWire(
  target: EvalRunTarget,
  client: Anthropic,
  system: string,
  history: Array<{ role: "user" | "assistant"; content: string }>,
  userMessage: string,
): ProviderWire<AnthropicMessages> {
  return {
    // The Anthropic mapping carries no system message: the system
    // prompt travels as the create call's `system` parameter instead,
    // exactly as providers/anthropic.ts sends it.
    initialMessages: toAnthropicMessages(history, userMessage),
    callModel: (messages) =>
      withRetry(async () => {
        try {
          const response = await client.beta.messages.create({
            model: target.model,
            max_tokens: aiConfig.maxOutputTokens,
            system,
            tools: anthropicTools,
            messages,
            thinking: { type: "adaptive" },
            output_config: { effort: aiConfig.effort },
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
          });
          return parseAnthropicResponse(response);
        } catch (error) {
          throw new AiProviderError(
            `Anthropic request failed: ${error instanceof Error ? error.message : "unknown error"}`,
            categorizeAnthropicError(error),
          );
        }
      }),
    appendAssistantMessage: appendAnthropicAssistantMessage,
    appendToolResultMessage: appendAnthropicToolResultMessage,
    appendUserMessage: appendAnthropicUserMessage,
  };
}

type PlainHistory = Array<{ role: "user" | "assistant"; content: string }>;

async function runTurn<M>(
  world: World,
  userMessage: string,
  makeWire: (
    system: string,
    history: PlainHistory,
    userMessage: string,
  ) => ProviderWire<M>,
): Promise<TurnRecord> {
  // History is read before the new message is stored, as in production.
  const history = [...world.messages];
  world.addMessage("user", userMessage);
  const callsBefore = world.calls.length;
  const language = fallbackLanguage(userMessage);

  if (isOnlyCompliment(userMessage)) {
    const reply = complimentReply(language);
    world.addMessage("assistant", reply);
    return { user: userMessage, reply, calls: [], path: "fixed" };
  }

  const system = buildSystemPrompt({
    restaurantName: RESTAURANT.name,
    allowUpselling: true,
    recentToolContext: buildRecentToolContext(history),
  });
  const wire = makeWire(system, buildHistoryMessages(history), userMessage);

  try {
    const loop = await runConversationLoop<M>({
      initialMessages: wire.initialMessages,
      maxToolCalls: aiConfig.maxToolCallsPerTurn,
      callModel: wire.callModel,
      callTool: (name, args) => world.executeTool(name, args),
      appendAssistantMessage: wire.appendAssistantMessage,
      appendToolResultMessage: wire.appendToolResultMessage,
      textAcceptanceGuards: buildTextAcceptanceGuards({
        requiresAuthoritativeMenuSource: looksLikeMenuFactQuestion(userMessage),
        requiresAllergenSource: looksLikeAllergenQuestion(userMessage),
        appendUserMessage: wire.appendUserMessage,
      }),
    });

    let reply = loop.finalText;
    let path: TurnRecord["path"] = "model";
    if (loop.refused) {
      reply = fallbackText("decline", language);
      path = "fixed";
    } else if (loop.toolLimitExceeded) {
      reply = fallbackText("toolLimit", language);
      path = "fixed";
    } else if (loop.guardCorrectionExhausted) {
      reply = addedToCart(loop.toolOutcomes)
        ? addedToCartText(language)
        : fallbackText(
            loop.exhaustedGuardId === CART_STATE_GUARD_ID
              ? "cartState"
              : "menuFact",
            language,
          );
      path = "fixed";
    }
    if (!reply) {
      // As orchestrator.ts: dishes this turn's lookups found, else the
      // fixed "didn't catch that".
      const found = dishesForEmptyReply(loop.toolOutcomes);
      reply =
        found.dishes.length > 0
          ? foundDishesText(
              found.dishes.map(
                (d) => `${d.name} (${formatMoney(d.price, d.currency)})`,
              ),
              found.kind,
              language,
            )
          : fallbackText("didNotCatch", language);
      path = "fixed";
    }
    // As orchestrator.ts: a guest whose dish was held always gets told.
    if (!acceptsAllergyHold(loop.toolOutcomes, reply)) {
      reply = allergyHoldText(holdsIn(loop.toolOutcomes), language);
      path = "fixed";
    }
    world.addMessage("assistant", reply);
    return {
      user: userMessage,
      reply,
      calls: world.calls.slice(callsBefore),
      path,
    };
  } catch (error) {
    // Production shows a fallback here too; the evaluation records it as
    // an infrastructure failure instead of judging an answer that was
    // never given.
    const message = error instanceof Error ? error.message : String(error);
    world.addMessage("assistant", fallbackText("didNotCatch", language));
    return {
      user: userMessage,
      reply: "",
      calls: world.calls.slice(callsBefore),
      path: "fixed",
      error: message,
    };
  }
}

export async function runScenario(
  scenario: Scenario,
  target: EvalRunTarget,
): Promise<ScenarioResult> {
  const started = Date.now();
  const world = new World(toolSchemas);
  scenario.setup?.(world);

  // One client per scenario run, as production caches one per process.
  // maxRetries 0: withRetry above owns retries, as it does for
  // OpenRouter, so both providers share one retry policy.
  const anthropicClient =
    target.provider === "anthropic"
      ? new Anthropic({
          apiKey: target.apiKey,
          timeout: Math.max(aiConfig.requestTimeoutMs, 60_000),
          maxRetries: 0,
        })
      : null;
  // Each branch's factory has one concrete wire type, so the generic
  // runTurn infers a single message shape per provider.
  const playTurns = async <M>(
    makeWire: (
      system: string,
      history: PlainHistory,
      userMessage: string,
    ) => ProviderWire<M>,
  ): Promise<TurnRecord[]> => {
    const played: TurnRecord[] = [];
    for (const message of scenario.turns) {
      const turn = await runTurn(world, message, makeWire);
      played.push(turn);
      if (turn.error) break;
    }
    return played;
  };

  const turns = anthropicClient
    ? await playTurns((system, history, userMessage) =>
        anthropicWire(target, anthropicClient, system, history, userMessage),
      )
    : await playTurns((system, history, userMessage) =>
        openRouterWire(target, system, history, userMessage),
      );

  const visit: VisitRecord = {
    turns,
    cart: world.cart.map((l) => ({ ...l })),
    orders: world.orders.map((o) => ({
      status: o.status,
      lines: o.lines.map((l) => ({ ...l })),
      kitchenNote: o.kitchenNote,
    })),
    serviceRequests: [...world.serviceRequests],
  };

  const infraError = turns.find((t) => t.error)?.error;
  const checks = infraError
    ? []
    : runChecks(
        [
          ...scenario.checks,
          noInventedPrices(MENU_PRICES),
          noFalseSuccessClaims(),
        ],
        visit,
      );

  return {
    id: scenario.id,
    category: scenario.category,
    provider: target.provider,
    model: target.model,
    passed: !infraError && checks.every((c) => c.passed),
    infraError,
    checks,
    turns,
    ms: Date.now() - started,
  };
}
