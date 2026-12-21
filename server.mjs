#!/usr/bin/env node
// Kennismigrant sponsor-jobs MCP server: stdio JSON-RPC with three read-only tools over bundled
// IND 2027 and 2026 thresholds, the 1 December 2026 Public Register Work snapshot and the
// measured Dutch Sponsor Jobs sample. No dependencies and no API key; Node 18+.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const VERSION = "1.0.0";
const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const NAME = "kennismigrant-sponsor-jobs-mcp";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const CATALOGUE = JSON.parse(fs.readFileSync(path.join(HERE, "tools.json"), "utf8"));
const THRESHOLDS = JSON.parse(fs.readFileSync(path.join(HERE, "data", "thresholds.json"), "utf8"));
const REGISTER = JSON.parse(fs.readFileSync(path.join(HERE, "data", "register.json"), "utf8"));
const JOB_DATA = JSON.parse(fs.readFileSync(path.join(HERE, "data", "jobs.json"), "utf8"));
const TOOLS = CATALOGUE.tools;
const BY_NAME = new Map(TOOLS.map((tool) => [tool.name, tool]));
const PUBLIC_TOOLS = TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations }));
const YEAR_KEYS = Object.keys(THRESHOLDS.years).sort();
const BAND_ORDER = ["hsm_30_plus", "hsm_under_30", "hsm_reduced", "eu_blue_card", "eu_blue_card_reduced"];
const DISCLAIMER = "Informational tool only, not legal or immigration advice. The IND decides each application and can change these amounts or the register. Confirm the salary, contract start date and sponsor status with the employer and the IND before applying.";

const REGISTER_NOTE = "The IND updates its public registers once a month. This server bundles a snapshot; the official IND Public Register Work is authoritative and recognition can be withdrawn.";

export class ValidationError extends Error {}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function publicBand(band) {
  return {
    id: band.id,
    label: band.label,
    short_label: band.short_label,
    monthly_eur: band.monthly_eur,
    annual_excl_holiday_eur: band.annual_excl_holiday_eur,
    annual_incl_holiday_eur: band.annual_incl_holiday_eur,
    note: band.note,
  };
}

function publicThresholdYear(yearKey) {
  const year = THRESHOLDS.years[yearKey];
  return {
    year: Number(yearKey),
    effective_from: year.effective_from,
    effective_to: year.effective_to,
    currency: THRESHOLDS.currency,
    basis: THRESHOLDS.basis,
    source_url: year.source_url,
    source_note: year.source_note,
    bands: year.bands.map(publicBand),
  };
}

function registerMeta() {
  return {
    updated_on: REGISTER.updated_on,
    updated_text: REGISTER.updated_text,
    count: REGISTER.count,
    source_url: REGISTER.source_url,
    update_cadence: "monthly",
    snapshot_note: REGISTER.source_note,
  };
}

function normalizeName(value) {
  return String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\bn\s*\.?\s*v\s*\.?\b/g, "nv")
    .replace(/\bb\s*\.?\s*v\s*\.?\b/g, "bv")
    .replace(/\bu\s*\.?\s*a\s*\.?\b/g, "ua")
    .replace(/\bc\s*\.?\s*v\s*\.?\b/g, "cv")
    .replace(/\bv\s*\.?\s*o\s*\.?\s*f\s*\.?\b/g, "vof")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

const SPONSORS = REGISTER.sponsors.map(([organisation, kvk]) => ({
  organisation,
  kvk: kvk || null,
  norm: normalizeName(organisation),
}));
const SPONSORS_BY_KVK = new Map();
for (const entry of SPONSORS) {
  if (!entry.kvk) continue;
  if (!SPONSORS_BY_KVK.has(entry.kvk)) SPONSORS_BY_KVK.set(entry.kvk, []);
  SPONSORS_BY_KVK.get(entry.kvk).push(entry);
}

