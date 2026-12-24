/* DraftLatex — editor, storage, UI */
(function () {
  'use strict';
  const E = window.DLEngine;
  const $ = id => document.getElementById(id);
  const ed = $('ed');
  const WS = /[\s\u00a0\u200b]/;
  const ZW = '\u200b';

  // ---------------------------------------------------------------- storage
  const store = {
    get(k, d) { try { const v = localStorage.getItem('dl.' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('dl.' + k, JSON.stringify(v)); } catch (e) { return false; } return true; },
  };
  let settings = Object.assign({ theme: 'light', wordRules: false, face: 'serif', size: 18, weight: 400 }, store.get('settings', {}));
  let rules = store.get('rules', null) || E.DEFAULT_RULES.map(r => ({ ...r }));
  // v2: compact defaults. Keep anything the user added themselves.
  if (store.get('rulesVer', 1) < 2) {
    const OLD = new Set(["sqrt[#1](#2)","sqrt(#1)","cbrt(#1)","frac(#1,#2)","#1/#2","floor(#1)","ceil(#1)","abs(#1)","norm(#1)","binom(#1,#2)","C(#1,#2)","**#1","^#1","_#1","vec(#1)","hat(#1)","bar(#1)","dot(#1)","bb(#1)","cal(#1)","text(#1)","sum","prod","int","oint","lim","max","min","sup","inf","sin","cos","tan","cot","log","ln","exp","gcd","det","mod","<=>","=>","->","<-","|->","<=",">=","!=","~=","==","+-","...","*","xx","forall","exists","in","notin","subset","cup","cap","empty","NN","ZZ","QQ","RR","CC","partial","nabla","deg","alpha","beta","gamma","delta","eps","epsilon","theta","lambda","mu","pi","rho","sigma","tau","phi","omega","Gamma","Delta","Sigma","Omega","Phi","Pi"]);
    const own = (store.get('rules', null) || []).filter(r => r.pat && !OLD.has(r.pat));
    rules = [...own, ...E.DEFAULT_RULES.map(r => ({ ...r }))];
    store.set('rules', rules); store.set('rulesVer', 2);
  }
  // v3: matrices are built in; fractions back to \frac; frac(…) and prod[…] by default
  if (store.get('rulesVer', 1) < 3) {
    rules = rules.filter(r => !['mat(#1)', 'bmat(#1)', 'dmat(#1)'].includes(r.pat));
    rules.forEach(r => { if (r.pat === '#1/#2' && r.tex === '\\dfrac{#1}{#2}') r.tex = '\\frac{#1}{#2}'; });
    const addAfter = (after, rule) => {
      if (rules.some(r => r.pat === rule.pat)) return;
      const i = rules.findIndex(r => r.pat === after);
      rules.splice(i < 0 ? 0 : i, 0, rule);
    };
    addAfter('#1/#2', { pat: 'frac(#1,#2)', tex: '\\frac{#1}{#2}', on: true });
    addAfter('prod', { pat: 'prod[#1,#2]', tex: '\\prod_{#1}^{#2}', on: true });
    store.set('rules', rules); store.set('rulesVer', 3);
  }
  let C = E.compile(rules);
  // storage: a small index + one key per document, so saving never rewrites every document
  const docKey = id => 'doc.' + id;
  let docs = store.get('index', null);
  if (!docs) {
    const old = store.get('docs', null); // migrate from the single-key format
    if (old && old.length) {
      const ok = old.every(d => store.set(docKey(d.id), d.lines || [[]]));
      docs = old;
      if (ok) try { localStorage.removeItem('dl.docs'); } catch (e) { /* ignore */ }
    }
  }
  // bring back any draft whose text is saved but which fell out of the index
  try {
    const seen = new Set((docs || []).map(d => d.id));
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k.startsWith('dl.doc.') || seen.has(k.slice(7))) continue;
      const lines = store.get(k.slice(3), null);
      if (Array.isArray(lines) && lines.some(l => l.length)) (docs = docs || []).push({ id: k.slice(7), title: 'Recovered draft', updated: Date.now(), lines });
    }
  } catch (e) { /* storage is blocked */ }
  let curId = store.get('cur', null);

  // shortcuts are written with ⌘; show Ctrl everywhere but on Apple devices
  const APPLE = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const keys = s => (APPLE ? s : s.replace(/⌘⇧/g, 'Ctrl+Shift+').replace(/⌘/g, 'Ctrl+'));

  const uid = () => Math.random().toString(36).slice(2, 10);

  // ---------------------------------------------------------------- rendering math
  // KaTeX output is cached: undo, switching drafts and the rules list draw the same formulas again and again
  const texCache = new Map();
  function texHtml(tex, display) {
    const key = (display ? 'D' : 'I') + tex;
    let html = texCache.get(key);
    if (html == null) {
      html = katex.renderToString(tex || '\\square', { throwOnError: false, displayMode: !!display, strict: 'ignore', output: 'html' });
      if (texCache.size > 3000) texCache.clear();
      texCache.set(key, html);
    }
    return html;
  }
  function renderTex(el, tex, display) {
    tex = E.staticTex(tex);
    try { el.innerHTML = texHtml(tex, display); }
    catch (e) { el.textContent = tex; }
  }
  /** Can this be drawn at all? Used so a bad guess stays text instead of turning into a red error. */
  const drawable = tex => !texHtml(E.staticTex(tex), false).includes('katex-error');
  // formulas with big operators (∫ ∑ ∏ lim …) start out large (\displaystyle): limits above/below
  const BIG_OPS = /\\(i{0,3}nt|oint|sum|prod|coprod|lim|limsup|liminf|bigcup|bigcap|bigoplus|bigotimes|max|min|sup|inf)(?![a-zA-Z])/;
  const wantsBig = tex => BIG_OPS.test(tex || '');
  const fullTex = (tex, ds) => (ds ? '\\displaystyle ' : '') + tex;
  function makeChip(raw, tex, display, ds) {
    const s = document.createElement('span');
    s.className = 'm' + (display ? ' disp' : '');
    s.contentEditable = 'false';
    s.dataset.raw = raw;
    s.dataset.tex = tex;
    if (display) s.dataset.d = '1';
    if (ds) s.dataset.ds = '1';
    renderTex(s, fullTex(tex, ds), display);
    return s;
  }
  function setChipDs(chip, ds) {
    if (ds) chip.dataset.ds = '1'; else delete chip.dataset.ds;
    renderTex(chip, fullTex(chip.dataset.tex, ds), !!chip.dataset.d);
  }

  // ---------------------------------------------------------------- doc model <-> DOM
  // inline formatting ("marks"): b i u s, c = text color, h = highlight
  const RESET_COLOR = 'rgb(1, 2, 3)';
  function marksOf(el, inh) {
    const m = Object.assign({}, inh);
    const tag = el.tagName;
    if (tag === 'B' || tag === 'STRONG') m.b = 1;
    if (tag === 'I' || tag === 'EM') m.i = 1;
    if (tag === 'U') m.u = 1;
    if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') m.s = 1;
    if (tag === 'FONT' && el.color) m.c = el.color;
    const st = el.style;
    if (st) {
      const w = st.fontWeight;
      if (w) { if (w === 'bold' || w === 'bolder' || +w >= 600) m.b = 1; else delete m.b; }
      if (st.fontStyle) { if (st.fontStyle === 'italic') m.i = 1; else delete m.i; }
      const td = st.textDecorationLine || st.textDecoration;
      if (td) {
        if (td.includes('underline')) m.u = 1;
        if (td.includes('line-through')) m.s = 1;
        if (td === 'none') { delete m.u; delete m.s; }
      }
      if (st.color) { if (st.color === RESET_COLOR) delete m.c; else m.c = st.color; }
      const bg = st.backgroundColor;
      if (bg) { if (/transparent|rgba\(0, 0, 0, 0\)|rgb\(1, 2, 3\)/.test(bg)) delete m.h; else m.h = bg; }
    }
    return m;
  }
  const mkey = m => (m ? JSON.stringify(m) : '{}');
  const clean = m => (m && Object.keys(m).length ? m : undefined);
  function serializeNodes(nodes) {
    const lines = [];
    let cur = [];
    const pushText = (t, m) => {
      if (!t) return;
      const last = cur[cur.length - 1];
      if (last && last.t != null && mkey(last.m) === mkey(clean(m))) last.t += t;
      else { const seg = { t }; if (clean(m)) seg.m = clean(m); cur.push(seg); }
    };
    const walk = (n, m) => {
      if (n.nodeType === 3) { pushText(n.data.replace(/\u00a0/g, ' ').replace(/\u200b/g, ''), m); return; }
      if (n.nodeType !== 1) return;
      if (n.classList && n.classList.contains('m')) {
        const seg = { r: n.dataset.raw, x: n.dataset.tex, d: n.dataset.d ? 1 : 0 };
        if (n.dataset.ds) seg.ds = 1;
        const cm = clean(marksOf(n, m)); // a formula can carry its own formatting too
        if (cm) seg.m = cm;
        cur.push(seg); return;
      }
      if (n.tagName === 'BR') return;
      const mm = marksOf(n, m);
      n.childNodes.forEach(c => walk(c, mm));
    };
    nodes.forEach(n => {
      if (n.nodeType === 1 && (n.tagName === 'DIV' || n.tagName === 'P') && !n.classList.contains('m')) {
        if (cur.length) { lines.push(cur); cur = []; }
        walk(n, {});
        const al = n.style && n.style.textAlign;
        if (al && !/^(left|start)$/.test(al)) cur.unshift({ al: al === 'justify' ? 'justify' : al === 'end' ? 'right' : al });
        lines.push(cur); cur = [];
      } else walk(n, {});
    });
    if (cur.length) lines.push(cur);
    return lines;
  }
  // Reading the whole draft on every pause would get slow in long ones, so remember each line until it changes.
  let lineCache = new WeakMap();
  const watch = new MutationObserver(forget);
  function forget(records) {
    for (const r of records) {
      let n = r.target;
      while (n && n.parentNode !== ed) n = n.parentNode;
      if (n) lineCache.delete(n);
    }
  }
  watch.observe(ed, { subtree: true, childList: true, characterData: true, attributes: true });
  const isLine = n => n.nodeType === 1 && (n.tagName === 'DIV' || n.tagName === 'P') && !n.classList.contains('m');
  function serialize() {
    forget(watch.takeRecords());
    const nodes = [...ed.childNodes];
    if (!nodes.every(isLine)) return serializeNodes(nodes);
    return nodes.map(n => {
      let segs = lineCache.get(n);
      if (!segs) {
        const got = serializeNodes([n]);
        if (got.length !== 1) return got[0] || [];
        segs = got[0]; lineCache.set(n, segs);
      }
      return segs;
    });
  }
  const sameLines = (a, b) => a.length === b.length && a.every((l, i) => l === b[i] || JSON.stringify(l) === JSON.stringify(b[i]));

  function styleOf(m) {
    const css = [];
    if (m.b) css.push('font-weight: bold');
    if (m.i) css.push('font-style: italic');
    if (m.u || m.s) css.push('text-decoration-line: ' + [m.u && 'underline', m.s && 'line-through'].filter(Boolean).join(' '));
    if (m.c) css.push('color: ' + m.c);
    if (m.h) css.push('background-color: ' + m.h);
    return css.join('; ');
  }
  function buildLine(segs) {
    const div = document.createElement('div');
    div.className = 'cv';
    div.append(...segNodes(segs, div));
    if (!div.childNodes.length) div.appendChild(document.createElement('br'));
    return div;
  }
  function segNodes(segs, div) {
    const out = [];
    for (const s of segs || []) {
      if (s.al) { if (div) div.style.textAlign = s.al; continue; }
      const node = s.t != null ? document.createTextNode(s.t) : makeChip(s.r, s.x, s.d, s.ds);
      if (s.m) { const w = document.createElement('span'); w.setAttribute('style', styleOf(s.m)); w.appendChild(node); out.push(w); }
      else out.push(node);
    }
    return out;
  }
  const LONG = 150; // from this many lines on, lines out of view are not drawn
  function loadLines(lines) {
    const frag = document.createDocumentFragment();
    (lines && lines.length ? lines : [[]]).forEach(l => frag.appendChild(buildLine(l)));
    ed.classList.toggle('long', frag.childElementCount > LONG);
    ed.replaceChildren(frag);
  }

  // ---------------------------------------------------------------- export
  const TEX_CHARS = {
    '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}',
    '→': '$\\to$', '←': '$\\leftarrow$', '⇒': '$\\Rightarrow$', '⇔': '$\\iff$', '≤': '$\\le$', '≥': '$\\ge$', '≠': '$\\ne$', '≈': '$\\approx$',
    '×': '$\\times$', '÷': '$\\div$', '±': '$\\pm$', '·': '$\\cdot$', '∞': '$\\infty$', '∑': '$\\sum$', '∫': '$\\int$', '√': '$\\surd$',
    '∈': '$\\in$', '∀': '$\\forall$', '∃': '$\\exists$', '°': '$^\\circ$', '…': '\\dots{}', '\u00a0': ' ',
    π: '$\\pi$', α: '$\\alpha$', β: '$\\beta$', θ: '$\\theta$', λ: '$\\lambda$', μ: '$\\mu$', σ: '$\\sigma$', ω: '$\\omega$', Δ: '$\\Delta$',
  };
  const TEX_RE = new RegExp('[&%$#_{}' + Object.keys(TEX_CHARS).map(c => (c === '\\' || c === '^' ? '\\' + c : c)).join('') + ']', 'g');
  const escText = s => s.replace(TEX_RE, c => TEX_CHARS[c] || '\\' + c); // one pass, so nothing is escaped twice
  /** `full` adds what needs extra packages (colour, strike-through): used for .tex files, not for Copy LaTeX. */
  function wrapTex(t, m, full) {
    if (!m) return t;
    if (m.b) t = '\\textbf{' + t + '}';
    if (m.i) t = '\\textit{' + t + '}';
    if (m.u) t = '\\underline{' + t + '}';
    if (m.s && full) t = '\\sout{' + t + '}';
    const rgb = full && m.c && /(\d+)\D+(\d+)\D+(\d+)/.exec(m.c);
    if (rgb) t = '\\textcolor[RGB]{' + rgb.slice(1, 4).join(',') + '}{' + t + '}';
    return t;
  }
  function wrapMd(t, m) {
    if (!m || !t.trim()) return t;
    if (m.b) t = '**' + t + '**';
    if (m.i) t = '*' + t + '*';
    if (m.s) t = '~~' + t + '~~';
    return t;
  }
  const segsOf = l => l.filter(s => !s.al);
  const cleanTex = t => (t || '').replace(/\\placeholder\{[^{}]*\}/g, '{}');
  const alignOf = l => (l.find(s => s.al) || {}).al;
  function toLatexBody(lines, full) {
    return lines.map(l => {
      const body = segsOf(l).map(s => s.t != null ? wrapTex(escText(s.t), s.m, full) : (s.d ? '\n\\[\n  ' + fullTex(cleanTex(s.x), s.ds) + '\n\\]\n' : '$' + fullTex(cleanTex(s.x), s.ds) + '$')).join('').trim();
      const al = alignOf(l);
      return al === 'center' ? '\\begin{center}\n' + body + '\n\\end{center}' : al === 'right' ? '\\begin{flushright}\n' + body + '\n\\end{flushright}' : body;
    })
      .join('\n\n').replace(/\n{3,}/g, '\n\n');
  }
  function toMarkdown(lines) {
    return lines.map(l => segsOf(l).map(s => s.t != null ? wrapMd(s.t, s.m) : (s.d ? '\n$$\n' + fullTex(cleanTex(s.x), s.ds) + '\n$$\n' : '$' + fullTex(cleanTex(s.x), s.ds) + '$')).join('')).join('\n');
  }
  function toTexFile(title, lines) {
    const body = toLatexBody(lines, true);
    const vi = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i.test((title || '') + body);
    // only ask for the packages this draft needs
    return '\\documentclass[12pt]{article}\n\\usepackage{iftex}\n\\ifPDFTeX\n  \\usepackage[utf8]{inputenc}\n  \\usepackage[' + (vi ? 'T5' : 'T1') + ']{fontenc}\n' +
      (vi ? '  \\usepackage[vietnamese]{babel}\n' : '') + '\\else\n  \\usepackage{fontspec}\n\\fi\n\\usepackage{amsmath,amssymb}\n' +
      (body.includes('\\textcolor[RGB]') ? '\\usepackage{xcolor}\n' : '') + (body.includes('\\sout{') ? '\\usepackage[normalem]{ulem}\n' : '') +
      '\\setlength{\\parindent}{0pt}\n\\setlength{\\parskip}{6pt}\n\n' +
      (title ? '\\title{' + escText(title) + '}\n\\author{}\n\\date{}\n\n' : '') + '\\begin{document}\n' + (title ? '\\maketitle\n' : '') + '\n' +
      body + '\n\n\\end{document}\n';
  }
  function download(name, text) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function fileName(ext) { return ((curDoc().title || '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '').replace(/^\.+|[. ]+$/g, '').trim().slice(0, 100) || 'draft') + '.' + ext; }
  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); }
    catch (e) { const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
  }
  let toastT;
  function toast(msg, ms) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms || 1800); }

  // ---------------------------------------------------------------- docs
  function welcomeDoc() {
    const M = (raw, d) => { const x = E.translateAll(raw, E.compile(E.DEFAULT_RULES)).tex; return { r: raw, x, d: d ? 1 : 0, ds: wantsBig(x) ? 1 : 0 }; };
    return {
      id: uid(), title: 'Start here', updated: Date.now(), lines: [
        [{ t: 'Write as you normally would. Type some maths, press space, and it becomes a formula.' }],
        [],
        [{ t: 'sqrt(x^2+1)  becomes  ' }, M('sqrt(x^2+1)')],
        [{ t: '(a+b)/(c+d)  becomes  ' }, M('(a+b)/(c+d)')],
        [{ t: 'int[0,1]  becomes  ' }, M('int[0,1]')],
        [{ t: 'mat[2,3]  becomes  ' }, M('mat[2,3]'), { t: '  with boxes to fill in' }],
        [],
        [{ t: 'Formulas with spaces go between dollar signs, like ' }, M('sum_(i=1)^n i = n(n+1)/2'), { t: '.' }],
        [{ t: 'Two dollar signs on each side put a formula on its own line:' }],
        [M('int_0^1 x^2 dx = 1/3', 1)],
        [{ t: 'To change a formula, click it or step into it with the arrow keys. Press Enter when you’re done.' }],
        [{ t: keys('If something changed that you wanted left alone, ⌘Z brings your text back.') }],
        [{ t: keys('For more symbols, or to add shortcuts of your own, open Typing rules (⌘/).') }],
        [],
        [{ t: 'Your turn:' }],
        [],
      ],
    };
  }
  if (!docs || !docs.length) { docs = [welcomeDoc()]; curId = docs[0].id; }
  if (!docs.find(d => d.id === curId)) curId = docs[0].id;
  const curDoc = () => docs.find(d => d.id === curId);

  function snippet(d) {
    if (d.snip != null && !d.lines) return d.snip;
    const s = (d.lines || []).map(l => l.filter(x => !x.al).map(x => x.t != null ? x.t : '∑').join('')).join(' ').trim();
    return s.slice(0, 60) || 'Empty';
  }
  function relTime(t) {
    const s = (Date.now() - t) / 1000;
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    if (s < 86400) return Math.floor(s / 3600) + ' h ago';
    return new Date(t).toLocaleDateString(undefined);
  }
  function renderDocList() {
    const box = $('docList');
    box.innerHTML = '';
    [...docs].sort((a, b) => b.updated - a.updated).forEach(d => {
      const el = document.createElement('div');
      el.className = 'doc' + (d.id === curId ? ' on' : '');
      el.innerHTML = '<div class="dt"></div><div class="dd"></div><button class="del" title="Delete">✕</button>';
      el.querySelector('.dt').textContent = d.title || 'Untitled';
      el.querySelector('.dd').textContent = relTime(d.updated) + ' · ' + snippet(d);
      el.onclick = e => {
        if (e.target.classList.contains('del')) {
          if (!confirm('Delete "' + (d.title || 'Untitled') + '"?')) return;
          docs = docs.filter(x => x.id !== d.id);
          try { localStorage.removeItem('dl.' + docKey(d.id)); } catch (err) { /* ignore */ }
          if (!docs.length) docs.push({ id: uid(), title: '', updated: Date.now(), lines: [[]] });
          if (curId === d.id) openDoc(docs[0].id); else { persist(); renderDocList(); }
          return;
        }
        openDoc(d.id);
      };
      box.appendChild(el);
    });
  }
  function openDoc(id) {
    if (editChip) exitEdit(null);
    saveNow();
    dirty = false; $('saved').textContent = 'Saved';
    curId = id;
    const d = curDoc();
    if (!d.lines) d.lines = store.get(docKey(d.id), [[]]);
    $('title').value = d.title || '';
    loadLines(d.lines);
    loadedId = curId;
    store.set('cur', curId);
    renderDocList();
    updateCount();
    lastConv = null;
    hist.undo = []; hist.redo = [];
  }
  /** Write the index (titles, dates, snippets) and, if given, one document's content. */
  function persist(d) {
    let ok = true;
    if (d && d.lines) { d.snip = snippet(Object.assign({}, d, { snip: null })); ok = store.set(docKey(d.id), d.lines); }
    return store.set('index', docs.map(x => ({ id: x.id, title: x.title, updated: x.updated, snip: x.snip != null ? x.snip : snippet(x) }))) && ok;
  }
  let saveT, loadedId = null;
  let dirty = false;
  function scheduleSave() {
    if (!dirty) { dirty = true; $('saved').textContent = 'Saving…'; }
    clearTimeout(saveT);
    // save once typing pauses, during idle time — never in the middle of a keystroke
    saveT = setTimeout(() => (window.requestIdleCallback || setTimeout)(saveNow), 900);
  }
  function saveNow() {
    clearTimeout(saveT);
    const d = curDoc();
    if (!dirty || !d || loadedId !== curId) return; // an untouched tab must never overwrite newer text
    d.lines = serialize();
    d.title = $('title').value;
    d.updated = Date.now();
    if (!persist(d)) { // storage full or blocked: say so instead of pretending
      $('saved').textContent = 'Not saved';
      toast('This draft couldn’t be saved because the browser’s storage is full or blocked. Export it now to keep a copy.', 6000);
      return;
    }
    dirty = false;
    $('saved').textContent = 'Saved';
    updateDocItem(d);
    updateCount(d.lines);
  }
  // the app may be open in two tabs: pick up what the other one saved
  window.addEventListener('storage', e => {
    if (e.key === 'dl.index' && e.newValue) {
      let idx; try { idx = JSON.parse(e.newValue); } catch (err) { return; }
      const mine = new Map(docs.map(d => [d.id, d]));
      const cur = curDoc();
      docs = idx.map(x => {
        const m = mine.get(x.id);
        if (!m) return x;
        if (x.id === curId && dirty) return m;
        return Object.assign(m, x, x.id === curId ? {} : { lines: undefined }); // reread the text when it is opened
      });
      if (cur && !docs.includes(cur)) docs.push(cur);
      renderDocList();
    } else if (e.key === 'dl.' + docKey(curId) && e.newValue && !dirty && !editChip) {
      const d = curDoc(), pos = caretPos();
      d.lines = store.get(docKey(curId), d.lines);
      const idx = store.get('index', []).find(x => x.id === curId);
      if (idx) $('title').value = d.title = idx.title || '';
      loadLines(d.lines);
      if (document.activeElement === ed) setCaretPos(pos);
      hist.undo = []; hist.redo = [];
      updateCount(d.lines);
    } else if (e.key === 'dl.rules' && e.newValue) {
      rules = store.get('rules', rules); C = E.compile(rules);
    }
  });
  function updateDocItem(d) {
    const el = document.querySelector('.doc.on');
    if (!el) return renderDocList();
    el.querySelector('.dt').textContent = d.title || 'Untitled';
    el.querySelector('.dd').textContent = relTime(d.updated) + ' · ' + snippet(d);
  }
  function updateCount(lines) {
    lines = lines || serialize();
    let words = 0, math = 0;
    lines.forEach(l => l.forEach(s => { if (s.al) return; if (s.t != null) words += (s.t.match(/\S+/g) || []).length; else math++; }));
    $('count').textContent = words + (words === 1 ? ' word · ' : ' words · ') + math + (math === 1 ? ' formula' : ' formulas');
  }

  /** Lines near the caret render normally; the rest use content-visibility (it confuses the caret if applied there). */
  let composing = false;
  let liveLines = [], caretLine = null;
  function updateLiveLines() {
    ed.classList.toggle('long', ed.childElementCount > LONG);
    const sel = getSelection();
    const line = sel.rangeCount && ed.contains(sel.anchorNode) ? lineOf(sel.anchorNode) : null;
    if (line !== caretLine && !composing && !editChip) { closeGap(caretLine); caretLine = line; }
    const want = [];
    if (line && line.nodeType === 1) {
      want.push(line);
      for (let n = line.previousSibling, k = 0; n && k < 2; n = n.previousSibling, k++) want.push(n);
      for (let n = line.nextSibling, k = 0; n && k < 2; n = n.nextSibling, k++) want.push(n);
    }
    liveLines.forEach(l => { if (!want.includes(l) && l.nodeType === 1 && l.isConnected) l.classList.add('cv'); });
    want.forEach(l => { if (l.nodeType === 1) l.classList.remove('cv'); });
    liveLines = want;
  }
  document.addEventListener('selectionchange', updateLiveLines);
  /** Keep the text caret inside a text node next to a formula: at the bare element edge the browser
   *  draws the caret as tall as the formula (ugly next to ∫ or ∑). */
  function keepCaretInText() {
    const sel = getSelection();
    if (!sel.rangeCount || !sel.isCollapsed) return;
    const n = sel.anchorNode, off = sel.anchorOffset;
    if (!n || n.nodeType !== 1 || !ed.contains(n) || n.closest('.m') || n === ed) return;
    const prev = n.childNodes[off - 1], next = n.childNodes[off];
    const isChip = x => x && x.nodeType === 1 && x.classList.contains('m');
    if (isChip(prev)) {
      if (next && next.nodeType === 3) setCaret(next, 0);
      else { const t = document.createTextNode(ZW); prev.after(t); setCaret(t, 1); }
    } else if (isChip(next)) {
      if (prev && prev.nodeType === 3) setCaret(prev, prev.data.length);
      else { const t = document.createTextNode(ZW); next.before(t); setCaret(t, 1); }
    }
  }
  document.addEventListener('selectionchange', () => { if (document.activeElement === ed) keepCaretInText(); });

  /** A plain space at the very end of a line "hangs": Mac browsers draw the caret before it until you
   *  type more. Use a no-break space there (turned back into a normal one by unNbsp once text follows). */
  function trailingSpaceVisible() {
    const ctx = caretText();
    if (!ctx) return;
    const n = ctx.node, off = ctx.off;
    if (off !== n.data.replace(/\u200b+$/, '').length || n.data[off - 1] !== ' ') return;
    for (let x = n.nextSibling; x; x = x.nextSibling) if (x.nodeName !== 'BR' && (x.nodeType !== 3 || x.data.replace(/\u200b/g, ''))) return;
    n.replaceData(off - 1, 1, '\u00a0');
    setCaret(n, off);
  }

  /** Turn a no-break space back into a normal one once text follows it (keeps the caret where it is). */
  function unNbsp() {
    const ctx = caretText();
    if (!ctx || !ctx.node.data.includes('\u00a0')) return;
    const t = ctx.node.data.replace(/\u00a0(?=[^\s\u00a0\u200b])/g, ' ');
    if (t === ctx.node.data) return;
    const off = ctx.off;
    ctx.node.data = t;
    setCaret(ctx.node, off);
  }

  /** Drop the invisible caret anchor behind a formula on its own line once the caret has left; it would show as an empty row. */
  function closeGap(line) {
    if (!line || line.nodeType !== 1 || !line.isConnected || !line.querySelector(':scope > .m.disp')) return;
    [...line.childNodes].forEach(n => { if (n.nodeName === 'BR' || (n.nodeType === 3 && !n.data.replace(/[\u200b\s]/g, ''))) n.remove(); });
  }
  /** Merge split text nodes in the current line only (normalizing the whole editor costs O(document)). */
  function normalizeHere() {
    const sel = getSelection();
    const line = sel.rangeCount && ed.contains(sel.anchorNode) ? lineOf(sel.anchorNode) : null;
    if (line && line.nodeType === 1) line.normalize();
  }

  // ---------------------------------------------------------------- caret helpers
  function caretText() {
    const sel = getSelection();
    if (!sel.rangeCount || !sel.isCollapsed) return null;
    let node = sel.anchorNode, off = sel.anchorOffset;
    if (!node || !ed.contains(node)) return null;
    if (node.nodeType === 1) {
      const prev = node.childNodes[off - 1];
      if (prev && prev.nodeType === 3) { node = prev; off = prev.data.length; } else return null;
    }
    return { node, off };
  }
  function setCaret(node, off) {
    const r = document.createRange();
    r.setStart(node, off); r.collapse(true);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
  }
  function lineOf(node) { while (node && node.parentNode !== ed) node = node.parentNode; return node; }

  /** Find the formula-token ending at `text.length`. Spaces are allowed inside open brackets. */
  function findToken(text) {
    const lastWS = end => { for (let i = end - 1; i >= 0; i--) if (WS.test(text[i])) return i + 1; return 0; };
    let start = lastWS(text.length);
    while (start > 0 && E.balance(text.slice(start)) < 0) start = lastWS(start - 1);
    let a = start, b = text.length;
    // trailing punctuation stays text
    while (b > a && /[,;:!?.]/.test(text[b - 1]) && !/\.\.\.$/.test(text.slice(a, b))) b--;
    // a leading "(" that is never closed belongs to the prose
    while (a < b && text[a] === '(' && E.balance(text.slice(a, b)) > 0) a++;
    return { a, b, tok: text.slice(a, b) };
  }
  /** Just the last word, without closing brackets that belong to the sentence:  (see x^2)  ->  x^2 */
  function lastWord(text) {
    let a = text.length, b = text.length;
    while (a > 0 && !WS.test(text[a - 1])) a--;
    const trim = () => { while (b > a && /[,;:!?.]/.test(text[b - 1]) && !/\.\.\.$/.test(text.slice(a, b))) b--; };
    trim();
    while (b > a && /[)\]}"'”’]/.test(text[b - 1]) && (E.balance(text.slice(a, b)) < 0 || /["'”’]/.test(text[b - 1]))) { b--; trim(); }
    while (a < b && /[("“‘]/.test(text[a]) && (E.balance(text.slice(a, b)) > 0 || /["“‘]/.test(text[a]))) a++;
    return { a, b, tok: text.slice(a, b) };
  }
  /** What to convert at the end of `text`, or null. */
  function pickToken(text) {
    const full = findToken(text), word = lastWord(text);
    for (const t of word.a === full.a && word.b === full.b ? [full] : [full, word]) {
      if (!t.tok || E.balance(t.tok) !== 0) continue;
      const res = E.analyze(t.tok, C, { wordRules: settings.wordRules });
      if (res.convert && drawable(res.tex)) return Object.assign(t, { tex: res.tex });
    }
    return null;
  }

  // ---------------------------------------------------------------- undo / redo
  const hist = { undo: [], redo: [] };
  let lastSnapAt = 0, groupAt = 0, lastKind = '';
  function caretPos() {
    const sel = getSelection();
    if (!sel.rangeCount) return null;
    const r = sel.getRangeAt(0);
    if (!ed.contains(r.startContainer)) return null;
    const line = lineOf(r.startContainer);
    if (!line) return null;
    const pre = document.createRange();
    pre.selectNodeContents(line); pre.setEnd(r.startContainer, r.startOffset);
    const frag = pre.cloneContents();
    const chips = frag.querySelectorAll ? frag.querySelectorAll('.m').length : 0;
    frag.querySelectorAll && frag.querySelectorAll('.m').forEach(c => c.remove());
    const text = (frag.textContent || '').replace(/\u200b/g, '');
    return { line: [...ed.childNodes].indexOf(line), off: text.length + chips };
  }
  function setCaretPos(pos) {
    if (!pos) return;
    const line = ed.childNodes[Math.min(pos.line, ed.childNodes.length - 1)];
    if (!line) return;
    let left = pos.off;
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode: n => (n.nodeType === 1 && !n.classList.contains('m')) ? NodeFilter.FILTER_SKIP
        : (n.parentNode.closest && n.parentNode.closest('.m') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    while (walker.nextNode()) {
      const n = walker.currentNode;
      if (n.nodeType === 3) {
        if (left <= n.data.length) { setCaret(n, left); return; }
        left -= n.data.length;
      } else {
        if (left === 0) { const r = document.createRange(); r.setStartBefore(n); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return; }
        left -= 1;
      }
    }
    const r = document.createRange(); r.selectNodeContents(line); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  }
  const snapshot = () => ({ lines: serialize(), caret: caretPos() });
  /** Record the state BEFORE a change. Typing is grouped until a pause, a formula or another kind of edit. */
  function pushUndo(kind) {
    const now = Date.now();
    const same = (kind === 'type' || kind === 'del') && kind === lastKind && now - lastSnapAt < 1500 && now - groupAt < 6000;
    lastSnapAt = now;
    if (same) return false;
    lastKind = kind; groupAt = now;
    const snap = snapshot(), top = hist.undo[hist.undo.length - 1];
    if (top && sameLines(top.lines, snap.lines)) { top.caret = snap.caret; return false; }
    hist.undo.push(snap);
    if (hist.undo.length > 300) hist.undo.shift();
    hist.redo = [];
    return true;
  }
  function restore(snap) {
    loadLines(snap.lines);
    ed.focus();
    setCaretPos(snap.caret);
    lastConv = null; lastKind = 'restore';
    scheduleSave();
  }
  function undo() { if (!hist.undo.length) return; hist.redo.push(snapshot()); restore(hist.undo.pop()); }
  function redo() { if (!hist.redo.length) return; hist.undo.push(snapshot()); restore(hist.redo.pop()); }

  // ---------------------------------------------------------------- conversion
  let lastConv = null; // { chip, raw, after, off }
  let suppress = null;  // raw text the user reverted; don't re-convert it on the next space

  function openDollar(text) {
    let mode = null;
    for (let i = 0; i < text.length; i++) {
      if (text[i] !== '$') continue;
      // "$5 for lunch" is money, not the start of a formula
      if (!mode && /^\$\d[\d.,]*(?:k|m|bn)?(?:[,.;:!?)]*$|[,.;:!?)]*\s+[\p{L}]{2,})/iu.test(text.slice(i))) continue;
      if (text[i + 1] === '$' && mode !== '$') { mode = mode === '$$' ? null : '$$'; i++; }
      else if (mode !== '$$') mode = mode === '$' ? null : '$';
    }
    return mode;
  }

  /** Convert the token that ends right before index `end` of text node `node`. */
  function convertEndingAt(node, end) {
    const text = node.data.slice(0, end);
    if (openDollar(text)) return null; // inside an open $…$ / $$…$$
    const t = pickToken(text);
    if (!t) return null;
    const { a, b, tok, tex } = t;
    pushUndo('conv');
    const chip = makeChip(tok, tex, false, wantsBig(tex));
    const after = node.splitText(b);
    node.splitText(a).replaceWith(chip);
    return { chip, after, b, tok };
  }

  /**
   * Convert every finished token inside the text just inserted before the caret
   * (`n` characters). Works even when the OS/IME delivers several characters at once.
   */
  function convertInserted(n) {
    const ctx = caretText();
    if (!ctx) return false;
    const { node } = ctx;
    let caret = { node, off: ctx.off };
    const from = Math.max(0, ctx.off - n);
    let done = false, first = true;
    for (let p = ctx.off - 1; p >= from; p--) {
      if (p >= node.data.length || !WS.test(node.data[p])) continue;
      if (p > 0 && WS.test(node.data[p - 1])) continue; // only the space right after a word
      if (suppress && node.data.slice(0, p).endsWith(suppress)) { suppress = null; continue; } // the user just reverted this
      const r = convertEndingAt(node, p);
      if (!r) continue;
      if (caret.node === node && caret.off >= r.b) caret = { node: r.after, off: caret.off - r.b };
      // the space only "commits" the formula: remove it, so the caret sits right after the formula
      // (press space again for a real space). Keep it when punctuation follows the formula (x^2, …).
      if (r.b === p) {
        r.after.deleteData(0, 1);
        if (caret.node === r.after && caret.off > 0) caret.off -= 1;
        if (!r.after.data) { r.after.data = ZW; if (caret.node === r.after) caret.off = 1; }
      }
      if (first && p === ctx.off - 1) lastConv = { chip: r.chip, raw: r.tok, after: r.after, off: caret.off, trig: r.b === p ? 0 : 1 };
      first = false; done = true;
    }
    suppress = null;
    if (done) {
      setCaret(caret.node, caret.off);
      trailingSpaceVisible();
      const fresh = lastConv && lastConv.chip;
      if (fresh && /\\placeholder/.test(fresh.dataset.tex)) { lastConv = null; setTimeout(() => enterEdit(fresh, { at: 'placeholder' }), 0); }
    }
    return done;
  }

  /** Enter: convert the token right before the caret (no trigger character). */
  function convertBeforeCaret() {
    const ctx = caretText();
    if (!ctx) return false;
    const r = convertEndingAt(ctx.node, ctx.off);
    if (!r) return false;
    let off = ctx.off - r.b;
    if (!r.after.data) { r.after.data = ZW; off = 1; }
    setCaret(r.after, off);
    return true;
  }

  function convertDollar() {
    const ctx = caretText();
    if (!ctx) return false;
    const { node, off } = ctx;
    const text = node.data.slice(0, off);
    let m, display = false;
    if ((m = /\$\$([^$]+)\$\$$/.exec(text))) display = true;
    else if (/\$\$[^$]*\$?$/.test(text) && !/(^|[^$])\$([^$]+)\$$/.test(text)) return false;
    else if (!(m = /\$([^$]+)\$$/.exec(text)) || (m.index > 0 && text[m.index - 1] === '$')) return false;
    const raw = m[1].trim();
    if (!raw) return false;
    if (!display && /\s$/.test(m[1]) && !/^\s/.test(m[1])) return false; // "from $5 to $" is still about money
    const tex = E.translateAll(raw, C).tex;
    pushUndo('conv');
    const chip = makeChip(raw, tex, display, wantsBig(tex));
    const a = m.index, b = off;
    const after = node.splitText(b);
    const mid = node.splitText(a);
    mid.replaceWith(chip);
    if (!after.data) after.data = ZW; // a real text spot for the caret after the formula
    setCaret(after, after.data[0] === ZW ? 1 : 0);
    lastConv = { chip, raw: display ? '$$' + raw + '$$' : '$' + raw + '$', after, off: after.data[0] === ZW ? 1 : 0, trig: 0, dollar: true };
    return true;
  }

  function revertLast() {
    const L = lastConv;
    lastConv = null;
    if (!L || !L.chip.isConnected) return false;
    pushUndo('op');
    if (L.trig && L.after.isConnected) L.after.data = L.after.data.slice(0, L.off - L.trig) + L.after.data.slice(L.off);
    const restored = L.dollar ? L.raw.replace(/\$+$/, '') : L.raw; // un-close the $…$ so the user can keep typing
    const t = document.createTextNode(restored);
    if (!L.dollar) suppress = L.raw;
    L.chip.replaceWith(t);
    setCaret(t, t.data.length);
    return true;
  }

  /** Pasted text -> lines, turning $…$, $$…$$, \\(…\\) and \\[…\\] into formulas. */
  function parseDraft(text) {
    const lines = [[]];
    const addText = t => t.split('\n').forEach((p, i) => { if (i) lines.push([]); if (p) lines[lines.length - 1].push({ t: p }); });
    const re = /\$\$([^$]+)\$\$|\\\[([\s\S]+?)\\\]|\\\((.+?)\\\)|(?<![\\$])\$(?!\s)([^$\n]*[^$\s\\])\$(?![\d$])/g;
    let m, last = 0;
    while ((m = re.exec(text))) {
      addText(text.slice(last, m.index));
      const disp = m[1] != null || m[2] != null;
      const raw = (m[1] || m[2] || m[3] || m[4]).replace(/\s+/g, ' ').trim();
      const x = stripDs(E.translateAll(raw, C).tex);
      lines[lines.length - 1].push({ r: raw, x, d: disp ? 1 : 0, ds: wantsBig(x) || /\\displaystyle/.test(raw) ? 1 : 0 });
      last = re.lastIndex;
    }
    addText(text.slice(last));
    return lines;
  }
  /** Put lines at the caret (or in place of the selection). */
  function insertLines(lines) {
    const sel = getSelection();
    if (!sel.rangeCount) return;
    if (!sel.isCollapsed) document.execCommand('delete');
    if (!ed.firstChild) ed.appendChild(buildLine([]));
    let r = sel.rangeCount ? sel.getRangeAt(0) : null;
    if (!r || !ed.contains(r.startContainer) || r.startContainer === ed) {
      const at = r && r.startContainer === ed ? ed.childNodes[Math.min(r.startOffset, ed.childNodes.length - 1)] : ed.lastChild;
      r = document.createRange(); r.selectNodeContents(at); r.collapse(false);
    }
    let line = lineOf(r.startContainer);
    if (!isLine(line)) { const div = buildLine([]); div.textContent = ''; line.replaceWith(div); div.appendChild(line); r = document.createRange(); r.selectNodeContents(div); r.collapse(false); line = div; }
    const tailR = document.createRange();
    tailR.setStart(r.startContainer, r.startOffset); tailR.setEnd(line, line.childNodes.length);
    const tail = tailR.extractContents();
    line.querySelectorAll('br').forEach(b => b.remove());
    const wasEmpty = !line.textContent.replace(/\u200b/g, '') && !line.querySelector('.m');
    line.append(...segNodes(lines[0], wasEmpty ? line : null));
    let at = line;
    for (const l of lines.slice(1)) { const d = buildLine(l); d.querySelectorAll('br').forEach(b => b.remove()); at.after(d); if (!at.childNodes.length) at.appendChild(document.createElement('br')); at = d; }
    const mark = document.createTextNode(ZW);
    at.append(mark, tail);
    at.querySelectorAll('br').forEach(b => b.remove());
    setCaret(mark, 1);
    if (at.scrollIntoView) (mark.parentNode).scrollIntoView({ block: 'nearest' });
  }

  // ---------------------------------------------------------------- editor events
  const fromMath = e => !!(e.target && e.target.closest && e.target.closest('math-field'));
  ed.addEventListener('compositionstart', e => { if (fromMath(e)) return; composing = true; });
  ed.addEventListener('compositionend', e => {
    if (fromMath(e)) return;
    composing = false;
    // IME (e.g. Vietnamese Telex) may commit the word and the space together
    normalizeHere();
    convertInserted((e.data || '').length + 1);
  });

  ed.addEventListener('beforeinput', e => {
    if (fromMath(e)) return;
    const t = e.inputType || '';
    if (t === 'historyUndo') { e.preventDefault(); undo(); return; }
    if (t === 'historyRedo') { e.preventDefault(); redo(); return; }
    if (t.startsWith('format')) pushUndo('op');
    else pushUndo(t.startsWith('delete') ? 'del' : (t === 'insertText' || t === 'insertCompositionText') ? 'type' : 'op');
  });

  ed.addEventListener('input', e => {
    if (fromMath(e)) return;
    updateLiveLines(); // before the next key: a caret in a skipped line puts letters in the wrong order
    if (!e.isComposing && !composing) {
      const d = e.data || '';
      const t = e.inputType || '';
      if (t.startsWith('insert') && t !== 'insertParagraph' && t !== 'insertLineBreak' && t !== 'insertFromPaste') {
        normalizeHere();
        unNbsp();
        if (d.includes('$') && convertDollar()) { /* $…$ done */ }
        else if (!convertInserted(Math.max(1, d.length))) { lastConv = null; if (/[\s\u00a0]$/.test(d)) trailingSpaceVisible(); }
      } else lastConv = null;
    }
    if (ed.childNodes.length === 0) ed.appendChild(buildLine([]));
    scheduleSave();
  });

  ed.addEventListener('keydown', e => {
    if (fromMath(e)) return;
    if (e.isComposing || composing) return;
    if (e.key === 'Backspace' && lastConv) {
      const ctx = caretText();
      if (ctx && ctx.node === lastConv.after && ctx.off === lastConv.off) { e.preventDefault(); revertLast(); scheduleSave();  return; }
    }
    if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
      e.preventDefault();
      if (e.key.toLowerCase() === 'y' || e.shiftKey) redo(); else undo();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && ['b', 'i', 'u'].includes(e.key.toLowerCase())) {
      e.preventDefault(); format({ b: 'bold', i: 'italic', u: 'underline' }[e.key.toLowerCase()]); return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      pushUndo('op');
      normalizeHere();
      const sel = getSelection();
      if (sel.isCollapsed) { convertDollar() || convertBeforeCaret(); }
      lastConv = null;
     
      return; // let the browser make the new line
    }
    if (e.key === 'Tab') { e.preventDefault(); pushUndo('type'); document.execCommand('insertText', false, '    '); return; }
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const chip = chipBeside(e.key === 'ArrowLeft' ? 'before' : 'after');
      if (chip) { e.preventDefault(); enterEdit(chip, { at: e.key === 'ArrowLeft' ? 'end' : 'start' }); return; }
    }
    if (e.key === 'Escape') return;
    if (!['Shift', 'Meta', 'Control', 'Alt', 'Backspace'].includes(e.key) && e.key.length !== 1) lastConv = null;
  });

  document.addEventListener('selectionchange', () => {
    if (document.activeElement === ed) {
      const ctx = caretText();
      if (lastConv && (!ctx || ctx.node !== lastConv.after || ctx.off !== lastConv.off)) lastConv = null;
    }
  });
  ed.addEventListener('blur', () => { composing = false; });

  const CLIP = 'application/x-draftlatex'; // our own format, so formulas, colours and bold survive copy and paste inside the app
  function copySelection(e) {
    if (fromMath(e)) return false;
    const sel = getSelection();
    if (!sel.rangeCount || sel.isCollapsed) return false;
    const div = document.createElement('div');
    div.appendChild(sel.getRangeAt(0).cloneContents());
    const base = marksOfAncestors(sel.getRangeAt(0).commonAncestorContainer.nodeType === 3 ? sel.getRangeAt(0).commonAncestorContainer : { parentNode: sel.getRangeAt(0).commonAncestorContainer });
    const lines = serializeNodes([...div.childNodes]).map(l => l.map(s => (s.al ? s : Object.assign({}, s, clean(Object.assign({}, base, s.m)) ? { m: Object.assign({}, base, s.m) } : {}))));
    e.clipboardData.setData('text/plain', toMarkdown(lines));
    e.clipboardData.setData(CLIP, JSON.stringify(lines));
    e.preventDefault();
    return true;
  }
  ed.addEventListener('copy', copySelection);
  ed.addEventListener('cut', e => {
    if (!copySelection(e)) return;
    pushUndo('op');
    document.execCommand('delete');
    scheduleSave();
  });
  function insertFrom(data) {
    pushUndo('op');
    let lines = null;
    try { lines = JSON.parse(data.getData(CLIP) || 'null'); } catch (err) { /* not ours */ }
    if (!Array.isArray(lines) || !lines.length) {
      const t = (data.getData('text/plain') || '').replace(/\r\n?/g, '\n');
      if (!t) return;
      lines = parseDraft(t);
    }
    insertLines(lines);
    lastConv = null; lastKind = 'op';
    scheduleSave();
  }
  ed.addEventListener('paste', e => {
    if (fromMath(e)) return;
    e.preventDefault();
    insertFrom(e.clipboardData);
  });
  // Things dragged in from outside come in as text. A dropped file would otherwise replace the whole app.
  let ownDrag = false;
  ed.addEventListener('dragstart', () => { ownDrag = true; });
  document.addEventListener('dragend', () => { ownDrag = false; });
  document.addEventListener('dragover', e => { if (!ownDrag && !(e.target.closest && e.target.closest('input'))) e.preventDefault(); });
  document.addEventListener('drop', e => {
    if (ownDrag) { ownDrag = false; return; }
    if (e.target.closest && e.target.closest('input')) return;
    e.preventDefault();
    if (!ed.contains(e.target) || !e.dataTransfer.getData('text/plain')) return;
    const p = pointPos(e.clientX, e.clientY);
    ed.focus();
    if (p) setCaret(p.node, p.off);
    insertFrom(e.dataTransfer);
  });

  // ---------------------------------------------------------------- live editing inside a formula (MathLive)
  // Only the formula being edited becomes a live math field; all others stay static KaTeX (fast for long docs).
  // MathLive is by far the biggest file here, so it is loaded once the page is up instead of holding it back.
  let MF = null, mfLoad = null;
  function loadMF() {
    return mfLoad || (mfLoad = new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = 'vendor/mathlive/mathlive.min.js';
      s.onload = () => {
        MF = window.MathfieldElement;
        if (!MF) return fail(new Error('MathLive did not start'));
        MF.fontsDirectory = null; // same fonts as KaTeX, already declared by its stylesheet
        MF.soundsDirectory = null;
        try { MF.keypressSound = null; MF.plonkSound = null; } catch (e) { /* older versions */ }
        ok(MF);
      };
      s.onerror = () => { mfLoad = null; s.remove(); fail(new Error('MathLive is missing')); };
      document.head.appendChild(s);
    }));
  }
  let editChip = null, editMf = null, editOrig = null, editBase = null, editDs = null, editPushed = null;
  // "big" is stored per formula (data-ds), so drop any \\displaystyle MathLive leaves inside, e.g. {\\displaystyle\\int…}
  const stripDs = t => {
    t = t || '';
    for (let i = t.indexOf('{\\displaystyle'); i >= 0; i = t.indexOf('{\\displaystyle')) { // unwrap {\\displaystyle …} with its own brace
      let d = 0, j = i;
      for (; j < t.length; j++) { if (t[j] === '{') d++; else if (t[j] === '}' && --d === 0) break; }
      if (j >= t.length) break;
      t = t.slice(0, i) + t.slice(i + 1, j).replace(/^\\displaystyle\s*/, '') + t.slice(j + 1);
    }
    return t.replace(/\\displaystyle\s*/g, '').trim();
  };
  /** Rules without blanks (alpha, RR, <=, …) also work while typing inside a formula. */
  // Only our own shortcuts inside a formula: MathLive's built-in ones turn dx/dt/ee/ii/th/sh/mm… into
  // its private commands (\\differentialD …) or function names, which breaks drafting.
  const BASE_SC = {
    sqrt: '\\sqrt{#?}', sum: '\\sum', int: '\\int', iint: '\\iint', oint: '\\oint', prod: '\\prod', lim: '\\lim',
    sin: '\\sin', cos: '\\cos', tan: '\\tan', log: '\\log', ln: '\\ln', exp: '\\exp', inf: '\\infty',
    '<=': '\\le', '>=': '\\ge', '!=': '\\ne', '->': '\\to', '=>': '\\Rightarrow', '<=>': '\\iff', '+-': '\\pm', '...': '\\dots',
  };
  /** LaTeX that KaTeX and real LaTeX understand (expands MathLive-only commands like \\differentialD). */
  const mfTex = mf => { try { return mf.getValue('latex-expanded'); } catch (e) { return mf.value; } };
  function shortcutsFor(mf) {
    const sc = Object.assign({}, BASE_SC);
    rules.forEach(r => { if (r.on !== false && r.pat && !/#\d/.test(r.pat) && r.tex) sc[r.pat.replace(/\s+/g, '')] = r.tex; });
    return sc;
  }
  function enterEdit(chip, opt) {
    if (!MF) {
      loadMF().then(() => { if (chip.isConnected && !editChip) enterEdit(chip, opt); }, () => toast('The formula editor didn’t load. Check that the vendor folder is next to index.html.', 4000));
      return;
    }
    if (editChip) exitEdit(null);
    opt = opt || {};
    const redoWas = hist.redo;
    editPushed = pushUndo('op') ? redoWas : null;
    lastConv = null;
    editChip = chip; editOrig = chip.dataset.tex; editDs = chip.dataset.ds;
    const before = chip.getBoundingClientRect();
    const mf = new MF();
    editMf = mf;
    mf.mathVirtualKeyboardPolicy = 'manual';
    chip.classList.add('editing');
    chip.textContent = '';
    chip.appendChild(mf);
    mf.value = (chip.dataset.ds ? '\\displaystyle ' : '') + chip.dataset.tex;
    editBase = stripDs(mfTex(mf)); // MathLive respells some LaTeX (x^{2} -> x^2); that is not an edit
    try { mf.inlineShortcuts = shortcutsFor(mf); mf.menuItems = []; } catch (e) { /* ignore */ }
    mf.addEventListener('input', () => { const t = stripDs(mfTex(mf)); chip.dataset.tex = t === editBase ? editOrig : t; scheduleSave(); });
    mf.addEventListener('move-out', e => { e.preventDefault(); exitEdit(e.detail && e.detail.direction === 'backward' ? 'before' : 'after'); });
    mf.addEventListener('keydown', e => {
      if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) { e.preventDefault(); e.stopPropagation(); exitEdit('past'); }
      else if (e.key === 'Tab') {
        e.preventDefault(); e.stopPropagation();
        if (/\\placeholder/.test(mfTex(mf))) mf.executeCommand(e.shiftKey ? 'moveToPreviousPlaceholder' : 'moveToNextPlaceholder');
        else exitEdit(e.shiftKey ? 'before' : 'after');
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey && stripDs(mfTex(mf)) === editBase) {
        // nothing typed in here yet: let ⌘Z undo the document (e.g. turn the formula back into text)
        e.preventDefault(); e.stopPropagation(); exitEdit(null); undo();
      }
    }, true);
    mf.addEventListener('focusout', () => setTimeout(() => {
      if (editMf === mf && !mf.hasFocus()) exitEdit(null);
    }, 0));
    requestAnimationFrame(() => {
      mf.focus();
      try {
        if (opt.x != null) {
          // put the caret at the same symbol that was clicked: match the n-th glyph with the same text
          let x = null, y = null;
          if (opt.hit && mf.shadowRoot) {
            const same = [...mf.shadowRoot.querySelectorAll('span')].filter(el => !el.children.length && el.textContent === opt.hit.text);
            const el = same[opt.hit.nth];
            if (el) { const r = el.getBoundingClientRect(); x = r.left + opt.hit.fx * r.width; y = r.top + r.height / 2; }
          }
          if (x == null) { // fallback: scale the click into the live field's box
            const after = mf.getBoundingClientRect();
            x = after.left + (opt.x - before.left) * (after.width / (before.width || 1));
            y = after.top + (opt.y - before.top) * (after.height / (before.height || 1));
          }
          const o = mf.getOffsetFromPoint(x, y);
          mf.position = o >= 0 ? o : mf.lastOffset;
        }
        else if (opt.at === 'start') mf.position = 0;
        else if (opt.at === 'placeholder') { mf.position = 0; mf.executeCommand('moveToNextPlaceholder'); }
        else mf.position = mf.lastOffset;
      } catch (e) { /* ignore */ }
      refreshToolbar();
    });
  }
  /** Leave the formula: re-render it statically and put the text caret 'before' / 'after' it. */
  function exitEdit(where) {
    if (!editChip) return;
    const chip = editChip, mf = editMf;
    editChip = null; editMf = null;
    let tex = stripDs(mfTex(mf)).trim();
    if (tex === editBase) tex = editOrig;
    chip.classList.remove('editing');
    chip.textContent = '';
    if (!tex) {
      const t = document.createTextNode('');
      chip.replaceWith(t);
      if (where) { ed.focus(); setCaret(t, 0); }
    } else {
      chip.dataset.tex = tex;
      if (tex !== editOrig) chip.dataset.raw = tex; // the draft text no longer describes it
      renderTex(chip, fullTex(tex, !!chip.dataset.ds), !!chip.dataset.d);
      if (where) { ed.focus(); where === 'before' ? placeCaretBefore(chip) : placeCaretAfter(chip, where === 'past'); }
    }
    const same = tex === editOrig && chip.dataset.ds === editDs;
    if (same && editPushed) { hist.undo.pop(); hist.redo = editPushed; } // nothing changed: no undo step
    editPushed = null;
    lastKind = 'fmt';
    if (!same) { scheduleSave(); updateCount(); }
  }
  /** Caret right after a formula; with skipSpace, also after the space that follows it (Enter/Esc). */
  function placeCaretAfter(chip, skipSpace) {
    if (!chip || !chip.isConnected) return;
    let n = chip.nextSibling;
    if (!n || n.nodeType !== 3) { n = document.createTextNode(ZW); chip.after(n); setCaret(n, 1); return; }
    setCaret(n, skipSpace && /^[ \u00a0\u200b]/.test(n.data) ? 1 : 0);
  }
  function placeCaretBefore(chip) {
    if (!chip || !chip.isConnected) return;
    let n = chip.previousSibling;
    if (!n || n.nodeType !== 3) { n = document.createTextNode(ZW); chip.before(n); setCaret(n, 1); return; }
    setCaret(n, n.data.length);
  }
  // Click (press + release in place) on a formula = edit it. Press + drag = select , starting at the formula.
  let pressOn = null;
  function pointPos(x, y) {
    let node = null, off = 0;
    if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(x, y); if (r) { node = r.startContainer; off = r.startOffset; } }
    else if (document.caretPositionFromPoint) { const p = document.caretPositionFromPoint(x, y); if (p) { node = p.offsetNode; off = p.offset; } }
    if (!node || !ed.contains(node)) return null;
    const chip = (node.nodeType === 1 ? node : node.parentNode).closest('.m');
    if (chip && ed.contains(chip)) { // inside a formula: snap to its nearer side
      const r = chip.getBoundingClientRect();
      const parent = chip.parentNode, idx = [...parent.childNodes].indexOf(chip);
      return x < r.left + r.width / 2 ? { node: parent, off: idx } : { node: parent, off: idx + 1 };
    }
    return { node, off };
  }
  ed.addEventListener('mousedown', e => {
    const chip = e.target.closest && e.target.closest('.m');
    pressOn = null;
    if (!chip || !ed.contains(chip) || chip === editChip || e.button !== 0) return;
    e.preventDefault(); // we handle both the click and the drag ourselves
    if (editChip) exitEdit(null);
    ed.focus({ preventScroll: true });
    let hit = null;
    const leaf = e.target;
    if (leaf && leaf !== chip && !leaf.children.length && leaf.textContent.trim()) {
      const same = [...chip.querySelectorAll('.katex-html span')].filter(el => !el.children.length && el.textContent === leaf.textContent);
      const r = leaf.getBoundingClientRect();
      hit = { text: leaf.textContent, nth: Math.max(0, same.indexOf(leaf)), fx: Math.min(1, Math.max(0, (e.clientX - r.left) / (r.width || 1))) };
    }
    const parent = chip.parentNode, idx = [...parent.childNodes].indexOf(chip);
    pressOn = { chip, x: e.clientX, y: e.clientY, hit, dragging: false, before: { node: parent, off: idx }, after: { node: parent, off: idx + 1 } };
    if (e.shiftKey) { // shift-click extends the selection over the formula
      const sel = getSelection();
      if (sel.rangeCount) { const f = pressOn.after; sel.extend(f.node, f.off); }
      pressOn = null;
    }
  });
  document.addEventListener('mousemove', e => {
    const p = pressOn;
    if (!p || !(e.buttons & 1)) return;
    if (!p.dragging && Math.hypot(e.clientX - p.x, e.clientY - p.y) <= 4) return;
    p.dragging = true;
    const f = pointPos(e.clientX, e.clientY);
    if (!f) return;
    // anchor on the far side of the formula so the formula is always included
    const pos = document.createRange(); pos.setStart(f.node, f.off);
    const forward = pos.comparePoint(p.before.node, p.before.off) <= 0 ? true : false;
    const anc = (f.node === p.after.node && f.off >= p.after.off) || forward ? p.before : p.after;
    const sel = getSelection();
    sel.setBaseAndExtent(anc.node, anc.off, f.node, f.off);
    if (sel.isCollapsed) sel.setBaseAndExtent(p.before.node, p.before.off, p.after.node, p.after.off);
  });
  document.addEventListener('mouseup', e => {
    const p = pressOn; pressOn = null;
    if (!p || !p.chip.isConnected) return;
    if (p.dragging) return; // it was a selection
    enterEdit(p.chip, { x: p.x, y: p.y, hit: p.hit });
  });
  // show which formulas are inside the current selection
  let selChips = [];
  function markSelectedChips() {
    const sel = getSelection();
    let now = [];
    if (sel.rangeCount && !sel.isCollapsed && ed.contains(sel.anchorNode)) {
      const r = sel.getRangeAt(0);
      const root = r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer : r.commonAncestorContainer.parentNode;
      now = [...(root.closest('.m') ? [root.closest('.m')] : root.querySelectorAll('.m'))].filter(c => r.intersectsNode(c));
    }
    selChips.forEach(c => { if (!now.includes(c)) c.classList.remove('insel'); });
    now.forEach(c => c.classList.add('insel'));
    selChips = now;
  }
  let mscRaf = 0;
  document.addEventListener('selectionchange', () => { if (!mscRaf) mscRaf = requestAnimationFrame(() => { mscRaf = 0; markSelectedChips(); }); });

  // ---------------------------------------------------------------- rules drawer
  const drawer = $('drawer'), scrim = $('scrim');
  function openRules() { drawer.classList.add('open'); scrim.classList.add('open'); renderRules(); setTimeout(() => $('testIn').focus(), 200); }
  function closeRules() { drawer.classList.remove('open'); scrim.classList.remove('open'); }
  $('openRules').onclick = openRules;
  $('closeRules').onclick = closeRules;
  scrim.onclick = closeRules;

  let rulesSaveT;
  function rulesChanged() {
    C = E.compile(rules);
    clearTimeout(rulesSaveT);
    rulesSaveT = setTimeout(() => store.set('rules', rules), 250);
    refreshTester();
  }
  function exampleFor(r, el) {
    el.innerHTML = '';
    const err = E.patternError(r.pat);
    if (err) { el.innerHTML = '<span class="bad">' + err + '</span>'; return; }
    const sample = sampleOf(r.pat, r.tex);
    renderTex(el, E.translateAll(sample, C).tex, false);
    el.title = sample;
  }
  function renderRules(focusNew) {
    const box = $('rules');
    const q = $('ruleFilter').value.trim().toLowerCase();
    box.innerHTML = '';
    // built-in, locked rows (matrices): visible but not editable
    E.BUILTIN.forEach(bi => {
      if (q && !(bi.pat.toLowerCase().includes(q) || bi.label.toLowerCase().includes(q) || 'ma tran matrix'.includes(q))) return;
      const row = document.createElement('div');
      row.className = 'rule locked';
      row.innerHTML = '<span class="lock" title="Built in">🔒</span><code class="pat"></code><span class="lab"></span><div class="ex"></div><span></span>';
      row.querySelector('.pat').textContent = bi.pat.replace('#1', 'm').replace('#2', 'n');
      row.querySelector('.lab').textContent = bi.label.replace('#1', 'm').replace('#2', 'n');
      renderTex(row.querySelector('.ex'), E.translateAll(bi.pat.replace('#1', '2').replace('#2', '2'), C).tex, false);
      box.appendChild(row);
    });
    rules.forEach((r, idx) => {
      if (q && !(r.pat.toLowerCase().includes(q) || r.tex.toLowerCase().includes(q))) return;
      const row = document.createElement('div');
      row.className = 'rule' + (r.on === false ? ' off' : '') + (focusNew && idx === 0 ? ' new' : '');
      row.innerHTML = '<input type="checkbox" title="On or off"><input type="text" class="pat" spellcheck="false" placeholder="e.g. pow(#1,#2)">' +
        '<input type="text" class="tex" spellcheck="false" placeholder="e.g. {#1}^{#2}"><div class="ex"></div><button class="rm" title="Delete">✕</button>';
      const [cb, pi, ti] = row.querySelectorAll('input');
      const ex = row.querySelector('.ex');
      cb.checked = r.on !== false; pi.value = r.pat; ti.value = r.tex;
      exampleFor(r, ex);
      cb.onchange = () => { r.on = cb.checked; row.classList.toggle('off', !r.on); rulesChanged(); };
      pi.oninput = () => { r.pat = pi.value; rulesChanged(); exampleFor(r, ex); };
      ti.oninput = () => { r.tex = ti.value; rulesChanged(); exampleFor(r, ex); };
      row.querySelector('.rm').onclick = () => { rules.splice(rules.indexOf(r), 1); rulesChanged(); renderRules(); };
      box.appendChild(row);
      if (focusNew && idx === 0) setTimeout(() => pi.focus(), 30);
    });
  }
  $('ruleFilter').oninput = () => renderRules();
  $('addRule').onclick = () => { $('ruleFilter').value = ''; rules.unshift({ pat: '', tex: '', on: true }); rulesChanged(); renderRules(true); $('rules').scrollTop = 0; };
  $('resetRules').onclick = () => {
    if (!confirm('Go back to the original rules? The ones you added will be removed.')) return;
    rules = E.DEFAULT_RULES.map(r => ({ ...r })); rulesChanged(); renderRules();
  };
  function refreshTester() {
    const v = $('testIn').value;
    const tex = v.trim() ? E.translateAll(E.autoClose(v), C).tex : '';
    if (tex) renderTex($('testMath'), tex, false); else $('testMath').innerHTML = '';
    $('testTex').textContent = tex;
  }
  $('testIn').oninput = refreshTester;
  $('optWords').checked = settings.wordRules;
  $('optWords').onchange = () => { settings.wordRules = $('optWords').checked; store.set('settings', settings); };

  // ---------------------------------------------------------------- fonts
  const FACES = [['inter-latin-wght-normal.woff2', 'normal'], ['inter-latin-wght-italic.woff2', 'italic']];
  /** Serif text goes with LaTeX's own maths letters. With sans text, formulas borrow their letters and digits from it. */
  function applyFont() {
    const root = document.documentElement.style;
    root.setProperty('--fs', settings.size + 'px');
    root.setProperty('--fw', settings.weight);
    const sans = settings.face === 'sans';
    document.documentElement.classList.toggle('sans', sans);
    $('fSel').value = sans ? 'sans' : 'serif';
    $('wSel').value = String(settings.weight);
    $('szVal').textContent = settings.size;
    if (!sans || $('mathFont')) { if ($('mathFont')) $('mathFont').media = sans ? 'all' : 'not all'; return; }
    let css = '';
    // declare one face per exact weight so it ties with KaTeX's own faces and (being defined later) wins
    FACES.forEach(([file, style]) => {
      [300, 400, 500, 700].forEach(w => {
        const src = "src: url(vendor/fonts/" + file + ") format('woff2');";
        if (style === 'normal') css += '@font-face{font-family:KaTeX_Main;font-style:normal;font-weight:' + w + ';' + src + 'unicode-range:U+0021-007E,U+2212;}\n';
        if (style === 'italic') {
          css += '@font-face{font-family:KaTeX_Main;font-style:italic;font-weight:' + w + ';' + src + 'unicode-range:U+0021-007E;}\n';
          css += '@font-face{font-family:KaTeX_Math;font-style:italic;font-weight:' + w + ';' + src + 'unicode-range:U+0041-005A,U+0061-007A;}\n';
        }
      });
    });
    const st = document.createElement('style');
    st.id = 'mathFont'; st.textContent = css;
    document.head.appendChild(st);
  }
  $('fSel').onchange = () => { settings.face = $('fSel').value; store.set('settings', settings); applyFont(); };
  $('wSel').onchange = () => { settings.weight = +$('wSel').value; store.set('settings', settings); applyFont(); };
  $('szDown').onclick = () => { settings.size = Math.max(13, settings.size - 1); store.set('settings', settings); applyFont(); };
  $('szUp').onclick = () => { settings.size = Math.min(30, settings.size + 1); store.set('settings', settings); applyFont(); };

  // ---------------------------------------------------------------- formatting toolbar
  try { document.execCommand('styleWithCSS', false, true); } catch (e) { /* old browsers */ }
  function marksOfAncestors(el) {
    const chain = [];
    for (let n = el.parentNode; n && n !== ed; n = n.parentNode) chain.unshift(n);
    return chain.reduce((m, n) => (n.nodeType === 1 && n.tagName !== 'DIV' ? marksOf(n, m) : m), {});
  }
  function tidyResets() {
    ed.querySelectorAll('span[style]').forEach(sp => {
      if (sp.style.color === RESET_COLOR) sp.style.removeProperty('color');
      if (/transparent|rgba\(0, 0, 0, 0\)/.test(sp.style.backgroundColor)) sp.style.removeProperty('background-color');
      if (!sp.getAttribute('style').trim()) sp.removeAttribute('style');
      if (sp.classList.contains('m')) return;
      if (!sp.attributes.length && !sp.classList.length) sp.replaceWith(...sp.childNodes);
    });
  }
  const TOGGLE = { bold: 'b', italic: 'i', underline: 'u', strikeThrough: 's' };
  /** Formulas are not editable text, so the browser skips them: style them ourselves to follow the text. */
  function styleChips(chips, cmd, val, on) {
    chips.forEach(c => {
      const st = c.style;
      if (cmd === 'bold') st.fontWeight = on ? 'bold' : 'normal';
      else if (cmd === 'italic') st.fontStyle = on ? 'italic' : 'normal';
      else if (cmd === 'underline' || cmd === 'strikeThrough') {
        const word = cmd === 'underline' ? 'underline' : 'line-through';
        const set = new Set((st.textDecorationLine || '').split(' ').filter(x => x && x !== 'none'));
        on ? set.add(word) : set.delete(word);
        st.textDecorationLine = set.size ? [...set].join(' ') : 'none';
      } else if (cmd === 'foreColor') { if (val === RESET_COLOR) st.removeProperty('color'); else st.color = val; }
      else if (cmd === 'hiliteColor') { if (val === 'transparent') st.removeProperty('background-color'); else st.backgroundColor = val; }
      else if (cmd === 'removeFormat') c.removeAttribute('style');
      if (c.getAttribute('style') === '') c.removeAttribute('style');
    });
  }
  function format(cmd, val) {
    const sel = getSelection();
    if (!sel.rangeCount || !ed.contains(sel.anchorNode)) { ed.focus(); return; }
    pushUndo('op');
    const range = sel.getRangeAt(0);
    const chips = [...ed.querySelectorAll('.m')].filter(c => range.intersectsNode(c) && !range.collapsed);
    let on = true;
    if (TOGGLE[cmd]) {
      const hasText = !range.collapsed && range.toString().replace(/[\u200b\s]/g, '').length > chips.reduce((n, c) => n + c.textContent.replace(/\s/g, '').length, 0);
      on = hasText ? !document.queryCommandState(cmd)
        : !chips.every(c => marksOf(c, marksOfAncestors(c))[TOGGLE[cmd]]);
    }
    document.execCommand('styleWithCSS', false, true);
    document.execCommand(cmd, false, val);
    styleChips(chips, cmd, val, on);
    if (cmd === 'removeFormat') { document.execCommand('hiliteColor', false, 'transparent'); }
    tidyResets();
    lastKind = 'fmt';
    scheduleSave();
    refreshToolbar();
  }
  function refreshToolbar() {
    const ln = selectedLines()[0];
    const cur = ln ? (ln.style.textAlign || '') : null;
    document.querySelectorAll('.tb[data-al]').forEach(b => {
      const v = { justifyLeft: '', justifyCenter: 'center', justifyRight: 'right', justifyFull: 'justify' }[b.dataset.al];
      b.classList.toggle('on', cur !== null && cur === v);
    });
    const tc = editChip ? [editChip] : targetChips();
    $('dsBtn').classList.toggle('on', tc.length > 0 && tc.every(c => c.dataset.ds));
    const sel = getSelection();
    let el = sel.rangeCount ? sel.anchorNode : null;
    if (el && el.nodeType === 3) el = el.parentNode;
    const cs = el && ed.contains(el) ? getComputedStyle(el) : null;
    const st = {
      bold: !!cs && (+cs.fontWeight >= 600 || cs.fontWeight === 'bold'),
      italic: !!cs && cs.fontStyle === 'italic',
      underline: false, strikeThrough: false,
    };
    for (let n = el; n && n !== ed && n.nodeType === 1; n = n.parentNode) {
      const td = n.style && (n.style.textDecorationLine || n.style.textDecoration) || '';
      if (td.includes('underline')) st.underline = true;
      if (td.includes('line-through')) st.strikeThrough = true;
    }
    document.querySelectorAll('.tb[data-cmd]').forEach(b => b.classList.toggle('on', !!st[b.dataset.cmd]));
  }
  let tbRaf = 0;
  const refreshToolbarSoon = () => { if (!tbRaf) tbRaf = requestAnimationFrame(() => { tbRaf = 0; refreshToolbar(); }); };
  document.querySelectorAll('.tbar button, .tbar .swatch').forEach(b => b.addEventListener('mousedown', e => e.preventDefault()));
  document.querySelectorAll('.tb[data-cmd]').forEach(b => { b.onclick = () => format(b.dataset.cmd); });
  // alignment (per line) and "big" formulas (\displaystyle)
  document.querySelectorAll('.tb[data-al]').forEach(b => {
    b.addEventListener('mousedown', e => e.preventDefault());
    b.onclick = () => {
      const lines = selectedLines();
      if (!lines.length) return;
      pushUndo('op');
      const v = { justifyLeft: '', justifyCenter: 'center', justifyRight: 'right', justifyFull: 'justify' }[b.dataset.al];
      lines.forEach(l => { if (v) l.style.textAlign = v; else l.style.removeProperty('text-align'); if (!l.getAttribute('style')) l.removeAttribute('style'); });
      lastKind = 'fmt'; scheduleSave(); refreshToolbar();
    };
  });
  /** The formula directly before/after a collapsed caret (ignoring the invisible caret anchor). */
  function chipBeside(side) {
    const sel = getSelection();
    if (!sel.rangeCount || !sel.isCollapsed) return null;
    let n = sel.anchorNode, off = sel.anchorOffset, cand = null;
    if (n.nodeType === 3) {
      const txt = side === 'before' ? n.data.slice(0, off) : n.data.slice(off);
      if (txt.replace(/\u200b/g, '') !== '') return null;
      cand = side === 'before' ? n.previousSibling : n.nextSibling;
    } else cand = side === 'before' ? n.childNodes[off - 1] : n.childNodes[off];
    while (cand && cand.nodeType === 1 && !cand.classList.contains('m') && (side === 'before' ? cand.lastChild : cand.firstChild)) cand = side === 'before' ? cand.lastChild : cand.firstChild;
    return cand && cand.nodeType === 1 && cand.classList.contains('m') ? cand : null;
  }
  /** Line <div>s touched by the selection (the browser's own justify skips lines holding formulas). */
  function selectedLines() {
    const sel = getSelection();
    if (!sel.rangeCount || !ed.contains(sel.anchorNode)) return [];
    const r = sel.getRangeAt(0);
    const a = lineOf(r.startContainer === ed ? ed.childNodes[r.startOffset] || ed.lastChild : r.startContainer);
    const z = lineOf(r.endContainer === ed ? ed.childNodes[Math.max(0, r.endOffset - 1)] || ed.lastChild : r.endContainer);
    if (!a || !z || a.nodeType !== 1 || z.nodeType !== 1) return [];
    if (a === z) return [a];
    const out = [];
    for (let n = a; n; n = n.nextSibling) { if (n.nodeType === 1) out.push(n); if (n === z) return out; }
    return [a];
  }
  /** Chips the toolbar should act on: the selected ones, or the one right before the caret. */
  function targetChips() {
    const sel = getSelection();
    if (!sel.rangeCount || !ed.contains(sel.anchorNode)) return [];
    const r = sel.getRangeAt(0);
    if (!r.collapsed) return [...ed.querySelectorAll('.m')].filter(c => r.intersectsNode(c));
    let n = r.startContainer, off = r.startOffset;
    let prev = n.nodeType === 3 ? (off === 0 || /^[\s\u200b]*$/.test(n.data.slice(0, off)) ? n.previousSibling : null) : n.childNodes[off - 1];
    while (prev && prev.nodeType === 1 && !prev.classList.contains('m') && prev.lastChild) prev = prev.lastChild;
    if (prev && prev.nodeType === 3 && /^[\s\u200b]*$/.test(prev.data)) prev = prev.previousSibling;
    return prev && prev.classList && prev.classList.contains('m') ? [prev] : [];
  }
  $('dsBtn').addEventListener('mousedown', e => e.preventDefault());
  $('copyFx').addEventListener('mousedown', e => e.preventDefault());
  $('copyFx').onclick = () => {
    const chip = editChip || targetChips()[0];
    if (!chip) { toast('Click a formula first, or put the cursor right after one'); return; }
    const tex = editChip ? stripDs(mfTex(editMf)) : chip.dataset.tex;
    copyText(fullTex(cleanTex(tex), !!chip.dataset.ds));
    toast('Formula copied');
    if (editMf) editMf.focus();
  };
  $('dsBtn').onclick = () => {
    if (editChip) {
      const on = !editChip.dataset.ds, t = stripDs(mfTex(editMf));
      if (on) editChip.dataset.ds = '1'; else delete editChip.dataset.ds;
      editMf.value = (on ? '\\displaystyle ' : '') + t;
      editMf.focus(); refreshToolbar(); return;
    }
    const chips = targetChips();
    if (!chips.length) { toast('Click a formula first, or put the cursor right after one'); return; }
    pushUndo('op');
    const on = !chips.every(c => c.dataset.ds);
    chips.forEach(c => setChipDs(c, on));
    lastKind = 'fmt'; scheduleSave(); refreshToolbar();
  };

  const TEXT_COLORS = [['Default', RESET_COLOR], ['Grey', '#8b8d98'], ['Red', '#e5484d'], ['Orange', '#ef5f00'], ['Yellow', '#b58a00'], ['Green', '#2b9a66'], ['Blue', '#3e63dd'], ['Purple', '#8e4ec6'], ['Pink', '#d6409f']];
  const HL_COLORS = [['None', 'transparent'], ['Yellow', 'rgba(255, 213, 0, 0.35)'], ['Green', 'rgba(48, 164, 108, 0.25)'], ['Blue', 'rgba(62, 99, 221, 0.22)'], ['Pink', 'rgba(214, 64, 159, 0.22)'], ['Orange', 'rgba(247, 107, 21, 0.25)'], ['Grey', 'rgba(139, 141, 152, 0.25)']];
  function buildPalette(box, list, cmd, swatchEl) {
    list.forEach(([name, val]) => {
      const b = document.createElement('button');
      b.className = 'swatch' + (val === RESET_COLOR || val === 'transparent' ? ' none' : '');
      b.title = name;
      if (cmd === 'foreColor') b.style.color = val === RESET_COLOR ? '' : val; else b.style.background = val === 'transparent' ? '' : val;
      b.textContent = cmd === 'foreColor' ? 'A' : '';
      b.addEventListener('mousedown', e => e.preventDefault());
      b.onclick = () => {
        format(cmd, val);
        box.classList.remove('open');
        if (swatchEl) swatchEl.style.background = val === RESET_COLOR || val === 'transparent' ? 'var(--ink3)' : val;
      };
      box.appendChild(b);
    });
  }
  buildPalette($('colorPal'), TEXT_COLORS, 'foreColor', $('colorBar'));
  buildPalette($('hlPal'), HL_COLORS, 'hiliteColor', $('hlBar'));
  $('colorBtn').onclick = () => { $('hlPal').classList.remove('open'); $('colorPal').classList.toggle('open'); };
  $('hlBtn').onclick = () => { $('colorPal').classList.remove('open'); $('hlPal').classList.toggle('open'); };
  document.addEventListener('mousedown', e => { if (!e.target.closest('.palwrap')) { $('colorPal').classList.remove('open'); $('hlPal').classList.remove('open'); } });
  document.addEventListener('selectionchange', () => { if (document.activeElement === ed) refreshToolbarSoon(); });

  // ---------------------------------------------------------------- symbol library
  const fold = s => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
  let libCache = null;
  const libC = () => libCache || (libCache = E.compile([...E.LIBRARY.map(l => ({ pat: l.pat, tex: l.tex })), ...E.DEFAULT_RULES]));
  const sampleOf = (pat, tex) => (tex || '').includes('#R1') ? pat.replace('#1', 'a,b;c,d') : E.sampleFor(pat);
  function renderLibrary() {
    const box = $('libList');
    const q = fold($('libFilter').value.trim());
    box.innerHTML = '';
    const using = new Set(rules.map(r => r.pat.replace(/\s+/g, '')));
    let group = null, n = 0;
    E.LIBRARY.forEach(l => {
      if (q && !fold(l.n + ' ' + l.k + ' ' + l.pat + ' ' + l.tex + ' ' + l.g).includes(q)) return;
      if (l.g !== group) { group = l.g; const h = document.createElement('div'); h.className = 'libgroup'; h.textContent = group; box.appendChild(h); }
      const card = document.createElement('div');
      card.className = 'libitem';
      card.innerHTML = '<div class="libsym"></div><div class="libtxt"><div class="libname"></div><code class="libpat"></code></div><button class="btn sm libadd"></button>';
      const sym = card.querySelector('.libsym');
      renderTex(sym, E.translateAll(sampleOf(l.pat, l.tex), libC()).tex, false);
      card.querySelector('.libname').textContent = l.n;
      card.querySelector('.libpat').textContent = 'type  ' + l.pat;
      const btn = card.querySelector('.libadd');
      const added = using.has(l.pat.replace(/\s+/g, ''));
      btn.textContent = added ? '✓ Added' : '＋ Add';
      btn.classList.toggle('ghost', added);
      btn.disabled = added;
      btn.onclick = () => {
        rules.unshift({ pat: l.pat, tex: l.tex, on: true });
        rulesChanged(); renderLibrary();
        toast('Added. Type ' + l.pat);
      };
      box.appendChild(card); n++;
    });
    if (!n) box.innerHTML = '<div class="libempty">No match. You can add it yourself under Your rules.</div>';
  }
  $('libFilter').oninput = renderLibrary;
  function showTab(t) {
    document.querySelectorAll('.dtab').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
    $('tabRules').hidden = t !== 'rules';
    $('tabLib').hidden = t !== 'lib';
    if (t === 'lib') { renderLibrary(); setTimeout(() => $('libFilter').focus(), 50); } else renderRules();
  }
  document.querySelectorAll('.dtab').forEach(b => { b.onclick = () => showTab(b.dataset.tab); });

  // ---------------------------------------------------------------- top bar / theme
  $('title').addEventListener('input', scheduleSave);
  $('title').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ed.focus(); } });
  $('newDoc').onclick = () => {
    saveNow();
    const d = { id: uid(), title: '', updated: Date.now(), lines: [[]] };
    docs.push(d); persist(d); openDoc(d.id);
    $('title').focus();
  };
  $('copyTex').onclick = () => { copyText(toLatexBody(serialize())); toast('Draft copied as LaTeX'); };
  document.addEventListener('mousedown', e => { if (!e.target.closest('.menuwrap')) $('exportMenu').classList.remove('open'); });
  $('exportBtn').onclick = () => $('exportMenu').classList.toggle('open');
  $('exportMenu').onclick = e => {
    const x = e.target.dataset.x; if (!x) return;
    saveNow();
    const lines = serialize();
    if (x === 'tex') download(fileName('tex'), toTexFile(curDoc().title, lines));
    if (x === 'md') download(fileName('md'), (curDoc().title ? '# ' + curDoc().title + '\n\n' : '') + toMarkdown(lines).replace(/([^\n])\n(?=[^\n])/g, '$1  \n'));
    $('exportMenu').classList.remove('open');
  };
  function applyTheme() {
    document.documentElement.classList.toggle('dark', settings.theme === 'dark');
    $('themeIco').textContent = settings.theme === 'dark' ? '☀' : '☾';
    $('themeLabel').textContent = settings.theme === 'dark' ? 'Light mode' : 'Dark mode';
  }
  $('toggleTheme').onclick = () => { settings.theme = settings.theme === 'dark' ? 'light' : 'dark'; store.set('settings', settings); applyTheme(); };
  document.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key === '/') { e.preventDefault(); drawer.classList.contains('open') ? closeRules() : openRules(); }
    if (e.key === 'Escape' && drawer.classList.contains('open')) closeRules();
  });
  // beforeunload alone is not reliable in Safari or when the machine goes to sleep
  ['beforeunload', 'pagehide'].forEach(t => window.addEventListener(t, saveNow));
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  // ---------------------------------------------------------------- boot
  if (!APPLE) document.querySelectorAll('[title], .hint kbd, .sidebtn .ico').forEach(el => { if (el.title) el.title = keys(el.title); if (!el.children.length && el.textContent.includes('⌘')) el.textContent = keys(el.textContent); });
  applyTheme();
  applyFont();
  openDoc(curId);
  docs.forEach(d => { if (d.lines && !store.get(docKey(d.id), null)) persist(d); });
  persist();
  // caret at the end of the document
  setTimeout(() => {
    ed.focus();
    const last = ed.lastChild;
    if (last) { const r = document.createRange(); r.selectNodeContents(last); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  }, 30);
  (window.requestIdleCallback || (f => setTimeout(f, 400)))(() => loadMF().catch(() => {}));
  window.DL = { serialize, toLatexBody, get rules() { return rules; } };
})();
