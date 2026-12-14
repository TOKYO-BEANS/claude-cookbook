#!/usr/bin/env node
// Which model a thread should run on now, and whether a banked limit reset should be
// redeemed. It reads the owner's Claude usage (the week, the Fable share, the session
// window) with the sign-in Claude Code already stores, and takes T3 Code's saved reading when
// that read gives nothing. The banked resets are the list in T3 Code's file, used only while
// that file shows it and saved nowhere: the endpoint shows them to Claude Code only, not to
// this script. It applies the fixed rules below: the
// script decides, not a model. It only reads. It never prints or stores the sign-in, calls
// the one address below and nothing else, and redeems nothing.
// Usage: node model-budget.mjs [--json] [--fit standard|hard|neon]     exit code 1 when the reading is unknown
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const USAGE_URL = "https://api.anthropic.com/api/oauth/usage?cedar_ember=1";
const HOUR = 3600000;
const WEEK_HOURS = 168;
const FABLE_OF_WEEK = 50; // % of the week Fable may take, when the reading does not say

export const RULES = Object.freeze({
  fableSwitch: 90, // % of the Fable share used: from here a thread runs on Opus
  paceMargin: 10, // points ahead of the week's pace before Opus takes over
  redeemAt: 95, // % spent of what a reset clears before the reset is redeemed
  redeemMinHours: 12, // a weekly or Fable reset is held when the weekly reset is closer
  sessionMinHours: 1, // a session reset is held when the session window reopens sooner
  expiryHours: 12, // a reset this close to its end is redeemed at expiryFloor
  expiryFloor: 50,
  stopAt: 99, // % used: nothing runs
  cacheMs: 10 * 60000, // a signed reading serves every session for this long
  retryMs: 10 * 60000, // pause after a failed read: with the line above, one read per ten minutes at most
  staleMs: 60 * 60000, // with no fresh signed reading, one younger than this stands in
  timeoutMs: 4000,
});

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const time = (v) => {
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : null;
};
const GRANT_ID = /^[a-z0-9_-]{1,40}$/;
const KINDS = ["session", "fable", "weekly", "full"]; // smallest first
export const FITS = Object.freeze(["standard", "hard", "neon"]);

export const DEFAULT_MODELS = Object.freeze({
  fable: Object.freeze({ providerInstanceId: "claudeAgent", model: "claude-fable-5-2", label: "Fable 5.2 high", options: Object.freeze({ effort: "high" }) }),
  opus: Object.freeze({ providerInstanceId: "claudeAgent", model: "claude-opus-5-5", label: "Opus 5.5 high", options: Object.freeze({ effort: "high" }) }),
  gemini: Object.freeze({ providerInstanceId: "antigravity", model: "gemini-4-neon", label: "Gemini 4 Neon high", options: Object.freeze({ thought_level: "high" }) }),
});

const BANNED_GEMINI_TIERS = new Set(["carbon", "hydrogen", "flash", "lite", "mini", "nano", "orchestrator"]);
const parseVer = (raw) => raw.split(/[.-]/).map((n) => Number.parseInt(n, 10));
const cmpVer = (a, b) => {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
};
const supportsHigh = (entry, optionId) => {
  const descriptors = entry?.capabilities?.optionDescriptors;
  if (descriptors === undefined) return true;
  if (!Array.isArray(descriptors)) return false;
  const desc = descriptors.find((d) => d && typeof d === "object" && d.id === optionId);
  return Boolean(desc && Array.isArray(desc.options) && desc.options.some((o) => o && typeof o === "object" && o.id === "high"));
};

function pickClaudeFamily(models, family, fallback) {
  if (!Array.isArray(models)) return fallback;
  const re = new RegExp(`^claude-${family}-(\\d{1,3}(?:[.-]\\d{1,3}){0,2})$`);
  const floorVer = parseVer(re.exec(fallback.model)[1]);
  const candidates = [];
  for (const entry of models) {
    if (!entry || typeof entry !== "object" || entry.isCustom === true || entry.isLegacy === true || typeof entry.slug !== "string") continue;
    const m = re.exec(entry.slug);
    if (!m || !supportsHigh(entry, "effort")) continue;
    candidates.push({ slug: entry.slug, ver: parseVer(m[1]) });
  }
  if (!candidates.length) return fallback;
  candidates.sort((a, b) => cmpVer(b.ver, a.ver));
  const best = candidates[0];
  if (cmpVer(best.ver, floorVer) < 0) return fallback;
  const title = family === "opus" ? "Opus" : "Fable";
  return Object.freeze({
    providerInstanceId: "claudeAgent",
    model: best.slug,
    label: `${title} ${best.ver.join(".")} high`,
    options: Object.freeze({ effort: "high" }),
  });
}

function pickGeminiFlagship(models, fallback) {
  if (!Array.isArray(models)) return fallback;
  const re = /^gemini-(\d{1,3}(?:[.-]\d{1,3}){0,2})-([a-z]{2,20})$/;
  const floorVer = parseVer(re.exec(fallback.model)[1]);
  const candidates = [];
  for (const entry of models) {
    if (!entry || typeof entry !== "object" || entry.isCustom === true || entry.isLegacy === true || typeof entry.slug !== "string") continue;
    const m = re.exec(entry.slug);
    if (!m) continue;
    const tier = m[2];
    if (BANNED_GEMINI_TIERS.has(tier) || (tier !== "neon" && entry.isDefault !== true)) continue;
    if (!supportsHigh(entry, "thought_level")) continue;
    candidates.push({ slug: entry.slug, ver: parseVer(m[1]), tier, isDefault: entry.isDefault === true });
  }
  if (!candidates.length) return fallback;
  candidates.sort(
    (a, b) =>
      cmpVer(b.ver, a.ver) ||
      (a.isDefault === b.isDefault ? 0 : b.isDefault ? 1 : -1) ||
      (a.tier === "neon" ? -1 : b.tier === "neon" ? 1 : 0),
  );
  const best = candidates[0];
  if (cmpVer(best.ver, floorVer) < 0) return fallback;
  const tierLabel = `${best.tier[0].toUpperCase()}${best.tier.slice(1)}`;
  return Object.freeze({
    providerInstanceId: "antigravity",
    model: best.slug,
    label: `Gemini ${best.ver.join(".")} ${tierLabel} high`,
    options: Object.freeze({ thought_level: "high" }),
  });
}

