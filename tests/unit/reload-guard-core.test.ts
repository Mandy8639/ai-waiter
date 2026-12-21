import { describe, expect, it } from "vitest";
import {
  RELOAD_COOLDOWN_MS,
  isStaleBuildError,
  shouldReloadForChunkError,
  shouldReloadForVersion,
} from "@/lib/reload-guard-core";

// The stale-build guard (reload-guard-core.ts): after a deployment, an
// already-open page holds the old build's chunk map and taps fail onto
// the global error screen. These tests pin the two decisions — reload
// once onto the new build, and never loop.

const NOW = 1_700_000_000_000;

describe("shouldReloadForVersion", () => {
  const base = {
    bundleBuildId: "build-old",
    serverBuildId: "build-new",
    lastReloadBuildId: null,
    lastReloadAt: null,
    now: NOW,
  };

  it("reloads when the server is on a different build", () => {
    expect(shouldReloadForVersion(base)).toBe(true);
  });

  it("does nothing when the builds match", () => {
    expect(
      shouldReloadForVersion({ ...base, serverBuildId: "build-old" }),
    ).toBe(false);
  });

  it("does nothing when either id is missing", () => {
    expect(shouldReloadForVersion({ ...base, bundleBuildId: null })).toBe(
      false,
    );
    expect(shouldReloadForVersion({ ...base, serverBuildId: "" })).toBe(false);
    expect(shouldReloadForVersion({ ...base, bundleBuildId: undefined })).toBe(
      false,
    );
  });

  it("does not reload twice for the same target build", () => {
    expect(
      shouldReloadForVersion({ ...base, lastReloadBuildId: "build-new" }),
    ).toBe(false);
  });

  it("waits out the cooldown even for a different target build", () => {
    expect(
      shouldReloadForVersion({
        ...base,
        lastReloadBuildId: "build-mid",
        lastReloadAt: NOW - RELOAD_COOLDOWN_MS + 1,
      }),
    ).toBe(false);
    expect(
      shouldReloadForVersion({
        ...base,
        lastReloadBuildId: "build-mid",
        lastReloadAt: NOW - RELOAD_COOLDOWN_MS,
      }),
    ).toBe(true);
  });
});

describe("isStaleBuildError", () => {
  it("recognises the chunk-load shapes browsers produce", () => {
    const named = new Error("boom");
    named.name = "ChunkLoadError";
    expect(isStaleBuildError(named)).toBe(true);
    expect(isStaleBuildError(new Error("Loading chunk 123 failed"))).toBe(true);
    expect(
      isStaleBuildError(
        new Error("Failed to fetch dynamically imported module: /x.js"),
      ),
    ).toBe(true);
    expect(
      isStaleBuildError(new Error("Importing a module script failed.")),
    ).toBe(true);
  });

  it("leaves ordinary errors to the error screen", () => {
    expect(isStaleBuildError(new Error("Cannot read properties"))).toBe(false);
    expect(isStaleBuildError(null)).toBe(false);
    expect(isStaleBuildError("Loading chunk 1 failed")).toBe(false);
    expect(isStaleBuildError({})).toBe(false);
  });
});

describe("shouldReloadForChunkError", () => {
  it("allows the first automatic reload", () => {
    expect(shouldReloadForChunkError({ lastReloadAt: null, now: NOW })).toBe(
      true,
    );
  });

  it("blocks a second one inside the cooldown, allows it after", () => {
    expect(
      shouldReloadForChunkError({
        lastReloadAt: NOW - RELOAD_COOLDOWN_MS + 1,
        now: NOW,
      }),
    ).toBe(false);
    expect(
      shouldReloadForChunkError({
        lastReloadAt: NOW - RELOAD_COOLDOWN_MS,
        now: NOW,
      }),
    ).toBe(true);
  });
});
