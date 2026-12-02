# Chart

Stack: static web app in `site/` (plain HTML, CSS, JavaScript, Chart.js 4.6.2), built by `scripts/build-site.mjs`, deployed to GitHub Pages
Platforms: web (desktop first; phones open it from links in pull requests)
Visits: on

## Top tasks
1. Find which implementation of a job is fastest, and whether that holds on every OS and .NET version (Compare, `#/suite`)
2. See whether .NET 11 is faster than .NET 10, per suite and OS (Runtimes and OS, `#/platforms`)
3. After a CI run, see what got slower or faster (Overview, Changes)

## Users and context
.NET developers choosing between two approaches, reading at a desk in short bursts; the maintainer after each benchmark run.

## Brand
- Color: violet `#6606FF`, from the project icon `assets/icon.png`; `#A98BFF` in dark mode for contrast
- Type: the system UI face; monospace only for code and identifiers
- Keep: the gauge mark in the header; the curated names and "Why compare these" lines from `scripts/benchmark-names.json`
- Style: monochrome on web, 2026-12-01

## Accepted
- Palette tell (one accent, nothing else carrying meaning): waived by the monochrome style; the accent is the brand violet and red/green/blue carry status. 2026-12-01
- `status-dot` on `.os-dot`: it is the legend key that names a chart line colour on Trends, always next to the OS name. 2026-12-01

## Off limits
- `src/main`: benchmark sources; a change there schedules benchmark runs
