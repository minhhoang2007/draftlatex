// Run with: node --test
const test = require('node:test');
const assert = require('node:assert');
const E = require('../engine.js');
const C = E.compile(E.DEFAULT_RULES);
const tex = s => E.translateAll(s, C).tex;
const converts = s => E.analyze(s, C, {}).convert;

test('ordinary writing stays text', () => {
  const words = ['muốn', 'phiên', 'muộn', 'phiếu', 'và/hoặc', 'and/or', 'km/h', 'TCP/IP', '24/12/2026', '2026-12-24', '10-15', '090-123-4567',
    'https://a.com/b/c', 'me_x@site.com', 'my_var', 'file_name', 'log.txt', 'log-in', 'beta-test', 'wait...', '*', '**', 'note*', '**bold**',
    '(log)', '"sum"', "tan's", 'key=value', 'std::vector<int>', 'int32_t', 'I/O', '24/7', '~/CP/a', '/usr/bin', 'C++17', 'sin', '(a sum)',
    '(see the sum of a/b)', '(xem log và sin)'];
  for (const w of words) assert.equal(converts(w), false, w);
});

test('maths converts to the right LaTeX', () => {
  const cases = {
    'sqrt[3](floor(n/2))': '\\sqrt[3]{\\left\\lfloor \\frac{n}{2} \\right\\rfloor}',
    'x^2y^2': 'x^{2}y^{2}', 'x_1y_1': 'x_{1}y_{1}', 'a_nb_n': 'a_{n}b_{n}', 'e^-x^2': 'e^{-x^{2}}', '2^2^n': '2^{2^{n}}',
    'n!/(k!(n-k)!)': '\\frac{n!}{k!(n-k)!}', "f'(x)/2": "\\frac{f'(x)}{2}", '|x|/2': '\\frac{|x|}{2}',
    'x<=n/2': 'x\\le\\frac{n}{2}', '1/2*x': '\\frac{1}{2}\\cdot x', 'sum[i=1,n]1/i': '\\sum_{i=1}^{n}\\frac{1}{i}',
    'lim[x->0]sin(x)/x': '\\lim_{x\\to 0}\\frac{\\sin(x)}{x}', 'x+[0,1/2)': 'x+\\left[ 0,\\frac{1}{2} \\right)', '(1+1/n)^n': '\\left( 1+\\frac{1}{n} \\right)^{n}', 'sin(x/2)': '\\sin\\left( \\frac{x}{2} \\right)', 'A^*': null, 'A^+': 'A^{+}', 'x^*': 'x^{*}',
    'dy/dx': '\\frac{dy}{dx}', 'AB/CD': '\\frac{AB}{CD}', '2pi': '2\\pi', '1,2,...,n': '1,2,\\dots,n', '(x^2 + 1)': '(x^{2} + 1)', 'sqrt(a / b)': '\\sqrt{\\frac{a}{b}}',
  };
  for (const [src, want] of Object.entries(cases)) {
    assert.equal(converts(src), true, src);
    if (want) assert.equal(tex(src), want, src);
  }
});

test('words and spacing inside $...$', () => {
  assert.equal(tex('x in RR'), 'x \\in \\mathbb{R}');
  assert.equal(tex('x > 0 and y > 0'), 'x > 0 \\text{ and } y > 0');
  assert.equal(tex('f(x) = 0 for all x'), 'f(x) = 0 \\text{ for } \\text{all } x');
  assert.equal(tex('cases(x, if x>0; 0, otherwise)'), '\\begin{cases} x & \\text{if } x>0 \\\\ 0 & \\text{otherwise} \\end{cases}');
  assert.equal(tex('int_0^1 x^2 dx'), '\\int_{0}^{1} x^{2} \\,dx');
  assert.equal(tex('int f(x) dx/dt'), '\\int f(x) \\frac{dx}{dt}');
  assert.equal(tex('dy/dx + ab'), '\\frac{dy}{dx} + ab');
  assert.equal(tex('\\int f\\,dx'), '\\int f\\,dx');
});

test('real LaTeX is left alone', () => {
  for (const s of ['\\text{sum of a/b}', '\\operatorname{inf}', '\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}', '\\frac{1}{2}', 'x^{*}', '[0,1)', '\\begin{array}{c|c}1&2\\end{array}'])
    assert.equal(tex(s), s);
  assert.equal(tex('x^\\frac{1}{2}'), 'x^{\\frac{1}{2}}');
  assert.equal(tex('\\left(a/b\\right)'), '\\left(\\frac{a}{b}\\right)');
  assert.equal(converts('\\frac{1}{2}'), false);
});

test('converting twice changes nothing', () => {
  for (const s of ['sqrt(n)', 'x^(n+1)', 'floor(n/2)', 'sum[i=1,n]', 'cases(x,x>0;-x,x<0)', 'binom(n,k)', 'x->1/2', 'abs(x-1)', 'mat[2,2]']) {
    const once = tex(s).replace(/\\placeholder\{\}/g, '0');
    assert.equal(tex(once), once, s);
  }
});

test('custom rules', () => {
  const mine = E.compile([{ pat: 'pow(#1,#2)', tex: '{#1}^{#2}' }, { pat: '#1 choose #2', tex: '\\binom{#1}{#2}' }, { pat: 'half', tex: '' }]);
  assert.equal(E.translateAll('pow(a,b)', mine).tex, '{a}^{b}');
  assert.equal(E.translateAll('n choose k', mine).tex, '\\binom{n}{k}');
  assert.equal(E.translateAll('half', mine).tex, 'half');
  assert.notEqual(E.patternError('#1!'), '');
  assert.equal(E.patternError('#1/#2'), '');
});

test('every library symbol compiles', () => {
  const all = E.compile(E.LIBRARY.map(l => ({ pat: l.pat, tex: l.tex })));
  for (const l of E.LIBRARY) {
    assert.equal(E.patternError(l.pat), '', l.pat);
    assert.ok(E.translateAll(E.sampleFor(l.pat), all).rules.includes(l.pat), l.pat);
  }
});

test('long input stays fast', () => {
  let s = 'x';
  for (let i = 0; i < 9; i++) s = 'sqrt(' + s + '/2)^(' + s + ')';
  const t = Date.now(); tex(s);
  assert.ok(Date.now() - t < 1000);
});
