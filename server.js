const express = require('express');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { runRecipe } = require('./lib/engine');

const app = express();
app.use(express.json());

const RECIPES_DIR = path.join(__dirname, 'recipes');
const API_KEY = process.env.SCRAPE_AGENT_API_KEY; // set this in your hosting provider's env vars

function requireApiKey(req, res, next) {
  if (!API_KEY) {
    // No key configured at all = agent explicitly running open (fine for local dev only).
    return next();
  }
  const provided = req.header('x-api-key');
  if (provided !== API_KEY) {
    return res.status(401).json({ error: 'Invalid or missing x-api-key header' });
  }
  next();
}

function loadRecipe(name) {
  const filePath = path.join(RECIPES_DIR, `${name}.json`);
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
}

/** GET /recipes — list all available saved recipes */
app.get('/recipes', requireApiKey, (req, res) => {
  const files = fs.readdirSync(RECIPES_DIR).filter(f => f.endsWith('.json'));
  const recipes = files.map(f => {
    const data = JSON.parse(fs.readFileSync(path.join(RECIPES_DIR, f), 'utf-8'));
    return { name: data.name, description: data.description };
  });
  res.json(recipes);
});

/** POST /scrape/:recipeName — run a saved recipe by name */
app.post('/scrape/:recipeName', requireApiKey, async (req, res) => {
  const recipe = loadRecipe(req.params.recipeName);
  if (!recipe) {
    return res.status(404).json({ error: `No recipe named "${req.params.recipeName}" found` });
  }
  try {
    const results = await executeRecipe(recipe, req.body?.context || {});
    res.json({ recipe: recipe.name, count: results.length, results });
  } catch (err) {
    res.status(500).json({ error: err.message, stack: process.env.NODE_ENV === 'production' ? undefined : err.stack });
  }
});

/** POST /scrape — run an ad-hoc recipe passed directly in the request body (no need to save a file first) */
app.post('/scrape', requireApiKey, async (req, res) => {
  const recipe = req.body?.recipe;
  if (!recipe || !recipe.steps) {
    return res.status(400).json({ error: 'Request body must include a "recipe" object with a "steps" array' });
  }
  try {
    const results = await executeRecipe(recipe, req.body?.context || {});
    res.json({ recipe: recipe.name || 'ad-hoc', count: results.length, results });
  } catch (err) {
    res.status(500).json({ error: err.message, stack: process.env.NODE_ENV === 'production' ? undefined : err.stack });
  }
});

app.get('/health', (req, res) => res.json({ status: 'ok' }));

async function executeRecipe(recipe, initialContext) {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    return await runRecipe(page, recipe, initialContext);
  } finally {
    await browser.close();
  }
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Scrape agent listening on port ${PORT}`));
