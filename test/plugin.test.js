import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

// Host half imports @deepseek-ai/dsh-tools (peer supplied by DSH at runtime);
// stub it via a loader-free trick: read the source and evaluate with a shim.
async function loadHost() {
  const src = await readFile(new URL("../lib/index.js", import.meta.url), "utf8");
  const shimmed = src.replace(
    'import { defineTool } from "@deepseek-ai/dsh-tools";',
    "const defineTool = (d) => d;",
  );
  const mod = await import(
    "data:text/javascript;base64," + Buffer.from(shimmed).toString("base64")
  );
  return mod;
}

function loadClient() {
  return readFile(new URL("../lib/client.js", import.meta.url), "utf8").then((src) => {
    let captured = null;
    const window = {
      __ModuleLoader__: {
        load(def) {
          captured = def;
        },
      },
    };
    vm.runInNewContext(src, { window, console, setTimeout, clearTimeout });
    assert.equal(captured.id, "dsh-whale-danmaku");
    const reactStub = {
      createElement: (...args) => ({ args }),
      useState: (v) => [v, () => {}],
      useRef: (v) => ({ current: v }),
      useEffect: () => {},
      useCallback: (fn) => fn,
      useSyncExternalStore: (_sub, get) => get(),
    };
    return captured.factory((id) => {
      assert.equal(id, "react");
      return reactStub;
    });
  });
}

test("host: queue push/since and text cleaning", async () => {
  const host = await loadHost();
  const q = host.createQueue();
  assert.equal(q.push("host", "   "), null);
  const a = q.push("host", "  开播啦   各位 ");
  assert.equal(a.text, "开播啦 各位");
  q.push("user", "666");
  const page = q.since(a.seq);
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].text, "666");
});

test("host: apply registers routes and whale_announce tool", async () => {
  const host = await loadHost();
  const routes = [];
  let tool = null;
  const ctx = {
    connection: { fetch: { register: (r) => routes.push(r) } },
    tools: { register: (t) => { tool = t; } },
    effect: (fn) => fn(),
    logger: { info: () => {} },
  };
  host.apply(ctx);
  assert.deepEqual(routes.map((r) => r.path), [
    "/api/dsh-whale-danmaku/events",
    "/api/dsh-whale-danmaku/announce",
    "/api/dsh-whale-danmaku/balance",
    "/api/dsh-whale-danmaku/config",
  ]);
  assert.equal(tool.name, "whale_announce");
  const out = await tool.execute({ text: "主播上线", kind: "host" });
  assert.match(out, /主播上线/);

  const events = routes[0].fetch;
  const res = await events(new Request("http://x/api/dsh-whale-danmaku/events?since=0"));
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.items[0].text, "主播上线");

  const announce = routes[1].fetch;
  const res2 = await announce(new Request("http://x/api/dsh-whale-danmaku/announce", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind: "user", text: "前排！" }),
  }));
  assert.equal((await res2.json()).item.kind, "user");
});

test("client: deriveState + diffEvents", async () => {
  const client = await loadClient();
  const base = {
    sessionId: "s1", running: false, promptError: null, pendingInteraction: null,
    runningCalls: [], partial: null, turnEndSeq: 0, completionUnread: false,
  };
  assert.equal(client.deriveState(base), "idle");
  assert.equal(client.deriveState({ ...base, running: true }), "thinking");
  assert.equal(client.deriveState({ ...base, running: true, runningCalls: [{ callId: "1", name: "bash" }] }), "working");
  assert.equal(client.deriveState({ ...base, promptError: new Error("x") }), "error");
  assert.equal(client.deriveState({ ...base, pendingInteraction: {} }), "waiting");

  const started = { ...base, running: true, runningCalls: [{ callId: "1", name: "bash" }] };
  assert.equal(client.diffEvents(base, started).map((e) => e.kind).join(","), "thinking,tool");
  const done = { ...base, turnEndSeq: 1 };
  assert.equal(client.diffEvents(started, done).map((e) => e.kind).join(","), "toolDone,success");
  // New session appearing already running (first prompt) still thinks;
  // switching to an idle session is silent, and running->idle is success
  // even without turnEndSeq (DSH 0.4 conversation snapshot has none).
  assert.equal(client.diffEvents(base, { ...base, sessionId: "s2", running: true }).map((e) => e.kind).join(","), "thinking");
  assert.equal(client.diffEvents(started, { ...base, sessionId: "s2" }).length, 0);
  assert.equal(client.diffEvents({ ...base, running: true }, base).map((e) => e.kind).join(","), "success");
  assert.equal(
    client.diffEvents({ ...base, running: true }, { ...base, promptError: "boom" }).map((e) => e.kind).join(","),
    "error",
  );
  assert.match(client.whaleSvg("success"), /<svg/);
  assert.ok(client.LINES.error.length >= 5);
});

