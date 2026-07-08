/**
 * Runs a recipe and prints ONLY the resulting JSON array to stdout — every
 * other message (status, errors) goes to stderr. This split matters: it's
 * what lets a GitHub Actions step (or any other caller) do
 *   RESULTS=$(node cli.js recipes/foo.json)
 * and get back clean, parseable JSON, with progress/debug noise kept out
 * of the way instead of corrupting the output.
 *
 * Usage:
 *   node cli.js recipes/e2necc-egg-prices.json          # headless, for CI
 *   HEADLESS=false node cli.js recipes/e2necc-egg-prices.json   # visible browser, for debugging selectors
 */
const fs = require('fs');
const { chromium } = require('playwright');
const { runRecipe } = require('./lib/engine');

async function main() {
  const recipePath = process.argv[2];
  if (!recipePath) {
    console.error('Usage: node cli.js <path-to-recipe.json>');
    process.exit(1);
  }

  const recipe = JSON.parse(fs.readFileSync(recipePath, 'utf-8'));
  const headless = process.env.HEADLESS !== 'false'; // headless by default (CI-friendly)

  const browser = await chromium.launch({ headless });
  const page = await browser.newPage();

  try {
    const results = await runRecipe(page, recipe, {});
    console.error(`✅ Extracted ${results.length} records.`); // status -> stderr
    console.log(JSON.stringify(results)); // data -> stdout, and ONLY this
    await browser.close();
    process.exit(0);
  } catch (err) {
    console.error('❌ Recipe failed:', err.message);
    if (!headless) {
      console.error('Browser window left open for inspection — press Ctrl+C to exit.');
      await new Promise(() => {}); // keep alive so you can inspect the page
    } else {
      await browser.close();
      process.exit(1);
    }
  }
}

main();
