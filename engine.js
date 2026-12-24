/* DraftLatex engine — turns "draft math" (sqrt(x), a/b, x^(n+1)...) into LaTeX
 * using user-editable rules.
 *
 * Rule pattern syntax:
 *   literal text + holes #1..#9
 *   - a hole followed by a literal grabs everything (bracket-balanced) up to that literal
 *   - a hole at the END grabs one "operand": (group) / {group} / a rule match / \cmd / a word or number
 *   - a pattern that STARTS with a hole is an infix rule:  #1/#2  ->  \frac{#1}{#2}
 * Hole contents are translated recursively, so sqrt(floor(x/2)) works.
 */
(function (root) {
  'use strict';
  const OPEN = { '(': ')', '[': ']', '{': '}' };
  const CLOSE = { ')': '(', ']': '[', '}': '{' };
  const isLetter = c => !!c && /[A-Za-z]/.test(c);
  const isDigit = c => !!c && /[0-9]/.test(c);
  // any letter, accents included: "mu" must not fire inside "muốn", nor "phi" inside "phiên"
  const isWordCh = c => !!c && /[\p{L}\p{M}]/u.test(c);

  // Default rules: only what students use most and what is hard to trigger by accident.
  const DEFAULT_RULES = [
    // roots, fractions
    ['sqrt(#1)', '\\sqrt{#1}'],
    ['sqrt[#1](#2)', '\\sqrt[#1]{#2}'],
    ['frac(#1,#2)', '\\frac{#1}{#2}'],
    ['#1/#2', '\\frac{#1}{#2}'],
    // powers, indices
    ['^#1', '^{#1}'],
    ['_#1', '_{#1}'],
    ['**#1', '^{#1}'],
    // rounding, absolute value, binomials
    ['abs(#1)', '\\left| #1 \\right|'],
    ['floor(#1)', '\\left\\lfloor #1 \\right\\rfloor'],
    ['ceil(#1)', '\\left\\lceil #1 \\right\\rceil'],
    ['binom(#1,#2)', '\\binom{#1}{#2}'],
    // integrals, sums, limits
    ['int[#1,#2]', '\\int_{#1}^{#2}'],
    ['int', '\\int'],
    ['iint', '\\iint'],
    ['sum[#1,#2]', '\\sum_{#1}^{#2}'],
    ['sum', '\\sum'],
    ['prod[#1,#2]', '\\prod_{#1}^{#2}'],
    ['prod', '\\prod'],
    ['lim[#1]', '\\lim_{#1}'],
    ['lim', '\\lim'],
    ['partial', '\\partial'],
    ['inf', '\\infty'],
    // systems (matrices are built in, see BUILTIN)
    ['cases(#1)', '\\begin{cases} #R1 \\end{cases}'],
    // functions
    ['sin', '\\sin'], ['cos', '\\cos'], ['tan', '\\tan'], ['log', '\\log'], ['ln', '\\ln'], ['exp', '\\exp'],
    // relations, arrows
    ['<=>', '\\iff'], ['=>', '\\Rightarrow'], ['->', '\\to'],
    ['<=', '\\le'], ['>=', '\\ge'], ['!=', '\\ne'], ['~=', '\\approx'], ['+-', '\\pm'],
    ['*', '\\cdot'], ['...', '\\dots'],
    // number sets, quantifiers
    ['RR', '\\mathbb{R}'], ['NN', '\\mathbb{N}'], ['ZZ', '\\mathbb{Z}'], ['QQ', '\\mathbb{Q}'], ['CC', '\\mathbb{C}'],
    ['forall', '\\forall'], ['exists', '\\exists'],
    // common Greek letters
    ['alpha', '\\alpha'], ['beta', '\\beta'], ['gamma', '\\gamma'], ['delta', '\\delta'], ['eps', '\\varepsilon'],
    ['theta', '\\theta'], ['lambda', '\\lambda'], ['mu', '\\mu'], ['pi', '\\pi'], ['sigma', '\\sigma'],
    ['phi', '\\varphi'], ['omega', '\\omega'], ['Delta', '\\Delta'], ['Sigma', '\\Sigma'], ['Omega', '\\Omega'],
  ].map(([pat, tex]) => ({ pat, tex, on: true }));

  // Symbol library: NOT active by default. Searchable suggestions the user can add as rules.
  // [group, name, extra search keywords (English and Vietnamese), suggested pattern, LaTeX]
  const LIBRARY = [
    ['Greek', 'zeta', 'zeta', 'zeta', '\\zeta'], ['Greek', 'eta', 'eta', 'eta', '\\eta'],
    ['Greek', 'kappa', 'kappa', 'kappa', '\\kappa'], ['Greek', 'nu', 'nu', 'nu', '\\nu'],
    ['Greek', 'xi', 'xi', 'xi', '\\xi'], ['Greek', 'rho', 'rho', 'rho', '\\rho'],
    ['Greek', 'tau', 'tau', 'tau', '\\tau'], ['Greek', 'chi', 'chi', 'chi', '\\chi'],
    ['Greek', 'psi', 'psi', 'psi', '\\psi'], ['Greek', 'capital Gamma', 'gamma hoa', 'Gamma', '\\Gamma'],
    ['Greek', 'capital Theta', 'theta hoa', 'Theta', '\\Theta'], ['Greek', 'capital Lambda', 'lambda hoa', 'Lambda', '\\Lambda'],
    ['Greek', 'capital Pi', 'pi tich hoa', 'Pi', '\\Pi'], ['Greek', 'capital Phi', 'phi hoa', 'Phi', '\\Phi'],
    ['Greek', 'capital Psi', 'psi hoa', 'Psi', '\\Psi'], ['Greek', 'plain epsilon', 'epsilon thang', 'epsilon', '\\epsilon'],
    ['Greek', 'plain phi', 'phi thang', 'phii', '\\phi'], ['Greek', 'script l (ell)', 'l script length ell chu viet', 'ell', '\\ell'],

    ['Relations', 'element of', 'in element belongs thuoc', 'in', '\\in'],
    ['Relations', 'not an element of', 'not in khong thuoc', 'notin', '\\notin'],
    ['Relations', 'subset', 'subset con tap', 'subset', '\\subseteq'],
    ['Relations', 'proper subset', 'proper subset tap con thuc su', 'psubset', '\\subsetneq'],
    ['Relations', 'superset', 'superset chua', 'supset', '\\supseteq'],
    ['Relations', 'congruent / identical', 'equiv congruent dong du nhat', '==', '\\equiv'],
    ['Relations', 'modulo, in brackets', 'mod modulo dong du', 'pmod(#1)', '\\pmod{#1}'],
    ['Relations', 'modulo', 'mod chia lay du', 'mod', '\\bmod'],
    ['Relations', 'divides', 'divides chia het', 'divs', '\\mid'],
    ['Relations', 'similar ~', 'sim similar tuong duong', '~~', '\\sim'],
    ['Relations', 'proportional to', 'propto proportional ti le thuan', 'propto', '\\propto'],
    ['Relations', 'much less than', 'much less rat nho hon', '<<', '\\ll'],
    ['Relations', 'much greater than', 'much greater rat lon hon', '>>', '\\gg'],
    ['Relations', 'perpendicular', 'perp perpendicular vuong goc', 'perp', '\\perp'],
    ['Relations', 'parallel', 'parallel song song', 'para', '\\parallel'],
    ['Relations', 'congruent (geometry)', 'cong congruent dong dang tuong ung', 'cong', '\\cong'],

    ['Arrows', 'left arrow', 'left arrow mui ten trai', '<-', '\\leftarrow'],
    ['Arrows', 'two-way arrow', 'left right mui ten hai chieu', '<->', '\\leftrightarrow'],
    ['Arrows', 'maps to x ↦ y', 'maps to anh xa', '|->', '\\mapsto'],
    ['Arrows', 'implied by', 'implied by suy ra nguoc', '<==', '\\Leftarrow'],
    ['Arrows', 'up arrow', 'up mui ten len', 'uarr', '\\uparrow'],
    ['Arrows', 'down arrow', 'down mui ten xuong', 'darr', '\\downarrow'],
    ['Arrows', 'chemical equilibrium', 'equilibrium chemistry can bang hoa hoc', '<=>>', '\\rightleftharpoons'],

    ['Sets & logic', 'union', 'union cup hop', 'cup', '\\cup'],
    ['Sets & logic', 'intersection', 'intersection cap giao', 'cap', '\\cap'],
    ['Sets & logic', 'empty set', 'empty set rong tap', 'empty', '\\varnothing'],
    ['Sets & logic', 'set difference', 'set minus hieu tap hop', 'setminus', '\\setminus'],
    ['Sets & logic', 'set {…}', 'set braces tap hop', 'set(#1)', '\\left\\{ #1 \\right\\}'],
    ['Sets & logic', 'big union', 'big union hop lon', 'Union', '\\bigcup'],
    ['Sets & logic', 'big intersection', 'big intersection giao lon', 'Inter', '\\bigcap'],
    ['Sets & logic', 'logical and', 'and wedge va logic', 'land', '\\land'],
    ['Sets & logic', 'logical or', 'or vee hoac logic', 'lor', '\\lor'],
    ['Sets & logic', 'logical not', 'not neg phu dinh', 'lnot', '\\neg'],
    ['Sets & logic', 'therefore ∴', 'therefore do', ':.', '\\therefore'],
    ['Sets & logic', 'because ∵', 'because vi', '.:', '\\because'],
    ['Sets & logic', 'there is exactly one', 'exists unique ton tai duy nhat', 'exists!', '\\exists!'],

    ['Operators', 'times ×', 'times cross nhan', 'xx', '\\times'],
    ['Operators', 'divided by ÷', 'divide chia', 'div', '\\div'],
    ['Operators', 'minus-plus ∓', 'minus plus tru cong', '-+', '\\mp'],
    ['Operators', 'composed with ∘', 'compose circ hop thanh', 'circ', '\\circ'],
    ['Operators', 'direct sum ⊕', 'oplus xor tong truc tiep', 'o+', '\\oplus'],
    ['Operators', 'tensor product ⊗', 'otimes tensor tich', 'ox', '\\otimes'],
    ['Operators', 'nabla / gradient', 'nabla gradient', 'nabla', '\\nabla'],
    ['Operators', 'contour integral', 'contour integral tich phan duong', 'oint', '\\oint'],
    ['Operators', 'triple integral', 'triple integral tich phan ba', 'iiint', '\\iiint'],
    ['Operators', 'derivative d/dx', 'derivative dao ham dx', 'der(#1,#2)', '\\dfrac{d #1}{d #2}'],
    ['Operators', 'partial derivative', 'partial derivative dao ham rieng', 'pd(#1,#2)', '\\dfrac{\\partial #1}{\\partial #2}'],
    ['Operators', 'large fraction', 'dfrac big fraction phan so lon co', 'dfrac(#1,#2)', '\\dfrac{#1}{#2}'],
    ['Operators', 'cube root', 'cube root can bac ba', 'cbrt(#1)', '\\sqrt[3]{#1}'],
    ['Operators', 'combinations C(n,k)', 'combination to hop', 'C(#1,#2)', '\\binom{#1}{#2}'],

    ['Functions', 'max', 'max lon nhat', 'max', '\\max'], ['Functions', 'min', 'min nho nhat', 'min', '\\min'],
    ['Functions', 'supremum', 'supremum sup can tren', 'sup', '\\sup'], ['Functions', 'infimum', 'infimum inf can duoi', 'infimum', '\\inf'],
    ['Functions', 'arg max', 'argmax', 'argmax', '\\operatorname*{arg\\,max}'],
    ['Functions', 'arg min', 'argmin', 'argmin', '\\operatorname*{arg\\,min}'],
    ['Functions', 'determinant', 'determinant dinh thuc det', 'det', '\\det'],
    ['Functions', 'greatest common divisor', 'gcd uoc chung ucln', 'gcd', '\\gcd'],
    ['Functions', 'least common multiple', 'lcm boi chung bcnn', 'lcm', '\\operatorname{lcm}'],
    ['Functions', 'cot', 'cotangent', 'cot', '\\cot'],
    ['Functions', 'arcsin', 'arcsin', 'arcsin', '\\arcsin'], ['Functions', 'arccos', 'arccos', 'arccos', '\\arccos'],
    ['Functions', 'arctan', 'arctan', 'arctan', '\\arctan'],
    ['Functions', 'sinh', 'hyperbolic', 'sinh', '\\sinh'], ['Functions', 'cosh', 'hyperbolic', 'cosh', '\\cosh'],
    ['Functions', 'rank', 'rank hang', 'rank', '\\operatorname{rank}'],
    ['Functions', 'trace', 'trace vet', 'tr', '\\operatorname{tr}'],
    ['Functions', 'expectation E', 'expectation expected ky vong', 'EE', '\\mathbb{E}'],
    ['Functions', 'probability P', 'probability xac suat', 'PP', '\\mathbb{P}'],

    ['Accents', 'hat', 'hat estimator mu', 'hat(#1)', '\\hat{#1}'],
    ['Accents', 'vector arrow', 'vector vecto mui ten', 'vec(#1)', '\\vec{#1}'],
    ['Accents', 'bar (mean, conjugate)', 'bar overline mean gach tren trung binh lien hop', 'bar(#1)', '\\overline{#1}'],
    ['Accents', 'dot (time derivative)', 'dot cham dao ham theo', 'dot(#1)', '\\dot{#1}'],
    ['Accents', 'double dot', 'ddot hai cham', 'ddot(#1)', '\\ddot{#1}'],
    ['Accents', 'tilde', 'tilde dau nga', 'tilde(#1)', '\\tilde{#1}'],
    ['Accents', 'underline', 'underline gach duoi', 'ul(#1)', '\\underline{#1}'],
    ['Accents', 'brace underneath', 'underbrace ngoac nhon duoi', 'ubrace(#1)', '\\underbrace{#1}'],

    ['Brackets', 'norm ‖x‖', 'norm chuan', 'norm(#1)', '\\left\\lVert #1 \\right\\rVert'],
    ['Brackets', 'inner product ⟨x,y⟩', 'inner product angle tich vo huong', 'ip(#1)', '\\left\\langle #1 \\right\\rangle'],
    ['Brackets', 'brackets that grow ( )', 'big parentheses left right ngoac tu gian', 'big(#1)', '\\left( #1 \\right)'],

    ['Letter styles', 'blackboard bold', 'mathbb double struck tap so blackboard', 'bb(#1)', '\\mathbb{#1}'],
    ['Letter styles', 'calligraphic', 'mathcal chu hoa uon calligraphic', 'cal(#1)', '\\mathcal{#1}'],
    ['Letter styles', 'bold (vectors, matrices)', 'bold mathbf chu dam vecto ma tran', 'bf(#1)', '\\mathbf{#1}'],
    ['Letter styles', 'upright', 'roman mathrm chu dung', 'rm(#1)', '\\mathrm{#1}'],
    ['Letter styles', 'plain text inside a formula', 'text chu thuong trong cong thuc', 'text(#1)', '\\text{#1}'],

    ['Other', 'degrees °', 'degree do', 'deg', '^\\circ'],
    ['Other', 'centred dots ⋯', 'cdots ba cham giua', 'cdots', '\\cdots'],
    ['Other', 'vertical dots ⋮', 'vdots ba cham doc', 'vdots', '\\vdots'],
    ['Other', 'diagonal dots ⋱', 'ddots ba cham cheo', 'ddots', '\\ddots'],
    ['Other', 'angle ∠', 'angle goc', 'angle', '\\angle'],
    ['Other', 'triangle △', 'triangle tam giac', 'tri', '\\triangle'],
    ['Other', 'reduced Planck constant ħ', 'hbar planck gach', 'hbar', '\\hbar'],
    ['Other', 'real part', 'real imaginary phan thuc ao', 'Re', '\\operatorname{Re}'],
    ['Other', 'transpose ᵀ', 'transpose chuyen vi', "'T", '^{\\mathsf{T}}'],
  ].map(([g, n, k, pat, tex]) => ({ g, n, k, pat, tex }));
  function parsePattern(p) {
    p = (p || '').replace(/\s+/g, '');
    const parts = [];
    let lit = '';
    for (let i = 0; i < p.length; i++) {
      if (p[i] === '#' && /[1-9]/.test(p[i + 1] || '')) {
        if (lit) { parts.push({ lit }); lit = ''; }
        if (parts.length && parts[parts.length - 1].hole != null) return null; // #1#2 is ambiguous
        parts.push({ hole: +p[i + 1] });
        i++;
      } else lit += p[i];
    }
    if (lit) parts.push({ lit });
    if (!parts.length) return null;
    if (parts.length === 1 && parts[0].hole != null) return null;
    return parts;
  }

  // Built-in, locked: matrices.  mat[4,5] -> empty 4x5 matrix with boxes to fill in.
  const PH = '{\\color{#b4b4b4}\\square}';
  const MATS = { mat: ['pmatrix', 'round brackets'], bmat: ['bmatrix', 'square brackets'], dmat: ['vmatrix', 'determinant |…|'], Bmat: ['Bmatrix', 'curly brackets'] };
  const BUILTIN = Object.entries(MATS).map(([name, [env, label]]) => ({
    pat: name + '[#1,#2]', label: 'matrix, ' + label + ', #1 rows × #2 columns to fill in', locked: true,
    fn: raws => {
      const r = +raws[1], c = +raws[2];
      if (!(Number.isInteger(r) && Number.isInteger(c) && r >= 1 && c >= 1 && r <= 12 && c <= 12)) return null;
      return '\\begin{' + env + '}' + Array.from({ length: r }, () => Array(c).fill('\\placeholder{}').join(' & ')).join(' \\\\ ') + '\\end{' + env + '}';
    },
  }));
  /** For static rendering (KaTeX has no \placeholder): show an empty grey box. */
  const staticTex = t => (t || '').replace(/\\placeholder\{[^{}]*\}/g, PH);

  // Relations and operators end a fraction's operand:  x<=n/2  is  x <= (n/2).
  const OP_CMD = new Set(('le leq ge geq ne neq lt gt ll gg approx equiv sim simeq cong propto in notin ni subset subseteq subsetneq supset supseteq ' +
    'to gets rightarrow leftarrow Rightarrow Leftarrow leftrightarrow Leftrightarrow longrightarrow mapsto implies iff uparrow downarrow rightleftharpoons ' +
    'cdot times div pm mp ast star circ oplus otimes cup cap setminus land lor wedge vee neg lnot mid parallel perp bmod ' +
    'forall exists therefore because quad qquad colon right middle').split(' '));
  const BIG_CMD = new Set('sum prod coprod int iint iiint oint lim limsup liminf bigcup bigcap bigoplus bigotimes'.split(' '));
  const headCmd = tex => { const m = /^\s*\\([A-Za-z]+)/.exec(tex); return m ? m[1] : ''; };
  // commands whose argument is not maths: copied exactly as written
  const VERBATIM = new Set(('text textbf textit textrm textsf texttt mathrm mathbb mathcal mathbf mathsf mathtt mathfrak mathscr operatorname ' +
    'begin end color textcolor label tag ref').split(' '));
  const ARGS = { frac: 2, dfrac: 2, tfrac: 2, cfrac: 2, binom: 2, dbinom: 2, tbinom: 2, sqrt: 1, hat: 1, bar: 1, vec: 1, dot: 1, ddot: 1, tilde: 1,
    overline: 1, underline: 1, widehat: 1, widetilde: 1, boldsymbol: 1, overrightarrow: 1 };

  /** Why a pattern cannot be used, or '' when it is fine. */
  function patternError(pat) {
    const parts = parsePattern(pat);
    if (!parts) return 'not a valid pattern';
    if (parts[0].hole != null && !(parts.length === 3 && parts[2].hole != null)) return 'a pattern starting with #1 must look like #1…#2';
    return '';
  }

  function compile(rules) {
    const prefix = [], infix = [], words = new Set();
    for (const r of [...BUILTIN, ...(rules || [])]) {
      if (!r || r.on === false || !r.pat) continue;
      if (!r.fn && !(r.tex || '').trim()) continue; // half-written rule: would erase what was typed
      if (patternError(r.pat)) continue;
      const parts = parsePattern(r.pat);
      const item = { parts, tex: r.tex || '', pat: r.pat, fn: r.fn };
      if (parts[0].hole != null) { infix.push(item); continue; }
      const head = headCmd(item.tex), lit = parts[0].lit;
      item.big = BIG_CMD.has(head);
      item.op = item.big || (parts.length === 1 && (OP_CMD.has(head) || (!/[\p{L}\p{N}.]/u.test(lit))));
      item.pow = !r.fn && parts.length === 2 && parts[1].hole != null && /^\s*\^/.test(item.tex);
      item.sub = !r.fn && parts.length === 2 && parts[1].hole != null && /^\s*_/.test(item.tex);
      const w = /^[A-Za-z]+/.exec(lit);
      if (w) words.add(w[0]);
      prefix.push(item);
    }
    // longest leading literal first, then more specific (more parts) first
    prefix.sort((a, b) => (b.parts[0].lit.length - a.parts[0].lit.length) || (b.parts.length - a.parts.length));
    // look rules up by first character instead of trying all of them at every position
    const at = new Map();
    for (const r of prefix) { const c = r.parts[0].lit[0]; if (!at.has(c)) at.set(c, []); at.get(c).push(r); }
    return { prefix, infix, words, at, pows: prefix.filter(r => r.pow) };
  }
  const NONE = [];

  function findClose(s, i) {
    let d = 0;
    for (let j = i; j < s.length; j++) {
      if (OPEN[s[j]]) d++;
      else if (CLOSE[s[j]]) { d--; if (d === 0) return j; }
    }
    return -1;
  }

  function findLit(s, pos, lit) {
    let d = 0;
    for (let j = pos; j <= s.length - lit.length; j++) {
      if (d === 0 && s.startsWith(lit, j)) return j;
      const c = s[j];
      if (OPEN[c]) d++;
      else if (CLOSE[c]) { d--; if (d < 0) return -1; }
    }
    return -1;
  }

  function splitTop(s, ch) {
    const out = []; let d = 0, last = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (OPEN[c]) d++; else if (CLOSE[c]) d--;
      else if (c === ch && d === 0) { out.push(s.slice(last, i)); last = i + 1; }
    }
    out.push(s.slice(last));
    return out;
  }
  // #R1 = hole 1 as matrix rows:  1,2;3,4  ->  1 & 2 \\ 3 & 4
  function rows(raw, C, st, empty) {
    return splitTop(raw || '', ';').map(r => splitTop(r, ',').map(c => {
      const t = translate(c.trim(), C, st);
      return t || empty || '';
    }).join(' & ')).join(' \\\\ ');
  }
  function fill(tex, holes, raws, C, st) { // one pass, so typed text that looks like "#1" is never filled again
    return tex.replace(/#(R?)([1-9])/g, (_, r, n) => (r ? rows(raws && raws[n], C, st) : holes[n] != null ? holes[n] : ''));
  }

  const TALL = /\\(?:[dt]?frac|binom|sum|prod|int|begin)/;
  /** Brackets grow with what is inside, unless the writer is already using LaTeX of their own. */
  const wrap = (open, inner, close, raw) => (TALL.test(inner) && !raw.includes('\\') && !/[&;]/.test(inner)
    ? '\\left' + open + ' ' + inner + ' \\right' + close : open + inner + close);

  // words that read as words inside a formula:  $x in RR and x > 0$
  const TEXT_WORDS = new Set('if and or for all any every some where when with then such that is otherwise else iff on mod khi thì và hoặc với mọi'.split(' '));

  /** Read a \command at `pos`, with its arguments when `args` is set or they must stay untouched. */
  function readCmd(s, pos, C, st, args) {
    let j = pos + 1;
    if (isLetter(s[j])) while (isLetter(s[j])) j++; else j = Math.min(s.length, j + 1);
    const name = s.slice(pos + 1, j);
    let tex = s.slice(pos, j);
    if (VERBATIM.has(name)) {
      if (s[j] === '*') { tex += '*'; j++; }
      if (s[j] === '{') {
        const e = findClose(s, j);
        if (e > 0) {
          const arg = s.slice(j, e + 1);
          tex += arg; j = e + 1;
          if (name === 'begin') st.env = (st.env || 0) + 1;
          if (name === 'end') st.env = Math.max(0, (st.env || 0) - 1);
          if (name === 'begin' && /array/.test(arg) && s[j] === '{') { const f = findClose(s, j); if (f > 0) { tex += s.slice(j, f + 1); j = f + 1; } }
        }
      }
    } else if (args && ARGS[name]) {
      if (name === 'sqrt' && s[j] === '[') { const e = findClose(s, j); if (e > 0) { tex += '[' + translate(s.slice(j + 1, e), C, st) + ']'; j = e + 1; } }
      for (let k = 0; k < ARGS[name] && s[j] === '{'; k++) {
        const e = findClose(s, j);
        if (e < 0) break;
        tex += '{' + translate(s.slice(j + 1, e), C, st) + '}'; j = e + 1;
      }
    }
    return { name, tex, end: j };
  }

  function readOperand(s, pos, C, st) {
    let sign = '';
    // x^*, A^+, x^-  (a lone mark, not the start of something longer)
    if (/[*+-]/.test(s[pos] || '') && (pos + 1 >= s.length || /[\s)\]},;=^_/]/.test(s[pos + 1]))) return { tex: s[pos], end: pos + 1 };
    if ((s[pos] === '-' || s[pos] === '+') && pos + 1 < s.length) { sign = s[pos]; pos++; }
    const c = s[pos];
    if (c == null) return null;
    if (c === '(' || c === '{' || c === '[') {
      const j = findClose(s, pos);
      const end = j < 0 ? s.length : j;            // forgiving: unclosed group eats the rest
      const rawIn = s.slice(pos + 1, end).trim();
      const inner = /^[*+-]$/.test(rawIn) ? rawIn : translate(s.slice(pos + 1, end), C, st);
      return { tex: sign + inner, end: j < 0 ? s.length : j + 1 };
    }
    for (const r of C.at.get(c) || NONE) {
      const m = matchPrefix(r, s, pos, C, st);
      if (m) return { tex: sign + m.unit.tex, end: m.end };
    }
    if (c === '\\') {
      const m = readCmd(s, pos, C, st, true);
      return { tex: sign + m.tex, end: m.end };
    }
    if (isDigit(c)) { // a number stops where the letters start:  x^2y^2  is  x² y²
      let j = pos;
      while (isDigit(s[j]) || (s[j] === '.' && isDigit(s[j + 1]))) j++;
      return { tex: sign + s.slice(pos, j), end: j };
    }
    if (isLetter(c)) {
      let j = pos;
      while (j < s.length && (isLetter(s[j]) || isDigit(s[j]) || (s[j] === '.' && isDigit(s[j + 1])))) j++;
      return { tex: sign + translate(s.slice(pos, j), C, st), end: j };
    }
    return null;
  }

  function matchPrefix(r, s, i, C, st) {
    const P = r.parts;
    if (isLetter(P[0].lit[0]) && i > 0 && isWordCh(s[i - 1])) return null;
    let pos = i;
    const holes = {}, raws = {};
    for (let k = 0; k < P.length; k++) {
      const p = P[k];
      if (p.lit != null) {
        if (!s.startsWith(p.lit, pos)) return null;
        pos += p.lit.length;
        const last = p.lit[p.lit.length - 1];
        if (isLetter(last) && (k === P.length - 1 || P[k + 1].hole != null) && isWordCh(s[pos])) return null;
      } else {
        const next = P[k + 1];
        if (next) {
          const j = findLit(s, pos, next.lit);
          if (j < 0) return null;
          raws[p.hole] = s.slice(pos, j).trim();
          holes[p.hole] = translate(raws[p.hole], C, st);
          pos = j;
        } else {
          const op = readOperand(s, pos, C, st);
          if (!op) return null;
          let tex = op.tex, end = op.end;
          // a_nb_n is two terms, not a double index
          if (r.sub && s[end] === '_' && /^[a-z]{2}$/.test(s.slice(pos, end)) && tex === s.slice(pos, end)) { tex = tex[0]; end = pos + 1; }
          // exponents are right-associative: e^-x^2 -> e^{-x^{2}},  2^2^n -> 2^{2^{n}}
          if (r.pow) {
            for (const q of C.pows) {
              const m = matchPrefix(q, s, end, C, st);
              if (m) { tex += m.unit.tex; end = m.end; break; }
            }
          }
          holes[p.hole] = tex;
          raws[p.hole] = s.slice(pos, end);
          pos = end;
        }
      }
    }
    let tex;
    if (r.fn) { tex = r.fn(raws, C, st); if (tex == null) return null; }
    else tex = fill(r.tex, holes, raws, C, st);
    st.fired = true;
    st.rules.add(r.pat);
    return { unit: { k: r.op ? 'op' : 'atom', big: r.big, raw: s.slice(i, pos), tex }, end: pos };
  }

  function scan(s, C, st) {
    const units = [];
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      if (c === '\\') {
        const m = readCmd(s, i, C, st, false);
        const big = BIG_CMD.has(m.name);
        const op = big || OP_CMD.has(m.name) || /^[\\,;:! ]$/.test(m.name) || m.name === 'begin' || m.name === 'end';
        units.push({ k: op ? 'op' : 'cmd', big, name: m.name, raw: s.slice(i, m.end), tex: m.tex });
        i = m.end; continue;
      }
      let m = null;
      for (const r of C.at.get(c) || NONE) { m = matchPrefix(r, s, i, C, st); if (m) break; }
      if (m) { units.push(m.unit); i = m.end; continue; }
      if (OPEN[c]) {
        const j = findClose(s, i);
        if (j >= 0) {
          const inner = translate(s.slice(i + 1, j), C, st);
          // keep the bracket that was typed: [0,1) is not [0,1]
          const own = c === '{' || /^(left|right|middle)$/.test((units[units.length - 1] || {}).name || '');
          const tex = own ? c + inner + s[j] : wrap(c, inner, s[j], s.slice(i, j));
          units.push({ k: 'group', open: c, bare: s[j] === OPEN[c] && c !== '[', inner, raw: s.slice(i, j + 1), tex });
          i = j + 1; continue;
        }
      }
      const prev = units[units.length - 1];
      if (c === '|' && !isOperandUnit(prev) && !(prev && /^(left|right|middle)$/.test(prev.name || ''))) { // |x|
        const j = findLit(s, i + 1, '|');
        if (j > i + 1) {
          const inner = translate(s.slice(i + 1, j), C, st);
          units.push({ k: 'group', open: '|', inner, raw: s.slice(i, j + 1), tex: wrap('|', inner, '|', s.slice(i, j)) });
          i = j + 1; continue;
        }
      }
      if ((c === '!' || c === "'") && isOperandUnit(prev)) { units.push({ k: 'post', raw: c, tex: c }); i++; continue; } // n!, f'
      if (isWordCh(c)) {
        let j = i; while (isWordCh(s[j])) j++;
        const w = s.slice(i, j), before = !prev || prev.k === 'sp', after = j >= s.length || /\s/.test(s[j]);
        const alone = before && after && (prev || j < s.length); // a separate word, with a space next to it
        let tex = w;
        if (alone && w === 'in') { units.push({ k: 'op', raw: w, tex: '\\in' }); i = j; continue; }
        if (FOREIGN.test(w) || (alone && TEXT_WORDS.has(w)) || w === 'otherwise') { // maths fonts would set these as a string of variables
          const last = units[units.length - 2];
          tex = '\\text{' + (prev && before && !(last && last.text) ? ' ' : '') + w + (j < s.length && after ? ' ' : '') + '}';
          units.push({ k: 'op', text: true, raw: w, tex });
        } else if (/^d[a-zA-Z]$/.test(w) && prev && prev.raw !== '\\,' && units.some(u => /^\s*\\i{0,2}(?:nt|int|oint)/.test(u.tex)) && !/[/]/.test(s[j] || '') && prev.raw !== '/') {
          units.push({ k: 'word', raw: w, tex: '\\,' + w }); // the usual thin space before dx
        } else units.push({ k: 'word', raw: w, tex: w });
        i = j; continue;
      }
      if (isDigit(c)) {
        let j = i; while (isDigit(s[j]) || (s[j] === '.' && isDigit(s[j + 1]))) j++;
        units.push({ k: 'num', raw: s.slice(i, j), tex: s.slice(i, j) });
        i = j; continue;
      }
      if (/\s/.test(c)) {
        let j = i; while (j < s.length && /\s/.test(s[j])) j++;
        units.push({ k: 'sp', raw: s.slice(i, j), tex: ' ' });
        i = j; continue;
      }
      if (c === '&' && st.env) { units.push({ k: 'op', raw: c, tex: c }); i++; continue; } // column break in a real matrix
      const esc = { '%': '\\%', '#': '\\#', '&': '\\&', '$': '\\$', '~': '\\sim ' };
      units.push({ k: 'op', raw: c, tex: esc[c] || c });
      i++;
    }
    return units;
  }

  const isOperandUnit = u => u && u.k !== 'op' && u.k !== 'sp';

  function operandTex(list) {
    if (list.length === 1 && list[0].k === 'group' && list[0].bare) return list[0].inner;
    return join(list);
  }

  function litAt(units, k, lit) {
    let acc = '', n = 0;
    while (k + n < units.length && acc.length < lit.length) { acc += units[k + n].raw; n++; }
    return acc === lit ? n : 0;
  }

  function applyInfix(units, C, st) {
    for (const r of C.infix) {
      const lit = r.parts[1].lit;
      for (let k = 0; k < units.length; k++) {
        const n = litAt(units, k, lit);
        if (!n) continue;
        // one space on either side is fine:  a / b
        const L = units[k - 1] && units[k - 1].k === 'sp' ? k - 1 : k;
        const Rt = units[k + n] && units[k + n].k === 'sp' ? k + n + 1 : k + n;
        let a = L; while (a > 0 && isOperandUnit(units[a - 1])) a--;
        if (a > 0 && units[a - 1].big) while (a < L && /^\s*[_^]/.test(units[a].tex)) a++; // limits belong to the ∑
        let b = Rt; while (b < units.length && isOperandUnit(units[b])) b++;
        if (a === L || b === Rt) continue;
        const holes = {};
        holes[r.parts[0].hole] = operandTex(units.slice(a, L));
        holes[r.parts[2].hole] = operandTex(units.slice(Rt, b));
        const atom = { k: 'atom', raw: units.slice(a, b).map(u => u.raw).join(''), tex: fill(r.tex, holes, null, C, st) };
        units.splice(a, b - a, atom);
        st.fired = true; st.rules.add(r.pat);
        k = a;
      }
    }
    return units;
  }

  function join(units) {
    let out = '', prev = '';
    for (const u of units) {
      const t = u.tex;
      if (!t) continue;
      if (/^[A-Za-z0-9]/.test(t) && /\\[A-Za-z]+$/.test(prev)) out += ' ';
      out += t; prev = t;
    }
    return out;
  }

  function translate(s, C, st) {
    return join(applyInfix(scan(s, C, st), C, st));
  }

  function newState() { return { fired: false, env: 0, rules: new Set() }; }

  /** Close any brackets left open (used for live preview while typing). */
  function autoClose(s) {
    const stack = [];
    for (const c of s) {
      if (OPEN[c]) stack.push(OPEN[c]);
      else if (CLOSE[c] && stack.length && stack[stack.length - 1] === c) stack.pop();
    }
    return s + stack.reverse().join('');
  }

  function balance(s) {
    let d = 0;
    for (const c of s) { if (OPEN[c]) d++; else if (CLOSE[c]) d--; }
    return d;
  }

  const SHORT_WORDS = new Set('is if in on of or to so at by we it be as no do an he us vs km kg cm mm ms gb mb kb hz'.split(' '));
  const NOT_MATH = new Set(['I/O', 'n/a', 'N/A', 'w/o', 'c/o', 'A/C', '24/7', '50/50', 'a-z', 'A-Z', '^_^', 'T_T', '-_-', '>_<', 'o_o', 'O_O']);
  const URLISH = /^(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:|[A-Za-z]:[\\/]|~\/|\.{0,2}\/)|@|::|^#[\p{L}]|[\w-]\.(?:com|org|net|edu|gov|io|vn|sg|dev|app|ai|cn|uk|me)(?:[/:]|$)/iu;
  const FOREIGN = /(?![\p{Script=Greek}\u2100-\u214F])[^\x00-\x7F]/u; // é, ố, 数 … but not π or ℝ

  /** Ordinary writing that happens to contain a rule: and/or, 24/12/2026, my_file, log-in, wait... */
  function isProse(tok, C) {
    if (NOT_MATH.has(tok) || URLISH.test(tok)) return true;
    const known = w => C.words.has(w);
    const call = /^([A-Za-z]+)[(\[]/.exec(tok);
    if (call && known(call[1])) return false;              // cases(x, if x>0; …): words are allowed inside
    if ([...tok].some(ch => /\p{L}/u.test(ch) && FOREIGN.test(ch))) return true;
    const plain = w => w.length >= 3 ? !known(w) : SHORT_WORDS.has(w.toLowerCase()) && !known(w);
    if (/\s/.test(tok)) {                                     // a bracket with spaces: (see the sum of a/b)
      if ((tok.match(/[A-Za-z]+/g) || []).some(plain)) return true;
      if (!/[=+*/^_<>0-9-]/.test(tok)) return true;
    }
    if (/^\d{1,4}([-/.])\d{1,2}\1\d{1,4}$/.test(tok)) return true;      // dates
    if (/^\+?\d+(-\d+)+$/.test(tok)) return true;                        // 10-15, phone numbers
    if (/^\d*(?:km|m|cm|mm|kg|g|mb|gb|kb)\/(?:h|s|ms|min|day)$/i.test(tok) && !/^[mg]\/s$/.test(tok)) return true;
    if (/^[A-Za-z]+(?:\/[A-Za-z]+)+$/.test(tok) && tok.split('/').some(w => plain(w) && !/^d/.test(w))) return true;
    if (/^[A-Za-z]+(?:-[A-Za-z]+)+$/.test(tok) && tok.split('-').some(w => w.length > 1 && !known(w))) return true;
    if (/^[A-Za-z][A-Za-z0-9]+(?:_[A-Za-z0-9]{3,})+$/.test(tok) && !known(tok.split('_')[0])) return true; // my_var
    if (/^[A-Za-z]{2,}'[a-z]{1,2}$/.test(tok)) return true;              // tan's
    if (/^[A-Za-z]{2,}(?:\.{3,}|\*+)$/.test(tok)) return true;           // wait...  note*
    if (/^u?int\d+(?:_t)?$/.test(tok)) return true;                       // C types
    if (/^\*+$/.test(tok) || /^(\*{1,2}|_{1,2})[^*_]+\1$/.test(tok)) return true;  // bullets, **bold**
    if (/^[\w-]+(?:\.[\w-]+)*\.[A-Za-z][A-Za-z0-9]{1,4}$/.test(tok)) return true;     // log.txt
    if (/^[A-Za-z]{3,}=[A-Za-z]{3,}$/.test(tok) && tok.split('=').some(w => !known(w))) return true;
    if (/^[A-Za-z]{3,}<.*>$/.test(tok) && !known(/^[A-Za-z]+/.exec(tok)[0])) return true; // vector<int>
    return false;
  }

  /**
   * Decide whether a typed token should become math.
   * opts.wordRules: also convert tokens made only of letters (alpha, pi...).
   */
  function analyze(token, C, opts) {
    opts = opts || {};
    const st = newState();
    const tex = translate(token, C, st);
    const pureWord = /^[("'\[“‘]*[A-Za-z]+[)"'\]”’]*$/.test(token);
    let convert = false;
    if (token.includes('\\')) convert = false; // real LaTeX (\frac…) only inside $…$
    else if (st.fired && (!pureWord || opts.wordRules)) convert = true;
    else if (/[A-Za-z0-9)\]][=<>+*][A-Za-z0-9(\\]/.test(token)) convert = true;
    else if (/(^|[^A-Za-z])([0-9]+|[A-Za-z])-([0-9]+|[A-Za-z])($|[^A-Za-z])/.test(token)) convert = true;
    if (/^[0-9.,]+$/.test(token) || (convert && isProse(token, C))) convert = false;
    return { tex, convert, rules: [...st.rules] };
  }

  /** Translate a whole formula (used for $...$ where spaces are allowed). */
  function translateAll(src, C) {
    const st = newState();
    return { tex: translate(src, C, st), rules: [...st.rules] };
  }

  function sampleFor(pat) {
    const names = ['x', 'y', 'n', 'k', 'a', 'b', 'c', 'd', 'e'];
    const s = (pat || '').replace(/\s+/g, '').replace(/#([1-9])/g, (_, n) => names[n - 1]);
    return /^[\^_*']/.test(s) ? 'a' + s : s; // exponent-like rules need a base to show
  }

  const api = { DEFAULT_RULES, LIBRARY, BUILTIN, staticTex, splitTop, compile, analyze, translateAll, autoClose, balance, parsePattern, patternError, sampleFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DLEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