test("client: dmStyleFor maps kinds to the 11 approved styles", async () => {
  const client = await loadClient();
  assert.equal(client.dmStyleFor("host"), 2);
  assert.equal(client.dmStyleFor("user"), 3);
  assert.equal(client.dmStyleFor("success"), 4);
  assert.equal(client.dmStyleFor("error"), 9);
  assert.equal(client.dmStyleFor("audience", () => 0), 11); // rare neon
  const seen = new Set();
  let prev = 11;
  for (let i = 0; i < 40; i++) {
    const s = client.dmStyleFor("audience", () => 0.08 + (i % 10) / 11);
    assert.ok([1, 5, 6, 7, 8, 10].includes(s), `audience style ${s}`);
    assert.notEqual(s, prev, "no immediate repeat");
    seen.add(s);
    prev = s;
  }
  assert.ok(seen.size >= 4);
});

test("host: balance parsing and low/empty states", async () => {
  const host = await loadHost();
  const b = host.parseBalance({
    is_available: true,
    balance_infos: [
      { currency: "USD", total_balance: "1.00", granted_balance: "0", topped_up_balance: "1.00" },
      { currency: "CNY", total_balance: "110.00", granted_balance: "10.00", topped_up_balance: "100.00" },
    ],
  });
  assert.deepEqual(b, { isAvailable: true, currency: "CNY", total: 110, granted: 10, toppedUp: 100 });
  assert.equal(host.balanceStateOf(b), "ok");
  assert.equal(host.balanceStateOf({ ...b, total: 4.99 }), "low");
  assert.equal(host.balanceStateOf({ ...b, total: 5 }), "ok");
  assert.equal(host.balanceStateOf({ ...b, total: 0 }), "empty");
  assert.equal(host.balanceStateOf({ ...b, total: 50, isAvailable: false }), "empty");
  assert.equal(host.parseBalance(null), null);
  assert.equal(host.parseBalance({ balance_infos: [] }), null);
});

test("client: real-content summaries, truncation, secret scrubbing", async () => {
  const client = await loadClient();
  assert.equal(
    client.summarizeToolArgs("bash", JSON.stringify({ command: "ls -la ~/workspace" })),
    "ls -la ~/workspace",
  );
  assert.equal(
    client.summarizeToolArgs("read", JSON.stringify({ file_path: "/home/x/project/README.md" })),
    "README.md",
  );
  assert.equal(client.summarizeToolArgs("x", "not json"), "");
  assert.equal(
    client.summarizeToolArgs("apply_patch", JSON.stringify({
      input: "*** Begin Patch\n*** Add File: todo-app/todo.js\n+code\n*** Add File: todo-app/test.js\n+code\n*** End Patch",
    })),
    "todo.js、test.js",
  );
  const long = client.truncateText("主".repeat(100), 44);
  assert.equal(long.length, 44);
  assert.ok(long.endsWith("…"));
  assert.ok(!client.truncateText("key sk-abcdefgh12345678 end", 60).includes("abcdefgh"));
  assert.ok(!client.truncateText("api_key=supersecretvalue", 60).includes("supersecret"));
});

test("client: diffRealEvents emits tool/assistant/income/error summaries", async () => {
  const client = await loadClient();
  const prev = { sessionId: "s1", tools: [], assistants: [], tails: [], turnErrors: [] };
  const next = {
    sessionId: "s1",
    tools: [{ id: "c1", name: "bash", settled: false, isError: false, argSummary: "npm test", errorText: "" }],
    assistants: [{ id: "a1", status: "settled", turn: 1, text: "17 × 24 = 408" }],
    tails: [{ turn: 1, totalTokens: 1000, uncachedInputTokens: 800, cacheReadTokens: 100, outputTokens: 100, model: "deepseek-flash" }],
    turnErrors: [{ id: "e1", message: "HTTP 500" }],
  };
  const events = client.diffRealEvents(prev, next);
  assert.equal(events.map((e) => e.kind).join(","), "toolReal,assistantReal,income,errorReal");
  assert.match(events[0].text, /bash：npm test/);
  assert.match(events[1].text, /408/);
  // Settling transition and cross-session silence.
  const settled = { ...next, tools: [{ ...next.tools[0], settled: true }] };
  assert.equal(client.diffRealEvents(next, settled).map((e) => e.kind).join(","), "toolDoneReal");
  assert.equal(client.diffRealEvents(prev, { ...next, sessionId: "s2" }).length, 0);
});