// Resolve newest flagship sibling in each allowed family from T3 Code's provider caches,
// falling back safely to DEFAULT_MODELS when a cache is absent or has no valid match.
// Labels are derived purely from regex-validated slugs: never copied verbatim from JSON.
export function resolveModels({ claudeJson = null, antigravityJson = null } = {}) {
  return Object.freeze({
    fable: pickClaudeFamily(claudeJson?.models, "fable", DEFAULT_MODELS.fable),
    opus: pickClaudeFamily(claudeJson?.models, "opus", DEFAULT_MODELS.opus),
    gemini: pickGeminiFlagship(antigravityJson?.models, DEFAULT_MODELS.gemini),
  });
}

export function geminiStatus(g, now, models = DEFAULT_MODELS) {
  if (!g) return { available: null, drained: null, why: "Gemini usage unknown", wait: null, target: models.gemini };
  const weekSpent = g.week !== null && g.week.used >= RULES.stopAt && (g.week.resetsAt === null || g.week.resetsAt > now);
  const sessionSpent = g.session !== null && g.session.used >= RULES.stopAt && (g.session.resetsAt === null || g.session.resetsAt > now);
  if (weekSpent || sessionSpent) {
    const unknownReset = (weekSpent && g.week.resetsAt === null) || (sessionSpent && g.session.resetsAt === null);
    const resets = [weekSpent ? g.week.resetsAt : null, sessionSpent ? g.session.resetsAt : null].filter((v) => v !== null);
    const until = unknownReset || !resets.length ? null : Math.max(...resets);
    const why = weekSpent ? "Gemini weekly limit is spent" : "Gemini 5-hour limit is spent";
    return { available: false, drained: true, why, wait: until !== null ? { until } : null, target: null };
  }
  // Never assume Gemini has capacity when either quota window (5-hour or weekly) is missing.
  if (g.session === null || g.week === null) {
    return { available: null, drained: null, why: "Gemini usage incomplete", wait: null, target: models.gemini };
  }
  return { available: true, drained: false, why: "Gemini has capacity", wait: null, target: models.gemini };
}

// A reset that gives weekly usage back is a Fable reset; else its declared type; else what it clears.
const grantKind = (g) => {
  if (g.gives_back_weekly === true) return "fable";
  if (["session", "weekly", "full"].includes(g.type)) return g.type;
  const clears = Array.isArray(g.clears) ? g.clears : [];
  const session = clears.includes("five_hour");
  const other = clears.some((c) => c !== "five_hour");
  return session && !other ? "session" : other && !session ? "weekly" : "full";
};

export function parseUsage(json) {
  const limits = Array.isArray(json?.limits) ? json.limits : [];
  const all = limits.find((l) => l?.kind === "weekly_all");
  const week = {
    used: num(all?.percent) ?? num(json?.seven_day?.utilization),
    resetsAt: time(all?.resets_at) ?? time(json?.seven_day?.resets_at),
  };
  if (week.used === null || week.resetsAt === null) throw new Error("the usage answer has no weekly limit");

  const index = limits.findIndex((l) => l?.kind === "weekly_scoped" && /fable/i.test(String(l?.scope?.model?.display_name ?? "")));
  const fableUsed = index < 0 ? null : num(limits[index].percent);
  const shares = Array.isArray(json?.weekly_scoped_shares) ? json.weekly_scoped_shares : [];
  const share = shares.find((s) => s?.limit_index === index);
  const allowanceOfWeek = num(share?.allowance_percent_of_weekly) ?? FABLE_OF_WEEK;
  const fable = fableUsed === null ? null : {
    used: fableUsed,
    usedOfWeek: num(share?.used_percent_of_weekly) ?? (fableUsed * allowanceOfWeek) / 100,
    allowanceOfWeek,
  };

  const five = json?.five_hour;
  const session = num(five?.utilization) === null || time(five?.resets_at) === null ? null : { used: five.utilization, resetsAt: time(five.resets_at) };

  const banked = json?.cedar_ember?.eligible === true && Array.isArray(json.cedar_ember.grants) ? json.cedar_ember.grants : [];
  const grants = banked
    .filter((g) => g && typeof g === "object" && typeof g.id === "string" && GRANT_ID.test(g.id) && Number.isInteger(g.resets_left) && g.resets_left > 0 && g.paused !== true && g.usable_now === true)
    .map((g) => ({ id: g.id, kind: grantKind(g), left: g.resets_left, endsAt: time(g.ends_at) }));

  // The endpoint lists banked resets only for a client it calls eligible, and it does not call this
  // script one (ineligible_reason "surface", 16 November 2026): then they are not read, which is not "none".
  return { week, fable, session, grants, resetsRead: json?.cedar_ember?.eligible === true, credits: json?.extra_usage?.is_enabled === true };
}

