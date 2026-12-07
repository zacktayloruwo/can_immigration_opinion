# Canadian Opinion on Immigration

An interactive chart of how different groups of Canadians have answered survey questions about immigration, from 1957 to today. Pick a question and a way of dividing the public (party, education, birthplace, region, age or gender) in the top bar, and narrow the years with the range selector at the bottom.

**Live app:** https://zacktayloruwo.github.io/can_immigration_opinion/

## What the chart shows

The **Average / Percent** toggle in the top bar switches between two measures.

### Average (default)

- **Each dot is one survey.** It shows the group's estimated marginal mean on the question, rescaled to 0–1. The estimates come from a weighted regression fitted separately to each survey, controlling for the other demographic groupings (age group, region, gender, education and party vote, as applicable).
- **Bars are 95% confidence intervals.**
- **Lines are loess trends** (span 0.75, degree 2), broken wherever no survey asked the question for more than ten years.
- **The band above the chart** shows which party formed the federal government.

Untick **Survey points** to hide the individual survey estimates and show only the trend lines, each with a shaded 95% confidence band (computed as in ggplot's `geom_smooth`; there's no band where a run has too few surveys to estimate one).

### Percent

- **Each dot is the weighted percentage of a group giving one answer.** These are descriptive shares, not adjusted for other characteristics; "don't know" and refusals are excluded. Agree/disagree scales are collapsed to their two sides.
- **The buttons under the title choose the answer:** for example % Increase, % Same, % Decrease, or **Net** (% increase minus % decrease, in percentage points). Hovering a dot shows the group's full breakdown and number of respondents.
- **Open dots flag the less common question format.** Some surveys offered a middle option ("neutral", "same") and others didn't. A middle option draws answers away from both sides, so shares from the two formats aren't directly comparable.
- Bars are 95% confidence intervals, using the survey weights' effective sample size.

### Compare by: None

Choosing **None** under *Compare by* shows the whole sample: the weighted mean (or weighted percentage) of all respondents in each survey, unadjusted. The gap view needs two groups, so it is unavailable here.

Every point's tooltip gives the **weighted N** (the sum of survey weights, which average 1 within each survey) and the unweighted count. For the adjusted averages these are the respondents in that survey's regression; for percentages, those who answered the question.

### Gap view

The **Groups / Gap** switch above the chart replaces the groups with **the difference between two of them**, survey by survey: pick group A and group B (or swap them with ⇄), and each dot is A minus B. It works with both measures and every percentage answer: a gap in average position (0–1 scale) or in percentage points. Above the zero line A is higher; below it B is. Bars are 95% confidence intervals for the gap. For the adjusted averages they come from the regression's pairwise contrast (`emmeans::pairs`), which accounts for the covariance between the two groups' adjusted means; for percentages the two groups are separate sets of respondents, so their standard errors combine directly. hollow dots mark gaps that aren't statistically significant (the interval includes zero). The trend line and its band are fitted to the gaps themselves.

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
