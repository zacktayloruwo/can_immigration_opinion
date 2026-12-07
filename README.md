# Canadian Opinion on Immigration

An interactive chart of how different groups of Canadians have answered survey questions about immigration, from 1957 to today. Pick a question and a way of dividing the public (party, education, birthplace, region, age or gender) in the top bar, and narrow the years with the range selector at the bottom.

**Live app:** https://zacktayloruwo.github.io/can_immigration_opinion/

## What the chart shows

- **Each dot is one survey.** It shows the group's estimated marginal mean on the question, rescaled to 0–1. The estimates come from a weighted regression fitted separately to each survey, controlling for the other demographic groupings (age group, region, gender, education and party vote, as applicable).
- **Bars are 95% confidence intervals.**
- **Lines are loess trends** (span 0.75, degree 2), broken wherever no survey asked the question for more than ten years.
- **The band above the chart** shows which party formed the federal government.

The estimates are the same ones shown in the group-estimate slides prepared for the CPSA 2026 immigration paper. The app contains only these pre-calculated group estimates, not respondent-level survey data.

Survey sources: Canadian Election Study, Democracy Checkup, Environics Focus Canada, Gallup, Pollara, the Provincial Diversity Survey (2014) and the CVPA Bridge Survey (2026).

## How it works

A static site with no server. The browser loads the estimates from Parquet files (`public/data/`) into [DuckDB-WASM](https://duckdb.org/docs/api/wasm/overview) and queries them as you change the controls. [Observable Plot](https://observablehq.com/plot/) draws the chart. The current view is kept in the URL, so any view can be shared as a link.

## Updating the data

The data files are exported by `code/92 export_web_app.R` in the CPSA 2026 Immigration research project, which writes them straight into `public/data/`. After re-exporting, commit and push. GitHub Actions rebuilds and redeploys the site.

## Development

```bash
npm install
npm run dev      # local dev server
npm run build    # type-check and build to dist/
```