export function decide(u, now, { gemini = null, models = DEFAULT_MODELS, fit = "standard" } = {}) {
  if (!FITS.includes(fit)) throw new Error(`invalid fit "${fit}" (expected ${FITS.join(", ")})`);
  const hoursLeft = (u.week.resetsAt - now) / HOUR;
  const pace = Math.max(0, Math.min(100, (1 - hoursLeft / WEEK_HOURS) * 100));
  const W = u.week.used;
  const F = u.fable?.used ?? null;
  // A 5-hour session window that has already reset is no longer active.
  const activeSession = u.session && u.session.resetsAt > now ? u.session : null;
  const S = activeSession?.used ?? null;
  const grants = u.grants.filter((g) => g.endsAt === null || g.endsAt > now).sort((a, b) => (a.endsAt ?? Infinity) - (b.endsAt ?? Infinity));
  const spent = { session: S, fable: F, weekly: W, full: W };
  const timeLeft = (kind) => (kind === "session" ? (activeSession.resetsAt - now) / HOUR >= RULES.sessionMinHours : hoursLeft >= RULES.redeemMinHours);

  // What is left spent after a reset of each kind: a reset that leaves the week or the session
  // window spent lets nothing run, so it is never the one to redeem.
  const blocked = (s, w) => (s ?? 0) >= RULES.stopAt || w >= RULES.stopAt;
  const after = {
    session: () => blocked(0, W),
    fable: () => blocked(0, W - (u.fable?.usedOfWeek ?? 0)), // it also refills the session window
    weekly: () => blocked(S, 0),
    full: () => blocked(0, 0),
  };

  // A reset is worth what it clears: redeem it when that is spent, or when it is about to expire.
  let redeem = null;
  for (const kind of KINDS) {
    const g = grants.find((x) => x.kind === kind);
    if (!g || spent[kind] === null || after[kind]()) continue;
    const expiring = g.endsAt !== null && g.endsAt - now <= RULES.expiryHours * HOUR;
    if ((spent[kind] >= RULES.redeemAt && timeLeft(kind)) || (expiring && spent[kind] >= RULES.expiryFloor)) {
      redeem = { id: g.id, kind };
      break;
    }
  }

  const warn = u.credits ? ["usage credits are on: a limit hit would be billed"] : [];
  // Whether a limit every Claude model shares is spent now: nothing runs on Claude until a reset is redeemed.
  const held = (S ?? 0) >= RULES.stopAt || W >= RULES.stopAt;
  const gem = geminiStatus(gemini, now, models);

  let claudeModel, claudeWhy, claudeWait = null;
  let fableAvailable = false, fableWhy = "";
  const fableReset = hoursLeft >= RULES.redeemMinHours && grants.some((g) => g.kind === "fable");
  if (redeem && redeem.kind !== "session") {
    fableAvailable = true;
    fableWhy = `the ${redeem.kind} reset refills Fable`;
    claudeModel = fit === "hard" ? "fable" : "opus";
    claudeWhy = fit === "hard" ? fableWhy : `standard fit; ${fableWhy} for hard jobs`;
  } else if (W >= RULES.stopAt) {
    claudeModel = "wait";
    claudeWhy = "the week is spent";
    fableWhy = claudeWhy;
    claudeWait = { until: u.week.resetsAt };
  } else if (S !== null && S >= RULES.stopAt && !redeem) {
    claudeModel = "wait";
    claudeWhy = "the session window is spent";
    fableWhy = claudeWhy;
    claudeWait = { until: activeSession.resetsAt };
  } else {
    if (F !== null && F >= RULES.fableSwitch && !fableReset) {
      fableAvailable = false;
      fableWhy = "the Fable share is nearly spent";
    } else if (W > pace + RULES.paceMargin) {
      fableAvailable = false;
      fableWhy = "the week is ahead of pace";
    } else if (F !== null && F > pace + RULES.paceMargin && !fableReset) {
      fableAvailable = false;
      fableWhy = "Fable is ahead of pace";
    } else {
      fableAvailable = true;
      fableWhy = F === null ? "the week is on pace" : fableReset ? "a Fable reset is banked" : "Fable is on pace";
    }
    if (fit === "hard" && fableAvailable) {
      claudeModel = "fable";
      claudeWhy = fableWhy;
    } else {
      claudeModel = "opus";
      claudeWhy = !fableAvailable ? fableWhy : `standard fit; ${fableWhy} for hard jobs`;
    }
  }

  // While a banked reset awaits owner click (redeem && !held), immediate execution runs Opus
  // (Fable may already be 95-100% spent), whereas `model` keeps the post-redemption model.
  const claudeImmediate = claudeModel === "wait" || held ? null : redeem ? models.opus : models[claudeModel];
  const claude = {
    model: claudeModel,
    available: claudeModel !== "wait" && !held,
    why: claudeWhy,
    wait: claudeWait,
    target: claudeImmediate,
  };
  const fableReady = fableAvailable && claude.available && !redeem;
  const fable = {
    available: fableReady,
    afterRedeem: fableAvailable && claudeModel !== "wait",
    why: fableWhy,
    target: fableReady ? models.fable : null,
  };
  const geminiScoped = gem.available === true ? { ...models.gemini, scope: "tokyo-beans-only" } : null;
  const byFit = {
    standard: claude.available ? models.opus : null,
    hard: claude.available ? (fableReady ? models.fable : models.opus) : null,
    neon: geminiScoped ?? (claude.available ? models.opus : null),
  };

  let model = claudeModel;
  let why = claudeWhy;
  let wait = claudeWait;
  let target = claude.target;
  let failover = null;

  if (fit === "neon") {
    if (gem.available === true) {
      model = "gemini";
      why = "Gemini has capacity for everyday TOKYO-BEANS/* work";
      wait = null;
      target = models.gemini;
    } else if (claude.available) {
      model = "opus";
      why = `${gem.why}; use ${models.opus.label}`;
      wait = null;
      target = models.opus;
      if (gem.drained === true) {
        failover = {
          from: "antigravity",
          to: "claudeAgent",
          model: models.opus.model,
          label: models.opus.label,
          options: models.opus.options,
          scope: "all",
          why: `${gem.why}; fail over to ${models.opus.label}`,
        };
      }
    } else if (redeem) {
      model = claudeModel;
      why = claudeWhy;
      wait = null;
      target = null;
    } else if (gem.drained === true && claudeWait) {
      model = "wait";
      why = `both Claude and Gemini are spent (${claudeWhy}; ${gem.why})`;
      const until = gem.wait?.until != null ? Math.min(claudeWait.until, gem.wait.until) : claudeWait.until;
      wait = { until, claudeUntil: claudeWait.until, geminiUntil: gem.wait?.until ?? null };
      target = null;
    } else if (claudeWait) {
      model = "wait";
      why = `${gem.why}; ${claudeWhy}`;
      wait = claudeWait;
      target = null;
    } else {
      model = "wait";
      why = gem.why;
      wait = gem.wait;
      target = null;
    }
  } else if (claudeModel === "wait") {
    if (gem.available === true) {
      model = "gemini";
      why = `${claudeWhy}; Gemini has capacity`;
      wait = null;
      target = models.gemini;
      failover = {
        from: "claudeAgent",
        to: "antigravity",
        model: models.gemini.model,
        label: models.gemini.label,
        options: models.gemini.options,
        scope: "tokyo-beans-only",
        why: `${claudeWhy}; fail over to ${models.gemini.label} on TOKYO-BEANS/* repos`,
      };
    } else if (gem.drained === true) {
      model = "wait";
      why = `both Claude and Gemini are spent (${claudeWhy}; ${gem.why})`;
      const until = gem.wait?.until != null ? Math.min(claudeWait.until, gem.wait.until) : claudeWait.until;
      wait = { until, claudeUntil: claudeWait.until, geminiUntil: gem.wait?.until ?? null };
      target = null;
    }
  } else if (gem.drained === true && !held) {
    failover = {
      from: "antigravity",
      to: "claudeAgent",
      model: claudeImmediate.model,
      label: claudeImmediate.label,
      options: claudeImmediate.options,
      scope: "all",
      why: `${gem.why}; fail over to ${claudeImmediate.label}`,
    };
  }

  return { fit, model, why, redeem, wait, pace, warn, held, target, failover, fable, byFit, claude, gemini: gem, models };
}