test("client: income math with peak/off-peak pricing", async () => {
  const client = await loadClient();
  // 2026-12-28 is a Monday. 10:00 Beijing = 02:00 UTC (peak);
  // 20:00 Beijing = 12:00 UTC (off-peak).
  const peak = new Date("2026-12-28T02:00:00Z");
  const off = new Date("2026-12-28T12:00:00Z");
  assert.equal(client.isPeakTime(peak), true);
  assert.equal(client.isPeakTime(off), false);
  const usage = { uncachedInputTokens: 1_000_000, cacheReadTokens: 1_000_000, outputTokens: 1_000_000 };
  // flash peak: 2 + 0.04 + 8 = 10.04; off-peak half.
  assert.ok(Math.abs(client.costForUsage(usage, "deepseek-flash", peak) - 10.04) < 1e-9);
  assert.ok(Math.abs(client.costForUsage(usage, "deepseek-flash", off) - 5.02) < 1e-9);
  // pro peak: 9 + 0.3 + 27 = 36.3
  assert.ok(Math.abs(client.costForUsage(usage, "deepseek-v4-pro", peak) - 36.3) < 1e-9);
  const rec = client.incomeRecord("s1", { turn: 3, totalTokens: 10, uncachedInputTokens: 5, cacheReadTokens: 0, outputTokens: 5, model: "deepseek-flash" }, off);
  assert.equal(rec.id, "s1:3");
  assert.ok(rec.cost > 0);
  assert.equal(client.balanceStateOf({ total: 3, isAvailable: true }), "low");
  assert.equal(client.balanceStateOf({ total: 0, isAvailable: true }), "empty");
  assert.equal(client.balanceStateOf({ total: 9, isAvailable: true }), "ok");
});

test("client: bubbleKindForClick priority + random states, moneyParts", async () => {
  const c = await loadClient();
  assert.equal(c.bubbleKindForClick(null, true), "no_key");
  assert.equal(c.bubbleKindForClick({ code: "no_key" }, true), "no_key");
  assert.equal(c.bubbleKindForClick({ ok: false, code: "http_500" }, true), "error");
  const low = { ok: true, balance: { total: 3.21, toppedUp: 3.21, granted: 0, isAvailable: true } };
  assert.equal(c.bubbleKindForClick(low, true, () => 0.9), "warn");
  const empty = { ok: true, balance: { total: 0, toppedUp: 0, granted: 0, isAvailable: false } };
  assert.equal(c.bubbleKindForClick(empty, true, () => 0), "warn");
  const ok = { ok: true, balance: { total: 128.6, toppedUp: 100, granted: 28.6, isAvailable: true } };
  assert.equal(c.bubbleKindForClick(ok, true, () => 0.1), "balance");
  assert.equal(c.bubbleKindForClick(ok, true, () => 0.5), "income");
  assert.equal(c.bubbleKindForClick(ok, true, () => 0.9), "daily");
  assert.equal(c.bubbleKindForClick(ok, false, () => 0.9), "daily");
  assert.equal(c.moneyParts(128.6).number, "128.60");
  assert.equal(c.moneyParts(0.0022).number, "0.0022");
  // renderBubble: warn carries exact copy + top-up link; classes prefixed.
  const warn = JSON.stringify(c.renderBubble({ kind: "warn", balance: low.balance, seq: 1 }));
  assert.match(warn, /平台余额少于5块，充点钱再打赏吧/);
  assert.match(warn, /platform\.deepseek\.com\/top_up/);
  assert.match(warn, /dsh-whale-danmaku-bubble-warn/);
  const emptyB = JSON.stringify(c.renderBubble({ kind: "warn", balance: empty.balance, seq: 2 }));
  assert.match(emptyB, /钱包空空/);
  const bal = JSON.stringify(c.renderBubble({ kind: "balance", balance: ok.balance, seq: 3 }));
  assert.match(bal, /128\.60/);
  assert.match(bal, /充值金/);
  const inc = JSON.stringify(c.renderBubble({
    kind: "income", round: { cost: 0.0022, totalTokens: 19374 }, sessionTotal: 0.0022, seq: 4,
  }));
  assert.match(inc, /0\.0022/);
  assert.match(inc, /19,374/);
});

test("client: bubble auto-hide timing phases", async () => {
  const c = await loadClient();
  assert.equal(c.BUBBLE_VISIBLE_MS, 10000);
  assert.equal(c.bubblePhaseAt(0, 999999), "hidden");
  assert.equal(c.bubblePhaseAt(1000, 1000), "visible");
  assert.equal(c.bubblePhaseAt(1000, 10999), "visible");
  assert.equal(c.bubblePhaseAt(1000, 11000), "leaving");
  assert.equal(c.bubblePhaseAt(1000, 11000 + c.BUBBLE_LEAVE_MS - 1), "leaving");
  assert.equal(c.bubblePhaseAt(1000, 11000 + c.BUBBLE_LEAVE_MS), "hidden");
  const leaving = JSON.stringify(c.renderBubble({ kind: "daily", text: "hi", seq: 9, leaving: true }));
  assert.match(leaving, /dsh-whale-danmaku-bubble-leaving/);
});
