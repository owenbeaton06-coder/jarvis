// NEXUS: the live system map. Pure model of how real application events move across the branches
// (tool calls, assistant state, background work, data changes). The renderer feeds it main-process
// events and draws the result; nothing here is simulated — a link only lights when an event says so.

import {
  BRANCH_IDS,
  branchOfTool,
  type BranchId,
  type BranchState,
} from "./branches";
import type { AssistantState, MainEvent } from "./types";

/** active: data flowing now · processing: the branch is working · completed: just finished ·
 *  error: just failed · idle: available, nothing flowing · offline: the branch is unavailable. */
export type LinkState =
  "active" | "processing" | "completed" | "error" | "idle" | "offline";

export interface LinkInfo {
  state: Exclude<LinkState, "offline">;
  /** What the link is carrying ("web_search", "Generating image"…). */
  label: string | null;
  since: number;
}

export interface NexusOp {
  id: number;
  at: number;
  branch: BranchId;
  text: string;
  tone: "ok" | "error" | "run" | "info";
}

/** A packet travelling from one branch to another through the Brain (e.g. Intelligence → Brain → Finance). */
export interface NexusTransfer {
  id: number;
  at: number;
  from: BranchId;
  to: BranchId;
}

export interface NexusFlow {
  links: Partial<Record<BranchId, LinkInfo>>;
  ops: NexusOp[];
  transfers: NexusTransfer[];
  /** Last branch each assistant message used, to draw hand-offs between consecutive tools. */
  lastByMessage: Record<string, BranchId>;
  seq: number;
}

export const EMPTY_FLOW: NexusFlow = {
  links: {},
  ops: [],
  transfers: [],
  lastByMessage: {},
  seq: 0,
};

/** How long finished states stay visible before the link returns to idle. */
export const HOLD_MS = {
  completed: 6_000,
  error: 20_000,
  active: 120_000,
  processing: 300_000,
} as const;
const MAX_OPS = 60;
const TRANSFER_MS = 1_600;

/** Data-change entities that belong to a branch (noisy bookkeeping entities are left out). */
const ENTITY_BRANCH: Partial<
  Record<Extract<MainEvent, { type: "data-changed" }>["entity"], BranchId>
> = {
  memories: "memory",
  finance: "finance",
  documents: "documents",
  performance: "performance",
  science: "science",
  engineering: "engineering",
  strategy: "strategy",
  tools: "studio",
  looks: "studio",
  chess: "learn",
  reports: "intelligence",
  tasks: "automation",
  notes: "automation",
  reminders: "automation",
  calendar: "integrations",
  mail: "integrations",
};

const ENTITY_LABEL: Record<string, string> = {
  memories: "memory",
  tools: "studio",
  looks: "looks",
  chess: "chess",
  reports: "report",
};

/** Background job kinds → the branch that runs them. */
export function branchOfJob(kind: string): BranchId {
  switch (kind) {
    case "studio":
      return "studio";
    case "engineering":
      return "engineering";
    case "discovery":
      return "strategy";
    case "reminder":
    case "workflow":
    case "system":
      return "automation";
    default:
      return "brain"; // briefings and agents are planned and run by the Brain
  }
}

function set(
  f: NexusFlow,
  b: BranchId,
  state: LinkInfo["state"],
  label: string | null,
  now: number,
): NexusFlow {
  return { ...f, links: { ...f.links, [b]: { state, label, since: now } } };
}

function op(
  f: NexusFlow,
  b: BranchId,
  text: string,
  tone: NexusOp["tone"],
  now: number,
): NexusFlow {
  const seq = f.seq + 1;
  return {
    ...f,
    seq,
    ops: [{ id: seq, at: now, branch: b, text, tone }, ...f.ops].slice(
      0,
      MAX_OPS,
    ),
  };
}

