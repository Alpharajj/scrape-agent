# Scrape Agent

A reusable web-scraping service. Instead of writing a new Playwright script
for every site you need data from, you write a small JSON **recipe** describing
the steps (navigate, select a dropdown, click, extract text, loop over
cascading dropdowns, etc.), and this one engine runs it.

Use this for any future project — mandi prices, competitor pricing,
government portals, anything with a similar "pick options, read a table"
pattern.

## Why a separate service (not inside Vercel)

Playwright needs a real browser process and can run long — Vercel's free
serverless functions time out too fast and don't reliably bundle Chromium.
This runs as a small **always-on container** instead (Railway or Render both
have free tiers that fit this).

## Quick local test

```bash
npm install
npx playwright install chromium   # only needed for local runs, not Docker
HEADLESS=false node cli.js recipes/e2necc-egg-prices.json
```

This opens a real browser window so you can watch it click through dropdowns
and visually confirm the selectors are hitting the right elements — the
fastest way to fix a recipe that isn't working yet.

## Why GitHub Actions, not a hosted server

Vercel's free tier caps function execution at 10 seconds — a full scrape run
looping through every state/city combination takes several minutes, so
Vercel can't run this at all, free or paid. A real always-on server
(Railway, Render) works but costs ~$5/month minimum for something always-on.

**GitHub Actions is genuinely free** for this: it's job-based (not always-on),
so there's no idle cost, and jobs can run far longer than 10 seconds — free
tier gives 2,000 minutes/month on private repos (unlimited on public repos),
which comfortably covers a daily few-minute scrape. The tradeoff is it's
trigger-and-wait, not instant-response — fine for scheduled daily jobs, not
fine if you need a live "scrape this URL right now and give me the answer in
2 seconds" API.

## Using this from any project's GitHub Actions (the reusable part)

In your OTHER project's repo, add a workflow step that checks out this repo
as a sibling directory, then runs the recipe:

```yaml
jobs:
  scrape:
    runs-on: ubuntu-latest
    steps:
      - name: Check out this project
        uses: actions/checkout@v4

      - name: Check out the shared Scrape Agent
        uses: actions/checkout@v4
        with:
          repository: Alpharajj/scrape-agent
          path: scrape-agent

      - uses: actions/setup-node@v4
        with:
          node-version: '20'

      - name: Install Scrape Agent deps + browser
        working-directory: scrape-agent
        run: |
          npm install
          npx playwright install --with-deps chromium

      - name: Run the recipe, capture JSON
        working-directory: scrape-agent
        run: node cli.js recipes/e2necc-egg-prices.json > ../scrape-results.json

      - name: Do something with scrape-results.json
        run: node your-own-script-that-reads-scrape-results.js
```

Every new project just needs its own tiny "consume the JSON and save it
somewhere" script — the actual scraping logic (browser automation, selector
maintenance, recipe format) lives in exactly one place.

## Local testing (unchanged)

```bash
npm install
npx playwright install chromium
HEADLESS=false node cli.js recipes/e2necc-egg-prices.json
```

## Optional: still deployable as a hosted API

`server.js` and the `Dockerfile` are still here if a future project genuinely
needs instant on-demand scraping (not just scheduled) — deploy that to
Railway (~$5/month) or Render at that point. For anything scheduled/batch
(the common case), skip this and use the GitHub Actions pattern above instead.

## Writing a new recipe (for a future project)

Drop a new `.json` file in `recipes/`. Available step types are documented at
the top of `lib/engine.js`. The two patterns you'll reuse most:

- **Single dropdown → read a table**: `selectOption` → `wait` → `extractText`
- **Cascading dropdowns** (state → district → market, common on Indian govt
  sites): nest `forEachOption` inside `forEachOption`

Test with `cli.js` (headed mode) before wiring it into any automation —
selectors on real sites are never right on the first guess.

## Known limitation on the included e2necc.com recipe

The selectors in `recipes/e2necc-egg-prices.json` (`ddlState`, `ddlCity`,
`GridView`) are a **starting scaffold** — written based on typical ASP.NET
postback page patterns, not verified against e2necc.com's live rendered HTML.
Run `HEADLESS=false node cli.js recipes/e2necc-egg-prices.json`, watch what
happens, open browser devtools on the real page to find the actual control
IDs, and correct the recipe's `selector` values accordingly.

## Security note

Don't skip setting `SCRAPE_AGENT_API_KEY` in production — an open scraping
endpoint on the public internet can be abused by others to scrape arbitrary
sites through your server/IP, which is both a cost risk (your hosting usage)
and potentially puts your server's reputation on the hook for someone else's
scraping target.