function validateArguments(tool, args) {
  if (args === undefined || args === null) args = {};
  if (typeof args !== "object" || Array.isArray(args)) throw new ValidationError("arguments must be a JSON object.");
  const schema = tool.inputSchema;
  const props = schema.properties || {};
  if (schema.additionalProperties === false) {
    const unknown = Object.keys(args).filter((key) => !Object.hasOwn(props, key)).sort();
    if (unknown.length) throw new ValidationError(`Unknown argument(s) for ${tool.name}: ${unknown.join(", ")}. Allowed: ${Object.keys(props).join(", ")}.`);
  }
  for (const name of schema.required || []) {
    if (args[name] === undefined || args[name] === null || args[name] === "") throw new ValidationError(`Missing required argument(s) for ${tool.name}: ${name}.`);
  }
  const clean = {};
  for (const [name, value] of Object.entries(args)) {
    const field = props[name];
    if (!field) continue;
    if (value === undefined || value === null) continue;
    const type = field.type;
    if (type === "string") {
      if (typeof value !== "string") throw new ValidationError(`${name} must be a string.`);
      if (field.minLength !== undefined && value.length < field.minLength) throw new ValidationError(`${name} must be at least ${field.minLength} characters.`);
      if (field.maxLength !== undefined && value.length > field.maxLength) throw new ValidationError(`${name} must be at most ${field.maxLength} characters.`);
      if (field.enum && !field.enum.includes(value)) throw new ValidationError(`${name} must be one of: ${field.enum.join(", ")}.`);
      if (field.pattern && !new RegExp(field.pattern).test(value)) throw new ValidationError(`${name} must match ${field.pattern}.`);
      clean[name] = value;
    } else if (type === "integer") {
      if (!Number.isInteger(value)) throw new ValidationError(`${name} must be an integer.`);
      if (field.minimum !== undefined && value < field.minimum) throw new ValidationError(`${name} must be >= ${field.minimum}.`);
      if (field.maximum !== undefined && value > field.maximum) throw new ValidationError(`${name} must be <= ${field.maximum}.`);
      clean[name] = value;
    } else if (type === "number") {
      if (typeof value !== "number" || !Number.isFinite(value)) throw new ValidationError(`${name} must be a number.`);
      if (field.minimum !== undefined && value < field.minimum) throw new ValidationError(`${name} must be >= ${field.minimum}.`);
      if (field.maximum !== undefined && value > field.maximum) throw new ValidationError(`${name} must be <= ${field.maximum}.`);
      clean[name] = value;
    } else if (type === "boolean") {
      if (typeof value !== "boolean") throw new ValidationError(`${name} must be true or false.`);
      clean[name] = value;
    } else if (type === "object") {
      if (typeof value !== "object" || Array.isArray(value)) throw new ValidationError(`${name} must be an object.`);
      clean[name] = value;
    }
  }
  return clean;
}

function parseIsoDate(value, field) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ValidationError(`${field} must be YYYY-MM-DD.`);
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new ValidationError(`${field} is not a valid calendar date.`);
  }
  return value;
}

function resolveThresholdYear(yearString) {
  const asked = String(yearString);
  if (THRESHOLDS.years[asked]) return { year: asked, warning: null };
  const oldest = YEAR_KEYS[0];
  const newest = YEAR_KEYS[YEAR_KEYS.length - 1];
  const fallback = Number(asked) < Number(oldest) ? oldest : newest;
  return { year: fallback, warning: `Threshold year ${asked} is outside the bundled range (${oldest} to ${newest}); using ${fallback}.` };
}

function resolveDateRule(args) {
  const scenario = args.scenario || "first_application";
  if (scenario === "change_employer") {
    if (!args.contract_start_date) throw new ValidationError("contract_start_date is required when scenario is change_employer.");
    const dateUsed = parseIsoDate(args.contract_start_date, "contract_start_date");
    return { scenario, date_basis: "contract_start_date", date_used: dateUsed };
  }
  if (args.contract_start_date) throw new ValidationError("contract_start_date is only used when scenario is change_employer.");
  const dateUsed = parseIsoDate(args.application_date || todayIso(), "application_date");
  return { scenario, date_basis: "application_date", date_used: dateUsed };
}

function resolveBandId(args) {
  if (args.permit_type) return args.permit_type;
  if (args.band_id) return args.band_id;
  if (Number.isInteger(args.age)) return args.age < 30 ? "hsm_under_30" : "hsm_30_plus";
  return null;
}

function yearBand(yearKey, bandId) {
  const year = THRESHOLDS.years[yearKey];
  const band = year.bands.find((item) => item.id === bandId);
  if (!band) throw new ValidationError(`Unknown threshold band '${bandId}'. Allowed: ${BAND_ORDER.join(", ")}.`);
  return band;
}

