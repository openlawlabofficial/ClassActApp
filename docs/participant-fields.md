# Participant fields: automatic typing and dates

ClassAct's participant records have a fixed set of **core** intake fields (name, email, age, occupation, protected classes, policies, harm timeframe, relief, the narrative questions and so on). Imported records often carry more: a wage case may add `work_shift`, `weekly_unpaid_hours` and `estimated_lost_wages_usd`; a defective-product case may add `product_model`, `purchase_date` and `reported_defect`. These **custom** fields are recognised, typed and used everywhere a core field is used — profiles, editing, Search and Data — without per-field code.

The core/custom distinction is only about where a field's definition comes from. It is not a ranking of importance.

## Where it lives

| Path | Contents |
| --- | --- |
| `lib/fields/values.js` | Parsing of numbers with currency or percent signs, durations, exact and partial dates, timestamps and date ranges; locale-aware display. |
| `lib/fields/infer.js` | Type inference from a column's name and values (`inferFieldDefinition`), field labels. |
| `lib/fields/schema.js` | Core field definitions, reading/formatting/editing a stored value by its definition, campaign-level definitions (`syncFieldSchema`, `resolveFieldSchema`), conversion for Data (`analysisOverride`, `analysisInput`). |
| `lib/fields/relevance.js` | Relevance ordering of a campaign's fields for profiles. |

All of it is deterministic and runs on the device; no language model or server is involved.

## Imports are unchanged

The CSV and case-bundle importers store records exactly as before — every column, every value as written. After a successful import of participants (and after loading the sample data, undoing an import, or editing or deleting a participant) the app updates the campaign's field definitions (`syncParticipantFieldSchemas` in `app.js`). The import notice lists newly recognised fields, for example “Recognised 3 additional fields: Estimated lost wages (USD) (currency), Weekly unpaid hours (number), Work shift (category).” Stored values are never rewritten by typing.

## Types

| Type | Recognised from | Shown as |
| --- | --- | --- |
| `number` | values that parse as numbers; a unit is taken from the name (`weekly_unpaid_hours` → hours) | `5.5` |
| `currency` | currency symbols or codes in the values (`$45.50`, `USD 300`), a currency code in the name (`_usd`), or money words in the name (wages, cost, price, damages, refund …) | `$1,777` |
| `percentage` | `%` in the values, or *percent* / *pct* in the name (values between 0 and 1 are read as fractions) | `12.5%` |
| `duration` | values with time units (`3 hours`, `1h 30m`, `PT2H`), or a duration name with a unit | `7.5 hours` |
| `category` | short values that repeat; ordered when they match a known scale (low/medium/high …) | `Night` |
| `multiCategory` | several values separated by `;` or `|` that recur across records | `headache, nausea` |
| `boolean` | yes/no, true/false, y/n (and 0/1 when the name says so: `is_…`, `has_…`, `…_flag`) | `Yes` |
| `date` | exact or partial dates (`2024-02-15`, `March 2024`, `2024`), Excel serial days, `yyyymmdd` or epoch timestamps in a date-named column | `15 Feb 2024`, `Feb 2024`, `2024` |
| `datetime` | dates with a time of day | `20 Jan 2024, 09:30` |
| `dateRange` | periods (`March 2023 – August 2023`, `Since May 2022`, `2024-01-05 to 2024-02`) | `Mar 2023 – Aug 2023` |
| `longText` | long or wordy, mostly distinct entries | as written |
| `identifier` | record numbers and codes unique to each record (`claim_number`, `A12-334`), people's names, emails and phone numbers | as written |
| `text` | anything else, including fields with too few values to judge | as written |

Numbers are kept apart from identifiers and dates: values with leading zeros or postal-code names are codes; long digit strings are identifiers; four-digit numbers are years only in date-named columns (`purchase_year`), so `lost_wages` of `2016` stays an amount; counts of days (`days_since_purchase`) stay numbers.

