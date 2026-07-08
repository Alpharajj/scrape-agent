/**
 * Resolves "{{some.path}}" template strings against a context object.
 * Supports dotted paths (e.g. "{{state.label}}") and leaves the string
 * untouched if the path doesn't resolve, rather than throwing — recipes
 * are user-authored JSON, so failing loudly-but-gracefully matters more
 * than failing fast.
 */
function resolveTemplate(template, context) {
  if (typeof template !== 'string') return template;

  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (match, path) => {
    const value = getPath(context, path);
    return value === undefined || value === null ? match : String(value);
  });
}

function getPath(obj, path) {
  return path.split('.').reduce((acc, key) => (acc == null ? undefined : acc[key]), obj);
}

/** Recursively resolves templates in every string value of an object/array. */
function resolveDeep(value, context) {
  if (typeof value === 'string') return resolveTemplate(value, context);
  if (Array.isArray(value)) return value.map(v => resolveDeep(v, context));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = resolveDeep(v, context);
    return out;
  }
  return value;
}

module.exports = { resolveTemplate, resolveDeep, getPath };