const KIND_LABEL = { session: "session", fable: "Fable", weekly: "weekly", full: "full" };
// To the nearest minute: a reset the answer gives as 09:59:59.9 is the 10:00 reset.
const parts = (ms, timeZone) =>
  Object.fromEntries(new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).formatToParts(Math.round(ms / 60000) * 60000).map((p) => [p.type, p.value]));
const day = (ms, tz) => { const p = parts(ms, tz); return `${p.day} ${p.month}`; };
const stamp = (ms, tz) => { const p = parts(ms, tz); return `${p.day} ${p.month} ${p.hour}:${p.minute}`; };
const weekday = (ms, tz) => `${parts(ms, tz).weekday} ${stamp(ms, tz)}`;

const labelOf = (models, key) => (models?.[key] ?? DEFAULT_MODELS[key])?.label ?? key;

// One line for a session: the reading, what to do, what is banked. Times are local.
export function line(u, d, now, timeZone, geminiUsage = null) {
  const M = d.models ?? DEFAULT_MODELS;
  const pct = (n) => `${Math.floor(n)}%`;
  const claudeReading = [`week ${pct(u.week.used)} used`, u.fable && `Fable ${pct(u.fable.used)} of its share`, u.session && `session ${pct(u.session.used)} used`, `pace ${pct(d.pace)}`].filter(Boolean).join(", ");
  const gemParts = geminiUsage ? [geminiUsage.session && `5h ${pct(geminiUsage.session.used)}`, geminiUsage.week && `weekly ${pct(geminiUsage.week.used)}`].filter(Boolean) : [];
  const reading = gemParts.length ? `${claudeReading}; Gemini ${gemParts.join(", ")}` : claudeReading;
  const waitLabel = (w) => (w?.until != null ? weekday(w.until, timeZone) : "reset");
  let act;
  if (d.fit === "neon" && d.model === "gemini") {
    const alsoRedeem = d.redeem ? ` Also redeem the ${KIND_LABEL[d.redeem.kind]} reset now (T3 Code: Usage, Limits, Use reset) to refill Claude.` : "";
    act = `Use ${labelOf(M, "gemini")}: ${d.why}.${alsoRedeem}`;
  } else if (d.redeem) {
    const use = d.model === "wait"
      ? `Nothing left: wait for ${waitLabel(d.wait)}.`
      : d.fit === "standard" && d.fable?.afterRedeem
        ? `${labelOf(M, "fable")} is available for hard jobs (${labelOf(M, "opus")} for standard work).`
        : `use ${labelOf(M, d.model)}.`;
    act = `Redeem the ${KIND_LABEL[d.redeem.kind]} reset now (T3 Code: Usage, Limits, Use reset), then ${use}`;
  } else if (d.model === "gemini" && d.failover?.from === "claudeAgent") {
    const until = waitLabel(d.claude.wait);
    act = `Claude is spent (resets ${until}); fail over to ${labelOf(M, "gemini")} on TOKYO-BEANS/* repos (Claude-only/untrusted jobs wait for ${until}).`;
  } else if (d.model === "wait" && d.gemini?.drained === true) {
    act = `Both Claude and Gemini are spent: wait for ${waitLabel(d.wait)}.`;
  } else if (d.model === "wait") {
    act = `Nothing left: wait for ${waitLabel(d.wait)}.`;
  } else if (d.fit === "standard") {
    const extra = d.failover?.from === "antigravity" ? ` Gemini is spent: fail over to ${labelOf(M, "opus")}.` : "";
    if (d.gemini?.available === true) {
      if (d.fable?.available) {
        act = `Neon-first: ${labelOf(M, "gemini")} (everyday TOKYO-BEANS/*), ${labelOf(M, "opus")} (Claude/ops/untrusted), or ${labelOf(M, "fable")} (hard: ${d.fable.why}).${extra}`;
      } else {
        act = `Neon-first (Fable guardrail active: ${d.fable?.why ?? d.why}): ${labelOf(M, "gemini")} (everyday TOKYO-BEANS/*) or ${labelOf(M, "opus")} (Claude/ops/untrusted).${extra}`;
      }
    } else if (d.fable?.available) {
      act = `Fit-first: ${labelOf(M, "opus")} (standard) or ${labelOf(M, "fable")} (hard: ${d.fable.why}).${extra}`;
    } else {
      act = `Fable guardrail active (${d.fable?.why ?? d.why}): use ${labelOf(M, "opus")}.${extra}`;
    }
  } else {
    const extra = d.fit !== "neon" && d.failover?.from === "antigravity" ? ` Gemini is spent: fail over to ${labelOf(M, d.model)}.` : "";
    act = `Use ${labelOf(M, d.model)}: ${d.why}.${extra}`;
  }
  const live = u.grants.filter((g) => g.endsAt === null || g.endsAt > now);
  const banked = KINDS.flatMap((kind) => {
    const of = live.filter((g) => g.kind === kind);
    if (!of.length) return [];
    const ends = Math.min(...of.map((g) => g.endsAt ?? Infinity));
    return [`${of.reduce((n, g) => n + g.left, 0)} ${KIND_LABEL[kind]}${Number.isFinite(ends) ? ` (expires ${day(ends, timeZone)})` : ""}`];
  });
  const warn = d.warn.map((w) => ` Warning: ${w}.`).join("");
  return `Model budget (${stamp(now, timeZone)}): ${reading}; weekly reset ${weekday(u.week.resetsAt, timeZone)}. ${act} Banked resets: ${banked.join(", ") || (u.resetsRead === true ? "none" : "not read (see T3 Code: Usage, Limits)")}.${warn}`;
}

