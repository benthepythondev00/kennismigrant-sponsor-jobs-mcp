import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { ValidationError, callTool, parseEuSalary } from "../server.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(HERE, "..");
const SERVER = path.join(REPO, "server.mjs");
const THRESHOLDS = JSON.parse(fs.readFileSync(path.join(REPO, "data", "thresholds.json"), "utf8"));
const REGISTER = JSON.parse(fs.readFileSync(path.join(REPO, "data", "register.json"), "utf8"));
const JOBS = JSON.parse(fs.readFileSync(path.join(REPO, "data", "jobs.json"), "utf8"));
const SAMPLE = JSON.parse(fs.readFileSync(path.join(REPO, "examples", "sample-output.json"), "utf8"));

function payload(result) {
  return result.structuredContent ?? JSON.parse(result.content[0].text);
}

test("initialize, tools/list and all three tools work over stdio", async () => {
  const child = spawn(process.execPath, [SERVER], { env: { PATH: process.env.PATH || "" }, stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { out += chunk; });
  const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1.0" } } });
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "check_kennismigrant_threshold", arguments: { age: 31, salary_eur: 6200, scenario: "change_employer", application_date: "2026-12-20", contract_start_date: "2027-01-10" } } });
  send({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "is_recognised_sponsor", arguments: { kvk: "54656230" } } });
  child.stdin.end();
  const code = await new Promise((resolve) => child.on("exit", resolve));
  assert.equal(code, 0);
  const replies = out.trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(replies.length, 4);
  assert.equal(replies[0].result.serverInfo.name, "kennismigrant-sponsor-jobs-mcp");
  assert.equal(replies[0].result.capabilities.tools.listChanged, false);
  assert.deepEqual(replies[1].result.tools.map((tool) => tool.name), ["check_kennismigrant_threshold", "search_sponsor_jobs", "is_recognised_sponsor"]);
  for (const tool of replies[1].result.tools) assert.equal(tool.annotations.readOnlyHint, true);
  assert.equal(replies[2].result.isError, false);
  assert.equal(payload(replies[2].result).salary_check.status, "pass");
  assert.equal(payload(replies[2].result).salary_check.threshold_year, 2027);
  assert.equal(replies[3].result.isError, false);
  assert.equal(payload(replies[3].result).matches[0].organisation, "elasticsearch B.V.");
});

test("2027 thresholds and the application-date versus contract-start rule", async () => {
  const empty = payload(await callTool("check_kennismigrant_threshold", {}));
  const bands = Object.fromEntries(empty.thresholds_2027.bands.map((band) => [band.id, band]));
  assert.equal(bands.hsm_30_plus.monthly_eur, 6168);
  assert.equal(bands.hsm_under_30.monthly_eur, 4523);
  assert.equal(bands.hsm_reduced.monthly_eur, 3241);
  assert.equal(bands.eu_blue_card.monthly_eur, 6168);
  assert.equal(bands.eu_blue_card_reduced.monthly_eur, 4935);
  assert.equal(bands.hsm_30_plus.annual_excl_holiday_eur, 74016);
  assert.equal(bands.hsm_30_plus.annual_incl_holiday_eur, 79937);
  assert.equal(bands.hsm_reduced.annual_incl_holiday_eur, 42003);
  assert.equal(bands.eu_blue_card_reduced.annual_excl_holiday_eur, 59220);
  assert.match(empty.date_rule.quote, /must meet the required amount that applies on the date of the application/);
  assert.match(empty.date_rule.quote, /date on which the employment contract with the new employer commences/);
  assert.equal(empty.register.updated_on, "2026-12-01");
  assert.equal(empty.register.count, 13128);

  const change = payload(await callTool("check_kennismigrant_threshold", {
    age: 31, salary_eur: 6200, scenario: "change_employer", application_date: "2026-12-20", contract_start_date: "2027-01-10",
  }));
  assert.equal(change.resolution.date_basis, "contract_start_date");
  assert.equal(change.resolution.date_used, "2027-01-10");
  assert.equal(change.resolution.threshold_year, 2027);
  assert.equal(change.applicable_threshold.monthly_eur, 6168);
  assert.equal(change.salary_check.status, "pass");
  assert.equal(change.salary_check.delta_min_eur, 32);

  const first = payload(await callTool("check_kennismigrant_threshold", {
    age: 31, salary_eur: 6200, scenario: "first_application", application_date: "2026-12-20",
  }));
  assert.equal(first.resolution.date_basis, "application_date");
  assert.equal(first.resolution.threshold_year, 2026);
  assert.equal(first.applicable_threshold.monthly_eur, 5942);
  assert.equal(first.salary_check.status, "pass");
  assert.equal(first.salary_check.delta_min_eur, 258);

  const extension = payload(await callTool("check_kennismigrant_threshold", {
    age: 31, permit_type: "hsm_under_30", salary_eur: 4523, application_date: "2027-03-01",
  }));
  assert.equal(extension.selected_band.id, "hsm_under_30");
  assert.equal(extension.applicable_threshold.monthly_eur, 4523);
  assert.equal(extension.salary_check.status, "pass");

  await assert.rejects(() => callTool("check_kennismigrant_threshold", { scenario: "change_employer", application_date: "2026-12-20" }), /contract_start_date is required/);
  await assert.rejects(() => callTool("check_kennismigrant_threshold", { scenario: "first_application", contract_start_date: "2027-01-10" }), /only used when scenario is change_employer/);
  await assert.rejects(() => callTool("check_kennismigrant_threshold", { salary_eur: 6000 }), /Provide age or permit_type/);
});

