const { resolveTemplate, resolveDeep } = require('./template');

/**
 * Runs a JSON "recipe" against a Playwright page and returns collected records.
 *
 * A recipe is a list of steps. Supported step types:
 *
 *   { "action": "goto", "url": "https://..." }
 *   { "action": "selectOption", "selector": "css", "value": "literal-or-{{template}}" }
 *   { "action": "click", "selector": "css" }
 *   { "action": "wait", "ms": 1000 }
 *   { "action": "waitForSelector", "selector": "css" }
 *   { "action": "extractText", "selector": "css", "saveAs": "varName" }
 *   { "action": "regexExtract", "from": "varName", "pattern": "([0-9.]+)", "group": 1, "saveAs": "varName" }
 *   { "action": "compute", "expression": "{{a}} / 100", "saveAs": "varName" }   // numeric-only, sandboxed
 *   { "action": "record", "fields": { "city": "{{city.label}}", "price": "{{pricePiece}}" } }
 *   { "action": "forEachOption", "selector": "css (a <select>)", "as": "varName", "steps": [ ...nested steps... ] }
 *     — iterates every <option> in the dropdown, selects it, sets context[varName] = {value,label},
 *       then runs the nested steps (which can themselves contain another forEachOption for
 *       cascading dropdowns like state -> city).
 *
 * This one engine + a JSON recipe file replaces writing a bespoke Playwright script per site.
 */
async function runRecipe(page, recipe, initialContext = {}) {
  const context = { ...initialContext };
  const results = [];

  await runSteps(page, recipe.steps, context, results);
  return results;
}

async function runSteps(page, steps, context, results) {
  for (const step of steps) {
    await runStep(page, step, context, results);
  }
}

async function runStep(page, step, context, results) {
  switch (step.action) {
    case 'goto': {
      await page.goto(resolveTemplate(step.url, context), { waitUntil: 'networkidle' });
      break;
    }

    case 'selectOption': {
      const value = resolveTemplate(step.value, context);
      await page.selectOption(step.selector, value);
      break;
    }

    case 'click': {
      await page.click(step.selector);
      break;
    }

    case 'wait': {
      await page.waitForTimeout(step.ms || 500);
      break;
    }

    case 'waitForSelector': {
      await page.waitForSelector(step.selector, { timeout: step.timeout || 10000 });
      break;
    }

    case 'extractText': {
      const text = await page.$eval(step.selector, el => el.innerText.trim()).catch(() => null);
      context[step.saveAs] = text;
      break;
    }

    case 'regexExtract': {
      const source = context[step.from];
      if (typeof source === 'string') {
        const match = source.match(new RegExp(step.pattern));
        context[step.saveAs] = match ? match[step.group ?? 0] : null;
      } else {
        context[step.saveAs] = null;
      }
      break;
    }

    case 'compute': {
      const resolved = resolveTemplate(step.expression, context);
      context[step.saveAs] = safeEvalArithmetic(resolved);
      break;
    }

    case 'record': {
      results.push(resolveDeep(step.fields, context));
      break;
    }

    case 'forEachOption': {
      const options = await page.$$eval(step.selector, opts =>
        opts
          .map(o => ({ value: o.value, label: o.textContent.trim() }))
          .filter(o => o.value)
      );

      for (const option of options) {
        context[step.as] = option;
        await page.selectOption(step.selector, option.value);
        if (step.settleMs) await page.waitForTimeout(step.settleMs);
        await runSteps(page, step.steps, context, results);
      }
      break;
    }

    default:
      throw new Error(`Unknown recipe step action: "${step.action}"`);
  }
}

/**
 * Evaluates a simple arithmetic expression (numbers, + - * / ( ) . only).
 * Deliberately NOT a general eval — recipes may come from a shared/team
 * source, so we whitelist characters rather than trust arbitrary JS.
 */
function safeEvalArithmetic(expr) {
  if (!/^[\d\s+\-*/().]+$/.test(expr)) {
    throw new Error(`Unsafe or invalid arithmetic expression: "${expr}"`);
  }
  // eslint-disable-next-line no-new-func
  return Function(`"use strict"; return (${expr});`)();
}

module.exports = { runRecipe };
