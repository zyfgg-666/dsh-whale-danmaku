/**
 * dsh-whale-danmaku host half: 鲸鱼弹幕直播间 (Whale Danmaku Live).
 *
 * The client half derives danmaku from the live session state on its own;
 * the host half only provides:
 *   1. an in-memory announcement queue behind authenticated Connection
 *      routes (`/api/dsh-whale-danmaku/events`, `/api/dsh-whale-danmaku/announce`),
 *   2. a model-callable `whale_announce` tool so the agent itself can send
 *      a danmaku / host announcement into the live room.
 *
 * Everything here is original: mascot, lines and code were written for this
 * plugin. No assets or text from any other project are included.
 */

import { defineTool } from "@deepseek-ai/dsh-tools";
import { mkdir, readFile, writeFile, chmod } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const name = "dsh-whale-danmaku";
export const inject = ["connection", "tools"];

export const VERSION = "0.2.0";
export const API_PREFIX = "/api/dsh-whale-danmaku";
export const EVENTS_ROUTE = API_PREFIX + "/events";
export const ANNOUNCE_ROUTE = API_PREFIX + "/announce";
export const BALANCE_ROUTE = API_PREFIX + "/balance";
export const CONFIG_ROUTE = API_PREFIX + "/config";
export const DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com";
export const TOP_UP_URL = "https://platform.deepseek.com/top_up";

const MAX_QUEUE = 200;
const MAX_TEXT = 120;

function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function cleanText(value) {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
}

/** Create the announcement queue (exported for tests). */
export function createQueue() {
  let seq = 0;
  const items = [];
  return {
    push(kind, text) {
      const clean = cleanText(text);
      if (!clean) return null;
      seq += 1;
      const item = { seq, kind: kind || "host", text: clean, at: Date.now() };
      items.push(item);
      if (items.length > MAX_QUEUE) items.splice(0, items.length - MAX_QUEUE);
      return item;
    },
    since(after) {
      const n = Number.isFinite(after) ? after : 0;
      return { seq, items: items.filter((i) => i.seq > n) };
    },
  };
}

/** Normalize a DeepSeek GET /user/balance payload. Pure, exported for tests. */
export function parseBalance(payload) {
  if (!payload || typeof payload !== "object") return null;
  const infos = Array.isArray(payload.balance_infos) ? payload.balance_infos : [];
  const info = infos.find((i) => i && i.currency === "CNY") || infos[0];
  if (!info) return null;
  const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };
  return {
    isAvailable: payload.is_available !== false,
    currency: info.currency || "CNY",
    total: num(info.total_balance),
    granted: num(info.granted_balance),
    toppedUp: num(info.topped_up_balance),
  };
}

/** Balance state: empty (钱包空空) / low (<5) / ok. Pure, exported for tests. */
export function balanceStateOf(balance) {
  if (!balance) return "unknown";
  if (!balance.isAvailable || balance.total <= 0) return "empty";
  if (balance.total < 5) return "low";
  return "ok";
}

function configPath(env) {
  const home = (env.DSH_HOME || "").trim() || join(homedir(), ".dsh");
  return join(home, "dsh-whale-danmaku", "config.json");
}