test("salary normalization handles 8% holiday allowance and annual periods", async () => {
  const annualIncl = payload(await callTool("check_kennismigrant_threshold", {
    age: 29, salary_eur: 60000, salary_period: "annual", holiday_allowance_included: true, application_date: "2027-01-01",
  }));
  assert.equal(annualIncl.salary_normalization.normalized_monthly_excl_holiday_eur, 4630);
  assert.equal(annualIncl.salary_normalization.exact_monthly_excl_holiday_eur, 4629.63);
  assert.equal(annualIncl.salary_check.status, "pass");
  assert.equal(annualIncl.salary_check.delta_min_eur, 107);

  const annualExcl = payload(await callTool("check_kennismigrant_threshold", {
    age: 31, salary_eur: 74016, salary_period: "annual", holiday_allowance_included: false, application_date: "2027-01-01",
  }));
  assert.equal(annualExcl.salary_normalization.normalized_monthly_excl_holiday_eur, 6168);
  assert.equal(annualExcl.salary_check.status, "pass");
  assert.equal(annualExcl.salary_check.delta_min_eur, 0);

  const monthlyIncl = payload(await callTool("check_kennismigrant_threshold", {
    age: 31, salary_eur: 6661.44, salary_period: "monthly", holiday_allowance_included: true, application_date: "2027-01-01",
  }));
  assert.equal(monthlyIncl.salary_normalization.normalized_monthly_excl_holiday_eur, 6168);
  assert.equal(monthlyIncl.salary_check.status, "pass");

  const below = payload(await callTool("check_kennismigrant_threshold", {
    age: 31, salary_eur: 6000, application_date: "2026-12-20",
  }));
  assert.equal(below.salary_check.status, "pass");
  assert.equal(below.salary_check.delta_min_eur, 58);
  const below2027 = payload(await callTool("check_kennismigrant_threshold", {
    age: 31, salary_eur: 6000, application_date: "2027-01-01",
  }));
  assert.equal(below2027.salary_check.status, "below");
  assert.equal(below2027.salary_check.badge_label, "Below 30+ (-€168/mo)");

  const parsed = parseEuSalary("€85,000 – €97,000 per year (incl. 8% holiday allowance)");
  assert.deepEqual(parsed, { period: "annual", min_eur: 85000, max_eur: 97000, holiday_included: true, is_capped: false, raw: "€85,000 – €97,000 per year (incl. 8% holiday allowance)" });
});

test("search_sponsor_jobs returns real rows, sponsor matches and both year checks", async () => {
  const all = payload(await callTool("search_sponsor_jobs", { limit: 35 }));
  assert.equal(all.sample_size, 35);
  assert.equal(all.count, 35);
  assert.equal(all.total_matched, 35);
  assert.equal(all.measured_at, "2026-12-06");
  assert.equal(all.audit.postings_with_base_eur_salary, 15);
  assert.equal(all.audit.salary_coverage_pct, 4.1);
  assert.equal(all.register.updated_on, "2026-12-01");
  assert.equal(all.thresholds_2027.bands.find((band) => band.id === "hsm_30_plus").monthly_eur, 6168);
  for (const job of all.jobs) {
    assert.equal(job.sponsor_registered, true, job.id);
    assert.equal(job.register_updated_on, "2026-12-01");
    assert.ok(job.apply_url.startsWith("https://"), job.id);
    assert.ok(job.salary_check_2026 && job.salary_check_2027, job.id);
  }

  const defaultYear = payload(await callTool("search_sponsor_jobs", { limit: 1 }));
  assert.equal(defaultYear.filters.threshold_year, 2027);
  assert.equal(defaultYear.filters.threshold_year_source, "default_2027");

  const query = payload(await callTool("search_sponsor_jobs", { query: "account manager", age: 29, threshold_year: "2027", limit: 5 }));
  assert.equal(query.total_matched, 2);
  assert.deepEqual(query.jobs.map((job) => job.employer).sort(), ["Adyen", "TicketSwap"]);
  assert.equal(query.filters.band_id, "hsm_under_30");
  assert.ok(query.jobs.every((job) => job.salary_check.band_id === "hsm_under_30"));

  const analyst2026 = payload(await callTool("search_sponsor_jobs", { query: "senior data analyst", threshold_year: "2026" }));
  const analyst2027 = payload(await callTool("search_sponsor_jobs", { query: "senior data analyst", threshold_year: "2027" }));
  assert.equal(analyst2026.jobs[0].salary_check.status, "range");
  assert.equal(analyst2027.jobs[0].salary_check.status, "below");
  assert.equal(analyst2027.jobs[0].salary_check_2026.status, "range");

  const byDate = payload(await callTool("search_sponsor_jobs", { scenario: "change_employer", application_date: "2026-12-20", contract_start_date: "2027-01-10", limit: 1 }));
  assert.equal(byDate.filters.threshold_year, 2027);
  assert.match(byDate.filters.threshold_year_source, /^date_rule:change_employer:2027-01-10$/);

  const stated = payload(await callTool("search_sponsor_jobs", { salary_stated_only: true, limit: 35 }));
  assert.equal(stated.count, 15);
  const passing = payload(await callTool("search_sponsor_jobs", { passing_only: true, age: 30, threshold_year: "2027", limit: 35 }));
  assert.ok(passing.count > 0 && passing.count < stated.count);
  assert.ok(passing.jobs.every((job) => job.salary_check.status === "pass"));
  const employer = payload(await callTool("search_sponsor_jobs", { employer: "Vandebron", limit: 35 }));
  assert.ok(employer.jobs.every((job) => job.employer === "Vandebron"));

  await assert.rejects(() => callTool("search_sponsor_jobs", { limit: 36 }), /limit must be <= 35/);
  await assert.rejects(() => callTool("search_sponsor_jobs", { threshold_year: "2025" }), /must be one of/);
  await assert.rejects(() => callTool("search_sponsor_jobs", { scenario: "change_employer" }), /contract_start_date is required/);
});