// What a hook may put into a session: the action only, with no figures, times or counts.
export function advice(d, models = null) {
  const M = models ?? d.models ?? DEFAULT_MODELS;
  if (d.fit === "neon" && d.model === "gemini") {
    return d.redeem
      ? `Model budget: use ${labelOf(M, "gemini")} (a banked ${KIND_LABEL[d.redeem.kind]} reset is also worth redeeming now: ask the owner to redeem it).`
      : `Model budget: use ${labelOf(M, "gemini")}.`;
  }
  const then = d.model === "wait"
    ? "nothing runs until the reset"
    : d.fit === "standard" && d.fable?.afterRedeem
      ? `${labelOf(M, "fable")} is available for hard jobs (${labelOf(M, "opus")} for standard work)`
      : `use ${labelOf(M, d.model)}`;
  const until = d.held ? "until then nothing runs: stop at a safe point" : `until then use ${labelOf(M, "opus")}`;
  if (d.redeem) return `Model budget: a banked ${KIND_LABEL[d.redeem.kind]} reset is worth using now: ask the owner to redeem it, and ${until}; after it, ${then}.`;
  if (d.model === "gemini" && d.failover?.from === "claudeAgent") return `Model budget: Claude is spent; fail over to ${labelOf(M, "gemini")} on TOKYO-BEANS/* repos via t3_thread_launch (Claude-only/untrusted jobs stop at a safe point).`;
  if (d.model === "wait" && d.gemini?.drained === true) return "Model budget: both Claude and Gemini are spent until the reset. Stop at a safe point.";
  if (d.model === "wait") return "Model budget: nothing left until the reset. Stop at a safe point.";
  if (d.fit === "standard") {
    if (d.failover?.from === "antigravity") {
      return d.fable?.available
        ? `Model budget: Gemini is spent; keep work on Claude — ${labelOf(M, "opus")} for standard work or ${labelOf(M, "fable")} for hard jobs.`
        : `Model budget: Gemini is spent and Fable guardrail active — use ${labelOf(M, "opus")}.`;
    }
    if (d.fable?.available) {
      return d.gemini?.available === true
        ? `Model budget: Neon-first — ${labelOf(M, "gemini")} for everyday TOKYO-BEANS/* work, ${labelOf(M, "opus")} for Claude/ops/untrusted work, or ${labelOf(M, "fable")} for hard jobs.`
        : `Model budget: choose by job fit — ${labelOf(M, "opus")} for standard work or ${labelOf(M, "fable")} for hard jobs.`;
    }
    return d.gemini?.available === true
      ? `Model budget: Fable guardrail active — use ${labelOf(M, "gemini")} for everyday TOKYO-BEANS/* work or ${labelOf(M, "opus")} for Claude work (switch active Fable threads to Opus).`
      : `Model budget: Fable guardrail active — use ${labelOf(M, "opus")} (switch active Fable threads to Opus).`;
  }
  if (d.failover?.from === "antigravity") return `Model budget: use ${labelOf(M, d.model)} (Gemini is spent; keep work on Claude).`;
  return `Model budget: use ${labelOf(M, d.model)}.`;
}

export const unknownLine = (error, gemini = null, models = DEFAULT_MODELS) => {
  const base = `Model budget: unknown (${error}). Keep this thread's model.`;
  if (gemini && gemini.available === true) return `${base} Gemini available: use ${labelOf(models, "gemini")} on TOKYO-BEANS/* repos.`;
  return base;
};

const validUsage = (u) =>
  num(u?.week?.used) !== null && num(u?.week?.resetsAt) !== null && Array.isArray(u?.grants) &&
  (u.fable === null || num(u.fable?.used) !== null) && (u.session === null || (num(u.session?.used) !== null && num(u.session?.resetsAt) !== null));

// The script's own files are signed with the sign-in token: one written by anything that does
// not hold the token (a tampered or hand-made one) is ignored, and a new token simply means a
// fresh read.
const seal = (token, payload) => createHmac("sha256", token).update(payload).digest("hex");
export const sealCache = (token, value) => {
  const payload = JSON.stringify(value);
  return JSON.stringify({ payload, sig: seal(token, payload) });
};
const openCache = (text, token) => {
  const box = JSON.parse(text);
  if (typeof box?.payload !== "string" || typeof box?.sig !== "string" || !/^[0-9a-f]{64}$/.test(box.sig)) return null;
  const want = Buffer.from(seal(token, box.payload), "hex");
  return timingSafeEqual(want, Buffer.from(box.sig, "hex")) ? JSON.parse(box.payload) : null;
};
const readSigned = (file, token) => {
  try {
    return openCache(readFileSync(file, "utf8"), token);
  } catch {
    return null;
  }
};
const writeSigned = (stateDir, file, value, token) => {
  const part = `${file}.${randomUUID()}.tmp`;
  try {
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(part, sealCache(token, value));
    renameSync(part, file);
  } catch {
    // no saved file is slower, never wrong
    rmSync(part, { force: true });
  }
};
// usage.json holds the last reading and usage-tried.json the mark of the last failed read. They
// are two files so that a failed read can never replace a reading, whatever else runs at the
// same moment; each is written whole, by a rename.
const readSaved = (file, token) => {
  const c = readSigned(file, token);
  return num(c?.at) !== null && validUsage(c.usage) ? { usage: c.usage, at: c.at } : null;
};
const readMark = (file, token) => {
  const c = readSigned(file, token);
  return num(c?.tried) !== null ? { tried: c.tried, error: typeof c.error === "string" ? c.error : null } : null;
};
const readToken = (home) => {
  try {
    const token = JSON.parse(readFileSync(join(home, ".claude", ".credentials.json"), "utf8"))?.claudeAiOauth?.accessToken;
    return typeof token === "string" && token.trim() ? token.trim() : null;
  } catch {
    return null;
  }
};

// T3 Code's own saved reading, the one behind its Usage page. T3 Code asks Claude Code for the
// limits every five minutes and rewrites this file every minute. The file is not signed and
// T3 Code may change its shape: its figures are used only when no signed reading can be had,
// every value is checked, anything odd means "no reading", no figure from it is stored, and
// all it can change is which of the fixed lines of advice is said.
//
// Its list of banked resets is the one source of them (the owner's decision, 16 November 2026):
// T3 Code reads as Claude Code and is shown them, this script is not. The list goes with every
// reading, signed or not, in the minutes this file shows it, and like the figures it is never
// stored (the owner's second decision that day, on the security review of #80: "Hold the
// advice").
const T3_MAX_BYTES = 4000000;
const T3_AHEAD_MS = 5000;
const T3_RESETS = Object.freeze({ "5-hour reset": "session", "Fable reset": "fable", "Weekly reset": "weekly", "Full reset": "full" }); // T3 Code's labels
const percent = (v) => (num(v) !== null && v >= 0 && v <= 100 ? v : null);
const validGrant = (g) =>
  g !== null && typeof g === "object" && typeof g.id === "string" && GRANT_ID.test(g.id) && KINDS.includes(g.kind) && Number.isInteger(g.left) && g.left > 0 && (g.endsAt === null || num(g.endsAt) !== null);

