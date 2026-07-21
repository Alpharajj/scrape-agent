const { resolveTemplate, resolveDeep } = require('./template');

/** Thrown by the "skipIf" step to abandon the rest of the CURRENT loop iteration
 *  (whichever forEachOption/forEachRow/forRange is directly running these steps),
 *  without aborting the outer scrape. Caught locally in runSteps. */
class SkipIterationSignal extends Error {}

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
 *   { "action": "extractTable", "selector": "css (a <table>)", "saveAs": "varName" }
 *     — reads every <tr>, returns an array of rows, each row an array of cell
 *       text strings (from both <td> and <th>). Great for grid-style tables
 *       (city x day-of-month, mandi price boards, etc.) with no dropdown needed.
 *   { "action": "forEachRow", "from": "varName", "as": "row", "steps": [...],
 *     "skipIfLengthNot": 33, "skipIfFirstCellEquals": "Some Header Text" }
 *     — iterates rows from extractTable; the two optional "skipIf*" filters
 *       are the easy way to skip header/section rows without a general
 *       expression language.
 *   { "action": "forRange", "from": 1, "to": 31, "as": "day", "steps": [...] }
 *     — iterates a fixed numeric range (e.g. day-of-month columns).
 *   { "action": "getIndex", "from": "varName", "index": "literal-or-{{template}}", "saveAs": "varName" }
 *     — reads array[index] where index can itself be a template (e.g. the
 *       current loop variable from forRange).
 *   { "action": "skipIf", "equals": ["{{a}}", "{{b}}"] }
 *     — if both resolve to the same string, abandons the rest of the CURRENT
 *       loop iteration (e.g. skip a day column showing "-" for no data).
 *   { "action": "computeDate", "day": "{{day}}", "saveAs": "varName" }
 *     — builds an ISO date string (this month/year + the given day number).
 *   { "action": "regexExtract", "from": "varName", "pattern": "([0-9.]+)", "group": 1, "saveAs": "varName" }
 *   { "action": "compute", "expression": "{{a}} / 100", "saveAs": "varName" }   // numeric-only, sandboxed
 *   { "action": "record", "fields": { "city": "{{city.label}}", "price": "{{pricePiece}}" } }
 *   { "action": "forEachOption", "selector": "css (a <select>)", "as": "varName", "steps": [...] }
 *     — iterates every <option> in a real dropdown, cascading-select style.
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
  try {
    for (const step of steps) {
      await runStep(page, step, context, results);
    }
  } catch (err) {
    if (err instanceof SkipIterationSignal) return; // swallow — ends just this iteration
    throw err;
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

    case 'extractTable': {
      const rows = await page.$$eval(`${step.selector} tr`, trs =>
        trs.map(tr =>
          Array.from(tr.querySelectorAll('td,th')).map(cell => cell.textContent.trim())
        )
      );
      context[step.saveAs] = rows;
      break;
    }

    case 'extractHeaderDates': {
      const headers = await page.$$eval(`${step.selector} tr`, trs => {
        const rows = trs.map(tr => Array.from(tr.querySelectorAll('td,th')).map(cell => cell.textContent.trim()));
        const firstRow = rows.find(row => row.some(cell => /\bday\b/i.test(cell) || /^\d{1,2}$/i.test(cell)));
        return firstRow ? firstRow.slice(1, 33) : [];
      });
      context[step.saveAs] = headers.filter(Boolean);
      break;
    }

    case 'forEachRow': {
      const rows = context[step.from] || [];
      for (const row of rows) {
        if (step.skipIfLengthNot && row.length !== step.skipIfLengthNot) continue;
        if (step.skipIfFirstCellEquals && row[0] === step.skipIfFirstCellEquals) continue;
        context[step.as] = row;
        await runSteps(page, step.steps, context, results);
      }
      break;
    }

    case 'forRange': {
      const range = Array.from({ length: step.to - step.from + 1 }, (_, idx) => step.from + idx);
      for (const value of range) {
        context[step.as] = value;
        await runSteps(page, step.steps, context, results);
      }
      break;
    }

    case 'getIndex': {
      const arr = context[step.from];
      const idx = parseInt(resolveTemplate(String(step.index), context), 10);
      context[step.saveAs] = arr ? arr[idx] : undefined;
      break;
    }

    case 'skipIf': {
      const [a, b] = step.equals.map(v => resolveTemplate(v, context));
      if (a === b) throw new SkipIterationSignal();
      break;
    }

    case 'computeDate': {
      const day = parseInt(resolveTemplate(String(step.day), context), 10);
      const now = new Date();
      const d = new Date(now.getFullYear(), now.getMonth(), day);
      context[step.saveAs] = d.toISOString().slice(0, 10);
      break;
    }

    case 'computeDateFromHeader': {
      const rawHeader = resolveTemplate(String(step.header), context);
      const match = String(rawHeader).match(/(\d{4})-(\d{2})-(\d{2})/);
      if (match) {
        context[step.saveAs] = `${match[1]}-${match[2]}-${match[3]}`;
      } else {
        const m = String(rawHeader).match(/(\d{1,2})/);
        context[step.saveAs] = m ? `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(parseInt(m[1], 10)).padStart(2, '0')}` : null;
      }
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