async function loadConfig(env) {
  try {
    const raw = await readFile(configPath(env), "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

async function saveConfig(env, config) {
  const path = configPath(env);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
  await chmod(path, 0o600).catch(() => {});
}

/**
 * Resolve DeepSeek access: env overrides win (used by tests to route through
 * a local proxy with a dummy key), then the panel-saved config file.
 * The key itself is only ever used in the Authorization header; it is never
 * logged or returned (only a 4-char tail for display).
 */
async function resolveAccess(env) {
  const config = await loadConfig(env);
  const apiKey = (env.DSH_WHALE_DANMAKU_DEEPSEEK_API_KEY || config.deepseekApiKey || "").trim();
  const baseUrl = (
    env.DSH_WHALE_DANMAKU_DEEPSEEK_BASE_URL ||
    config.deepseekBaseUrl ||
    DEFAULT_DEEPSEEK_BASE_URL
  ).replace(/\/+$/, "");
  return { apiKey, baseUrl, config };
}

export function apply(ctx) {
  const queue = createQueue();
  const env = process.env;

  const eventsHandler = async (request) => {
    if (request.method !== "GET") {
      return jsonResponse(405, { ok: false, code: "method_not_allowed" });
    }
    const url = new URL(request.url);
    const since = Number(url.searchParams.get("since") || 0);
    return jsonResponse(200, { ok: true, ...queue.since(since) });
  };

  const announceHandler = async (request) => {
    if (request.method !== "POST") {
      return jsonResponse(405, { ok: false, code: "method_not_allowed" });
    }
    let body = null;
    try {
      body = await request.json();
    } catch {
      return jsonResponse(400, { ok: false, code: "bad_json" });
    }
    const kind = ["user", "danmaku", "success", "error"].includes(body && body.kind)
      ? body.kind
      : "host";
    const item = queue.push(kind, body && body.text);
    if (!item) return jsonResponse(400, { ok: false, code: "empty_text" });
    return jsonResponse(200, { ok: true, item });
  };

  const configHandler = async (request) => {
    if (request.method === "GET") {
      const { apiKey, baseUrl } = await resolveAccess(env);
      return jsonResponse(200, {
        ok: true,
        hasKey: Boolean(apiKey),
        keyTail: apiKey ? apiKey.slice(-4) : null,
        baseUrl,
        topUpUrl: TOP_UP_URL,
      });
    }
    if (request.method !== "POST") {
      return jsonResponse(405, { ok: false, code: "method_not_allowed" });
    }
    let body = null;
    try {
      body = await request.json();
    } catch {
      return jsonResponse(400, { ok: false, code: "bad_json" });
    }
    const config = await loadConfig(env);
    if (body && typeof body.apiKey === "string") {
      const key = body.apiKey.trim();
      if (key) config.deepseekApiKey = key;
      else delete config.deepseekApiKey;
    }
    if (body && typeof body.baseUrl === "string") {
      const base = body.baseUrl.trim().replace(/\/+$/, "");
      if (base) config.deepseekBaseUrl = base;
      else delete config.deepseekBaseUrl;
    }
    await saveConfig(env, config);
    const { apiKey, baseUrl } = await resolveAccess(env);
    return jsonResponse(200, {
      ok: true,
      hasKey: Boolean(apiKey),
      keyTail: apiKey ? apiKey.slice(-4) : null,
      baseUrl,
      topUpUrl: TOP_UP_URL,
    });
  };

  const balanceHandler = async (request) => {
    if (request.method !== "GET") {
      return jsonResponse(405, { ok: false, code: "method_not_allowed" });
    }
    const { apiKey, baseUrl } = await resolveAccess(env);
    if (!apiKey) {
      return jsonResponse(200, { ok: false, code: "no_key", topUpUrl: TOP_UP_URL });
    }
    let resp;
    try {
      resp = await fetch(baseUrl + "/user/balance", {
        headers: { authorization: "Bearer " + apiKey, accept: "application/json" },
      });
    } catch {
      return jsonResponse(200, { ok: false, code: "fetch_failed", topUpUrl: TOP_UP_URL });
    }
    if (!resp.ok) {
      return jsonResponse(200, {
        ok: false,
        code: resp.status === 401 ? "bad_key" : "upstream_" + resp.status,
        topUpUrl: TOP_UP_URL,
      });
    }
    let payload = null;
    try {
      payload = await resp.json();
    } catch {
      return jsonResponse(200, { ok: false, code: "bad_payload", topUpUrl: TOP_UP_URL });
    }
    const balance = parseBalance(payload);
    if (!balance) {
      return jsonResponse(200, { ok: false, code: "bad_payload", topUpUrl: TOP_UP_URL });
    }
    return jsonResponse(200, {
      ok: true,
      balance,
      state: balanceStateOf(balance),
      topUpUrl: TOP_UP_URL,
      at: Date.now(),
    });
  };

  for (const [path, methods, handler] of [
    [EVENTS_ROUTE, ["GET"], eventsHandler],
    [ANNOUNCE_ROUTE, ["POST"], announceHandler],
    [BALANCE_ROUTE, ["GET"], balanceHandler],
    [CONFIG_ROUTE, ["GET", "POST"], configHandler],
  ]) {
    ctx.effect(
      () =>
        ctx.connection.fetch.register({
          path,
          methods,
          requestBody: "buffered",
          fetch: handler,
        }),
      `dsh-whale-danmaku: route ${path}`,
    );
  }

  ctx.tools.register(
    defineTool({
      name: "whale_announce",
      description:
        "Send a short danmaku comment or host announcement to the Whale Danmaku Live overlay in the user's web UI. Use it sparingly for fun milestones (starting a big task, finishing, hitting a funny error). Keep it under 60 characters, Chinese preferred.",
      parameters: {
        text: {
          type: "string",
          required: true,
          description: "The danmaku text to float across the user's screen",
        },
        kind: {
          type: "string",
          description: "'host' for the whale host speaking (default), 'danmaku' for an audience comment",
        },
      },
      output: {
        schema: { type: "string" },
        render: (_args, value) => [{ type: "text", text: value }],
      },
      async execute(args) {
        const item = queue.push(args.kind === "danmaku" ? "danmaku" : "host", args.text);
        return item ? `弹幕已发送：${item.text}` : "弹幕为空，未发送";
      },
    }),
  );

  ctx.logger?.info?.("[dsh-whale-danmaku] 鲸鱼弹幕直播间开播了");
}