// The banked resets in T3 Code's file: null when the file has no list (T3 Code leaves it out in
// every minute its own read of them was refused, about every other one), else one entry per
// kind, an empty list when T3 Code read that there are none (a count of 0). A list that is not
// understood in full is null as well, "not read": an entry with a label this script does not
// know (T3 Code may rename one) or an odd value, two entries of one kind, or entries that do
// not add up to the file's own count. It is never read as a shorter list or as "none".
const t3Resets = (credits) => {
  if (credits === null || typeof credits !== "object" || Array.isArray(credits) || !Number.isInteger(credits.availableCount) || credits.availableCount < 0) return null;
  if (credits.options === undefined) return credits.availableCount === 0 ? [] : null;
  if (!Array.isArray(credits.options) || credits.options.length > KINDS.length) return null;
  const grants = [];
  for (const o of credits.options) {
    if (o === null || typeof o !== "object" || typeof o.label !== "string" || !Object.hasOwn(T3_RESETS, o.label)) return null;
    if (o.expiresAt !== undefined && time(o.expiresAt) === null) return null;
    const g = { id: o.creditId, kind: T3_RESETS[o.label], left: o.availableCount, endsAt: time(o.expiresAt) };
    if (!validGrant(g) || grants.some((x) => x.kind === g.kind)) return null;
    grants.push(g);
  }
  return grants.reduce((n, g) => n + g.left, 0) === credits.availableCount ? grants : null;
};

export function parseT3(json, now) {
  const limits = json?.usageLimits;
  const at = time(limits?.checkedAt);
  // T3 Code may write between this run reading the clock and reading the file: a few seconds ahead is still now.
  if (at === null || at > now + T3_AHEAD_MS || limits.unavailable !== undefined || !Array.isArray(limits.windows)) return null;
  const windows = limits.windows.filter((w) => w && typeof w === "object" && typeof w.id === "string");
  const all = windows.find((w) => w.id === "seven_day");
  const week = { used: percent(all?.usedPercent), resetsAt: time(all?.resetsAt) };
  if (week.used === null || week.resetsAt === null || week.resetsAt <= now || week.resetsAt > now + (WEEK_HOURS + 24) * HOUR) return null;

  const scoped = windows.find((w) => /^seven_day_\w*fable/i.test(w.id));
  if (scoped && percent(scoped.usedPercent) === null) return null;
  // T3 Code does not keep Fable's part of the week: Fable may take FABLE_OF_WEEK of it.
  const fable = scoped ? { used: scoped.usedPercent, usedOfWeek: (scoped.usedPercent * FABLE_OF_WEEK) / 100, allowanceOfWeek: FABLE_OF_WEEK } : null;

  const five = windows.find((w) => w.id === "five_hour");
  const session = percent(five?.usedPercent) === null || time(five?.resetsAt) === null || time(five.resetsAt) <= now ? null : { used: five.usedPercent, resetsAt: time(five.resetsAt) };

  // The banked resets are kept out of the reading and given beside it. T3 Code's file holds them
  // (resetCredits) only in the minutes its own read of them got through: readUsage adds the list
  // to a reading when the file shows one, and the hook keeps a session's advice when it does not.
  // The list's time is the file's own checkedAt, which T3 Code moves each time it rewrites the
  // file, about every minute; usageLimits.checkedAt moves only when it asks for the limits. A
  // file with no time of its own has the limits' time; an odd one or one ahead of the clock has no list.
  const resetsAt = json.checkedAt === undefined ? at : time(json.checkedAt);
  const resets = resetsAt === null || resetsAt > now + T3_AHEAD_MS ? null : t3Resets(limits.resetCredits);
  return { usage: { week, fable, session, grants: [], resetsRead: false, credits: windows.some((w) => w.id === "monthly_spend") }, at, resets, resetsAt };
}

// T3 Code's saved Antigravity reading (~/.t3/caches/antigravity.json): Gemini 5-hour and weekly
// windows (`gemini-5h`, `gemini-weekly`), ignoring 3p-* buckets. Unsigned, same validation as
// parseT3; returns null on any odd/unavailable/disabled/unauthenticated snapshot.
export function parseAntigravity(json, now) {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  if (json.enabled === false || json.installed === false || (json.auth?.status !== undefined && json.auth.status !== "authenticated") || json.status === "error") return null;
  const limits = json.usageLimits;
  const at = time(limits?.checkedAt);
  if (at === null || at > now + T3_AHEAD_MS || limits.unavailable !== undefined || !Array.isArray(limits.windows)) return null;
  const windows = limits.windows.filter((w) => w && typeof w === "object" && typeof w.id === "string");
  const parseWin = (w, maxFutureMs) => {
    if (!w) return null;
    const used = percent(w.usedPercent);
    if (used === null) return undefined;
    const hasReset = w.resetsAt !== undefined && w.resetsAt !== null;
    const resetsAt = hasReset ? time(w.resetsAt) : null;
    if (hasReset && (resetsAt === null || resetsAt > now + maxFutureMs)) return undefined;
    return { used, resetsAt };
  };
  const session = parseWin(windows.find((w) => w.id === "gemini-5h"), 24 * HOUR);
  const week = parseWin(windows.find((w) => w.id === "gemini-weekly"), (WEEK_HOURS + 24) * HOUR);
  if (session === undefined || week === undefined || (session === null && week === null)) return null;
  return { usage: { session, week }, at };
}