Missing values (blank, `N/A`, `unknown`, `-` …) never decide a type and never remove a field. A column with no values in a campaign gets no definition there (the sample file's extra columns are empty for five of its six campaigns). When values do not support a structured type reliably — mixed forms, or only two different short values — the field stays `text`.

## Campaign-level definitions

Definitions of custom fields are stored on the campaign record as `campaign.participantFieldSchema`:

```js
{
  version: 1,
  fields: {
    weekly_unpaid_hours: { key, label: 'Weekly unpaid hours', type: 'number', unit: 'hours', integer: false, confidence: 'high', observed: 45 },
    estimated_lost_wages_usd: { key, label: 'Estimated lost wages (USD)', type: 'currency', currency: 'USD', … },
    work_shift: { key, label: 'Work shift', type: 'category', options: ['Day', 'Evening', 'Night'], … },
  },
  featured: ['weekly_unpaid_hours'],   // fields that lead every profile, in order
  hidden: [],                          // fields left out of profiles (still editable)
}
```

Records imported later are read with the stored types. A definition changes only when:

- fewer than 90% of the field's recorded values fit it — it is then inferred again from every value, which widens it (a number column that fills up with prose becomes text, never the reverse);
- it was inferred from too few values to be reliable (`confidence: 'low'`) and more values now support a type;
- a person changes it under **Arrange fields** (`locked: true`), in which case it is never changed automatically.

A single stray value is recorded as `nonconforming` and shown as written, without changing the type. Definitions travel with case bundles (they are part of the campaign record). Campaigns created before definitions existed get them the first time the app starts; their records are not changed.

## Participant profiles and editing

The profile (Search → participant) orders all fields — core and custom together — by relevance to the campaign (`rankFields`):

- how often the field is recorded across the campaign's participants,
- whether its values differ between participants,
- whether the campaign's own description, policy, harm summaries, relief, timeframe or case type use the field's words,
- whether it records a measurement or a date.

Fields marked prominent come first, in the chosen order. The leading short values appear as key facts at the top of the profile; the rest follow in the same order; empty fields are not shown. **Arrange fields** sets prominence and visibility for the whole campaign, and the label and type of custom fields.

Editing shows every field in the same order with a control for its type: numbers (amounts, percentages and durations in the field's unit), dates at their precision (day, month or year), date-times, yes/no, categories with suggestions of known values, and text areas for long text. A stored value that does not fit its type is edited as plain text rather than dropped, and a value whose control was not touched is saved exactly as it was stored.

## Search

Search matches every participant field by its stored value and its readable form, so “evening”, “$1,777” or “Feb 2024” find the participants concerned. Without a query, each participant shows its two most relevant facts.

Saved analyses — Data Studio analyses, findings saved from Explore and saved Class Cohesion results — appear under **Saved analyses** and match on title, tags, notes, the finding and the chart title. Selecting one opens it in Data Studio at `#/c/<campaign>/data/studio/<analysis id>`.

## Data

`buildCaseDataset` reads custom participant fields with the campaign's definitions (`analysisOverride`, `analysisInput`), so Data uses exactly the types the profiles use: numbers, amounts, percentages and durations are numeric with their unit or currency; categories are categorical (ordinal when ordered); dates are temporal; ranges are intervals with derived start, end and duration; long text derives recurring-term indicators. Core fields keep the engine's own inference, so existing Explore and Class Cohesion results are unchanged. Custom fields therefore take part in filters, grouping, statistical summaries, charts, correlations, Explore and Class Cohesion with no per-field code, and the operations offered depend on the type.

### Dates

Dates are epoch days inside the engine, which suits calculation; they never reach the interface as numbers.

- **Precision.** Each temporal field carries `datePrecision` — the coarsest precision among its values. `2024-02` is the month of February (a span), never the 1st of February; a field mixing exact days and months is analysed by month rather than inventing days.
- **Grouping** by day, week, month, quarter or year is limited to intervals no finer than the precision (Data Studio offers only those; requests for finer ones are coarsened).
- **Filters** compare at the field's precision: “on or after 15 February 2024” includes a value recorded as February 2024. The JavaScript and DuckDB backends agree (tested).
- **Ordering** is chronological everywhere, including group comparisons by date.
- **Display.** Labels read as calendar dates (“15 Feb 2024”, “Feb 2024”, “Q1 2024”, “2024”). Chart specs record value formats (`encoding.xFormat`, `yFormat`, `valueFormat`; `lib/analysis/viz/format.js`): scatter plots use a UTC time axis with calendar ticks, box plots, bars, lines and heatmaps label their values as dates, and every tooltip and table view formats the same way. Results saved before this change recover their formats from the analysis and dataset when shown.
- **Ranges and durations.** Date ranges derive start, end, duration in days and ongoing; date fields can be plotted against numbers, compared between groups, and summarised as earliest, latest or median date.

## Testing

| Command | Covers |
| --- | --- |
| `npm run test:fields` | Inference examples (including the wage-case fields), identifier/number/date separation, missing values, uncertain fields, partial-date precision, typed editing, campaign-level consistency and widening, the sample campaigns, Data typing, date grouping, filters and ordering, chart axes and tooltips, relevance ordering. Part of `npm test`. |
| `npm run test:fields-browser` | The real app in Chromium: sample import stores definitions, profile shows custom and core fields together, typed editing saves, Arrange fields, Search by custom values and saved analyses, Data Studio scatter of a date against an amount, grouping and Explore. Set `CHROMIUM_PATH` as for the other browser checks and `SCREENSHOTS=<dir>` to keep screenshots. |
| `npm run test:analysis` | Engine tests, including DuckDB parity for month-precision filters. |
