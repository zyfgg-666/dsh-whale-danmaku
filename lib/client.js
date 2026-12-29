/**
 * dsh-whale-danmaku client half: 鲸鱼弹幕直播间 overlay for DeepSeek Harness
 * Web UI. Hand-written factory-CJS browser bundle (no build step), following
 * the dual-face plugin contract: `shell.overlay` slot for the overlay and
 * `uiSession` / `uiSession.sessionStatus` for live agent state.
 *
 * Agent activity becomes danmaku: thinking, tool calls, errors, waiting for
 * the user and turn completion each fire original Chinese audience comments
 * across the top of the screen, while a blue whale
 * hosts from the corner with speech-bubble commentary. The agent can also
 * send its own danmaku through the host `whale_announce` tool (polled from
 * `/api/dsh-whale-danmaku/events`), and the user can post danmaku from the
 * whale panel.
 *
 * Whale artwork: project-approved SVG (assets/whale-sheet.svg), inlined unchanged.
 * Danmaku frames: project-approved 11 styles (assets/danmaku-11.html).
 * Speech bubble: project-approved 4-state design (assets/bubble.html).
 * Danmaku lines are original to this plugin.
 */

window.__ModuleLoader__.load({
  id: "dsh-whale-danmaku",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
    var React = require("react");

    var NS = "dsh-whale-danmaku";
    var VERSION = "0.2.3";
    var API_PREFIX = "/api/dsh-whale-danmaku";
    var SETTINGS_KEY = "dsh-whale-danmaku:settings";
    var INCOME_KEY = "dsh-whale-danmaku:income-rounds";
    var TOP_UP_URL = "https://platform.deepseek.com/top_up";

    // ── original danmaku lines, by event kind ─────────────────────────────
    var LINES = {
      thinking: [
        "主播开始思考了", "前方高能预警", "这题我会……吗", "弹幕护体",
        "脑子转起来了", "让我想想让我想想", "深海里传来智慧的声音",
      ],
      tool: [
        "主播开始干活了", "工具掏出来了", "这波操作我给满分", "手速可以啊",
        "开始整活", "专业团队上线", "这一手很稳",
      ],
      toolDone: [
        "干完了干完了", "这一步稳了", "可以可以", "进度+1", "丝滑",
      ],
      generating: [
        "开始输出了", "字幕组跟上", "这段要记笔记", "说得好", "继续继续",
      ],
      error: [
        "翻车了翻车了", "啊这", "主播别慌", "问题不大……吧", "弹幕快支招",
        "这波是意外", "稳住，我们能赢",
      ],
      waiting: [
        "主播在等你回话", "观众老爷请发言", "轮到你了", "别让主播等太久",
      ],
      success: [
        "666", "漂亮！", "收工收工", "这波我服", "主播牛的", "完美收官",
        "撒花撒花", "今天的直播值了",
      ],
      idle: [
        "主播摸鱼中", "海水好蓝", "蹲一个新任务", "直播间好安静",
      ],
    };

    var HOST_LINES = {
      idle: "欢迎来到鲸鱼直播间，今天想让我干点啥？",
      thinking: "容我潜下去想一想……",
      working: "看我操作，这就动手！",
      generating: "好嘞，我把想法说出来。",
      error: "咳咳，刚才那下不算，我们重来。",
      waiting: "我在这儿等你呢，说句话吧。",
      success: "搞定！感谢各位观众老爷捧场。",
    };

    function pick(list, rand) {
      var r = typeof rand === "function" ? rand() : Math.random();
      return list[Math.min(list.length - 1, Math.floor(r * list.length))];
    }

    // ── real-content summaries ────────────────────────────────────────────
    // Danmaku text derived from actual session activity (tool calls with
    // args, assistant output, errors, per-turn token usage) read from the
    // chat view snapshot. Everything is truncated and secret-scrubbed.
    function redactSecrets(text) {
      return String(text || "")
        .replace(/sk-[A-Za-z0-9_-]{8,}/g, "sk-***")
        .replace(/(api[_-]?key|token|password|secret)\s*[:=]\s*\S+/gi, "$1=***")
        .replace(/\b[A-Za-z0-9_-]{40,}\b/g, "***");
    }
    function truncateText(text, max) {
      var clean = redactSecrets(text).replace(/\s+/g, " ").trim();
      if (clean.length <= max) return clean;
      return clean.slice(0, Math.max(1, max - 1)) + "…";
    }
    function baseName(path) {
      var parts = String(path || "").split(/[\\/]/).filter(Boolean);
      return parts.length ? parts[parts.length - 1] : String(path || "");
    }
    var ARG_FIELDS = [
      "command", "cmd", "file_path", "path", "pattern", "query", "url",
      "text", "prompt", "description", "name", "title",
    ];
    /** Short human summary of a tool call's arguments. Pure. */
    function summarizeToolArgs(name, argsRaw, argsView) {
      var obj = null;
      if (typeof argsRaw === "string" && argsRaw.trim()) {
        try { obj = JSON.parse(argsRaw); } catch (_) { obj = null; }
      }
      if (obj && typeof obj === "object") {
        // apply_patch-style tools carry the whole patch in `input`; the
        // useful summary is which files it touches, not the key name.
        if (typeof obj.input === "string" && obj.input.includes("***")) {
          var files = [];
          var re = /\*\*\* (?:Add|Update|Delete) File: ([^\n]+)/g;
          var m;
          while ((m = re.exec(obj.input)) !== null) files.push(baseName(m[1].trim()));
          if (files.length) return truncateText(files.join("、"), 38);
        }
        for (var i = 0; i < ARG_FIELDS.length; i++) {
          var v = obj[ARG_FIELDS[i]];
          if (typeof v === "string" && v.trim()) {
            var shown = /path$/.test(ARG_FIELDS[i]) ? baseName(v) : v;
            return truncateText(shown, 38);
          }
        }
        var keys = Object.keys(obj);
        if (keys.length) return truncateText(keys.join("、"), 38);
        return "";
      }
      if (argsView && typeof argsView.text === "function") {
        for (var j = 0; j < ARG_FIELDS.length; j++) {
          try {
            var t = argsView.text(ARG_FIELDS[j]);
            if (typeof t === "string" && t.trim()) {
              return truncateText(/path$/.test(ARG_FIELDS[j]) ? baseName(t) : t, 38);
            }
          } catch (_) { /* partial args view */ }
        }
      }
      return "";
    }
    function assistantText(blocks) {
      if (!Array.isArray(blocks)) return "";
      var parts = [];
      blocks.forEach((b) => {
        if (b && b.kind === "text" && typeof b.text === "string") parts.push(b.text);
      });
      return parts.join(" ");
    }

    // ── live income （直播收入） ─────────────────────────────────────────────
    // Per-turn token usage is exact provider accounting from the chat
    // snapshot (turn-tail tokenUsage). CNY conversion uses DeepSeek official
    // list prices (per 1M tokens, peak = weekday 09-12/14-18 Beijing,
    // off-peak half; holidays not modelled) so money figures are 估算.
    var PRICING = {
      flash: { peak: { hit: 0.04, miss: 2, out: 8 }, off: { hit: 0.02, miss: 1, out: 4 } },
      pro: { peak: { hit: 0.3, miss: 9, out: 27 }, off: { hit: 0.15, miss: 4.5, out: 13.5 } },
    };
    function isPeakTime(date) {
      var d = date && typeof date.getTime === "function" ? date : new Date();
      // Beijing time = UTC+8, no DST.
      var bj = new Date(d.getTime() + (8 * 60 + d.getTimezoneOffset()) * 60000);
      var day = bj.getDay();
      if (day === 0 || day === 6) return false;
      var h = bj.getHours();
      return (h >= 9 && h < 12) || (h >= 14 && h < 18);
    }
    function pricingTier(model) {
      return /pro/i.test(String(model || "")) ? "pro" : "flash";
    }
    /** CNY cost estimate for one turn's usage. Pure. */
    function costForUsage(usage, model, date) {
      if (!usage) return 0;
      var rate = PRICING[pricingTier(model)][isPeakTime(date) ? "peak" : "off"];
      var uncached = Number(usage.uncachedInputTokens) || 0;
      var cacheRead = Number(usage.cacheReadTokens) || 0;
      var output = Number(usage.outputTokens) || 0;
      return (uncached * rate.miss + cacheRead * rate.hit + output * rate.out) / 1e6;
    }
    function fmtMoney(n) {
      var v = Number(n) || 0;
      if (v !== 0 && Math.abs(v) < 0.01) return "¥" + v.toFixed(4);
      return "¥" + v.toFixed(2);
    }
    /** Balance state from host /balance payload. Pure. */
    function balanceStateOf(balance) {
      if (!balance) return "unknown";
      if (balance.isAvailable === false || !(Number(balance.total) > 0)) return "empty";
      if (Number(balance.total) < 5) return "low";
      return "ok";
    }

    /** Split a CNY amount for the bubble's big-number row. Pure. */
    function moneyParts(n) {
      var v = Number(n) || 0;
      var abs = Math.abs(v);
      return {
        sign: v < 0 ? "-" : "",
        number: abs !== 0 && abs < 0.01 ? abs.toFixed(4) : abs.toFixed(2),
      };
    }
    /**
     * Which bubble a whale click shows. Pure.
     * info: host /balance payload (or null); hasRound: income ledger non-empty.
     * Low/empty balance and missing key take priority; otherwise random
     * among balance / income / daily.
     */
    function bubbleKindForClick(info, hasRound, rand) {
      if (!info || info.code === "no_key") return "no_key";
      if (!info.ok || !info.balance) return "error";
      var st = balanceStateOf(info.balance);
      if (st === "empty" || st === "low") return "warn";
      var r = typeof rand === "function" ? rand() : Math.random();
      if (!hasRound) return r < 0.5 ? "balance" : "daily";
      return r < 1 / 3 ? "balance" : r < 2 / 3 ? "income" : "daily";
    }

    // Bubble visibility: shown only on a trigger/click, auto-hides after
    // BUBBLE_VISIBLE_MS (plus a short leave animation), stays hidden idle.
    var BUBBLE_VISIBLE_MS = 10000;
    var BUBBLE_LEAVE_MS = 350;
    /** Bubble phase at `now` for a bubble shown at `shownAt`. Pure. */
    function bubblePhaseAt(shownAt, now) {
      if (!shownAt) return "hidden";
      var age = now - shownAt;
      if (age < BUBBLE_VISIBLE_MS) return "visible";
      if (age < BUBBLE_VISIBLE_MS + BUBBLE_LEAVE_MS) return "leaving";
      return "hidden";
    }

    // ── live session projection (uiSession contract) ──────────────────────
    var EMPTY_LIVE = Object.freeze({
      sessionId: undefined,
      running: false,
      promptError: null,
      pendingInteraction: null,
      runningCalls: null,
      partial: null,
      turnEndSeq: 0,
      completionUnread: false,
      // Real activity extracted from the chat view snapshot.
      tools: [],
      assistants: [],
      tails: [],
      turnErrors: [],
      activityDigest: "",
    });

    var liveBus = {
      current: EMPTY_LIVE,
      listeners: new Set(),
      subscribe(fn) {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
      },
      set(value) {
        var a = this.current;
        if (
          a.sessionId === value.sessionId && a.running === value.running &&
          a.promptError === value.promptError &&
          a.pendingInteraction === value.pendingInteraction &&
          a.runningCalls === value.runningCalls && a.partial === value.partial &&
          a.turnEndSeq === value.turnEndSeq &&
          a.completionUnread === value.completionUnread &&
          a.activityDigest === value.activityDigest
        ) return;
        this.current = value;
        for (const fn of Array.from(this.listeners)) fn();
      },
      reset() {
        if (this.current === EMPTY_LIVE) return;
        this.current = EMPTY_LIVE;
        for (const fn of Array.from(this.listeners)) fn();
      },
    };

    function readLiveSession(uiSession) {
      if (!uiSession) return EMPTY_LIVE;
      var current = uiSession.current && typeof uiSession.current.getSnapshot === "function"
        ? uiSession.current.getSnapshot() : null;
      var hooks = current && current.hooks ? current.hooks : {};
      var session = hooks.session && typeof hooks.session.getSnapshot === "function"
        ? hooks.session.getSnapshot() : null;
      var conversation = hooks.conversation && typeof hooks.conversation.getSnapshot === "function"
        ? hooks.conversation.getSnapshot() : null;
      var sessionId = current && current.props ? current.props.sessionId : undefined;
      var statuses = uiSession.sessionStatus && typeof uiSession.sessionStatus.getSnapshot === "function"
        ? uiSession.sessionStatus.getSnapshot() : null;
      var status = sessionId !== undefined && statuses && typeof statuses.get === "function"
        ? statuses.get(sessionId) : undefined;
      var turnEnds = conversation ? conversation.turnEnds : null;
      var activity = extractActivity(conversation);
      return {
        sessionId: sessionId,
        running: Boolean(session && session.running === true) ||
          Boolean(status && status.running === true) ||
          Boolean(conversation && conversation.running === true),
        promptError: session ? (session.promptError ?? session.lastAgentError ?? null) : null,
        pendingInteraction: status ? (status.pendingInteraction ?? null) : null,
        runningCalls: conversation ? conversation.runningCalls : null,
        partial: conversation ? conversation.partial : null,
        turnEndSeq: turnEnds && typeof turnEnds.size === "number" ? turnEnds.size : 0,
        completionUnread: Boolean(status && status.completionUnread),
        tools: activity.tools,
        assistants: activity.assistants,
        tails: activity.tails,
        turnErrors: activity.turnErrors,
        activityDigest: activity.digest,
      };
    }

    /**
     * Pull real activity out of the conversation snapshot's chat view:
     * tool-call nodes (name/args/settled/error), assistant-step nodes
     * (status/text), turn-tail nodes (exact per-turn token usage) and
     * turn-error nodes. Defensive: any shape mismatch yields empty lists.
     */
    function extractActivity(conversation) {
      var empty = { tools: [], assistants: [], tails: [], turnErrors: [], digest: "" };
      try {
        var chat = conversation && conversation.views &&
          typeof conversation.views.get === "function"
          ? conversation.views.get("chat") : null;
        if (!chat || !chat.nodes || typeof chat.nodes.values !== "function") return empty;
        var tools = [];
        var assistants = [];
        var tails = [];
        var turnErrors = [];
        chat.nodes.values().forEach((node) => {
          if (!node || !node.data) return;
          if (node.kind === "tool-call" && node.data.root) {
            var root = node.data.root;
            var settled = root.kind === "tool-result";
            tools.push({
              id: String(root.callId || node.key || node.id || ""),
              name: root.name || (root.call && root.call.name) || "tool",
              settled: settled,
              isError: Boolean(root.isError),
              argSummary: summarizeToolArgs(
                root.name,
                root.argsRaw || (root.call && root.call.argsRaw),
                root.args,
              ),
              errorText: root.error
                ? truncateText(root.error.reason || root.error.code || root.error.name || "", 40)
                : "",
            });
          } else if (node.kind === "assistant-step") {
            assistants.push({
              id: String(node.key || node.id || ""),
              status: node.data.status || "",
              turn: node.data.turn,
              text: truncateText(assistantText(node.data.blocks), 60),
            });
          } else if (node.kind === "turn-tail" && node.data.tokenUsage) {
            var usage = node.data.tokenUsage;
            var route = usage.routes && usage.routes[0] ? usage.routes[0] : null;
            tails.push({
              turn: node.data.turn,
              totalTokens: Number(usage.totalTokens) || 0,
              uncachedInputTokens: Number(usage.uncachedInputTokens) || 0,
              cacheReadTokens: Number(usage.cacheReadTokens) || 0,
              outputTokens: Number(usage.outputTokens) || 0,
              model: route ? route.model : "",
            });
          } else if (node.kind === "turn-error") {
            turnErrors.push({
              id: String(node.key || node.id || node.data.seq || ""),
              message: truncateText(node.data.message || node.data.code || "", 50),
            });
          }
        });
        var digest = [
          tools.map((t) => t.id + ":" + (t.settled ? (t.isError ? "e" : "d") : "r")).join(","),
          assistants.map((a) => a.id + ":" + a.status + ":" + a.text.length).join(","),
          tails.map((t) => t.turn + ":" + t.totalTokens).join(","),
          turnErrors.map((e) => e.id).join(","),
        ].join("|");
        return { tools: tools, assistants: assistants, tails: tails, turnErrors: turnErrors, digest: digest };
      } catch (_) {
        return empty;
      }
    }

    function connectLiveSession(uiSession) {
      if (!uiSession || !uiSession.current || typeof uiSession.current.subscribe !== "function") {
        return () => {};
      }
      var offs = [];
      var currentOff = null;
      var push = () => liveBus.set(readLiveSession(uiSession));
      var unbind = () => {
        while (offs.length > 0) {
          var off = offs.pop();
          try { off(); } catch (_) { /* already released */ }
        }
      };
      var bind = () => {
        unbind();
        var current = typeof uiSession.current.getSnapshot === "function"
          ? uiSession.current.getSnapshot() : null;
        var hooks = current && current.hooks ? current.hooks : {};
        for (const name of ["session", "conversation"]) {
          var source = hooks[name];
          if (source && typeof source.subscribe === "function") offs.push(source.subscribe(push));
        }
        if (uiSession.sessionStatus && typeof uiSession.sessionStatus.subscribe === "function") {
          offs.push(uiSession.sessionStatus.subscribe(push));
        }
        push();
      };
      currentOff = uiSession.current.subscribe(bind);
      bind();
      return () => {
        unbind();
        if (typeof currentOff === "function") currentOff();
        liveBus.reset();
      };
    }

    /** Derive the whale's host state from a live snapshot. Pure. */
    function deriveState(live) {
      if (!live) return "idle";
      if (live.promptError) return "error";
      if (live.pendingInteraction) return "waiting";
      if (live.runningCalls && live.runningCalls.length > 0) return "working";
      if (live.partial) return "generating";
      if (live.running) return "thinking";
      return "idle";
    }

    /**
     * Diff two live snapshots into danmaku events. Pure.
     * Returns [{kind, text?}] — text filled by caller for tool names.
     */
    function diffEvents(prev, next) {
      var events = [];
      if (!prev || !next) return events;
      // A brand-new session appears already running on its first prompt;
      // that still counts as thinking. Other cross-session diffs are noise.
      if (prev.sessionId !== next.sessionId) {
        if (!prev.running && next.running) events.push({ kind: "thinking" });
        return events;
      }
      if (!prev.running && next.running) events.push({ kind: "thinking" });
      var prevCalls = new Map((prev.runningCalls || []).map((c) => [c.callId, c]));
      var nextCalls = new Map((next.runningCalls || []).map((c) => [c.callId, c]));
      for (const [id, call] of nextCalls) {
        if (!prevCalls.has(id)) events.push({ kind: "tool", tool: call.name });
      }
      for (const id of prevCalls.keys()) {
        if (!nextCalls.has(id)) events.push({ kind: "toolDone" });
      }
      if (!prev.partial && next.partial) events.push({ kind: "generating" });
      if (!prev.promptError && next.promptError) events.push({ kind: "error" });
      if (!prev.pendingInteraction && next.pendingInteraction) events.push({ kind: "waiting" });
      // DSH 0.4 conversation snapshot has no turnEnds; a running->idle
      // transition without an error is the turn completing successfully.
      if (!next.promptError &&
          (next.turnEndSeq > prev.turnEndSeq || (prev.running && !next.running))) {
        events.push({ kind: "success" });
      }
      return events;
    }

    /**
     * Diff real activity between snapshots into summary danmaku events.
     * Pure. Kinds: toolReal / toolDoneReal / assistantReal / income / errorReal.
     * Caller suppresses the first snapshot per session (history baseline).
     */
    function diffRealEvents(prev, next) {
      var events = [];
      if (!prev || !next || prev.sessionId !== next.sessionId) return events;
      var prevTools = new Map((prev.tools || []).map((t) => [t.id, t]));
      (next.tools || []).forEach((t) => {
        var before = prevTools.get(t.id);
        if (!before) {
          events.push({
            kind: "toolReal",
            text: "主播正在用 " + t.name + (t.argSummary ? "：" + t.argSummary : ""),
          });
          if (t.settled) {
            events.push({
              kind: t.isError ? "errorReal" : "toolDoneReal",
              text: t.isError
                ? t.name + " 翻车了" + (t.errorText ? "：" + t.errorText : "")
                : t.name + " 搞定了",
            });
          }
        } else if (!before.settled && t.settled) {
          events.push({
            kind: t.isError ? "errorReal" : "toolDoneReal",
            text: t.isError
              ? t.name + " 翻车了" + (t.errorText ? "：" + t.errorText : "")
              : t.name + " 搞定了" + (t.argSummary ? "：" + t.argSummary : ""),
          });
        }
      });
      var prevAssistants = new Map((prev.assistants || []).map((a) => [a.id, a]));
      (next.assistants || []).forEach((a) => {
        var before = prevAssistants.get(a.id);
        var wasSettled = before && before.status === "settled";
        if (a.status === "settled" && !wasSettled && a.text) {
          events.push({ kind: "assistantReal", text: "主播说：" + truncateText(a.text, 44) });
        }
      });
      var prevTurns = new Set((prev.tails || []).map((t) => t.turn));
      (next.tails || []).forEach((t) => {
        if (!prevTurns.has(t.turn)) events.push({ kind: "income", tail: t });
      });
      var prevErrors = new Set((prev.turnErrors || []).map((e) => e.id));
      (next.turnErrors || []).forEach((e) => {
        if (!prevErrors.has(e.id) && e.message) {
          events.push({ kind: "errorReal", text: "报错了：" + e.message });
        }
      });
      return events;
    }

    // ── income ledger (localStorage) ──────────────────────────────────────
    // The whale remembers every round's 直播收入 across page reloads.
    function loadIncomeRounds() {
      try {
        var raw = typeof localStorage !== "undefined" && localStorage.getItem(INCOME_KEY);
        var parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed.filter((r) => r && r.id) : [];
      } catch (_) {
        return [];
      }
    }
    function saveIncomeRounds(rounds) {
      try {
        if (typeof localStorage !== "undefined") {
          localStorage.setItem(INCOME_KEY, JSON.stringify(rounds.slice(-100)));
        }
      } catch (_) { /* private mode etc. */ }
    }
    /** Build one income record from a turn-tail usage. Pure. */
    function incomeRecord(sessionId, tail, date) {
      var cost = costForUsage(tail, tail.model, date);
      return {
        id: String(sessionId || "?") + ":" + tail.turn,
        sessionId: sessionId || null,
        turn: tail.turn,
        model: tail.model || "",
        totalTokens: tail.totalTokens,
        uncachedInputTokens: tail.uncachedInputTokens,
        cacheReadTokens: tail.cacheReadTokens,
        outputTokens: tail.outputTokens,
        cost: cost,
        at: (date && typeof date.getTime === "function" ? date : new Date()).getTime(),
      };
    }

    // ── settings (localStorage) ───────────────────────────────────────────
    function loadSettings() {
      var fallback = { enabled: true, density: "mid", speed: 1 };
      try {
        var raw = typeof localStorage !== "undefined" && localStorage.getItem(SETTINGS_KEY);
        if (!raw) return fallback;
        var parsed = JSON.parse(raw);
        return {
          enabled: parsed.enabled !== false,
          density: ["low", "mid", "high"].includes(parsed.density) ? parsed.density : "mid",
          speed: [0.7, 1, 1.4].includes(parsed.speed) ? parsed.speed : 1,
        };
      } catch (_) {
        return fallback;
      }
    }
    function saveSettings(s) {
      try {
        if (typeof localStorage !== "undefined") localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
      } catch (_) { /* private mode etc. */ }
    }

    // ── whale artwork (project-approved SVG, paths/colors unchanged from
    // assets/whale-sheet.svg; inlined without defs/use to avoid id clashes,
    // origin-centered coords fitted via viewBox) ─────────────────────────
    var WHALE_BODY =
      '<g stroke="#173E82" stroke-width="0.95" stroke-linecap="round" stroke-linejoin="round"> <path d="M 11.2,5.1 C ' +
      '14.7,5.65 17.65,3.55 18.25,0.15 C 16.75,-0.65 15.85,-2.35 15.95,-4.25 C 15.99,-5.38 16.35,-6.65 16.89,-7.12 C ' +
      '17.35,-7.52 18.23,-7.05 18.9,-6.54 C 20.18,-5.57 20.83,-3.92 20.52,-2.15 C 21.38,-3.19 22.72,-3.74 24.02,-3.61' +
      ' C 24.84,-3.53 25.12,-3.15 24.98,-2.38 C 24.68,-0.42 23.26,1.08 21.04,1.22 C 20.57,5.78 17.65,9.57 12.3,10.65 ' +
      'C 10.82,9.23 10.43,7.04 11.2,5.1 Z" fill="#347EF0" /> <path d="M 20.52,-2.15 C 20.09,-1.55 19.91,-0.88 19.94,-' +
      '0.24" fill="none" stroke-width="0.65" /> <path d="M 17.13,-5.75 C 17.08,-4.78 17.26,-3.96 17.66,-3.25" fill="n' +
      'one" stroke="#83BDFF" stroke-width="0.72" /> <path d="M 23.68,-2.46 C 23.02,-2.47 22.42,-2.23 21.98,-1.88" fil' +
      'l="none" stroke="#83BDFF" stroke-width="0.65" /> </g><g stroke="#173E82" stroke-width="0.92" stroke-linecap="r' +
      'ound" stroke-linejoin="round"> <path d="M -1.34,-12.15 C -1.28,-14.25 -1.83,-15.35 -3.34,-15.84 C -4.63,-16.26' +
      ' -5.45,-17.17 -5.31,-18.34 C -5.16,-19.63 -3.95,-20.25 -2.83,-19.94 C -1.35,-19.54 -0.52,-17.96 -0.17,-16.15 C' +
      ' 0.26,-18.15 1.29,-20.05 2.97,-20.68 C 4.29,-21.17 5.55,-20.49 5.76,-19.25 C 5.97,-18.05 5.14,-17.02 3.86,-16.' +
      '62 C 2.01,-16.05 1.17,-14.64 1.24,-12.15 C 0.55,-11.72 -0.62,-11.72 -1.34,-12.15 Z" fill="#79D8FF" /> <path d=' +
      '"M -4.13,-18.23 C -4.08,-18.77 -3.57,-19.03 -3.08,-18.84" fill="none" stroke="#E7FAFF" stroke-width="0.76" /> ' +
      '<path d="M 2.76,-19.26 C 3.35,-19.83 4.13,-19.81 4.48,-19.28" fill="none" stroke="#E7FAFF" stroke-width="0.8" ' +
      '/> </g><g stroke="#173E82" stroke-width="0.94" stroke-linecap="round" stroke-linejoin="round"> <path d="M -10.' +
      '15,10.55 C -10.93,11.98 -11.15,14.05 -10.03,15.32 C -8.89,16.62 -6.25,16.81 -4.82,15.62 C -3.95,14.9 -3.75,13.' +
      '72 -4.08,12.55 C -5.48,11.32 -8.22,10.57 -10.15,10.55 Z" fill="#347EF0" /> <path d="M 10.15,10.55 C 10.93,11.9' +
      '8 11.15,14.05 10.03,15.32 C 8.89,16.62 6.25,16.81 4.82,15.62 C 3.95,14.9 3.75,13.72 4.08,12.55 C 5.48,11.32 8.' +
      '22,10.57 10.15,10.55 Z" fill="#347EF0" /> <path d="M -9.42,14.1 C -8.96,14.95 -7.87,15.15 -7.07,14.89 M 9.42,1' +
      '4.1 C 8.96,14.95 7.87,15.15 7.07,14.89" fill="none" stroke="#75B3FF" stroke-width="0.65" /> </g><path d="M -0.' +
      '15,-13.25 C 4.63,-13.38 9.22,-12.14 12.28,-9.52 C 15.13,-7.09 16.52,-3.69 16.47,0.09 C 16.44,3.7 15.34,7.12 12' +
      '.99,9.59 C 10.15,12.58 5.65,14.04 0.13,14.12 C -5.22,14.21 -9.96,12.86 -12.97,9.92 C -15.42,7.52 -16.61,4.12 -' +
      '16.65,0.47 C -16.71,-3.43 -15.46,-6.83 -12.74,-9.37 C -9.68,-12.21 -5.05,-13.14 -0.15,-13.25 Z" fill="#347EF0"' +
      ' /><g> <path d="M -14.37,8.13 C -12.51,7.54 -11.02,7.08 -9.51,6.44 C -6.84,5.3 -4.22,4.66 -0.2,4.66 C 3.74,4.6' +
      '6 6.52,5.23 9.14,6.35 C 10.91,7.11 12.72,7.62 14.34,7.84 C 13.92,8.53 13.49,9.09 12.99,9.59 C 10.15,12.58 5.65' +
      ',14.04 0.13,14.12 C -5.22,14.21 -9.96,12.86 -12.97,9.92 C -13.49,9.41 -13.96,8.81 -14.37,8.13 Z" fill="#F4F7FF' +
      '" /> <path d="M -8.8,11.35 C -6.4,12.67 -3.1,13.16 0.15,13.12 C 3.57,13.08 6.65,12.56 8.81,11.41 C 6.32,12.12 ' +
      '3.3,12.42 0.08,12.44 C -3.25,12.49 -6.37,12.14 -8.8,11.35 Z" fill="#DFECFF" /> </g><g> <path d="M -11.76,-7.09' +
      ' C -10.71,-8.76 -8.64,-10.01 -6.66,-10.35 C -5.79,-10.5 -5.28,-10.19 -5.34,-9.68 C -5.4,-9.19 -6.06,-8.98 -6.8' +
      '6,-8.74 C -8.31,-8.32 -9.53,-7.57 -10.57,-6.58 C -11.29,-5.89 -12.2,-6.37 -11.76,-7.09 Z" fill="#A6D5FF" /> <p' +
      'ath d="M -3.88,-10.44 C -3.45,-10.87 -2.69,-10.83 -2.43,-10.37 C -2.15,-9.86 -2.62,-9.37 -3.25,-9.37 C -3.86,-' +
      '9.36 -4.26,-10.01 -3.88,-10.44 Z" fill="#D5EDFF" /> <path d="M -10.73,-7.72 C -9.9,-8.52 -8.92,-9.06 -7.89,-9.' +
      '38" fill="none" stroke="#E1F3FF" stroke-width="0.55" stroke-linecap="round" /> </g><path d="M -0.15,-13.25 C 4' +
      '.63,-13.38 9.22,-12.14 12.28,-9.52 C 15.13,-7.09 16.52,-3.69 16.47,0.09 C 16.44,3.7 15.34,7.12 12.99,9.59 C 10' +
      '.15,12.58 5.65,14.04 0.13,14.12 C -5.22,14.21 -9.96,12.86 -12.97,9.92 C -15.42,7.52 -16.61,4.12 -16.65,0.47 C ' +
      '-16.71,-3.43 -15.46,-6.83 -12.74,-9.37 C -9.68,-12.21 -5.05,-13.14 -0.15,-13.25 Z" fill="none" stroke="#173E82' +
      '" stroke-width="1.05" stroke-linecap="round" stroke-linejoin="round" /><g stroke="#173E82" stroke-width="0.94"' +
      ' stroke-linecap="round" stroke-linejoin="round"> <path d="M -15.71,2.55 C -17.41,3.04 -18.96,4.66 -19.17,6.33 ' +
      'C -19.37,7.91 -18.64,9.23 -17.25,9.64 C -15.66,10.12 -13.68,9.27 -12.83,7.77 C -12.34,6.91 -12.22,6.02 -12.41,' +
      '5.38" fill="#347EF0" /> <path d="M 15.53,2.55 C 17.23,3.04 18.78,4.66 18.99,6.33 C 19.19,7.91 18.46,9.23 17.07' +
      ',9.64 C 15.48,10.12 13.5,9.27 12.65,7.77 C 12.16,6.91 12.04,6.02 12.23,5.38" fill="#347EF0" /> <path d="M -17.' +
      '91,6.67 C -17.92,7.61 -17.37,8.24 -16.54,8.32 M 17.73,6.67 C 17.74,7.61 17.19,8.24 16.36,8.32" fill="none" str' +
      'oke="#80B9FF" stroke-width="0.75" /> </g><g> <ellipse cx="-10.42" cy="3.05" rx="2.65" ry="1.48" fill="#FFB1C8"' +
      ' /> <ellipse cx="10.24" cy="3.05" rx="2.65" ry="1.48" fill="#FFB1C8" /> <g fill="none" stroke="#F27E9F" stroke' +
      '-width="0.55" stroke-linecap="round"> <path d="M -11.17,2.65 L -11.48,3.45 M -9.83,2.65 L -10.14,3.45" /> <pat' +
      'h d="M 9.49,2.65 L 9.18,3.45 M 10.83,2.65 L 10.52,3.45" /> </g> </g>';
    var WHALE_FACE = {
      normal:
        '<g> <g fill="#102E62"><ellipse cx="-6.22" cy="-0.68" rx="2.38" ry="2.68" /><ellipse cx="6.04" cy="-0.68" rx="2' +
      '.38" ry="2.68" /></g> <g fill="#FFFFFF"><circle cx="-6.93" cy="-1.63" r="0.9" /><circle cx="5.33" cy="-1.63" r' +
      '="0.9" /></g> <g fill="#A9DDFF"><circle cx="-5.45" cy="0.35" r="0.43" /><circle cx="6.81" cy="0.35" r="0.43" /' +
      '></g> </g><g stroke-linecap="round" stroke-linejoin="round"> <path d="M -3.05,2.16 C -2.08,2.66 -1.08,2.83 -0.' +
      '09,2.83 C 0.9,2.83 1.9,2.66 2.87,2.16 C 3.27,1.96 3.56,2.24 3.49,2.7 C 3.16,4.95 1.8,6.58 -0.09,6.58 C -1.98,6' +
      '.58 -3.34,4.95 -3.67,2.7 C -3.74,2.24 -3.45,1.96 -3.05,2.16 Z" fill="#502E50" stroke="#102E62" stroke-width="0' +
      '.82" /> <path d="M -2.47,4.76 C -1.95,4.12 -1.02,3.95 -0.09,4 C 0.84,3.95 1.77,4.12 2.29,4.76 C 1.73,5.67 0.93' +
      ',6.13 -0.09,6.13 C -1.11,6.13 -1.91,5.67 -2.47,4.76 Z" fill="#FF8FA9" /> </g>',
      success:
        '<g fill="none" stroke="#102E62" stroke-width="1.48" stroke-linecap="round" stroke-linejoin="round"> <path d="M' +
      ' -8.86,0.31 C -8.61,-1.46 -7.55,-2.62 -6.22,-2.62 C -4.89,-2.62 -3.83,-1.46 -3.58,0.31" /> <path d="M 3.4,0.31' +
      ' C 3.65,-1.46 4.71,-2.62 6.04,-2.62 C 7.37,-2.62 8.43,-1.46 8.68,0.31" /> </g><g stroke-linecap="round" stroke' +
      '-linejoin="round"> <path d="M -4.11,1.68 C -2.86,2.14 -1.46,2.34 -0.09,2.34 C 1.28,2.34 2.68,2.14 3.93,1.68 C ' +
      '4.42,1.5 4.79,1.79 4.66,2.4 C 4.27,5.25 2.42,7.72 -0.09,7.72 C -2.6,7.72 -4.45,5.25 -4.84,2.4 C -4.97,1.79 -4.' +
      '6,1.5 -4.11,1.68 Z" fill="#502E50" stroke="#102E62" stroke-width="0.88" /> <path d="M -3.26,5.09 C -2.49,4.17 ' +
      '-1.31,3.99 -0.09,4.09 C 1.13,3.99 2.31,4.17 3.08,5.09 C 2.32,6.44 1.19,7.22 -0.09,7.22 C -1.37,7.22 -2.5,6.44 ' +
      '-3.26,5.09 Z" fill="#FF8FA9" /> <path d="M -1.63,5.01 C -1.12,4.8 -0.58,4.77 -0.09,4.81" fill="none" stroke="#' +
      'FFC1D0" stroke-width="0.49" /> </g>',
      error:
        '<g fill="none" stroke="#102E62" stroke-width="1.52" stroke-linecap="round" stroke-linejoin="round"> <path d="M' +
      ' -8.24,-2.71 L -4.2,1.33 M -4.2,-2.71 L -8.24,1.33" /> <path d="M 4.02,-2.71 L 8.06,1.33 M 8.06,-2.71 L 4.02,1' +
      '.33" /> </g><g> <path d="M -2.83,5.42 C -2.37,4.09 -1.32,3.48 -0.09,3.48 C 1.14,3.48 2.19,4.09 2.65,5.42" fill' +
      '="none" stroke="#102E62" stroke-width="1.08" stroke-linecap="round" stroke-linejoin="round" /> </g><g stroke="' +
      '#173E82" stroke-width="0.78" stroke-linecap="round" stroke-linejoin="round"> <path d="M 12.99,-17.04 C 13.71,-' +
      '16.15 15.34,-14.03 15.23,-12.64 C 15.15,-11.45 14.26,-10.62 13.08,-10.65 C 11.88,-10.68 11.06,-11.55 11.1,-12.' +
      '7 C 11.16,-14.07 12.19,-15.92 12.99,-17.04 Z" fill="#81DCFF" /> <path d="M 18.03,-13.92 C 18.62,-13.19 19.75,-' +
      '11.68 19.67,-10.68 C 19.6,-9.83 18.99,-9.23 18.12,-9.24 C 17.25,-9.26 16.64,-9.91 16.69,-10.75 C 16.75,-11.77 ' +
      '17.47,-13.08 18.03,-13.92 Z" fill="#81DCFF" /> <path d="M 12.16,-12.9 C 12.03,-12.39 12.31,-11.99 12.73,-11.86' +
      ' M 17.53,-10.85 C 17.48,-10.51 17.65,-10.28 17.94,-10.18" fill="none" stroke="#FFFFFF" stroke-width="0.55" /> ' +
      '</g>',
    };
    function whaleSvg(state) {
      var face = state === "success" ? WHALE_FACE.success
        : state === "error" ? WHALE_FACE.error
        : WHALE_FACE.normal;
      return '<svg viewBox="-21 -23 48 42" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'
        + WHALE_BODY + face + "</svg>";
    }

    // ── 11 danmaku styles (project-approved, assets/danmaku-11.html;
    // declarations/icons unchanged, class names namespaced; the chip is
    // nested inside the flying wrapper so dm-pop scale never fights the
    // flight translateX) ────────────────────────────────────────────────
    var DM_ICONS = {
      1: '<svg class="dsh-whale-danmaku-dm-icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" aria-hi' +
        'dden="true"> <path d="M11.98 11.65 C10.63 7.21 7.18 4.27 2.78 3.78 C1.85 3.68 1.32 4.15 1.41 5.12 C1.82 10.13 ' +
        '4.76 13.72 9.52 14.15 C10.02 16.68 9.43 18.43 8.45 20.13 C9.68 20.92 10.85 21.27 12 21.27 C13.15 21.27 14.32 2' +
        '0.92 15.55 20.13 C14.57 18.43 13.98 16.68 14.48 14.15 C19.24 13.72 22.18 10.13 22.59 5.12 C22.68 4.15 22.15 3.' +
        '68 21.22 3.78 C16.82 4.27 13.37 7.21 11.98 11.65Z" fill="currentColor"/> <path d="M4.35 6.36 C6.19 6.79 7.66 7' +
        '.78 8.69 9.24 M19.65 6.36 C17.81 6.79 16.34 7.78 15.31 9.24" stroke="#d8f2ff" stroke-width="1.5" stroke-lineca' +
        'p="round"/> </svg>',
      2: '<svg class="dsh-whale-danmaku-dm-icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" aria-hi' +
        'dden="true"> <path d="M2.5 7.5 L7.8 11 L12 4.5 L16.2 11 L21.5 7.5 L19.4 17.5 H4.6Z" fill="currentColor" stroke' +
        '="#ffe696" stroke-width="1" stroke-linejoin="round"/> <path d="M5 20H19" stroke="currentColor" stroke-width="2' +
        '.2" stroke-linecap="round"/> <circle cx="2.5" cy="6.5" r="1.6" fill="#ffe89b"/> <circle cx="12" cy="3.5" r="1.' +
        '8" fill="#fff0b1"/> <circle cx="21.5" cy="6.5" r="1.6" fill="#ffe89b"/> <path d="M12 11.4L14 13.6L12 15.8L10 1' +
        '3.6Z" fill="#fff5cd"/> </svg>',
      3: '<svg class="dsh-whale-danmaku-dm-icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" aria-hi' +
        'dden="true"> <circle cx="12" cy="12" r="10.5" fill="currentColor"/> <path d="M6.8 12.2L10.3 15.7L17.4 8.6" str' +
        'oke="#064e3b" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/> </svg>',
      10: '<svg class="dsh-whale-danmaku-dm-icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke=' +
        '"currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"> <path d="' +
        'M12 1.5V22.5 M2.9 6.75L21.1 17.25 M2.9 17.25L21.1 6.75"/> <path d="M9.2 3.7L12 6.2L14.8 3.7 M9.2 20.3L12 17.8L' +
        '14.8 20.3"/> <path d="M6.2 5.2L7 8.9L3.3 10 M17.8 18.8L17 15.1L20.7 14"/> <path d="M3.3 14L7 15.1L6.2 18.8 M20' +
        '.7 10L17 8.9L17.8 5.2"/> <path d="M12 9.2 L14.4 10.6 V13.4 L12 14.8 L9.6 13.4 V10.6Z" fill="#e2faff" stroke-wi' +
        'dth="1.2"/> </svg>',
    };
    var DM_CSS =
      '.dsh-whale-danmaku-dm-chip{position:relative;display:inline-flex;align-items:center;justify-content:center;flex-s' +
      'hrink:0;gap:7px;width:fit-content;box-sizing:border-box;padding:7px 15px;font-family:"PingFang SC","Microsoft ' +
      'YaHei","Noto Sans SC",Arial,sans-serif;font-size:15px;font-weight:600;line-height:1.4;letter-spacing:.3px;whit' +
      'e-space:nowrap;vertical-align:middle;user-select:none;color:#ffffff;transform-origin:center center;animation:d' +
      'sh-whale-danmaku-dm-pop .48s both;animation-timing-function:cubic-bezier(.22,.8,.32,1);-webkit-font-smoothing:ant' +
      'ialiased;} .dsh-whale-danmaku-dm-chip .dsh-whale-danmaku-dm-icon{display:block;flex:0 0 auto;width:16px;height:16px;' +
      'overflow:visible;} @keyframes dsh-whale-danmaku-dm-pop{0%{opacity:0;transform:scale(.8);} 55%{opacity:1;transform' +
      ':scale(1.075);} 78%{transform:scale(.975);} 100%{opacity:1;transform:scale(1);}} .dsh-whale-danmaku-dm-1{backgrou' +
      'nd:rgba(10,25,55,.72);border:1px solid #4da3ff;border-radius:999px;color:#ffffff;font-weight:600;box-shadow:0 ' +
      '2px 6px rgba(4,24,60,.18),inset 0 1px 0 rgba(255,255,255,.08);text-shadow:0 1px 2px rgba(0,0,0,.35);} .dsh-wha' +
      'le-danmaku-dm-1 .dsh-whale-danmaku-dm-icon{width:14px;height:14px;color:#75c5ff;} .dsh-whale-danmaku-dm-2{padding:7px 1' +
      '7px 7px 13px;background:rgba(47,31,8,.94);border:1.5px solid #fbbf24;border-radius:9px 18px 18px 9px;color:#ff' +
      'da68;font-weight:800;letter-spacing:.5px;box-shadow:0 0 7px rgba(251,191,36,.5),0 0 16px rgba(251,191,36,.22),' +
      'inset 0 0 10px rgba(251,191,36,.13);text-shadow:0 0 7px rgba(251,191,36,.4);} .dsh-whale-danmaku-dm-2 .dsh-whale-' +
      'danmaku-dm-icon{width:19px;height:19px;color:#fbbf24;filter:drop-shadow( 0 0 3px rgba(251,191,36,.6) );} .dsh-wha' +
      'le-danmaku-dm-3{padding:7px 16px 7px 11px;background:rgba(5,55,46,.92);border:1.5px solid #34d399;border-radius:1' +
      '8px 18px 5px 18px;color:#d1fae5;font-weight:600;box-shadow:0 3px 8px rgba(6,95,70,.22),inset 0 0 8px rgba(52,2' +
      '11,153,.08);} .dsh-whale-danmaku-dm-3 .dsh-whale-danmaku-dm-icon{width:17px;height:17px;color:#34d399;} .dsh-whale-da' +
      'nmaku-dm-4{padding:3px 6px;background:none;border:none;font-size:22px;font-weight:900;font-style:italic;letter-s' +
      'pacing:.8px;color:#ff571f;-webkit-text-stroke:.55px #9f310c;filter:drop-shadow(0 2px 0 rgba(133,37,8,.8)) drop' +
      '-shadow(0 3px 5px rgba(255,82,20,.4));} @supports (background-clip:text) or (-webkit-background-clip:text){.ds' +
      'h-whale-danmaku-dm-4{background-image:linear-gradient( 180deg,#ffdc57 0%,#ff972f 32%,#ff571c 65%,#ef2612 100% );b' +
      'ackground-clip:text;-webkit-background-clip:text;color:transparent;-webkit-text-fill-color:transparent;}} .dsh' +
      '-whale-danmaku-dm-5{padding:7px 17px;border:2px solid transparent;border-radius:999px;background:linear-gradient(' +
      ' #15172e,#15172e ) padding-box,linear-gradient( 105deg,#ff5484 0%,#ff884d 16%,#ffe054 32%,#42e7a0 48%,#43d8ff ' +
      '64%,#7887ff 81%,#ed69ff 100% ) border-box;color:#ffffff;font-weight:700;box-shadow:0 2px 7px rgba(34,30,81,.25' +
      '),0 0 10px rgba(144,110,255,.15);text-shadow:0 1px 3px rgba(0,0,0,.5);} .dsh-whale-danmaku-dm-6{padding:10px 20px' +
      ' 9px;background-color:rgba(121,216,255,.25);background-image:linear-gradient( 165deg,rgba(241,252,255,.82),rgb' +
      'a(177,230,255,.68) );border:1.5px solid rgba(116,210,255,.95);border-radius:32px 26px 32px 24px;color:#103c70;' +
      'font-weight:700;box-shadow:inset 0 2px 3px rgba(255,255,255,.85),inset 0 -3px 6px rgba(65,175,245,.2),0 3px 6p' +
      'x rgba(32,134,212,.18);} .dsh-whale-danmaku-dm-6::before{content:"";position:absolute;top:5px;left:11px;width:9px' +
      ';height:4px;border-radius:100%;background:rgba(255,255,255,.98);transform:rotate(-23deg);pointer-events:none;}' +
      ' .dsh-whale-danmaku-dm-6::after{content:"";position:absolute;top:4px;left:23px;width:3px;height:3px;border-radius' +
      ':50%;background:#ffffff;pointer-events:none;} .dsh-whale-danmaku-dm-7{isolation:isolate;padding:9px 21px;backgrou' +
      'nd:#ffffff;border:none;border-radius:999px;color:#173e82;font-weight:700;filter:drop-shadow(0 1px 0 #b9d8fb) d' +
      'rop-shadow(0 3px 5px rgba(35,86,150,.22));} .dsh-whale-danmaku-dm-7::before,.dsh-whale-danmaku-dm-7::after{content:"' +
      '";position:absolute;z-index:-1;background:#ffffff;border-radius:50%;pointer-events:none;} .dsh-whale-danmaku-dm-7' +
      '::before{top:-7px;left:20%;width:27px;height:22px;} .dsh-whale-danmaku-dm-7::after{right:19%;bottom:-5px;width:21' +
      'px;height:17px;} .dsh-whale-danmaku-dm-8{padding:8px 24px;background:rgba(46,16,101,.8);border:1px solid rgba(192' +
      ',132,252,.8);border-radius:12px;color:#f5edff;font-weight:700;letter-spacing:.6px;box-shadow:0 2px 8px rgba(55' +
      ',20,110,.25),inset 0 0 12px rgba(168,85,247,.18);text-shadow:0 0 5px rgba(255,255,255,.55),0 0 10px rgba(196,1' +
      '20,255,.8);} .dsh-whale-danmaku-dm-8::before,.dsh-whale-danmaku-dm-8::after{content:"";position:absolute;background:' +
      '#ffda5b;clip-path:polygon( 50% 0%,63% 36%,100% 50%,63% 64%,50% 100%,37% 64%,0% 50%,37% 36% );pointer-events:no' +
      'ne;} .dsh-whale-danmaku-dm-8::before{top:5px;left:5px;width:14px;height:14px;transform:rotate(12deg);} .dsh-whale' +
      '-danmaku-dm-8::after{right:7px;bottom:6px;width:10px;height:10px;background:#fff1a6;transform:rotate(-12deg);} .d' +
      'sh-whale-danmaku-dm-9{padding:9px 19px 9px 16px;background:#dc2626;color:#ffffff;font-size:15px;font-weight:900;l' +
      'etter-spacing:1px;clip-path:polygon( 10px 0,100% 0,100% calc(100% - 10px),calc(100% - 10px) 100%,0 100%,0 10px' +
      ' );box-shadow:inset 0 2px 0 rgba(255,255,255,.2),inset 0 -3px 0 rgba(126,0,0,.25);text-shadow:0 1px 2px rgba(1' +
      '00,0,0,.3);} .dsh-whale-danmaku-dm-9::before{content:"!";display:inline-flex;align-items:center;justify-content:c' +
      'enter;flex:0 0 17px;width:17px;height:17px;background:#ffffff;border-radius:50%;color:#dc2626;font-family:Aria' +
      'l,sans-serif;font-size:14px;font-weight:900;line-height:1;text-shadow:none;} .dsh-whale-danmaku-dm-10{padding:8px' +
      ' 17px 8px 13px;background-color:rgba(135,211,248,.72);background-image:linear-gradient( 135deg,rgba(245,253,25' +
      '5,.76) 0%,rgba(193,239,255,.56) 45%,rgba(159,226,255,.64) 100% );border:1.5px solid #a5f3fc;border-radius:6px ' +
      '15px 6px 15px;color:#0c436d;font-weight:700;box-shadow:inset 0 2px 0 rgba(255,255,255,.8),inset 0 -3px 7px rgb' +
      'a(71,165,230,.2),0 0 0 1px rgba(66,161,203,.42),0 0 10px rgba(103,232,249,.35);text-shadow:0 1px 0 rgba(255,25' +
      '5,255,.75);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);} .dsh-whale-danmaku-dm-10 .dsh-whale-danmaku' +
      '-dm-icon{width:19px;height:19px;color:#087cb5;filter:drop-shadow( 0 0 3px rgba(255,255,255,.9) );} .dsh-whale-' +
      'danmaku-dm-11{padding:8px 19px;background:#08060d;border:1.5px solid #e879f9;border-radius:8px;color:#ffe5ff;font' +
      '-weight:800;letter-spacing:.9px;box-shadow:0 0 4px #e879f9,0 0 10px rgba(232,121,249,.65),0 0 22px rgba(192,38' +
      ',211,.35),inset 0 0 8px rgba(232,121,249,.3);text-shadow:0 0 3px #ffffff,0 0 7px #e879f9,0 0 13px #d946ef,0 0 ' +
      '22px rgba(217,70,239,.75);} @media (prefers-reduced-motion:reduce){.dsh-whale-danmaku-dm-chip{animation:none;}}';

    // Style assignment: dm-2 host, dm-3 user, dm-4 success barrage,
    // dm-9 error, dm-11 rare neon, ordinary audience rotates the rest.
    var AUDIENCE_DM_STYLES = [1, 5, 6, 7, 8, 10];
    var lastAudienceDmStyle = 0;
    function dmStyleFor(kind, rand) {
      if (kind === "host") return 2;
      if (kind === "user") return 3;
      if (kind === "success") return 4;
      if (kind === "error") return 9;
      var r = typeof rand === "function" ? rand() : Math.random();
      if (r < 0.08) {
        lastAudienceDmStyle = 11;
        return 11;
      }
      var pool = AUDIENCE_DM_STYLES.filter((n) => n !== lastAudienceDmStyle);
      var idx = Math.min(pool.length - 1, Math.floor(((r - 0.08) / 0.92) * pool.length));
      lastAudienceDmStyle = pool[idx];
      return pool[idx];
    }


    // ── speech bubble (project-approved 4-state design, assets/bubble.html;
    // CSS declarations/icons faithful, class names prefixed, demo-page
    // styles dropped; tail repositioned over the whale, width capped
    // for mobile) ────────────────────────────────────────────────────────
    var BUBBLE_ICONS = {
      wallet: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"> <path d=\"M3 7 V5.8 C3 4.3 4 3.3 5.4 3 L16 1.8 C17.3 1.65 18 2.4 18 3.7 V6.5\"/> <path d=\"M5.5 6 H19 C20.65 6 21.5 7.1 21.5 8.5 V18.5 C21.5 20 20.5 21 19 21 H5.5 C4.1 21 3 19.9 3 18.5 V5.8 C3 6 4 6 5.5 6Z\" fill=\"currentColor\" fill-opacity=\".12\"/> <path d=\"M21.5 10.5 H16.5 C14.8 10.5 13.5 11.8 13.5 13.5 C13.5 15.2 14.8 16.5 16.5 16.5 H21.5\"/> <circle cx=\"16.8\" cy=\"13.5\" r=\"1\" fill=\"currentColor\" stroke=\"none\"/> </svg>",
      trend: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"> <!-- 上升趋势线 --> <path d=\"M3 16 L9 10 L13 14 L21 5\"/> <!-- 箭头 --> <path d=\"M14.5 5H21V11.5\"/> <!-- 底部统计柱 --> <path d=\"M4 20V19 M9 20V15 M14 20V17 M19 20V14\" stroke-width=\"2.4\" opacity=\".55\"/> </svg>",
      warn: "<svg class=\"dsh-whale-danmaku-bubble-warning-icon\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"> <path d=\"M10.27 3.87 C11.04 2.53 12.96 2.53 13.73 3.87 L22.03 18.25 C22.8 19.58 21.84 21.25 20.3 21.25 H3.7 C2.16 21.25 1.2 19.58 1.97 18.25Z\" fill=\"#fb923c\" fill-opacity=\".17\" stroke=\"#fb923c\" stroke-width=\"1.8\"/> <path d=\"M12 9V13.8\" stroke=\"#ffb56b\" stroke-width=\"2.3\"/> <circle cx=\"12\" cy=\"17.2\" r=\"1.2\" fill=\"#ffb56b\"/> </svg>",
      arrow: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"> <path d=\"M4 12H20\"/> <path d=\"M13 5L20 12L13 19\"/> </svg>",
    };
    var BUBBLE_CSS =
      ".dsh-whale-danmaku-bubble { --dsh-whale-danmaku-bubble-bg: rgba(10, 25, 55, .92); --dsh-whale-danmaku-bubble-border: #4" +
      "da3ff; --dsh-whale-danmaku-bubble-glow: rgba(77, 163, 255, .16); --dsh-whale-danmaku-bubble-secondary: #b0c7e9; --ds" +
      "h-whale-danmaku-bubble-accent: #8ac5ff; --tail-position: 50%; position: relative; display: inline-flex; flex-dire" +
      "ction: column; gap: 8px; width: fit-content; max-width: 260px; min-width: 0; box-sizing: border-box; padding: " +
      "10px 14px; background: var(--dsh-whale-danmaku-bubble-bg); border: 1px solid var(--dsh-whale-danmaku-bubble-border);" +
      " border-radius: 16px; color: #ffffff; font-family: \"PingFang SC\", \"Microsoft YaHei\", \"Noto Sans SC\", Arial, sa" +
      "ns-serif; font-size: 14px; font-weight: 500; line-height: 1.5; overflow-wrap: anywhere; box-shadow: 0 6px 18px" +
      " rgba(3, 15, 38, .22), 0 2px 6px rgba(3, 15, 38, .14), 0 0 14px var(--dsh-whale-danmaku-bubble-glow), inset 0 1px" +
      " 0 rgba(255, 255, 255, .06); transform-origin: var(--tail-position) bottom; animation: dsh-whale-danmaku-bubble-e" +
      "nter .52s cubic-bezier(.22, .75, .32, 1) both; -webkit-font-smoothing: antialiased; font-variant-numeric: tabu" +
      "lar-nums; } .dsh-whale-danmaku-bubble, .dsh-whale-danmaku-bubble * { box-sizing: border-box; } .dsh-whale-danmaku-bubbl" +
      "e::after { content: \"\"; position: absolute; top: 100%; left: var(--tail-position); width: 15px; height: 15px; " +
      "box-sizing: border-box; background: var(--dsh-whale-danmaku-bubble-bg); border-right: 1px solid var(--dsh-whale-da" +
      "nmaku-bubble-border); border-bottom: 1px solid var(--dsh-whale-danmaku-bubble-border); border-bottom-right-radius: " +
      "3px; transform: translate(-50%, -50%) rotate(45deg); clip-path: polygon( 0% 100%, 100% 0%, 100% 100% ); pointe" +
      "r-events: none; } @keyframes dsh-whale-danmaku-bubble-enter { 0% { opacity: 0; transform: translateY(12px) scale(" +
      ".8); } 55% { opacity: 1; transform: translateY(-3px) scale(1.045); } 78% { transform: translateY(1px) scale(.9" +
      "85); } 100% { opacity: 1; transform: translateY(0) scale(1); } } .dsh-whale-danmaku-bubble-header { display: flex" +
      "; align-items: center; gap: 8px; min-height: 18px; line-height: 1; } .dsh-whale-danmaku-bubble-live { display: in" +
      "line-flex; align-items: center; justify-content: center; flex-shrink: 0; gap: 4px; height: 17px; padding: 0 6p" +
      "x; background: linear-gradient( 135deg, #ff5365 0%, #e92345 100% ); border-radius: 5px; color: #ffffff; font-f" +
      "amily: Arial, sans-serif; font-size: 10px; font-weight: 800; line-height: 1; letter-spacing: .6px; box-shadow:" +
      " 0 0 7px rgba(244, 63, 94, .28), inset 0 1px 0 rgba(255, 255, 255, .2); } .dsh-whale-danmaku-bubble-live::before " +
      "{ content: \"\"; display: block; flex-shrink: 0; width: 5px; height: 5px; background: #ffffff; border-radius: 50" +
      "%; box-shadow: 0 0 4px rgba(255, 255, 255, .85); animation: dsh-whale-danmaku-bubble-danmaku-pulse 1.8s ease-in-out " +
      "infinite; } @keyframes dsh-whale-danmaku-bubble-danmaku-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .45; } } .ds" +
      "h-whale-danmaku-bubble-status { display: inline-flex; align-items: center; gap: 5px; color: var(--dsh-whale-danmaku-" +
      "bubble-accent); font-size: 12px; font-weight: 600; line-height: 1.4; letter-spacing: .4px; } .dsh-whale-danmaku-b" +
      "ubble-text { margin: 0; color: #ffffff; font-size: 14px; font-weight: 500; line-height: 1.5; text-shadow: 0 1p" +
      "x 2px rgba(0, 0, 0, .18); } .dsh-whale-danmaku-bubble-highlight { color: #81c4ff; font-weight: 700; } .dsh-whale-" +
      "danmaku-bubble-value-row { display: flex; align-items: center; gap: 10px; min-width: 0; } .dsh-whale-danmaku-bubble-" +
      "icon { display: inline-flex; align-items: center; justify-content: center; flex: 0 0 36px; width: 36px; height" +
      ": 36px; border-radius: 11px; } .dsh-whale-danmaku-bubble-icon svg { display: block; width: 23px; height: 23px; ov" +
      "erflow: visible; } .dsh-whale-danmaku-bubble-amount { display: inline-flex; align-items: baseline; flex-wrap: wra" +
      "p; gap: 3px; min-width: 0; font-family: \"DIN Alternate\", \"Arial\", \"PingFang SC\", sans-serif; font-size: 22px; " +
      "font-weight: 800; line-height: 1.2; letter-spacing: .3px; font-variant-numeric: tabular-nums; } .dsh-whale-dan" +
      "maku-bubble-currency { font-size: 15px; font-weight: 700; } .dsh-whale-danmaku-bubble-unit { margin-left: 2px; font-" +
      "family: \"PingFang SC\", \"Microsoft YaHei\", sans-serif; font-size: 12px; font-weight: 500; } .dsh-whale-danmaku-bub" +
      "ble-details { display: flex; align-items: flex-start; gap: 13px; padding-top: 8px; border-top: 1px solid rgba(" +
      "151, 188, 245, .18); } .dsh-whale-danmaku-bubble-detail { display: flex; flex-direction: column; flex: 1 1 0; min" +
      "-width: 0; gap: 3px; } .dsh-whale-danmaku-bubble-detail + .dsh-whale-danmaku-bubble-detail { padding-left: 13px; bor" +
      "der-left: 1px solid rgba(151, 188, 245, .2); } .dsh-whale-danmaku-bubble-detail-label { color: var(--dsh-whale-da" +
      "nmaku-bubble-secondary); font-size: 11px; font-weight: 400; line-height: 1.4; } .dsh-whale-danmaku-bubble-detail-val" +
      "ue { color: #e6f0ff; font-size: 12px; font-weight: 600; line-height: 1.4; font-variant-numeric: tabular-nums; " +
      "} .dsh-whale-danmaku-bubble-balance { --dsh-whale-danmaku-bubble-accent: #fcd66e; width: 238px; max-width: 260px; } " +
      ".dsh-whale-danmaku-bubble-balance .dsh-whale-danmaku-bubble-icon { background: rgba(251, 191, 36, .13); border: 1px " +
      "solid rgba(251, 191, 36, .24); color: #fbbf24; box-shadow: inset 0 0 8px rgba(251, 191, 36, .06); } .dsh-whale" +
      "-danmaku-bubble-balance .dsh-whale-danmaku-bubble-amount { color: #fbbf24; font-size: 22px; font-weight: 800; text-s" +
      "hadow: 0 0 10px rgba(251, 191, 36, .22); } .dsh-whale-danmaku-bubble-balance .dsh-whale-danmaku-bubble-unit { color:" +
      " #f5d68a; } .dsh-whale-danmaku-bubble-balance .dsh-whale-danmaku-bubble-recharge-value { color: #ffe5a0; } .dsh-whal" +
      "e-danmaku-bubble-balance .dsh-whale-danmaku-bubble-gift-value { color: #91ceff; } .dsh-whale-danmaku-bubble-income { --" +
      "dsh-whale-danmaku-bubble-accent: #6ee7b7; width: 238px; max-width: 260px; } .dsh-whale-danmaku-bubble-income .dsh-wh" +
      "ale-danmaku-bubble-icon { background: rgba(52, 211, 153, .13); border: 1px solid rgba(52, 211, 153, .25); color: " +
      "#34d399; box-shadow: inset 0 0 8px rgba(52, 211, 153, .06); } .dsh-whale-danmaku-bubble-income .dsh-whale-danmaku-bu" +
      "bble-amount { color: #34d399; font-size: 22px; font-weight: 800; text-shadow: 0 0 10px rgba(52, 211, 153, .25)" +
      "; } .dsh-whale-danmaku-bubble-income .dsh-whale-danmaku-bubble-unit { color: #8debc7; } .dsh-whale-danmaku-bubble-incom" +
      "e .dsh-whale-danmaku-bubble-token-value { color: #bfdbfe; } .dsh-whale-danmaku-bubble-income .dsh-whale-danmaku-bubble-" +
      "total-value { color: #6ee7b7; } .dsh-whale-danmaku-bubble-warn { --dsh-whale-danmaku-bubble-bg: rgba(55, 24, 32, .96" +
      "); --dsh-whale-danmaku-bubble-border: #f97316; --dsh-whale-danmaku-bubble-glow: rgba(249, 115, 22, .22); --dsh-whale" +
      "-danmaku-bubble-accent: #ffad66; --dsh-whale-danmaku-bubble-secondary: #f4c9b6; width: 248px; max-width: 260px; box-" +
      "shadow: 0 6px 18px rgba(35, 9, 8, .25), 0 0 15px rgba(249, 115, 22, .19), inset 0 0 16px rgba(249, 115, 22, .0" +
      "55); } .dsh-whale-danmaku-bubble-warning-content { display: flex; align-items: flex-start; gap: 9px; } .dsh-whale" +
      "-danmaku-bubble-warning-icon { display: block; flex: 0 0 23px; width: 23px; height: 23px; margin-top: 1px; color:" +
      " #fb923c; filter: drop-shadow( 0 0 4px rgba(249, 115, 22, .2) ); } .dsh-whale-danmaku-bubble-warning-message { fl" +
      "ex: 1; min-width: 0; } .dsh-whale-danmaku-bubble-warning-title { margin: 0 0 3px; color: #fff3e8; font-size: 14px" +
      "; font-weight: 700; line-height: 1.5; } .dsh-whale-danmaku-bubble-warning-desc { margin: 0; color: #f4c9b6; font-" +
      "size: 12px; font-weight: 400; line-height: 1.6; } .dsh-whale-danmaku-bubble-warning-amount { color: #ffb35d; font" +
      "-size: 14px; font-weight: 800; } .dsh-whale-danmaku-bubble-recharge-btn { position: relative; isolation: isolate;" +
      " display: inline-flex; align-items: center; justify-content: center; gap: 6px; width: 100%; min-height: 36px; " +
      "margin-top: 2px; padding: 8px 16px; overflow: hidden; background: linear-gradient( 135deg, #ffe58a 0%, #fbbf24" +
      " 50%, #ffab18 100% ); border: 1px solid rgba(255, 229, 138, .8); border-radius: 10px; color: #502b03; font-siz" +
      "e: 14px; font-weight: 800; line-height: 1.3; letter-spacing: .5px; text-decoration: none; text-align: center; " +
      "cursor: pointer; user-select: none; box-shadow: 0 3px 8px rgba(245, 158, 11, .25), inset 0 1px 0 rgba(255, 255" +
      ", 255, .5); transition: transform .2s ease, box-shadow .25s ease, filter .25s ease; } .dsh-whale-danmaku-bubble-r" +
      "echarge-btn::before { content: \"\"; position: absolute; z-index: -1; top: -50%; left: -60%; width: 30%; height:" +
      " 200%; background: linear-gradient( 90deg, transparent, rgba(255, 255, 255, .48), transparent ); transform: sk" +
      "ewX(-20deg); transition: left .55s ease; pointer-events: none; } .dsh-whale-danmaku-bubble-recharge-btn svg { wid" +
      "th: 15px; height: 15px; flex-shrink: 0; transition: transform .2s ease; } .dsh-whale-danmaku-bubble-recharge-btn:" +
      "hover { transform: translateY(-2px); filter: brightness(1.06); box-shadow: 0 0 8px rgba(251, 191, 36, .65), 0 " +
      "0 20px rgba(251, 191, 36, .38), 0 5px 12px rgba(245, 158, 11, .28), inset 0 1px 0 rgba(255, 255, 255, .65); } " +
      ".dsh-whale-danmaku-bubble-recharge-btn:hover::before { left: 135%; } .dsh-whale-danmaku-bubble-recharge-btn:hover sv" +
      "g { transform: translateX(3px); } .dsh-whale-danmaku-bubble-recharge-btn:active { transform: translateY(0) scale(" +
      ".97); box-shadow: 0 2px 5px rgba(245, 158, 11, .25); } .dsh-whale-danmaku-bubble-recharge-btn:focus-visible { out" +
      "line: 3px solid #fff0a8; outline-offset: 3px; } @media (prefers-reduced-motion: reduce) { .dsh-whale-danmaku-bubb" +
      "le, .dsh-whale-danmaku-bubble-live::before { animation: none; } .dsh-whale-danmaku-bubble-recharge-btn, .dsh-whale-da" +
      "nmaku-bubble-recharge-btn::before, .dsh-whale-danmaku-bubble-recharge-btn svg { transition: none; } .dsh-whale-danmaku" +
      "-bubble-recharge-btn:hover, .dsh-whale-danmaku-bubble-recharge-btn:active { transform: none; } } .dsh-whale-danmaku-" +
      "bubble{--dsh-whale-danmaku-tail-position:calc(100% - 49px);max-width:min(260px,calc(100vw - 36px));min-width:min(" +
      "190px,calc(100vw - 36px));} .dsh-whale-danmaku-bubble::after{left:var(--dsh-whale-danmaku-tail-position);} .dsh-whal" +
      "e-danmaku-bubble{transform-origin:var(--dsh-whale-danmaku-tail-position) bottom;}" +
      ".dsh-whale-danmaku-bubble-leaving{animation:dsh-whale-danmaku-bubble-leave .35s ease-in both;pointer-events:none}" +
      "@keyframes dsh-whale-danmaku-bubble-leave{from{opacity:1;transform:translateY(0) scale(1)}to{opacity:0;transform:translateY(8px) scale(.88)}}" +
      "@media (prefers-reduced-motion: reduce){.dsh-whale-danmaku-bubble-leaving{animation:none;opacity:0}}";

    var CSS = [
      ".dsh-whale-danmaku-layer{position:fixed;inset:0;pointer-events:none;z-index:2147483000;overflow:hidden;font-family:inherit}",
      ".dsh-whale-danmaku-dm{position:absolute;right:-40%;white-space:nowrap;animation-name:dsh-whale-danmaku-fly;animation-timing-function:linear;animation-fill-mode:both;will-change:transform}",
      "@keyframes dsh-whale-danmaku-fly{0%{transform:translateX(0);opacity:0}2%{opacity:1}100%{transform:translateX(-160vw);opacity:1}}",
      ".dsh-whale-danmaku-dock{position:fixed;right:18px;bottom:18px;pointer-events:auto;display:flex;flex-direction:column;align-items:flex-end;gap:10px}",
      ".dsh-whale-danmaku-whale{width:98px;cursor:pointer;animation:dsh-whale-danmaku-bob 2.6s ease-in-out infinite;filter:drop-shadow(0 8px 14px rgba(37,99,235,.35))}",
      ".dsh-whale-danmaku-whale svg{width:100%;height:auto;display:block}",
      "@keyframes dsh-whale-danmaku-bob{0%,100%{transform:translateY(0) rotate(-1.5deg)}50%{transform:translateY(-8px) rotate(1.5deg)}}",
      ".dsh-whale-danmaku-panel{background:rgba(13,27,48,.95);color:#e0f2fe;border:1px solid rgba(125,211,252,.45);border-radius:14px;padding:10px 12px;font-size:12.5px;display:flex;flex-direction:column;gap:8px;width:238px;box-shadow:0 8px 28px rgba(0,0,0,.4)}",
      ".dsh-whale-danmaku-panel button{background:#1d4ed8;color:#fff;border:0;border-radius:8px;padding:4px 10px;cursor:pointer;font-size:12.5px}",
      ".dsh-whale-danmaku-panel button.off{background:#334155}",
      ".dsh-whale-danmaku-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}",
      ".dsh-whale-danmaku-panel input{flex:1;min-width:0;background:#0b1a30;color:#e0f2fe;border:1px solid rgba(125,211,252,.4);border-radius:8px;padding:5px 8px;font-size:12.5px}",
      ".dsh-whale-danmaku-live-badge{display:inline-block;background:#dc2626;color:#fff;border-radius:6px;padding:0 7px;font-size:11px;font-weight:700;letter-spacing:.5px}",
      "@media (prefers-reduced-motion: reduce){.dsh-whale-danmaku-whale{animation:none}.dsh-whale-danmaku-dm{animation-duration:0s;display:none}}",
    ].join("\n") + "\n" + DM_CSS + "\n" + BUBBLE_CSS;

    var DENSITY_COUNT = { low: 1, mid: 2, high: 4 };
    var dmSeq = 0;
    // Per-track next-free time (ms epoch): bursts queue behind the previous
    // chip on the same track instead of spawning on top of it.
    var dmTrackFreeAt = [0, 0, 0, 0, 0, 0];


    // Render the 4-state speech bubble (daily / balance / income / warn).
    function renderBubble(bubble) {
      var kind = bubble.kind || "daily";
      var status = bubble.status ||
        { balance: "当前账户余额", income: "本轮收入到账", warn: "余额不足提醒" }[kind] ||
        "小鲸鱼在线";
      var header = React.createElement(
        "div",
        { className: "dsh-whale-danmaku-bubble-header", key: "header" },
        React.createElement("span", { className: "dsh-whale-danmaku-bubble-live" }, "LIVE"),
        React.createElement("span", { className: "dsh-whale-danmaku-bubble-status" }, status),
      );
      var children = [header];
      var amountRow = (icon, parts, plus) =>
        React.createElement(
          "div",
          { className: "dsh-whale-danmaku-bubble-value-row", key: "value" },
          React.createElement("div", {
            className: "dsh-whale-danmaku-bubble-icon",
            dangerouslySetInnerHTML: { __html: icon },
          }),
          React.createElement(
            "div",
            { className: "dsh-whale-danmaku-bubble-amount" },
            plus ? React.createElement("span", { key: "plus" }, "+") : null,
            React.createElement(
              "span",
              { className: "dsh-whale-danmaku-bubble-currency", key: "cur" },
              (parts.sign || "") + "¥",
            ),
            React.createElement("span", { key: "num" }, parts.number),
            React.createElement(
              "span",
              { className: "dsh-whale-danmaku-bubble-unit", key: "unit" },
              "元",
            ),
          ),
        );
      var detail = (label, value, valueClass) =>
        React.createElement(
          "div",
          { className: "dsh-whale-danmaku-bubble-detail", key: label },
          React.createElement(
            "span",
            { className: "dsh-whale-danmaku-bubble-detail-label" },
            label,
          ),
          React.createElement(
            "span",
            {
              className:
                "dsh-whale-danmaku-bubble-detail-value" + (valueClass ? " " + valueClass : ""),
            },
            value,
          ),
        );
      if (kind === "balance" && bubble.balance) {
        children.push(amountRow(BUBBLE_ICONS.wallet, moneyParts(bubble.balance.total), false));
        children.push(
          React.createElement(
            "div",
            { className: "dsh-whale-danmaku-bubble-details", key: "details" },
            detail("充值金", fmtMoney(bubble.balance.toppedUp), "dsh-whale-danmaku-bubble-recharge-value"),
            detail("赠金", fmtMoney(bubble.balance.granted), "dsh-whale-danmaku-bubble-gift-value"),
          ),
        );
      } else if (kind === "income" && bubble.round) {
        children.push(amountRow(BUBBLE_ICONS.trend, moneyParts(bubble.round.cost), true));
        children.push(
          React.createElement(
            "div",
            { className: "dsh-whale-danmaku-bubble-details", key: "details" },
            detail(
              "本轮 Token",
              Number(bubble.round.totalTokens || 0).toLocaleString(),
              "dsh-whale-danmaku-bubble-token-value",
            ),
            detail(
              "本场累计（估算）",
              fmtMoney(bubble.sessionTotal || 0),
              "dsh-whale-danmaku-bubble-total-value",
            ),
          ),
        );
      } else if (kind === "warn" && bubble.balance) {
        var empty = balanceStateOf(bubble.balance) === "empty";
        children.push(
          React.createElement(
            "div",
            { className: "dsh-whale-danmaku-bubble-warning-content", key: "warn" },
            React.createElement("span", {
              style: { display: "inline-flex", flex: "0 0 auto" },
              dangerouslySetInnerHTML: { __html: BUBBLE_ICONS.warn },
            }),
            React.createElement(
              "div",
              { className: "dsh-whale-danmaku-bubble-warning-message" },
              React.createElement(
                "p",
                { className: "dsh-whale-danmaku-bubble-warning-title" },
                empty ? "钱包空空" : "平台余额少于5块，充点钱再打赏吧",
              ),
              React.createElement(
                "p",
                { className: "dsh-whale-danmaku-bubble-warning-desc" },
                "当前仅剩 ",
                React.createElement(
                  "span",
                  { className: "dsh-whale-danmaku-bubble-warning-amount" },
                  fmtMoney(bubble.balance.total),
                ),
                React.createElement("br"),
                "及时充值，避免服务中断哦～",
              ),
            ),
          ),
        );
        children.push(
          React.createElement(
            "a",
            {
              className: "dsh-whale-danmaku-bubble-recharge-btn",
              key: "recharge",
              href: bubble.topUpUrl || TOP_UP_URL,
              target: "_blank",
              rel: "noreferrer",
            },
            "立即充值",
            React.createElement("span", {
              style: { display: "inline-flex" },
              dangerouslySetInnerHTML: { __html: BUBBLE_ICONS.arrow },
            }),
          ),
        );
      } else {
        children.push(
          React.createElement(
            "p",
            { className: "dsh-whale-danmaku-bubble-text", key: "text" },
            bubble.text || HOST_LINES.idle,
          ),
        );
      }
      return React.createElement(
        "div",
        {
          className:
            "dsh-whale-danmaku-bubble" +
            (kind === "daily" ? "" : " dsh-whale-danmaku-bubble-" + kind) +
            (bubble.leaving ? " dsh-whale-danmaku-bubble-leaving" : ""),
          key: "bubble-" + (bubble.seq || 0),
        },
        children,
      );
    }

    function WhaleDanmakuOverlay() {
      var live = React.useSyncExternalStore(
        (onChange) => liveBus.subscribe(onChange),
        () => liveBus.current,
      );
      var settingsState = React.useState(loadSettings);
      var settings = settingsState[0];
      var setSettings = settingsState[1];
      var dmState = React.useState([]);
      var danmaku = dmState[0];
      var setDanmaku = dmState[1];
      var panelState = React.useState(false);
      var panelOpen = panelState[0];
      var setPanelOpen = panelState[1];
      var inputState = React.useState("");
      var input = inputState[0];
      var setInput = inputState[1];
      // Bubble: {kind:"daily"|"balance"|"income"|"warn", text, status,
      // balance, round, sessionTotal, topUpUrl, seq}. seq re-keys the
      // element so the entry animation replays on every change.
      // Hidden until triggered/clicked; auto-hides 10s after appearing
      // (new trigger restarts the timer). null = hidden.
      var bubbleState = React.useState(null);
      var bubble = bubbleState[0];
      var setBubbleState = bubbleState[1];
      var bubbleSeqRef = React.useRef(0);
      var bubbleTimersRef = React.useRef([]);
      var panelOpenRef = React.useRef(false);
      var clearBubbleTimers = React.useCallback(() => {
        bubbleTimersRef.current.forEach((t) => clearTimeout(t));
        bubbleTimersRef.current = [];
      }, []);
      var hideBubble = React.useCallback(() => {
        clearBubbleTimers();
        setBubbleState(null);
      }, [clearBubbleTimers]);
      var showBubble = React.useCallback((next) => {
        if (panelOpenRef.current) return; // never resurrect under the panel
        clearBubbleTimers();
        bubbleSeqRef.current += 1;
        var seq = bubbleSeqRef.current;
        setBubbleState(Object.assign({}, next, { seq: seq, leaving: false }));
        bubbleTimersRef.current = [
          setTimeout(() => {
            setBubbleState((cur) =>
              cur && cur.seq === seq ? Object.assign({}, cur, { leaving: true }) : cur);
          }, BUBBLE_VISIBLE_MS),
          setTimeout(() => {
            setBubbleState((cur) => (cur && cur.seq === seq ? null : cur));
          }, BUBBLE_VISIBLE_MS + BUBBLE_LEAVE_MS),
        ];
      }, [clearBubbleTimers]);
      React.useEffect(() => clearBubbleTimers, [clearBubbleTimers]);
      var showDaily = React.useCallback((text, status) => {
        showBubble({ kind: "daily", text: text, status: status || "小鲸鱼在线" });
      }, [showBubble]);
      // Balance + income （直播收入） state.
      var balanceState = React.useState(null); // {ok,balance,state,code,at}
      var balanceInfo = balanceState[0];
      var setBalanceInfo = balanceState[1];
      var balanceAtRef = React.useRef(0);
      var configState = React.useState(null); // {hasKey,keyTail,baseUrl}
      var configInfo = configState[0];
      var setConfigInfo = configState[1];
      var keyInputState = React.useState("");
      var keyInput = keyInputState[0];
      var setKeyInput = keyInputState[1];
      var roundsState = React.useState(loadIncomeRounds);
      var incomeRounds = roundsState[0];
      var setIncomeRounds = roundsState[1];
      var incomeRoundsRef = React.useRef(incomeRounds);
      incomeRoundsRef.current = incomeRounds;
      var activityBaselineRef = React.useRef(null); // sessionId baselined
      // deriveState never yields "success" (turn end just goes idle), so the
      // success face/bubble are a transient override on the success event.
      var faceState = React.useState(null);
      var faceOverride = faceState[0];
      var setFaceOverride = faceState[1];
      var faceTimerRef = React.useRef(null);
      var prevRef = React.useRef(null);
      var settingsRef = React.useRef(settings);
      settingsRef.current = settings;
      var state = deriveState(live);
      var stateRef = React.useRef(state);

      var spawn = React.useCallback((kind, text, opts) => {
        var s = settingsRef.current;
        if (!s.enabled && !(opts && opts.force)) return;
        var count = opts && opts.count ? opts.count : 1;
        var items = [];
        for (var i = 0; i < count; i++) {
          dmSeq += 1;
          var track = dmSeq % 6;
          var now = Date.now();
          var delay = ((opts && opts.delay) || 0) + i * 0.55;
          // Queue behind the previous chip on this track (2.4s headway)
          // so burst spawns don't overlap at the entry edge.
          var startAt = Math.max(now + delay * 1000, dmTrackFreeAt[track]);
          dmTrackFreeAt[track] = startAt + 2400 / s.speed;
          items.push({
            id: dmSeq,
            kind: kind,
            text: text,
            style: dmStyleFor(kind),
            top: 4 + track * 6.5,
            duration: (10 + Math.random() * 2) / s.speed,
            delay: (startAt - now) / 1000,
          });
        }
        setDanmaku((old) => old.concat(items).slice(-60));
        items.forEach((item) => {
          setTimeout(() => {
            setDanmaku((old) => old.filter((d) => d.id !== item.id));
          }, (item.duration + item.delay) * 1000 + 400);
        });
      }, []);

      var fetchBalance = React.useCallback((force) => {
        var now = Date.now();
        if (!force && now - balanceAtRef.current < 30000) {
          return Promise.resolve(null);
        }
        balanceAtRef.current = now;
        return fetch(API_PREFIX + "/balance", { credentials: "same-origin" })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (data) setBalanceInfo(data);
            return data;
          })
          .catch(() => null);
      }, []);

      var fetchConfig = React.useCallback(() => {
        return fetch(API_PREFIX + "/config", { credentials: "same-origin" })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (data && data.ok) setConfigInfo(data);
            return data;
          })
          .catch(() => null);
      }, []);

      // Record one finished round's income (deduped by session+turn).
      var recordIncome = React.useCallback((sessionId, tail, announce) => {
        var record = incomeRecord(sessionId, tail);
        var existing = incomeRoundsRef.current;
        if (existing.some((r) => r.id === record.id)) return record;
        var next = existing.concat([record]).slice(-100);
        incomeRoundsRef.current = next;
        setIncomeRounds(next);
        saveIncomeRounds(next);
        if (announce) {
          spawn(
            "host",
            "本轮直播收入 " + fmtMoney(record.cost) + "（估算）· " +
              record.totalTokens.toLocaleString() + " tokens",
            { count: 1, force: true },
          );
        }
        return record;
      }, [spawn]);

      // Click the whale: random dialog — balance, income or daily line.
      // Low/empty balance and missing key take priority (warn bubble).
      var clickWhale = React.useCallback(() => {
        fetchBalance(true).then((data) => {
          var info = data || balanceInfo;
          var rounds = incomeRoundsRef.current;
          var sessionRounds = rounds.filter((r) => r.sessionId === live.sessionId);
          var lastRound = rounds[rounds.length - 1];
          var sessionTotal = sessionRounds.reduce((sum, r) => sum + (r.cost || 0), 0);
          var kind = bubbleKindForClick(info, !!lastRound);
          if (kind === "no_key") {
            showDaily("还没填 DeepSeek API Key 呢，点下面「面板」填一下，我就能报余额啦。");
          } else if (kind === "error") {
            showDaily("余额没查到（" + (info.code || "网络问题") + "），等会儿再点我试试。");
          } else if (kind === "warn") {
            showBubble({
              kind: "warn",
              balance: info.balance,
              topUpUrl: info.topUpUrl || TOP_UP_URL,
            });
          } else if (kind === "balance") {
            showBubble({ kind: "balance", balance: info.balance });
          } else if (kind === "income") {
            showBubble({ kind: "income", round: lastRound, sessionTotal: sessionTotal });
          } else {
            showDaily(pick([HOST_LINES.idle, "点我干嘛，我在认真直播呢。", "观众老爷们，弹幕刷起来！"]));
          }
        });
      }, [fetchBalance, balanceInfo, live.sessionId, showBubble, showDaily]);

      // Session-state transitions -> danmaku + host bubble.
      React.useEffect(() => {
        var prev = prevRef.current;
        prevRef.current = live;
        if (!prev) return;
        var events = diffEvents(prev, live);
        var density = DENSITY_COUNT[settingsRef.current.density] || 2;
        events.forEach((ev) => {
          if (ev.kind === "tool") {
            spawn("audience", pick(LINES.tool) + (ev.tool ? "（" + ev.tool + "）" : ""), { count: density });
          } else if (LINES[ev.kind]) {
            var kind = ev.kind === "success" ? "success" : ev.kind === "error" ? "error" : "audience";
            var count = kind === "audience" ? density : density + 1;
            for (var i = 0; i < count; i++) {
              spawn(kind, pick(LINES[ev.kind]), { count: 1, delay: i * 0.55 });
            }
          }
        });
        // Real-content danmaku from the chat snapshot. First snapshot of a
        // session is a baseline: seed income ledger silently, no replay.
        if (activityBaselineRef.current !== live.sessionId) {
          activityBaselineRef.current = live.sessionId;
          (live.tails || []).forEach((tail) => recordIncome(live.sessionId, tail, false));
        } else {
          diffRealEvents(prev, live).forEach((ev) => {
            if (ev.kind === "income") {
              recordIncome(live.sessionId, ev.tail, true);
              fetchBalance(true);
            } else if (ev.kind === "errorReal") {
              spawn("error", ev.text, { count: 1 });
            } else if (ev.kind === "toolReal" || ev.kind === "assistantReal") {
              spawn("audience", ev.text, { count: 1 });
              // Keep a little canned audience flavor alongside real content.
              if (Math.random() < 0.5) {
                spawn("audience", pick(LINES.tool), { count: 1, delay: 0.8 });
              }
            } else if (ev.kind === "toolDoneReal") {
              spawn("audience", ev.text, { count: 1 });
            }
          });
        }
        if (events.some((ev) => ev.kind === "success")) {
          stateRef.current = state;
          setFaceOverride("success");
          showDaily(HOST_LINES.success, "任务完成");
          if (faceTimerRef.current) clearTimeout(faceTimerRef.current);
          faceTimerRef.current = setTimeout(() => {
            setFaceOverride(null);
          }, 6000);
        } else if (state !== stateRef.current) {
          stateRef.current = state;
          if (faceTimerRef.current) clearTimeout(faceTimerRef.current);
          setFaceOverride(null);
          showDaily(
            HOST_LINES[state] || HOST_LINES.idle,
            { thinking: "思考中", working: "干活中", generating: "输出中", error: "翻车了", waiting: "等你回话" }[state],
          );
        }
      }, [live, state, spawn, recordIncome, fetchBalance, showDaily]);

      // Poll host announcements (whale_announce tool + own posts).
      React.useEffect(() => {
        // null = baseline not established: first poll only records the
        // queue head so page reloads don't replay old announcements.
        var since = null;
        var stopped = false;
        var timer = null;
        var poll = () => {
          fetch(API_PREFIX + "/events?since=" + (since || 0), { credentials: "same-origin" })
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
              if (stopped || !data || !data.ok) return;
              if (since === null) { since = data.seq; return; }
              since = data.seq;
              (data.items || []).forEach((item) => {
                if (item.kind === "host") {
                  showDaily(item.text, "主播播报");
                  spawn("host", item.text, { count: 1, force: true });
                } else if (item.kind === "user") {
                  spawn("user", item.text, { count: 1, force: true });
                } else if (item.kind === "success" || item.kind === "error") {
                  spawn(item.kind, item.text, { count: 1, force: true });
                } else {
                  spawn("audience", item.text, { count: 1 });
                }
              });
            })
            .catch(() => { /* host half absent: stay quiet */ })
            .finally(() => {
              if (!stopped) timer = setTimeout(poll, 2500);
            });
        };
        poll();
        return () => {
          stopped = true;
          if (timer) clearTimeout(timer);
        };
      }, [spawn, showDaily]);

      var updateSettings = (patch) => {
        var next = Object.assign({}, settings, patch);
        setSettings(next);
        saveSettings(next);
      };

      var sendOwn = () => {
        var text = input.trim().slice(0, 120);
        if (!text) return;
        setInput("");
        fetch(API_PREFIX + "/announce", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "user", text: text }),
        }).catch(() => spawn("user", text, { count: 1, force: true }));
      };

      var togglePanel = () => {
        var next = !panelOpen;
        panelOpenRef.current = next;
        if (next) hideBubble();
        setPanelOpen(next);
        if (next) {
          fetchConfig();
          fetchBalance(true);
        }
      };

      var saveKey = () => {
        var key = keyInput.trim();
        if (!key) return;
        setKeyInput("");
        fetch(API_PREFIX + "/config", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ apiKey: key }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (data && data.ok) setConfigInfo(data);
            fetchBalance(true);
          })
          .catch(() => {});
      };

      var sessionRounds = incomeRounds.filter((r) => r.sessionId === live.sessionId);
      var lastRound = incomeRounds[incomeRounds.length - 1];
      var sessionIncome = sessionRounds.reduce((sum, r) => sum + (r.cost || 0), 0);
      var balance = balanceInfo && balanceInfo.ok ? balanceInfo.balance : null;
      var balanceState = balance ? balanceStateOf(balance) : null;

      if (!settings.enabled && !panelOpen) {
        return React.createElement(
          "div",
          { className: "dsh-whale-danmaku-layer" },
          React.createElement("style", null, CSS),
          React.createElement(
            "div",
            { className: "dsh-whale-danmaku-dock" },
            React.createElement("div", {
              className: "dsh-whale-danmaku-whale",
              title: "鲸鱼弹幕直播间（已关弹幕，点我打开面板）",
              style: { width: 56, opacity: 0.75 },
              onClick: () => { panelOpenRef.current = true; hideBubble(); setPanelOpen(true); },
              dangerouslySetInnerHTML: { __html: whaleSvg("idle") },
            }),
          ),
        );
      }

      return React.createElement(
        "div",
        { className: "dsh-whale-danmaku-layer" },
        React.createElement("style", null, CSS),
        danmaku.map((d) =>
          React.createElement(
            "div",
            {
              key: d.id,
              className: "dsh-whale-danmaku-dm",
              style: {
                top: d.top + "%",
                animationDuration: d.duration + "s",
                animationDelay: d.delay + "s",
              },
            },
            React.createElement(
              "span",
              { className: "dsh-whale-danmaku-dm-chip dsh-whale-danmaku-dm-" + d.style },
              DM_ICONS[d.style]
                ? React.createElement("span", {
                    key: "icon",
                    style: { display: "inline-flex", flex: "0 0 auto" },
                    dangerouslySetInnerHTML: { __html: DM_ICONS[d.style] },
                  })
                : null,
              d.text,
            ),
          ),
        ),
        React.createElement(
          "div",
          { className: "dsh-whale-danmaku-dock" },
          panelOpen
            ? React.createElement(
                "div",
                { className: "dsh-whale-danmaku-panel" },
                React.createElement(
                  "div",
                  { className: "dsh-whale-danmaku-row" },
                  React.createElement("span", { className: "dsh-whale-danmaku-live-badge" }, "LIVE"),
                  React.createElement("b", null, "鲸鱼弹幕直播间"),
                ),
                React.createElement(
                  "div",
                  { className: "dsh-whale-danmaku-row" },
                  React.createElement(
                    "button",
                    {
                      className: settings.enabled ? "" : "off",
                      onClick: () => updateSettings({ enabled: !settings.enabled }),
                    },
                    settings.enabled ? "弹幕：开" : "弹幕：关",
                  ),
                  ["low", "mid", "high"].map((d) =>
                    React.createElement(
                      "button",
                      {
                        key: d,
                        className: settings.density === d ? "" : "off",
                        onClick: () => updateSettings({ density: d }),
                      },
                      { low: "稀疏", mid: "适中", high: "刷屏" }[d],
                    ),
                  ),
                ),
                React.createElement(
                  "div",
                  { className: "dsh-whale-danmaku-row" },
                  React.createElement("span", null, "速度"),
                  [0.7, 1, 1.4].map((v) =>
                    React.createElement(
                      "button",
                      {
                        key: v,
                        className: settings.speed === v ? "" : "off",
                        onClick: () => updateSettings({ speed: v }),
                      },
                      v === 0.7 ? "慢" : v === 1 ? "正常" : "快",
                    ),
                  ),
                ),
                React.createElement(
                  "div",
                  { className: "dsh-whale-danmaku-row" },
                  React.createElement("input", {
                    value: input,
                    placeholder: "发一条弹幕…",
                    maxLength: 120,
                    onChange: (e) => setInput(e.target.value),
                    onKeyDown: (e) => { if (e.key === "Enter") sendOwn(); },
                  }),
                  React.createElement("button", { onClick: sendOwn }, "发送"),
                ),
                // ── balance + live income ──
                React.createElement(
                  "div",
                  { className: "dsh-whale-danmaku-row", style: { borderTop: "1px solid rgba(125,211,252,.25)", paddingTop: 8 } },
                  React.createElement("b", null, "平台余额"),
                  balance
                    ? React.createElement(
                        "span",
                        null,
                        fmtMoney(balance.total) +
                          "（充值 " + fmtMoney(balance.toppedUp) +
                          " · 赠金 " + fmtMoney(balance.granted) + "）",
                      )
                    : React.createElement(
                        "span",
                        null,
                        balanceInfo && balanceInfo.code === "no_key"
                          ? "未填 Key"
                          : balanceInfo
                            ? "查询失败"
                            : "查询中…",
                      ),
                  React.createElement(
                    "button",
                    { className: "off", onClick: () => fetchBalance(true) },
                    "刷新",
                  ),
                ),
                balanceState === "empty"
                  ? React.createElement(
                      "div",
                      { className: "dsh-whale-danmaku-row" },
                      React.createElement("span", null, "钱包空空……"),
                      React.createElement(
                        "a",
                        {
                          href: (balanceInfo && balanceInfo.topUpUrl) || TOP_UP_URL,
                          target: "_blank",
                          rel: "noreferrer",
                          style: { color: "#7dd3fc" },
                        },
                        "去开放平台充钱",
                      ),
                    )
                  : balanceState === "low"
                    ? React.createElement(
                        "div",
                        { className: "dsh-whale-danmaku-row" },
                        React.createElement("span", null, "平台余额少于5块，充点钱再打赏吧"),
                        React.createElement(
                          "a",
                          {
                            href: (balanceInfo && balanceInfo.topUpUrl) || TOP_UP_URL,
                            target: "_blank",
                            rel: "noreferrer",
                            style: { color: "#7dd3fc" },
                          },
                          "去开放平台充钱",
                        ),
                      )
                    : null,
                React.createElement(
                  "div",
                  { className: "dsh-whale-danmaku-row" },
                  React.createElement("b", null, "直播收入"),
                  React.createElement(
                    "span",
                    null,
                    "本轮 " + (lastRound ? fmtMoney(lastRound.cost) : "¥0.00") +
                      " · 本场 " + fmtMoney(sessionIncome) + "（估算）",
                  ),
                ),
                incomeRounds.slice(-5).reverse().map((r) =>
                  React.createElement(
                    "div",
                    { key: r.id, className: "dsh-whale-danmaku-row", style: { opacity: 0.85 } },
                    React.createElement(
                      "span",
                      null,
                      "第" + r.turn + "轮 " + fmtMoney(r.cost) + " · " +
                        Number(r.totalTokens || 0).toLocaleString() + " tokens" +
                        (r.model ? " · " + r.model : ""),
                    ),
                  ),
                ),
                React.createElement(
                  "div",
                  { className: "dsh-whale-danmaku-row" },
                  React.createElement("input", {
                    type: "password",
                    value: keyInput,
                    placeholder: configInfo && configInfo.hasKey
                      ? "DeepSeek Key 已保存（尾号 " + (configInfo.keyTail || "****") + "），填新可覆盖"
                      : "填 DeepSeek API Key 查余额",
                    autoComplete: "off",
                    onChange: (e) => setKeyInput(e.target.value),
                    onKeyDown: (e) => { if (e.key === "Enter") saveKey(); },
                  }),
                  React.createElement("button", { onClick: saveKey }, "保存"),
                ),
              )
            : bubble
              ? renderBubble(bubble)
              : null,
          React.createElement(
            "div",
            { className: "dsh-whale-danmaku-row" },
            React.createElement(
              "button",
              {
                onClick: togglePanel,
                style: {
                  background: "rgba(13,27,48,.92)", color: "#e0f2fe",
                  border: "1px solid rgba(125,211,252,.5)", borderRadius: 999,
                  padding: "3px 12px", cursor: "pointer", fontSize: 12.5,
                },
              },
              panelOpen ? "收起面板" : "面板",
            ),
          ),
          React.createElement("div", {
            className: "dsh-whale-danmaku-whale",
            title: "鲸鱼主播（点我报余额或直播收入）",
            onClick: clickWhale,
            dangerouslySetInnerHTML: { __html: whaleSvg(faceOverride || state) },
          }),
        ),
      );
    }

    // ── plugin body ───────────────────────────────────────────────────────
    var pluginName = "dsh-whale-danmaku";
    var inject = ["slots", "uiSession", "uiSession.sessionStatus"];

    function apply(ctx) {
      var slots = ctx.get("slots");
      if (!slots) return;
      var uiSession = ctx.get("uiSession");
      ctx.effect(() => connectLiveSession(uiSession), "dsh-whale-danmaku: live session");
      slots.inject("shell.overlay", () =>
        slots.register(
          { name: "shell.overlay", id: "dsh-whale-danmaku", order: 910 },
          () => React.createElement(WhaleDanmakuOverlay),
        ),
      );
    }

    exports.apply = apply;
    exports.name = pluginName;
    exports.inject = inject;
    exports.VERSION = VERSION;
    exports.LINES = LINES;
    exports.HOST_LINES = HOST_LINES;
    exports.deriveState = deriveState;
    exports.diffEvents = diffEvents;
    exports.readLiveSession = readLiveSession;
    exports.whaleSvg = whaleSvg;
    exports.dmStyleFor = dmStyleFor;
    exports.truncateText = truncateText;
    exports.summarizeToolArgs = summarizeToolArgs;
    exports.diffRealEvents = diffRealEvents;
    exports.extractActivity = extractActivity;
    exports.costForUsage = costForUsage;
    exports.isPeakTime = isPeakTime;
    exports.fmtMoney = fmtMoney;
    exports.balanceStateOf = balanceStateOf;
    exports.moneyParts = moneyParts;
    exports.bubbleKindForClick = bubbleKindForClick;
    exports.renderBubble = renderBubble;
    exports.bubblePhaseAt = bubblePhaseAt;
    exports.BUBBLE_VISIBLE_MS = BUBBLE_VISIBLE_MS;
    exports.BUBBLE_LEAVE_MS = BUBBLE_LEAVE_MS;
    exports.incomeRecord = incomeRecord;
    exports.PRICING = PRICING;
    return module.exports;
  },
});