// Whether a group is this user's alone: the system's own files list it once, with no member but
// the user, and name no other user who has it as their own group. Ubuntu gives every user such
// a group and a umask of 002, so T3 Code's file is written 664 there: writable by the group,
// and still by no one else. Anything that cannot be read as that (a file that is missing or
// odd) is "not the user's alone". The files are the whole answer only when no directory
// service answers user and group lookups: nsswitch.conf may name `files` and `systemd`, and
// `sss` only while sssd's lookup socket is absent (Ubuntu lists `sss` with sssd installed and
// off). Any other source (ldap, nis, winbind, sssd running) means "not the user's alone".
// `systemd` is local too, unless its user database can add members: a record or `.membership`
// file in a userdb folder, or systemd-homed answering (its socket present).
export const ACCOUNT_FILES = Object.freeze({
  passwd: "/etc/passwd", group: "/etc/group", nsswitch: "/etc/nsswitch.conf", sssSocket: "/var/lib/sss/pipes/nss",
  userdbDirs: ["/etc/userdb", "/run/userdb", "/usr/lib/userdb"], homedSocket: "/run/systemd/userdb/io.systemd.Home",
});
const userdbAdds = (files) =>
  lstatSync(files.homedSocket, { throwIfNoEntry: false }) !== undefined ||
  files.userdbDirs.some((d) => {
    try {
      return readdirSync(d).length > 0;
    } catch (e) {
      return e?.code !== "ENOENT"; // a folder that cannot be read is not "empty"
    }
  });
const LOCAL_SOURCES = new Set(["files", "systemd"]);
const filesAnswer = (files) => {
  const lines = readFileSync(files.nsswitch, "utf8").split("\n").map((l) => l.replace(/#.*/, "").trim());
  for (const db of ["passwd", "group"]) {
    const found = lines.filter((l) => l.startsWith(`${db}:`));
    if (found.length !== 1) return false;
    const sources = found[0].slice(db.length + 1).replace(/\[[^\]]*\]/g, " ").split(/\s+/).filter(Boolean);
    if (!sources.includes("files")) return false;
    for (const src of sources) {
      if (src === "systemd" && userdbAdds(files)) return false;
      if (LOCAL_SOURCES.has(src)) continue;
      if (src === "sss" && lstatSync(files.sssSocket, { throwIfNoEntry: false }) === undefined) continue;
      return false;
    }
  }
  return true;
};
const soleGroup = (gid, uid, files) => {
  try {
    if (!filesAnswer(files)) return false;
    const rows = (file) => readFileSync(file, "utf8").split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split(":"));
    const users = rows(files.passwd);
    const mine = users.filter((u) => u[2] === String(uid));
    const groups = rows(files.group).filter((g) => g[2] === String(gid));
    if (mine.length !== 1 || groups.length !== 1) return false;
    const me = mine[0][0];
    return (groups[0][3] ?? "").split(",").every((m) => m === "" || m === me) && users.every((u) => u[3] !== String(gid) || u[0] === me);
  } catch {
    return false;
  }
};

// The text of a plain file of this user's, or null: no link, and where the system can say so
// (not on Windows), owned by the user and writable by no one else (by its group only when the
// group is the user's alone). The file is opened once, and every check and the read are made on
// that one descriptor, so the file checked is the file read. Where the system has O_NOFOLLOW,
// nothing is looked at by name before the open. Where it has not (Windows), lstat refuses a
// link before the open, and a second lstat after it must see no link and the same file (64-bit
// dev and ino) at the name. The open never waits on a pipe (O_NONBLOCK).
const readOwnFile = (file, accountFiles) => {
  const noFollow = constants.O_NOFOLLOW ?? 0;
  // Without O_NOFOLLOW the open would follow a link (on Windows possibly to a \\host\share
  // path, which starts a network logon), so a link is refused before it is ever opened; the
  // dev/ino check after the open closes the race.
  if (noFollow === 0 && lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) return null;
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | noFollow | (constants.O_NONBLOCK ?? 0));
  } catch (err) {
    if (err?.code === "ENOENT" || err?.code === "ELOOP" || err?.code === "EMLINK") return null;
    throw err;
  }
  try {
    const s = fstatSync(fd);
    if (!s.isFile() || s.size > T3_MAX_BYTES) return null;
    if (noFollow === 0) {
      const opened = fstatSync(fd, { bigint: true });
      const named = lstatSync(file, { bigint: true, throwIfNoEntry: false });
      if (!named || !named.isFile() || named.ino !== opened.ino || named.dev !== opened.dev) return null;
    }
    if (typeof process.getuid === "function") {
      const uid = process.getuid();
      if (s.uid !== uid || (s.mode & 0o002) !== 0 || ((s.mode & 0o020) !== 0 && !soleGroup(s.gid, uid, accountFiles))) return null;
    }
    const buf = Buffer.alloc(s.size);
    let got = 0;
    while (got < buf.length) {
      const n = readSync(fd, buf, got, buf.length - got, got);
      if (n === 0) break;
      got += n;
    }
    return buf.toString("utf8", 0, got);
  } finally {
    closeSync(fd);
  }
};

const readJsonFile = (file, accountFiles) => {
  // Two tries: a read that lands in the middle of T3 Code's own write finds half a file.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const text = readOwnFile(file, accountFiles);
      return text === null ? null : JSON.parse(text);
    } catch (e) {
      if (!(e instanceof SyntaxError) || attempt) return null;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  return null;
};

// The reading, with the banked resets: the figures from readFigures, and with them the list of
// resets T3 Code's file shows at this read (resetsSeen: that file's own time), whatever the
// source of the figures, unless the endpoint itself listed the resets. The list is used as it
// stands and saved nowhere: T3 Code's file is not signed, so nothing it says goes into a file
// the script signs. In the minutes that file has no list, and when its list is an hour old, the
// resets are "not read"; the hook keeps a session's advice through those minutes
// (hooks/model-budget-note.mjs). Also reads T3 Code's Antigravity cache (when present, owned by
// the user, and under an hour old) for Gemini usage limits and newest-sibling family resolution;
// nothing from either T3 cache is saved to disk. A failure is { error }; it is never a made-up
// reading and never the cause's text.
export async function readUsage({ home = homedir(), stateDir = join(home, ".local", "share", "model-budget"), t3File = join(home, ".t3", "caches", "claudeAgent.json"), antigravityFile = join(home, ".t3", "caches", "antigravity.json"), accountFiles = ACCOUNT_FILES, now = Date.now(), fetchImpl = fetch, cacheOnly = false } = {}) {
  const t3Json = readJsonFile(t3File, accountFiles);
  const agJson = readJsonFile(antigravityFile, accountFiles);
  const models = resolveModels({ claudeJson: t3Json, antigravityJson: agJson });
  const parsedAg = agJson ? parseAntigravity(agJson, now) : null;
  const gemini = parsedAg && now - parsedAg.at < RULES.staleMs ? parsedAg : null;

  const token = readToken(home);
  if (!token) return { error: "no Claude sign-in found", gemini, models };
  const t3 = t3Json ? parseT3(t3Json, now) : null;
  const r = await readFigures({ stateDir, token, t3, now, fetchImpl, cacheOnly });
  if (!r.usage) return { ...r, gemini, models };
  if (r.usage.resetsRead === true || !t3 || t3.resets === null || now - t3.resetsAt >= RULES.staleMs) return { ...r, gemini, models };
  return { ...r, usage: { ...r.usage, grants: t3.resets, resetsRead: true }, resetsSeen: t3.resetsAt, gemini, models };
}