test("is_recognised_sponsor matches KvK and names without substring noise", async () => {
  const kvk = payload(await callTool("is_recognised_sponsor", { kvk: "54656230" }));
  assert.equal(kvk.found, true);
  assert.equal(kvk.match_type, "kvk_exact");
  assert.deepEqual(kvk.matches, [{ organisation: "elasticsearch B.V.", kvk: "54656230" }]);
  assert.equal(kvk.register.updated_on, "2026-12-01");

  const name = payload(await callTool("is_recognised_sponsor", { name: "Adyen" }));
  assert.equal(name.found, true);
  assert.equal(name.match_type, "name_partial");
  assert.deepEqual(name.matches.map((match) => match.organisation).sort(), ["Adyen N.V.", "Adyen Netherlands B.V."]);
  assert.equal(name.matches.some((match) => /Gradyent/i.test(match.organisation)), false);

  const exact = payload(await callTool("is_recognised_sponsor", { name: "Adyen N.V." }));
  assert.equal(exact.match_type, "name_exact");
  assert.deepEqual(exact.matches, [{ organisation: "Adyen N.V.", kvk: "34259528" }]);

  const elastic = payload(await callTool("is_recognised_sponsor", { name: "Elastic" }));
  assert.equal(elastic.matches[0].organisation, "elasticsearch B.V.");

  const missing = payload(await callTool("is_recognised_sponsor", { name: "Nonexistent Sponsor XYZ" }));
  assert.equal(missing.found, false);
  assert.equal(missing.match_type, "none");
  assert.deepEqual(missing.matches, []);
  assert.match(missing.note, /1 December 2026/);

  await assert.rejects(() => callTool("is_recognised_sponsor", {}), /Provide name or kvk/);
  await assert.rejects(() => callTool("is_recognised_sponsor", { name: "x", limit: 51 }), /limit must be <= 50/);
  await assert.rejects(() => callTool("is_recognised_sponsor", { kvk: "12" }), /must match/);
  await assert.rejects(() => callTool("unknown_tool", {}), ValidationError);
});

test("bundled data, register and committed examples are consistent", async () => {
  assert.equal(THRESHOLDS.years["2027"].effective_from, "2027-01-01");
  assert.equal(THRESHOLDS.years["2027"].effective_to, "2027-12-31");
  assert.equal(THRESHOLDS.years["2026"].bands.find((band) => band.id === "eu_blue_card_reduced").monthly_eur, 4754);
  assert.equal(REGISTER.updated_on, "2026-12-01");
  assert.equal(REGISTER.updated_text, "1 December 2026");
  assert.equal(REGISTER.count, 13128);
  assert.equal(REGISTER.sponsors.length, 13128);
  assert.equal(REGISTER.sponsors.filter(([, kvk]) => !kvk).length, 4);
  assert.equal(new Set(JOBS.jobs.map((job) => job.id)).size, 35);
  assert.equal(JOBS.jobs.length, 35);
  assert.equal(JOBS.audit.employers_scanned, 17);
  for (const year of ["2026", "2027"]) {
    for (const band of THRESHOLDS.years[year].bands) {
      assert.equal(band.annual_excl_holiday_eur, band.monthly_eur * 12, band.id);
      assert.equal(band.annual_incl_holiday_eur, Math.round(band.monthly_eur * 12.96), band.id);
    }
  }
  for (const [name, call] of Object.entries(SAMPLE.calls)) {
    const live = payload(await callTool(name, call.arguments));
    assert.deepEqual(live, call.response, `${name} sample is stale`);
  }
});
