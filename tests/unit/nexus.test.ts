import { describe, expect, it } from "vitest";
import {
  EMPTY_FLOW,
  HOLD_MS,
  applyEvent,
  branchOfJob,
  decay,
  linkState,
  type NexusFlow,
} from "@shared/nexus";
import type { MainEvent } from "@shared/types";

const cats: Record<string, string> = {
  web_search: "information",
  finance_overview: "finance",
  memory_save: "memory",
};
const cat = (n: string) => cats[n];
const run = (f: NexusFlow, events: MainEvent[], t0 = 1_000) =>
  events.reduce((acc, e, i) => applyEvent(acc, e, cat, t0 + i * 100), f);
const tool = (
  id: string,
  name: string,
  status: "running" | "ok" | "error" | "denied" | "awaiting-approval",
  messageId = "m1",
): MainEvent => ({
  type: "chat-tool",
  conversationId: 1,
  messageId,
  tool: { id, name, input: {}, status },
});

describe("NEXUS flow", () => {
  it("Research → Brain → Finance: consecutive tools hand off through the Brain", () => {
    const f = run(EMPTY_FLOW, [
      { type: "assistant-state", state: "processing" },
      tool("a", "web_search", "running"),
      tool("a", "web_search", "ok"),
      tool("b", "finance_overview", "running"),
    ]);
    expect(f.links.brain?.state).toBe("processing");
    expect(f.links.intelligence?.state).toBe("completed");
    expect(f.links.finance).toMatchObject({
      state: "active",
      label: "finance overview",
    });
    const pairs = f.transfers.map((t) => `${t.from}>${t.to}`);
    expect(pairs).toEqual([
      "brain>intelligence",
      "intelligence>brain",
      "intelligence>finance",
    ]);
    expect(f.ops[0].text).toBe("Running finance overview");
  });

  it("tool errors and denials mark the link as error; the turn ending clears hand-off memory", () => {
    let f = run(EMPTY_FLOW, [
      tool("a", "memory_save", "running"),
      tool("a", "memory_save", "denied"),
    ]);
    expect(f.links.memory?.state).toBe("error");
    expect(f.ops[0]).toMatchObject({
      tone: "error",
      text: "memory save was denied",
    });
    f = applyEvent(
      f,
      {
        type: "chat-done",
        conversationId: 1,
        messageId: "m1",
        message: {} as never,
      },
      cat,
      2_000,
    );
    expect(f.lastByMessage).toEqual({});
  });

  it("assistant idle completes the Brain; real data changes light their branch", () => {
    let f = run(EMPTY_FLOW, [
      { type: "assistant-state", state: "processing" },
      { type: "assistant-state", state: "idle" },
    ]);
    expect(f.links.brain?.state).toBe("completed");
    f = applyEvent(f, { type: "data-changed", entity: "memories" }, cat, 3_000);
    expect(f.links.memory).toMatchObject({
      state: "completed",
      label: "Updated memory",
    });
    // Bookkeeping entities do not light anything.
    expect(
      applyEvent(f, { type: "data-changed", entity: "activity" }, cat, 3_100),
    ).toBe(f);
    // High-frequency events are ignored without re-rendering.
    expect(applyEvent(f, { type: "voice-level", level: 0.4 }, cat, 3_200)).toBe(
      f,
    );
  });

  it("background work: studio jobs, archive analysis and research reports", () => {
    const job = (status: string) =>
      ({
        type: "studio-job",
        job: {
          id: 1,
          projectId: 1,
          kind: "image",
          provider: "fal",
          model: null,
          status,
          request: {},
        },
      }) as unknown as MainEvent;
    let f = applyEvent(EMPTY_FLOW, job("running"), cat, 1);
    expect(f.links.studio?.state).toBe("active");
    f = applyEvent(f, job("failed"), cat, 2);
    expect(f.links.studio?.state).toBe("error");
    f = applyEvent(
      f,
      { type: "archive-progress", pending: 2, analysing: 1 },
      cat,
      3,
    );
    expect(f.links.archive).toMatchObject({
      state: "processing",
      label: "Analysing 3 items",
    });
    f = applyEvent(
      f,
      { type: "archive-progress", pending: 0, analysing: 0 },
      cat,
      4,
    );
    expect(f.links.archive?.state).toBe("completed");
    f = applyEvent(
      f,
      { type: "intel-progress", reportId: 3, text: "Reading sources" },
      cat,
      5,
    );
    expect(f.links.intelligence?.state).toBe("processing");
    expect(branchOfJob("engineering")).toBe("engineering");
    expect(branchOfJob("briefing")).toBe("brain");
  });

  it("finished states decay back to idle; offline health always wins", () => {
    const f = run(EMPTY_FLOW, [
      tool("a", "web_search", "running"),
      tool("a", "web_search", "ok"),
    ]);
    expect(
      decay(f, 1_100 + HOLD_MS.completed - 10).links.intelligence?.state,
    ).toBe("completed");
    expect(
      decay(f, 1_100 + HOLD_MS.completed + 10).links.intelligence,
    ).toBeUndefined();
    expect(linkState("intelligence", f, "offline", 0)).toBe("offline");
    expect(linkState("finance", f, "online", 0)).toBe("idle");
    expect(linkState("finance", f, "online", 1)).toBe("processing");
    expect(linkState("intelligence", f, "online", 0)).toBe("completed");
  });
});