// The figures: the script's own signed reading while it is under ten minutes old, else a read
// over the network (never with cacheOnly, and at most one per ten minutes, failed or not). When
// that gives nothing, a reading under an hour old stands in: the script's own older one
// ("stale"), and T3 Code's ("t3") only when the script has none. T3 Code's file is not signed,
// so its figures are never taken ahead of a signed reading under an hour old, however new its
// own is.
//
// A read that succeeds closes the endpoint to this sign-in for about two minutes, and T3 Code
// reads it every minute: while T3 Code runs, a read from here mostly answers 429 and T3 Code's
// reading is the one used. No lock: two sessions started in the same second may both read; the
// second gets the first one's reading or a 429, and no reading is lost.
async function readFigures({ stateDir, token, t3, now, fetchImpl, cacheOnly }) {
  const file = join(stateDir, "usage.json");
  const markFile = join(stateDir, "usage-tried.json");
  const sessionExpired = (r) => Boolean(r?.usage?.session && r.usage.session.resetsAt <= now);
  const stripExpiredSession = (r) => (sessionExpired(r) ? { ...r, usage: { ...r.usage, session: null } } : r);
  const fresh = (r) => r !== null && now - r.at < RULES.cacheMs && !sessionExpired(r);
  const own = readSaved(file, token);
  // A reading from before the weekly reset says nothing about this week.
  const saved = own && own.at <= now && own.usage.week.resetsAt > now ? own : null;
  if (fresh(saved)) return { ...saved, source: "cache" };
  // Second best, for when there is no fresh signed reading and none can be read: the script's
  // own signed reading while it is under an hour old (with any expired 5h session cleared),
  // and T3 Code's only when there is none.
  const young = (r) => r !== null && now - r.at < RULES.staleMs;
  const old = young(saved) ? { ...stripExpiredSession(saved), source: "stale" } : young(t3) ? { usage: t3.usage, at: t3.at, source: "t3" } : null;
  const fall = (error) => old ?? { error };
  if (cacheOnly) return fall("no fresh reading saved");
  const mark = readMark(markFile, token);
  if (mark && mark.tried <= now && now - mark.tried < RULES.retryMs) return fall(mark.error ?? "the usage read failed");

  const fail = (error) => {
    writeSigned(stateDir, markFile, { tried: now, error }, token);
    // Another session may have read while this one did: its reading serves this one too.
    const other = readSaved(file, token);
    return other && other.usage.week.resetsAt > now && Math.abs(now - other.at) < RULES.cacheMs && !sessionExpired(other) ? { ...other, source: "cache" } : fall(error);
  };
  let res;
  try {
    res = await fetchImpl(USAGE_URL, {
      headers: { Authorization: `Bearer ${token}`, "anthropic-beta": "oauth-2025-04-20", "User-Agent": "claude-cookbook-model-budget" },
      redirect: "error",
      signal: AbortSignal.timeout(RULES.timeoutMs),
    });
  } catch {
    return fail("the usage read failed");
  }
  if (!res.ok) return fail(`the usage read answered ${Number(res.status) || "an error"}`);
  let usage;
  try {
    usage = parseUsage(await res.json());
  } catch (e) {
    return fail(e instanceof Error && e.message === "the usage answer has no weekly limit" ? e.message : "the usage answer was not readable");
  }
  writeSigned(stateDir, file, { at: now, usage }, token);
  return { usage, at: now, source: "live" };
}

function parseCliFit(argv) {
  let fit = "standard";
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--fit") {
      fit = argv[++i] ?? "";
    } else if (a.startsWith("--fit=")) {
      fit = a.slice("--fit=".length);
    }
  }
  if (!FITS.includes(fit)) return { error: `invalid --fit "${fit}" (expected ${FITS.join(", ")})` };
  return { fit };
}

// realpath on both sides, so a run through a junction or symlink still prints.
if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  const json = process.argv.includes("--json");
  const parsedFit = parseCliFit(process.argv);
  if (parsedFit.error) {
    console.error(json ? JSON.stringify({ error: parsedFit.error }) : parsedFit.error);
    process.exitCode = 1;
  } else {
    const fit = parsedFit.fit;
    const now = Date.now();
    const r = await readUsage({ now });
    const models = r.models ?? DEFAULT_MODELS;
    const gemStatus = geminiStatus(r.gemini?.usage ?? null, now, models);
    if (!r.usage) {
      const failover = gemStatus.available === true
        ? { from: "claudeAgent", to: "antigravity", model: models.gemini.model, label: models.gemini.label, options: models.gemini.options, scope: "tokyo-beans-only", why: `Claude usage unknown; fail over to ${models.gemini.label} on TOKYO-BEANS/* repos` }
        : null;
      const byFit = {
        standard: null,
        hard: null,
        neon: gemStatus.available === true ? { ...models.gemini, scope: "tokyo-beans-only" } : null,
      };
      console.log(json ? JSON.stringify({ error: r.error, fit, gemini: r.gemini ?? null, geminiStatus: gemStatus, models, byFit, failover }) : unknownLine(r.error, gemStatus, models));
      process.exitCode = 1;
    } else {
      const decision = decide(r.usage, now, { gemini: r.gemini?.usage ?? null, models, fit });
      const from = { t3: " Source: T3 Code's saved reading.", stale: " Source: the script's own reading, over ten minutes old." }[r.source] ?? "";
      const resets = r.resetsSeen === undefined ? "" : " The banked resets are T3 Code's list, as its file shows it now.";
      console.log(json ? JSON.stringify({ source: r.source, at: r.at, resetsSeen: r.resetsSeen ?? null, usage: r.usage, gemini: r.gemini ?? null, models, decision }) : line(r.usage, decision, now, undefined, r.gemini?.usage ?? null) + from + resets);
    }
  }
}
