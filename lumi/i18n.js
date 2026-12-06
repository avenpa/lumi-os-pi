// Two languages (ko default, en). Loaded before the other scripts (before app.js). Strings use L(ko, en); static HTML uses the data-en / data-en-ph / data-en-aria / data-en-title attributes.
// Initial language: localStorage['lumi-lang'] -> cookie lang -> browser language. Once setup.lang is set it wins and apps.js applies it through set().
(() => {
  const ok = l => (l === 'ko' || l === 'en' ? l : '');
  const ls = (() => {
    try {
      return ok(localStorage.getItem('lumi-lang'));
    } catch {
      return '';
    }
  })();
  const ck = ok((/(?:^|;\s*)lang=(ko|en)(?:;|$)/.exec(document.cookie) || [])[1]);
  const ATTRS = [
      ['enPh', 'koPh', 'placeholder'],
      ['enAria', 'koAria', 'aria-label'],
      ['enTitle', 'koTitle', 'title'],
    ],
    SEL = '[data-en],[data-en-ph],[data-en-aria],[data-en-title]';
  const I = (window.I18N = {
    lang: ls || ck || (/^en/i.test(navigator.language || '') ? 'en' : 'ko'),
    explicit: !!(ls || ck), // true if the user chose a language (rather than it being guessed from the browser)
    get loc() {
      return this.lang === 'en' ? 'en-US' : 'ko-KR';
    }, // locale passed to toLocale*String
    time(d, o = { hour: 'numeric', minute: '2-digit' }) {
      return new Date(d).toLocaleTimeString(this.loc, o).replace(/ /g, ' ');
    }, // English renders as "3:05 PM"
    date(d, o) {
      return new Date(d).toLocaleDateString(this.loc, o);
    },
    set(l) {
      l = ok(l);
      if (!l) return;
      this.lang = l;
      this.explicit = true;
      try {
        localStorage.setItem('lumi-lang', l);
      } catch {}
      this.apply(document);
      dispatchEvent(new CustomEvent('lumi-lang', { detail: l })); // views that need to redraw listen for this event
    },
    apply(root = document) {
      const en = this.lang === 'en';
      if (root === document) document.documentElement.lang = this.lang;
      const all = root.querySelectorAll ? [...(root.matches?.(SEL) ? [root] : []), ...root.querySelectorAll(SEL)] : [];
      for (const e of all) {
        for (const [key, ko, attr] of ATTRS) {
          // the original Korean value is kept in data-ko* and restored when switching back
          if (e.dataset[key] == null) continue;
          if (e.dataset[ko] == null) e.dataset[ko] = e.getAttribute(attr) ?? '';
          e.setAttribute(attr, en ? e.dataset[key] : e.dataset[ko]);
        }
        if (e.dataset.en == null) continue;
        // Text: replace it whole if there are no child elements; otherwise (e.g. text beside an icon) replace only the first non-empty text node
        const n = e.children.length
          ? [...e.childNodes].find(x => x.nodeType === 3 && x.data.trim())
          : e.firstChild || e.appendChild(document.createTextNode(''));
        if (!n || n.nodeType !== 3) continue;
        if (e.dataset.ko == null) e.dataset.ko = n.data;
        const [, a = '', , z = ''] = /^(\s*)([\s\S]*?)(\s*)$/.exec(e.dataset.ko) || [];
        n.data = en ? a + e.dataset.en + z : e.dataset.ko;
      }
    },
  });
  window.L = (ko, en) => (I.lang === 'en' && en != null ? en : ko);
  const go = () => I.lang === 'en' && I.apply(document); // in Korean the HTML is already Korean, nothing to do
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', go) : go();
})();
