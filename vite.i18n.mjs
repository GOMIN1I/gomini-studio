// Wraps every string that the dictionaries know in __t(). Runs after JSX is compiled, so text in tags is covered too.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseAst } from 'vite';

const RU = /[А-Яа-яЁё]/;
const COLOR = /^[^:,]+:(gray|brown|orange|yellow|green|blue|purple|pink|red)(,|$)/;
export default function i18n({ strict = false } = {}) {
  const dict = new Set(Object.keys(JSON.parse(readFileSync(new URL('./web/src/lang/en.json', import.meta.url), 'utf8'))));
  const missing = new Map();
  return {
    name: 'gomini-i18n', enforce: 'post',
    transform(code, id) {
      const file = id.split('?')[0];
      if (!/\/(web\/src|shared)\/.*\.(jsx?|mjs)$/.test(file) || /(i18n|lang-parse)\.js$|node_modules/.test(file) || !RU.test(code)) return null;
      const edits = [];
      const miss = (s) => { if (!/capture\.js$/.test(file)) missing.set(s, file.split('/').pop()); };
      const src = (a, b, list) => { let out = '', at = a; for (const e of list.filter((x) => x.start >= a && x.end <= b).sort((x, y) => x.start - y.start)) { if (e.start < at) continue; out += code.slice(at, e.start) + e.text(); at = e.end; } return out + code.slice(at, b); };
      const walk = (n, parent, key, list) => {
        if (!n || typeof n !== 'object') return;
        if (Array.isArray(n)) { n.forEach((x) => walk(x, parent, key, list)); return; }
        if (typeof n.type !== 'string') return;
        if (n.type === 'CallExpression' && /^(\w+\$\d+\.)?(keep|isWord|seedWord|rx)$/.test(n.callee.name || '')) return;
        if (n.type === 'ImportDeclaration') return;
        if (n.type === 'Literal') {
          if (typeof n.value !== 'string' || !RU.test(n.value) || (parent?.type === 'Property' && key === 'key') || (parent?.type === 'BinaryExpression' && /^[!=]==?$/.test(parent.operator))) return;
          if (COLOR.test(n.value)) { const t = n.value.split(',').map((x) => { const [a, c] = x.split(':'); if (!dict.has(a)) miss(a); return `__t(${JSON.stringify(a)})+${JSON.stringify(`:${c}`)}`; }).join('+","+'); list.push({ start: n.start, end: n.end, text: () => `(${t})` }); return; }
          if (dict.has(n.value)) list.push({ start: n.start, end: n.end, text: () => `__t(${JSON.stringify(n.value)})` }); else miss(n.value);
          return;
        }
        if (n.type === 'TemplateLiteral' && parent?.type !== 'TaggedTemplateExpression' && n.quasis.some((q) => RU.test(q.value.cooked))) {
          const k = n.quasis.map((q, i) => q.value.cooked + (i < n.expressions.length ? `{${i}}` : '')).join('');
          const inner = []; walk(n.expressions, n, 'expressions', inner);
          if (dict.has(k)) { list.push({ start: n.start, end: n.end, text: () => `__t(${[JSON.stringify(k), ...n.expressions.map((e) => `(${src(e.start, e.end, inner)})`)].join(', ')})` }); return; }
          miss(k); list.push(...inner); return;
        }
        for (const k in n) if (k !== 'type') walk(n[k], n, k, list);
      };
      walk(parseAst(code), null, null, edits);
      if (!edits.length) return null;
      return { code: `import { __t } from ${JSON.stringify(new URL('./web/src/i18n.js', import.meta.url).pathname)};\n${src(0, code.length, edits)}`, map: null };
    },
    buildEnd() {
      if (process.env.I18N_DRAFT) writeFileSync(process.env.I18N_DRAFT, JSON.stringify([...missing]));
      if (!missing.size) return;
      const text = `${missing.size} strings have no translation:\n${[...missing].map(([s, f]) => `  ${f}: ${s}`).join('\n')}`;
      if (strict) this.error(text); else this.warn(text);
    },
  };
}
