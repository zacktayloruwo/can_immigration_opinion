# Canadian Opinion on Immigration

An interactive chart of how different groups of Canadians have answered survey questions about immigration, from 1957 to today. Pick a question and a way of dividing the public (party, education, birthplace, region, age or gender) in the top bar, and narrow the years with the range selector at the bottom.

**Live app:** https://zacktayloruwo.github.io/can_immigration_opinion/

## What the chart shows

The **Mean | %** toggle in the top bar switches between two measures: the average position and the percentage giving each answer.

### Mean (default)

- **Each dot is one survey.** It shows the group's estimated marginal mean on the question, rescaled to 0–1. The estimates come from a weighted regression fitted separately to each survey, controlling for the other demographic groupings (age group, region, gender, education and party vote, as applicable).
- **Bars are 95% confidence intervals.**
- **Lines are loess trends** (span 0.75, degree 2), broken wherever no survey asked the question for more than ten years.
- **The band above the chart** shows which party formed the federal government.
- **The Recessions bar** below it shades Canadian recessions (grey) from the C.D. Howe Institute Business Cycle Council's chronology (2021 revision; no recession called since), running from the month after each peak through the trough month.

Untick **Survey points** to hide the individual survey estimates and show only the trend lines, each with a shaded 95% confidence band (computed as in ggplot's `geom_smooth`; there's no band where a run has too few surveys to estimate one).

### Percent

- **Each dot is the weighted percentage of a group giving one answer.** These are descriptive shares, not adjusted for other characteristics; "don't know" and refusals are excluded. Agree/disagree scales are collapsed to their two sides.
- **The buttons beside the title choose the answer:** for example % Increase, % Same, % Decrease, or **Net** (% increase minus % decrease, in percentage points). Hovering a dot shows the group's full breakdown and number of respondents.
- **All answers** puts every answer side in its own panel ("strongly" and "somewhat" combined), with the groups as coloured dots and trends. The middle-option panel is left out when fewer than a quarter of the surveys offered one.
- **Open dots flag the less common question format.** Some surveys offered a middle option ("neutral", "same") and others didn't. A middle option draws answers away from both sides, so shares from the two formats aren't directly comparable.
- Bars are 95% confidence intervals, using the survey weights' effective sample size.

### Breakdown view (Percent only)

**Breakdown**, next to Groups and Gap, gives each group its own panel. Each survey is a stacked column of its answer shares, from the low side at the bottom through the middle option (grey, where offered) to the high side at the top. Where a survey distinguishes "strongly" from "somewhat", dark shades are the scale's end points and light shades the inner points; a mid tone marks surveys that offered only a plain yes/no on that side. Lines mark every 25% and every year.

### Survey rug and card

The grey ticks above the year slider are the surveys that asked the question, one tick each. Hover a tick to see that survey's answers by group as diverging bars centred on the middle option; click it to keep the card open (✕ closes it). In the gap view the card shows the two groups being compared.

### Survey vendors

The **N surveys** button at the bottom right opens a list of survey vendors (Gallup, Environics, the Canadian Election Study, …), each with the number of its surveys that asked the current question. Untick a vendor to leave its surveys out of every view; the button then reads "21 of 45 surveys" and the note under the chart names what's left out. The choice is kept in the link (`ex=`). With any vendor left out, trend lines and bands are refitted in the browser to the remaining surveys (`src/loess.ts`). It reproduces R's default `loess()` (k-d tree interpolation and approximate degrees of freedom) and matches the precomputed trends to within 1e-11 on every series when no vendor is left out.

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
