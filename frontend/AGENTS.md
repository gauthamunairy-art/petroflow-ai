Frontend agent rules — PetroFlow AI

Read docs/PETROFLOW_BUILD_SPEC.md Section 3 and Section 14 before any change.

Non-negotiable
1. No fabricated data in src/. No demo optimisation results, no hard-coded
   KPIs, no Math.sin/Math.random driven grid properties, no interpolated
   NPV fans. Fixtures live only under e2e-fixtures/ and *.test.ts.
2. Every number on screen comes from src/lib/api.ts types, shows its unit,
   and shows its tier (simulator | surrogate | analytic | assumption).
3. When the backend has no data, render an empty state that names the
   missing endpoint. Never a placeholder value.
4. P90 is the low (conservative) estimate, P50 the median, P10 the high.
5. Do not add ignoreBuildErrors. npm run typecheck must pass.
6. Keep e2e.spec.ts test (e) passing: the forbidden strings list is a gate.

Layout
• src/app/page.tsx — workstation shell, five workspace tabs, inspector.
• src/components/ProductionChart.tsx — ECharts, real timeseries only.
• src/components/GridViewport.tsx — R3F, real grid meta only.
• src/components/ui/* — primitives mapped to globals.css classes.
• src/lib/api.ts — the only place that calls fetch.
• src/lib/utils.ts — formatters; unit-tested.

Before finishing any task
npm run typecheck && npm run test:unit && npm run build
Paste the output in your report. Do not weaken a test to make it pass.
