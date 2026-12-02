import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ASK_YOUR_SERVER_TEXT,
  INCIDENT_LABELS,
  SLOW_REPLY_MS,
  incidentFor,
  summarizeIncidents,
} from "@/lib/ai/watchdog-core";
import { renderDailySummary } from "@/lib/email/templates";

/**
 * The AI waiter watchdog (20261206090000): which turns the owner hears
 * about, how the overview sums them up, what the diner sees instead of a
 * silent waiter, and that the orchestrator actually reports each kind.
 */

describe("which waiter turns are incidents", () => {
  it("a failed model call, a tool-limit give-up and every guard fallback are", () => {
    expect(incidentFor({ outcome: "provider_error", latencyMs: 900 })).toBe(
      "provider_error",
    );
    expect(
      incidentFor({ outcome: "tool_limit_exceeded", latencyMs: 9000 }),
    ).toBe("tool_limit");
    for (const outcome of [
      "menu_fact_guard_exhausted",
      "cart_state_guard_exhausted",
      "menu_claim_guard_exhausted",
      "allergen_source_guard_exhausted",
    ]) {
      expect(incidentFor({ outcome, latencyMs: 3000 })).toBe("guard_fallback");
    }
  });

  it("an empty answer is, and so is a reply slow enough that diners give up", () => {
    expect(
      incidentFor({ outcome: "ok", latencyMs: 2000, noAnswer: true }),
    ).toBe("no_answer");
    expect(incidentFor({ outcome: "ok", latencyMs: SLOW_REPLY_MS })).toBe(
      "slow_reply",
    );
    expect(incidentFor({ outcome: "ok", latencyMs: SLOW_REPLY_MS - 1 })).toBe(
      null,
    );
  });

  it("the waiter doing its job is not: rate limits, refusals, switched off", () => {
    for (const outcome of ["rate_limited", "refused", "unconfigured"]) {
      expect(incidentFor({ outcome, latencyMs: 60_000 })).toBe(null);
    }
  });

  it("every kind has words an owner can read", () => {
    for (const label of Object.values(INCIDENT_LABELS)) {
      expect(label.length).toBeGreaterThan(5);
    }
  });
});

describe("the overview's summary", () => {
  const now = new Date("2026-12-02T20:00:00Z");
  const at = (minutesAgo: number) =>
    new Date(now.getTime() - minutesAgo * 60_000).toISOString();

  it("counts by kind and by the last hour", () => {
    const summary = summarizeIncidents(
      [
        { kind: "slow_reply", createdAt: at(5) },
        { kind: "provider_error", createdAt: at(10) },
        { kind: "provider_error", createdAt: at(200) },
      ],
      now,
    );
    expect(summary).toEqual({
      total: 3,
      lastHour: 2,
      providerErrorsLastHour: 1,
      byKind: { slow_reply: 1, provider_error: 2 },
      waiterDown: false,
    });
  });

  it("calls the waiter down after three failed model calls in an hour", () => {
    const rows = [1, 2, 3].map((m) => ({
      kind: "provider_error" as const,
      createdAt: at(m),
    }));
    expect(summarizeIncidents(rows, now).waiterDown).toBe(true);
    expect(summarizeIncidents([], now)).toMatchObject({
      total: 0,
      waiterDown: false,
    });
  });
});

describe("the diner and the owner are told", () => {
  it("the diner is pointed at a person, not asked to retry", () => {
    expect(ASK_YOUR_SERVER_TEXT).toMatch(/Call a waiter/);
    expect(ASK_YOUR_SERVER_TEXT).toMatch(/order as usual/);
    expect(ASK_YOUR_SERVER_TEXT).not.toMatch(/try again/i);
  });

  it("the orchestrator reports every incident path and returns the degraded state", () => {
    const source = readFileSync(
      path.resolve("src/lib/ai/orchestrator.ts"),
      "utf8",
    );
    expect(source.match(/reportWaiterTurn\(/g)?.length).toBe(4);
    const catchBlock = source.slice(source.lastIndexOf("} catch (error) {"));
    expect(catchBlock).toContain("reportWaiterTurn(");
    expect(catchBlock).toContain("degraded: true");
    expect(catchBlock).toContain("ASK_YOUR_SERVER_TEXT");
  });

  it("the daily summary mentions waiter trouble only when there was some", () => {
    const base = {
      restaurantName: "Nashta",
      dayLabel: "Monday, November 30",
      currency: "USD",
      orderCount: 3,
      orderValue: 42,
      cancelledCount: 0,
      tableRequestCount: 0,
      topItems: [],
      reportsUrl: "https://tableside.menu/dashboard/reports",
      settingsUrl: "https://tableside.menu/dashboard/settings",
    };
    expect(
      renderDailySummary({ ...base, aiIncidentCount: 0 }).text,
    ).not.toMatch(/AI waiter/);
    expect(renderDailySummary({ ...base, aiIncidentCount: 4 }).text).toMatch(
      /The AI waiter had trouble with 4 replies/,
    );
  });
});
