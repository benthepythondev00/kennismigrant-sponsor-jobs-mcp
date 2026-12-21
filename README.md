# Kennismigrant Sponsor Jobs MCP Server

[![MCP Registry](https://img.shields.io/badge/MCP%20Registry-io.github.benthepythondev00%2Fkennismigrant--sponsor--jobs-2f6f4f)](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.benthepythondev00%2Fkennismigrant-sponsor-jobs/versions/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-amber)](LICENSE)
[![Listingrail guide](https://img.shields.io/badge/guide-listingrail.com%2Fjobs%2Fkennismigrant--sponsor--jobs--mcp-1a1916)](https://listingrail.com/jobs/kennismigrant-sponsor-jobs-mcp/)

A free local MCP server for AI assistants answering Dutch visa sponsorship and salary questions. It exposes three read-only tools over official IND data:

- `check_kennismigrant_threshold`: the official 2027 and 2026 Highly Skilled Migrant (Kennismigrant) and European Blue Card thresholds, the application-date versus contract-start rule, the reduced salary criterion and the 8% holiday allowance math.
- `search_sponsor_jobs`: search 35 measured Netherlands postings at IND-recognised sponsors from the [Dutch Sponsor Jobs board](https://listingrail.com/jobs/netherlands/), with 2026 and 2027 salary checks and sponsor-register matches.
- `is_recognised_sponsor`: check an organisation by name or KvK number against the 13,128-entry IND Public Register Work snapshot last updated 1 December 2026.

There is no API key, account, paid tier or network connection. The server is one dependency-free Node.js file plus bundled JSON data, released under MIT.

## 2027 IND thresholds

From 1 January 2027, the official IND gross monthly required amounts for a Highly Skilled Migrant and European Blue Card, excluding holiday allowance, are:

| Permit type | Monthly, excluding 8% holiday allowance | Annual, excluding 8% | Annual, including 8% (x 12.96) |
| --- | ---: | ---: | ---: |
| Highly skilled migrant, 30 or older | EUR 6,168 | EUR 74,016 | EUR 79,937 |
| Highly skilled migrant, under 30 | EUR 4,523 | EUR 54,276 | EUR 58,618 |
| Reduced salary criterion (zoekjaar and recent graduates) | EUR 3,241 | EUR 38,892 | EUR 42,003 |
| European Blue Card | EUR 6,168 | EUR 74,016 | EUR 79,937 |
| Reduced European Blue Card criterion | EUR 4,935 | EUR 59,220 | EUR 63,958 |

The 2026 amounts (EUR 5,942, EUR 4,357, EUR 3,122, EUR 5,942 and EUR 4,754) stay in the server so a date before 1 January 2027 resolves to the amount that applied then. The 2027 figures come from the IND news page [Fees and required amounts for 2027 known](https://ind.nl/en/news/fees-and-required-amounts-for-2027-known), last updated 16 December 2026.

## Application date versus contract start date

The IND rule, quoted from the [Required amounts income requirements](https://ind.nl/en/required-amounts-income-requirements) page:

> The highly skilled migrant must meet the required amount that applies on the date of the application. Does the highly skilled migrant change employers? The highly skilled migrant must then meet the required amount applicable on the date on which the employment contract with the new employer commences.

In practice:

- First application or extension with the same employer: use the threshold that applies on the application date.
- Change of employer (sponsor): use the threshold that applies on the start date of the employment contract with the new employer.
- An under-30 applicant extending with the same employer keeps the under-30 amount after turning 30, provided any later employer change happened while still under 30. Pass `permit_type: "hsm_under_30"` to model that case.

## Tools

| Tool | What it returns | Cost |
| --- | --- | --- |
| `check_kennismigrant_threshold` | The 2027 and 2026 thresholds, the date rule, the selected band and threshold, normalized monthly salary and pass/below result. Accepts `age`, `permit_type`, `salary_eur`, `salary_period`, `holiday_allowance_included`, `scenario`, `application_date`, `contract_start_date`. | Free |
| `search_sponsor_jobs` | Matching postings with employer, IND legal name, KvK, apply URL, parsed salary, sponsor-register match and salary checks for both 2026 and 2027. Accepts `query`, `employer`, `age`, `band_id`, `threshold_year`, `scenario`, `application_date`, `contract_start_date`, `salary_stated_only`, `passing_only`, `limit` (1 to 35). | Free |
| `is_recognised_sponsor` | Exact or partial matches with organisation name and KvK, the register snapshot date and source link. Accepts `name`, `kvk`, `limit` (1 to 50). | Free |

Every tool response includes the 2027 thresholds, the 2026 thresholds where relevant, the application-date versus contract-start rule, and the register metadata with `updated_on: "2026-12-01"` and count 13,128.

## Install

Requirements: Node.js 18 or newer. There are no npm dependencies or API keys.

```bash
git clone https://github.com/benthepythondev00/kennismigrant-sponsor-jobs-mcp.git
cd kennismigrant-sponsor-jobs-mcp
node server.mjs --version
```

Claude Desktop, Claude Code, Cursor and other clients that read an `mcpServers` JSON block (`mcp.json`):

```json
{
  "mcpServers": {
    "kennismigrant-sponsor-jobs": {
      "command": "node",
      "args": ["/absolute/path/to/kennismigrant-sponsor-jobs-mcp/server.mjs"]
    }
  }
}
```

Claude Code:

```bash
claude mcp add kennismigrant-sponsor-jobs -- node /absolute/path/to/kennismigrant-sponsor-jobs-mcp/server.mjs
```

Claude Desktop can also install the bundled release `kennismigrant-sponsor-jobs-mcp.mcpb` from the [Releases page](https://github.com/benthepythondev00/kennismigrant-sponsor-jobs-mcp/releases). The bundle needs no user configuration.

## Real calls

`check_kennismigrant_threshold` for a 31-year-old changing employer, with an application filed on 20 December 2026 and the new contract starting on 10 January 2027:

```json
{
  "name": "check_kennismigrant_threshold",
  "arguments": {
    "age": 31,
    "salary_eur": 6200,
    "application_date": "2026-12-20",
    "scenario": "change_employer",
    "contract_start_date": "2027-01-10"
  }
}
```

The tool uses the contract start date, so the 2027 threshold of EUR 6,168/month applies and EUR 6,200/month passes by EUR 32/month. With `scenario: "first_application"` and the same application date, it uses the 2026 threshold of EUR 5,942/month.

`search_sponsor_jobs` for `{"query": "account manager", "age": 29, "threshold_year": "2027", "limit": 2}` returns two postings:

```json
[
  {
    "title": "Account Manager Belgium France",
    "employer": "TicketSwap",
    "ind_legal_name": "TicketSwap B.V.",
    "kvk": "59084952",
    "salary_text": "€42,000 gross per year",
    "sponsor_registered": true,
    "register_updated_on": "2026-12-01",
    "salary_check_2027": {
      "status": "below",
      "band_id": "hsm_under_30",
      "target_monthly_eur": 4523,
      "monthly_min_eur": 3241,
      "monthly_max_eur": 3241,
      "badge_label": "Below <30 (-€1,282/mo)"
    }
  },
  {
    "title": "Account Manager",
    "employer": "Adyen",
    "ind_legal_name": "Adyen N.V.",
    "kvk": "34259528",
    "salary_text": "Not stated in posting",
    "sponsor_registered": true,
    "register_updated_on": "2026-12-01",
    "salary_check_2027": {
      "status": "unstated",
      "band_id": "hsm_under_30",
      "target_monthly_eur": 4523,
      "monthly_min_eur": null,
      "monthly_max_eur": null,
      "badge_label": "Salary not stated"
    }
  }
]
```

`is_recognised_sponsor` for `{"name": "Adyen"}` returns the two matching register rows:

```json
{
  "found": true,
  "match_type": "name_partial",
  "matches": [
    { "organisation": "Adyen N.V.", "kvk": "34259528" },
    { "organisation": "Adyen Netherlands B.V.", "kvk": "98924397" }
  ],
  "register": {
    "updated_on": "2026-12-01",
    "updated_text": "1 December 2026",
    "count": 13128,
    "source_url": "https://ind.nl/en/public-register-recognised-sponsors/public-register-work"
  }
}
```

The full captured responses are in [examples/sample-output.json](examples/sample-output.json).

## Data sources and limits

- Thresholds and the date rule: [IND Required amounts income requirements](https://ind.nl/en/required-amounts-income-requirements) and [IND Fees and required amounts for 2027 known](https://ind.nl/en/news/fees-and-required-amounts-for-2027-known), checked 21 December 2026.
- Sponsor register: [IND Public register Work](https://ind.nl/en/public-register-recognised-sponsors/public-register-work), last updated 1 December 2026, 13,128 organisations. The IND updates its public registers once a month; recognition can be withdrawn. Four entries (for example Autoriteit Consument en Markt) have no KvK number in the published list.
- Jobs: the measured 6 December 2026 sample from the [Dutch Sponsor Jobs board](https://listingrail.com/jobs/netherlands/), 35 postings at 15 IND-recognised sponsors. The audit behind it scanned 370 live Netherlands postings across 17 sponsors and found only 15 (4.1%) stated a full-time EUR base or OTE salary.
- Annual salaries are divided by 12.96 when they say or assume holiday allowance is included, and by 12 when holiday allowance is excluded. When a posting does not say, the server assumes holiday allowance is included, matching the board. Each response exposes both the parsed salary and the calculation.
- `search_sponsor_jobs` is a fixed measured sample, not a live job feed. Check the original posting and the employer's current openings before applying.

This is an informational tool, not legal or immigration advice, and it is not affiliated with or endorsed by the IND. Confirm salary, contract dates and sponsor status with the employer and the IND before applying.

## Links

- [Dutch Sponsor Jobs board](https://listingrail.com/jobs/netherlands/)
- [Listingrail guide to this MCP server](https://listingrail.com/jobs/kennismigrant-sponsor-jobs-mcp/)
- [Agent summary (llms.txt)](llms.txt)
- [Official MCP Registry entry](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.benthepythondev00%2Fkennismigrant-sponsor-jobs/versions/latest)
- [Glama connector](https://glama.ai/mcp/connectors/io.github.benthepythondev00/kennismigrant-sponsor-jobs)

## License

MIT. See [LICENSE](LICENSE).