function transfer(
  f: NexusFlow,
  from: BranchId,
  to: BranchId,
  now: number,
): NexusFlow {
  if (from === to) return f;
  const seq = f.seq + 1;
  return {
    ...f,
    seq,
    transfers: [
      ...f.transfers.filter((t) => now - t.at < TRANSFER_MS * 2),
      { id: seq, at: now, from, to },
    ],
  };
}

const ASSISTANT_TEXT: Partial<Record<AssistantState, string>> = {
  listening: "Listening",
  processing: "Thinking",
  executing: "Running tools",
  speaking: "Speaking",
};

/**
 * Apply one main-process event. `categoryOf` maps a tool name to its registry category
 * (from tools.list) so the tool is attributed to the branch that executes it.
 */
export function applyEvent(
  f: NexusFlow,
  e: MainEvent,
  categoryOf: (tool: string) => string | undefined,
  now: number,
): NexusFlow {
  switch (e.type) {
    case "chat-tool": {
      const t = e.tool;
      const b = branchOfTool(t.name, categoryOf(t.name));
      const name = t.name.replace(/_/g, " ");
      if (t.status === "running") {
        const prev = f.lastByMessage[e.messageId];
        let n = set(f, b, "active", name, now);
        n = transfer(n, prev ?? "brain", b, now);
        n = { ...n, lastByMessage: { ...n.lastByMessage, [e.messageId]: b } };
        return op(n, b, `Running ${name}`, "run", now);
      }
      if (t.status === "awaiting-approval")
        return op(
          set(f, b, "processing", `${name} · awaiting approval`, now),
          b,
          `${name} is waiting for your approval`,
          "info",
          now,
        );
      if (t.status === "ok")
        return op(
          transfer(set(f, b, "completed", name, now), b, "brain", now),
          b,
          t.summary ? `${name}: ${t.summary}` : `${name} completed`,
          "ok",
          now,
        );
      return op(
        set(f, b, "error", name, now),
        b,
        `${name} ${t.status === "denied" ? "was denied" : "failed"}${t.summary ? `: ${t.summary}` : ""}`,
        "error",
        now,
      );
    }
    case "chat-done":
    case "chat-error": {
      const { [e.messageId]: _gone, ...rest } = f.lastByMessage;
      const n = { ...f, lastByMessage: rest };
      return e.type === "chat-error"
        ? op(
            set(n, "brain", "error", "Request failed", now),
            "brain",
            `Request failed: ${e.error}`,
            "error",
            now,
          )
        : n;
    }
    case "assistant-state": {
      const s = e.state;
      if (s === "processing" || s === "executing")
        return set(f, "brain", "processing", ASSISTANT_TEXT[s] ?? null, now);
      if (s === "listening") return set(f, "voice", "active", "Listening", now);
      if (s === "speaking")
        return transfer(
          set(f, "voice", "active", "Speaking", now),
          "brain",
          "voice",
          now,
        );
      if (s === "error") return set(f, "brain", "error", "Error", now);
      // idle: whatever the Brain and Voice were doing has finished.
      let n = f;
      for (const b of ["brain", "voice"] as const)
        if (
          n.links[b]?.state === "processing" ||
          n.links[b]?.state === "active"
        )
          n = set(n, b, "completed", null, now);
      return n;
    }
    case "data-changed": {
      const b = ENTITY_BRANCH[e.entity];
      if (!b) return f;
      const cur = f.links[b];
      // A running link keeps its label; the update itself is the completion signal for idle links.
      const n =
        cur && (cur.state === "active" || cur.state === "processing")
          ? f
          : set(
              f,
              b,
              "completed",
              `Updated ${ENTITY_LABEL[e.entity] ?? e.entity}`,
              now,
            );
      return op(
        transfer(n, b, "brain", now),
        b,
        `${cap(ENTITY_LABEL[e.entity] ?? e.entity)} updated`,
        "info",
        now,
      );
    }
    case "eng-event": {
      const ev = e.event;
      if (ev.kind === "error")
        return op(
          set(f, "engineering", "error", ev.text.slice(0, 60), now),
          "engineering",
          ev.text,
          "error",
          now,
        );
      return op(
        set(
          f,
          "engineering",
          "active",
          ev.agent ? `${ev.agent}: ${ev.kind}` : ev.kind,
          now,
        ),
        "engineering",
        ev.text,
        "run",
        now,
      );
    }
    case "web-event": {
      const ev = e.event;
      const st = ev.status;
      const state: LinkInfo["state"] =
        st === "failed"
          ? "error"
          : st === "completed" || st === "cancelled" || st === "paused"
            ? "completed"
            : st === "waiting" || st === "requires_approval"
              ? "processing"
              : "active";
      return op(
        set(f, "intelligence", state, ev.action, now),
        "intelligence",
        ev.detail ? `${ev.action}: ${ev.detail}` : ev.action,
        state === "error" ? "error" : state === "completed" ? "ok" : "run",
        now,
      );
    }
    case "studio-job": {
      const j = e.job;
      const st = j.status;
      const state: LinkInfo["state"] =
        st === "failed"
          ? "error"
          : st === "succeeded" || st === "cancelled"
            ? "completed"
            : st === "running" || st === "submitting" || st === "downloading"
              ? "active"
              : "processing";
      const what = `${cap(String(j.kind))} (${j.provider})`;
      return op(
        set(f, "studio", state, what, now),
        "studio",
        `${what}: ${st.replace(/_/g, " ")}`,
        state === "error" ? "error" : state === "completed" ? "ok" : "run",
        now,
      );
    }
    case "archive-progress": {
      const busy = e.pending + e.analysing;
      if (busy > 0)
        return set(
          f,
          "archive",
          "processing",
          `Analysing ${busy} item${busy === 1 ? "" : "s"}`,
          now,
        );
      return f.links.archive?.state === "processing"
        ? op(
            set(f, "archive", "completed", "Analysis finished", now),
            "archive",
            "Archive analysis finished",
            "ok",
            now,
          )
        : f;
    }
    case "intel-progress":
      if (e.text) return set(f, "intelligence", "processing", e.text, now);
      return f.links.intelligence?.state === "processing"
        ? op(
            set(f, "intelligence", "completed", "Report ready", now),
            "intelligence",
            "Research report finished",
            "ok",
            now,
          )
        : f;
    case "voice-transcript":
      return e.final
        ? op(
            set(f, "voice", "completed", "Heard you", now),
            "voice",
            `Heard: “${e.text.slice(0, 80)}”`,
            "info",
            now,
          )
        : set(f, "voice", "active", "Transcribing", now);
    case "wake":
      return op(
        set(f, "voice", "active", "Wake word", now),
        "voice",
        "Wake word detected",
        "info",
        now,
      );
    default:
      return f;
  }
}

/** Return finished links to idle once their hold time is over, and drop old transfers. */
export function decay(f: NexusFlow, now: number): NexusFlow {
  let changed = false;
  const links: NexusFlow["links"] = {};
  for (const b of BRANCH_IDS) {
    const l = f.links[b];
    if (!l) continue;
    if (l.state !== "idle" && now - l.since > HOLD_MS[l.state]) {
      changed = true;
      continue;
    }
    links[b] = l;
  }
  const transfers = f.transfers.filter((t) => now - t.at < TRANSFER_MS * 2);
  if (!changed && transfers.length === f.transfers.length) return f;
  return { ...f, links, transfers };
}

/**
 * The state drawn for a branch's link: health first (offline wins), then live flow, then running
 * background jobs, then the branch's own reported state.
 */
export function linkState(
  b: BranchId,
  flow: NexusFlow,
  health: BranchState | undefined,
  jobs: number,
): LinkState {
  if (health === "offline") return "offline";
  const l = flow.links[b];
  if (l && l.state !== "idle") return l.state;
  if (jobs > 0 || health === "processing") return "processing";
  return "idle";
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