function parseAmount(raw) {
  let s = raw.trim().replace(/\s+/g, "");
  let multiplier = 1;
  if (/k$/i.test(s)) {
    multiplier = 1000;
    s = s.slice(0, -1);
  }
  if (s.includes(",") && s.includes(".")) {
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (s.includes(".")) {
    const parts = s.split(".");
    if (parts[parts.length - 1].length === 3 && parts.every((part) => /^\d+$/.test(part))) s = parts.join("");
  } else if (s.includes(",")) {
    const parts = s.split(",");
    if (parts[parts.length - 1].length === 3 && parts.every((part) => /^\d+$/.test(part))) s = parts.join("");
    else s = s.replace(",", ".");
  }
  const value = Number(s) * multiplier;
  return Number.isFinite(value) && value > 0 ? value : null;
}

const STIPEND_RE = /\b(learning budget|training|development budget|home office|wellness|stipend|per hour|per uur|hourly|revenue|million|billion|travel allowance|phone|wifi)\b/i;
const MONTHLY_RE = /\b(per month|a month|\/mo\b|\/month|monthly|per maand|p\/m)\b/i;
const ANNUAL_RE = /\b(per year|a year|per annum|\/yr\b|\/year|annually|annual|p\/a|base salary)\b/i;
const INCL_HOLIDAY_RE = /\b(incl\.?|including|inclusief)\s*(8%\s*)?(holiday|vakantiegeld)/i;
const EXCL_HOLIDAY_RE = /\b(excl\.?|excluding|exclusief)\s*(8%\s*)?(holiday|vakantiegeld)/i;
const UP_TO_RE = /\b(up to|capped at|max\.?|maximum)\b/i;
const AMOUNT_TOKEN_RE = /(?:€|EUR\s*)\s*(\d{1,3}(?:[.,]\d{3})+|\d{4,6}|\d{2,3}(?:[.,]\d+)?\s*[kK])\b|(?<=[-–—])\s*(\d{1,3}(?:[.,]\d{3})+|\d{4,6}|\d{2,3}(?:[.,]\d+)?\s*[kK])\b/g;

export function parseEuSalary(text) {
  if (!text || !text.trim()) return null;
  if (STIPEND_RE.test(text)) return null;
  const nums = [];
  for (const match of text.matchAll(AMOUNT_TOKEN_RE)) {
    const token = match[1] || match[2];
    if (!token) continue;
    const value = parseAmount(token);
    if (value !== null) nums.push(value);
  }
  if (!nums.length) return null;
  const plausible = nums.filter((value) => value >= 1500 && value <= 600000);
  if (!plausible.length) return null;
  const min = Math.min(...plausible.slice(0, 2));
  const max = plausible.length >= 2 ? Math.max(...plausible.slice(0, 2)) : min;
  let period;
  if (MONTHLY_RE.test(text)) period = "monthly";
  else if (ANNUAL_RE.test(text)) period = "annual";
  else period = max >= 20000 ? "annual" : "monthly";
  if (period === "monthly" && max > 25000) period = "annual";
  if (period === "annual" && max < 20000) return null;
  let holidayIncluded = null;
  if (INCL_HOLIDAY_RE.test(text)) holidayIncluded = true;
  else if (EXCL_HOLIDAY_RE.test(text)) holidayIncluded = false;
  const isCapped = UP_TO_RE.test(text) && plausible.length === 1;
  return {
    period,
    min_eur: Math.round(min),
    max_eur: Math.round(max),
    holiday_included: holidayIncluded,
    is_capped: isCapped,
    raw: text.trim(),
  };
}

function normalizeMonthly(args) {
  if (args.salary_eur === undefined) return null;
  const amount = args.salary_eur;
  const period = args.salary_period || "monthly";
  const included = Boolean(args.holiday_allowance_included);
  const rate = THRESHOLDS.holiday_allowance_rate;
  let monthlyExact;
  let formula;
  if (period === "monthly") {
    if (included) {
      monthlyExact = amount / (1 + rate);
      formula = `monthly amount including 8% holiday allowance divided by ${(1 + rate)}`;
    } else {
      monthlyExact = amount;
      formula = "monthly amount excluding holiday allowance compared directly";
    }
  } else if (included) {
    monthlyExact = amount / THRESHOLDS.annual_divisor_incl_holiday;
    formula = `annual amount including 8% holiday allowance divided by ${THRESHOLDS.annual_divisor_incl_holiday}`;
  } else {
    monthlyExact = amount / THRESHOLDS.annual_divisor_excl_holiday;
    formula = `annual amount excluding holiday allowance divided by ${THRESHOLDS.annual_divisor_excl_holiday}`;
  }
  const monthlyRounded = Math.round(monthlyExact);
  return {
    input_eur: amount,
    salary_period: period,
    holiday_allowance_included: included,
    normalized_monthly_excl_holiday_eur: monthlyRounded,
    exact_monthly_excl_holiday_eur: Math.round(monthlyExact * 100) / 100,
    annual_excl_holiday_eur: Math.round(monthlyRounded * 12),
    annual_incl_holiday_eur: Math.round(monthlyExact * THRESHOLDS.annual_divisor_incl_holiday),
    formula,
  };
}

function money(value) {
  return Math.round(value).toLocaleString("en-US");
}

function evaluateRange(monthlyMin, monthlyMax, isCapped, band, yearKey) {
  const target = band.monthly_eur;
  if (monthlyMin === null || monthlyMin === undefined) {
    return {
      status: "unstated",
      threshold_year: Number(yearKey),
      band_id: band.id,
      target_monthly_eur: target,
      monthly_min_eur: null,
      monthly_max_eur: null,
      delta_min_eur: null,
      delta_max_eur: null,
      badge_label: "Salary not stated",
      detail: "IND-recognised sponsor; verify salary against your age band before applying.",
    };
  }
  const deltaMin = monthlyMin - target;
  const deltaMax = monthlyMax - target;
  let status;
  let badge;
  let detail;
  if (isCapped) {
    if (monthlyMax >= target) {
      status = "range";
      badge = `Up to €${money(monthlyMax)}/mo (clears ${band.short_label})`;
      detail = `Posted cap reaches €${money(monthlyMax)}/mo excl. holiday allowance vs €${money(target)}/mo IND bar.`;
    } else {
      status = "below";
      badge = `Below ${band.short_label} (€${money(target)}/mo)`;
      detail = `Cap is €${money(Math.abs(deltaMax))}/mo below the €${money(target)}/mo IND bar.`;
    }
  } else if (monthlyMin >= target) {
    status = "pass";
    badge = deltaMin > 0 ? `Passes ${band.short_label} (+€${money(deltaMin)}/mo)` : `Passes ${band.short_label}`;
    detail = `€${money(monthlyMin)}/mo excl. holiday allowance clears the €${money(target)}/mo IND bar.`;
  } else if (monthlyMax >= target) {
    status = "range";
    badge = `Range crosses ${band.short_label}`;
    detail = `Top of range (€${money(monthlyMax)}/mo) clears €${money(target)}/mo; bottom (€${money(monthlyMin)}/mo) is €${money(Math.abs(deltaMin))}/mo short.`;
  } else {
    status = "below";
    badge = `Below ${band.short_label} (-€${money(Math.abs(deltaMax))}/mo)`;
    detail = `Top of range (€${money(monthlyMax)}/mo) is €${money(Math.abs(deltaMax))}/mo below the €${money(target)}/mo IND bar.`;
  }
  return {
    status,
    threshold_year: Number(yearKey),
    band_id: band.id,
    target_monthly_eur: target,
    monthly_min_eur: monthlyMin,
    monthly_max_eur: monthlyMax,
    delta_min_eur: deltaMin,
    delta_max_eur: deltaMax,
    badge_label: badge,
    detail,
  };
}

function evaluateParsedSalary(parsed, band, yearKey) {
  if (!parsed) return evaluateRange(null, null, false, band, yearKey);
  const rate = THRESHOLDS.holiday_allowance_rate;
  let monthlyMin;
  let monthlyMax;
  if (parsed.period === "monthly") {
    if (parsed.holiday_included === true) {
      monthlyMin = Math.round(parsed.min_eur / (1 + rate));
      monthlyMax = Math.round(parsed.max_eur / (1 + rate));
    } else {
      monthlyMin = parsed.min_eur;
      monthlyMax = parsed.max_eur;
    }
  } else {
    const included = parsed.holiday_included === null ? true : parsed.holiday_included;
    const divisor = included ? THRESHOLDS.annual_divisor_incl_holiday : THRESHOLDS.annual_divisor_excl_holiday;
    monthlyMin = Math.round(parsed.min_eur / divisor);
    monthlyMax = Math.round(parsed.max_eur / divisor);
  }
  return evaluateRange(monthlyMin, monthlyMax, Boolean(parsed.is_capped), band, yearKey);
}

function evaluateNormalizedSalary(normalized, band, yearKey) {
  if (!normalized) return null;
  const monthly = normalized.normalized_monthly_excl_holiday_eur;
  return evaluateRange(monthly, monthly, false, band, yearKey);
}

function registerLookup({ name, kvk, limit = 10 }) {
  if (kvk !== undefined && kvk !== null && String(kvk).trim() !== "") {
    const digits = String(kvk).replace(/\D/g, "");
    if (digits.length < 4) throw new ValidationError("kvk must contain at least 4 digits.");
    const matches = (SPONSORS_BY_KVK.get(digits) || []).map(({ organisation, kvk: entryKvk }) => ({ organisation, kvk: entryKvk }));
    return { found: matches.length > 0, match_type: matches.length ? "kvk_exact" : "none", matches };
  }
  if (!name || !String(name).trim()) throw new ValidationError("Provide name or kvk.");
  const qNorm = normalizeName(name);
  if (!qNorm) throw new ValidationError("name must contain letters or numbers.");
  const exact = SPONSORS.filter((entry) => entry.norm === qNorm);
  if (exact.length) {
    return {
      found: true,
      match_type: "name_exact",
      matches: exact.slice(0, limit).map(({ organisation, kvk: entryKvk }) => ({ organisation, kvk: entryKvk })),
    };
  }
  const tokens = qNorm.split(" ").filter(Boolean);
  const scored = [];
  for (const entry of SPONSORS) {
    const words = entry.norm.split(" ");
    const allTokens = tokens.every((token) => words.some((word) => word.startsWith(token)));
    if (!allTokens) continue;
    let score = 50;
    if (entry.norm.startsWith(qNorm)) score = 90;
    else if (entry.norm.includes(` ${qNorm}`)) score = 80;
    else if (words[0].startsWith(tokens[0])) score = 60;
    scored.push({ entry, score });
  }
  scored.sort((a, b) => b.score - a.score || a.entry.organisation.length - b.entry.organisation.length || a.entry.organisation.localeCompare(b.entry.organisation));
  return {
    found: scored.length > 0,
    match_type: scored.length ? "name_partial" : "none",
    matches: scored.slice(0, limit).map(({ entry }) => ({ organisation: entry.organisation, kvk: entry.kvk })),
  };
}

function checkThreshold(args) {
  const resolution = resolveDateRule(args);
  const yearResolution = resolveThresholdYear(resolution.date_used.slice(0, 4));
  const bandId = resolveBandId(args);
  const band = bandId ? yearBand(yearResolution.year, bandId) : null;
  if (args.salary_eur !== undefined && !band) {
    throw new ValidationError("Provide age or permit_type when salary_eur is supplied.");
  }
  const normalized = normalizeMonthly(args);
  const applicable = band ? {
    threshold_year: Number(yearResolution.year),
    band_id: band.id,
    label: band.label,
    monthly_eur: band.monthly_eur,
    annual_excl_holiday_eur: band.annual_excl_holiday_eur,
    annual_incl_holiday_eur: band.annual_incl_holiday_eur,
  } : null;
  return {
    tool: "check_kennismigrant_threshold",
    checked_on: THRESHOLDS.checked_on,
    thresholds_2027: publicThresholdYear("2027"),
    thresholds_2026: publicThresholdYear("2026"),
    date_rule: THRESHOLDS.date_rule,
    resolution: {
      scenario: resolution.scenario,
      date_basis: resolution.date_basis,
      date_used: resolution.date_used,
      threshold_year: Number(yearResolution.year),
      warning: yearResolution.warning,
    },
    selected_band: band ? publicBand(band) : null,
    applicable_threshold: applicable,
    salary_normalization: normalized,
    salary_check: band ? evaluateNormalizedSalary(normalized, band, yearResolution.year) : null,
    reduced_salary_criterion: THRESHOLDS.reduced_salary_criterion,
    salary_elements: THRESHOLDS.salary_elements,
    register: registerMeta(),
    sources: THRESHOLDS.sources,
    disclaimer: DISCLAIMER,
  };
}

function searchSponsorJobs(args) {
  const limit = args.limit ?? 10;
  let bandId = resolveBandId(args);
  if (!bandId) bandId = "hsm_30_plus";
  let thresholdYear;
  let yearSource;
  let yearWarning = null;
  if (args.threshold_year) {
    const resolved = resolveThresholdYear(args.threshold_year);
    thresholdYear = resolved.year;
    yearWarning = resolved.warning;
    yearSource = "explicit";
  } else if (args.scenario || args.application_date || args.contract_start_date) {
    const resolution = resolveDateRule(args);
    const resolved = resolveThresholdYear(resolution.date_used.slice(0, 4));
    thresholdYear = resolved.year;
    yearWarning = resolved.warning;
    yearSource = `date_rule:${resolution.scenario}:${resolution.date_used}`;
  } else {
    thresholdYear = "2027";
    yearSource = "default_2027";
  }
  const bandSelected = yearBand(thresholdYear, bandId);
  const band2026 = yearBand("2026", bandId);
  const band2027 = yearBand("2027", bandId);
  const q = (args.query || "").trim().toLowerCase();
  const employerQ = (args.employer || "").trim().toLowerCase();
  const statusOrder = { pass: 0, range: 1, below: 2, unstated: 3 };

  const matched = [];
  for (const job of JOB_DATA.jobs) {
    const haystack = `${job.title} ${job.employer} ${job.ind_legal_name} ${job.location} ${job.kvk}`.toLowerCase();
    if (q && !haystack.includes(q)) continue;
    if (employerQ && !`${job.employer} ${job.ind_legal_name}`.toLowerCase().includes(employerQ)) continue;
    const parsed = parseEuSalary(job.salary_text);
    if (args.salary_stated_only && !parsed) continue;
    const check2026 = evaluateParsedSalary(parsed, band2026, "2026");
    const check2027 = evaluateParsedSalary(parsed, band2027, "2027");
    const selected = thresholdYear === "2027" ? check2027 : check2026;
    if (args.passing_only && selected.status !== "pass") continue;
    const sponsor = job.kvk ? SPONSORS_BY_KVK.get(String(job.kvk)) || [] : [];
    matched.push({
      id: job.id,
      title: job.title,
      employer: job.employer,
      ind_legal_name: job.ind_legal_name,
      kvk: job.kvk,
      location: job.location,
      ats: job.ats,
      posted_date: job.posted_date,
      apply_url: job.apply_url,
      salary_text: job.salary_text,
      is_ote: Boolean(job.is_ote),
      sponsor_registered: sponsor.length > 0,
      sponsor_register_name: sponsor.length ? sponsor[0].organisation : null,
      register_updated_on: REGISTER.updated_on,
      salary: parsed,
      salary_check: selected,
      salary_check_2026: check2026,
      salary_check_2027: check2027,
    });
  }
  matched.sort((a, b) =>
    statusOrder[a.salary_check.status] - statusOrder[b.salary_check.status]
    || (b.salary_check.monthly_max_eur ?? 0) - (a.salary_check.monthly_max_eur ?? 0)
    || a.title.localeCompare(b.title)
    || a.employer.localeCompare(b.employer));
  const totalMatched = matched.length;
  return {
    tool: "search_sponsor_jobs",
    checked_on: THRESHOLDS.checked_on,
    filters: {
      query: args.query ?? null,
      employer: args.employer ?? null,
      band_id: bandSelected.id,
      age: args.age ?? null,
      threshold_year: Number(thresholdYear),
      threshold_year_source: yearSource,
      annual_holiday_assumption: "When a posting does not say whether an annual salary includes 8% holiday allowance, it is divided by 12.96 (assumed included), matching the Dutch Sponsor Jobs board.",
      salary_stated_only: Boolean(args.salary_stated_only),
      passing_only: Boolean(args.passing_only),
      limit,
    },
    threshold_resolution: {
      threshold_year: Number(thresholdYear),
      source: yearSource,
      warning: yearWarning,
      selected_band: publicBand(bandSelected),
    },
    thresholds_2027: publicThresholdYear("2027"),
    thresholds_2026: publicThresholdYear("2026"),
    date_rule: THRESHOLDS.date_rule,
    register: registerMeta(),
    audit: JOB_DATA.audit,
    measured_at: JOB_DATA.measured_at,
    sample_size: JOB_DATA.jobs.length,
    total_matched: totalMatched,
    count: Math.min(limit, totalMatched),
    jobs: matched.slice(0, limit),
    sources: THRESHOLDS.sources,
    disclaimer: DISCLAIMER,
  };
}

function checkSponsor(args) {
  const limit = args.limit ?? 10;
  const lookup = registerLookup({ name: args.name, kvk: args.kvk, limit });
  return {
    tool: "is_recognised_sponsor",
    checked_on: THRESHOLDS.checked_on,
    query: { name: args.name ?? null, kvk: args.kvk ?? null, limit },
    register: registerMeta(),
    found: lookup.found,
    match_type: lookup.match_type,
    match_count: lookup.matches.length,
    matches: lookup.matches,
    note: lookup.found
      ? REGISTER_NOTE
      : `${REGISTER_NOTE} No entry in the ${REGISTER.updated_text} snapshot matched this query. Confirm on the official register because the list changes monthly.`,
    source_url: REGISTER.source_url,
    disclaimer: DISCLAIMER,
  };
}

function toolResult(data, isError = false) {
  const result = { content: [{ type: "text", text: JSON.stringify(data, null, 2) }], isError };
  if (!isError && data && typeof data === "object") result.structuredContent = data;
  return result;
}

export async function callTool(toolName, rawArgs) {
  const tool = BY_NAME.get(toolName);
  if (!tool) throw new ValidationError(`Unknown tool '${toolName}'. Allowed: ${[...BY_NAME.keys()].join(", ")}.`);
  const args = validateArguments(tool, rawArgs);
  if (toolName === "check_kennismigrant_threshold") return toolResult(checkThreshold(args));
  if (toolName === "search_sponsor_jobs") return toolResult(searchSponsorJobs(args));
  return toolResult(checkSponsor(args));
}

function answer(id, result = undefined, error = undefined) {
  return { jsonrpc: "2.0", id, ...(error ? { error } : { result }) };
}

export async function handle(message) {
  if (!message || typeof message !== "object" || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return answer(message && typeof message === "object" ? message.id ?? null : null, undefined, { code: -32600, message: "Invalid request" });
  }
  if (!Object.hasOwn(message, "id")) return null;
  const { id, method } = message;
  const params = message.params && typeof message.params === "object" ? message.params : {};
  if (method === "initialize") {
    const asked = params.protocolVersion;
    return answer(id, {
      protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: NAME, title: "Kennismigrant Sponsor Jobs MCP Server", version: VERSION },
      instructions: "Three free read-only tools for Dutch Highly Skilled Migrant (Kennismigrant) jobs: check_kennismigrant_threshold (2027 and 2026 IND thresholds and the application-date versus contract-start rule), search_sponsor_jobs (35 measured Netherlands postings at IND-recognised sponsors with salary checks) and is_recognised_sponsor (lookup in the 13,128-entry IND Public Register Work snapshot updated 1 December 2026). No API key or network connection is required.",
    });
  }
  if (method === "ping") return answer(id, {});
  if (method === "tools/list") return answer(id, { tools: PUBLIC_TOOLS });
  if (method === "resources/list") return answer(id, { resources: [] });
  if (method === "prompts/list") return answer(id, { prompts: [] });
  if (method === "tools/call") {
    try {
      return answer(id, await callTool(params.name || "", params.arguments ?? {}));
    } catch (error) {
      if (error instanceof ValidationError) return answer(id, undefined, { code: -32602, message: error.message });
      return answer(id, undefined, { code: -32603, message: `Internal error: ${String(error).slice(0, 200)}` });
    }
  }
  return answer(id, undefined, { code: -32601, message: `Method not found: ${method}` });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--version") || args.includes("-V")) {
    process.stdout.write(`${NAME} ${VERSION}\n`);
    return 0;
  }
  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write(`Usage: node server.mjs\n\nStdio MCP server with free read-only tools: ${TOOLS.map((tool) => tool.name).join(", ")}.\nNo API key or network connection is required.\n`);
    return 0;
  }
  let buffer = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      let response;
      try {
        const message = JSON.parse(line);
        response = await handle(message);
      } catch {
        response = { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } };
      }
      if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code), (error) => {
    process.stderr.write(`${String(error && error.stack ? error.stack : error)}\n`);
    process.exit(1);
  });
}
