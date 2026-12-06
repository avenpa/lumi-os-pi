// Browser side of the web cairo and pango (window.LC): paints onto Canvas 2D per canvas id. Called from C++ (cairo_web.cpp, pango_web.cpp).
// A path is a float64 array (device coordinates): 0 x y move · 1 x y line · 2 x1 y1 x2 y2 x3 y3 curve · 3 close
(() => {
  // id -> {cv, x (2d context), fmt}
  const C = [null],
    free = [];
  const H = () => Module.HEAPF64,
    U8 = () => Module.HEAPU8;
  const mk = (w, h) => {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(Math.max(1, w), Math.max(1, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, w);
    c.height = Math.max(1, h);
    return c;
  };
  const path = (p, n) => {
    const f = H(),
      P = new Path2D();
    let i = p >> 3;
    const e = i + n;
    while (i < e) {
      const op = f[i];
      if (op === 0) {
        P.moveTo(f[i + 1], f[i + 2]);
        i += 3;
      } else if (op === 1) {
        P.lineTo(f[i + 1], f[i + 2]);
        i += 3;
      } else if (op === 2) {
        P.bezierCurveTo(f[i + 1], f[i + 2], f[i + 3], f[i + 4], f[i + 5], f[i + 6]);
        i += 7;
      } else {
        P.closePath();
        i += 1;
      }
    }
    return P;
  };
  const col = (r, g, b, a) =>
    `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${Math.max(0, Math.min(1, a))})`;
  const mat = m => {
    const f = H(),
      i = m >> 3;
    return [f[i], f[i + 1], f[i + 2], f[i + 3], f[i + 4], f[i + 5]];
  }; // cairo xx yx xy yy x0 y0 = canvas a b c d e f
  const LC = (window.LC = {
    C,
    // desynchronized (low-latency canvas) is not used: it shows a frame that is still being drawn and flickers (Chrome on Windows and Android)
    bind(canvas) {
      const x = canvas.getContext('2d', { alpha: false });
      C.push({ cv: canvas, x, fmt: 1 });
      return C.length - 1;
    },
    make(w, h, fmt) {
      const cv = mk(w, h),
        x = cv.getContext('2d');
      if (fmt === 1) {
        x.fillStyle = '#000';
        x.fillRect(0, 0, w, h);
      }
      const o = { cv, x, fmt };
      if (free.length) {
        const id = free.pop();
        C[id] = o;
        return id;
      }
      C.push(o);
      return C.length - 1;
    },
    free(id) {
      const o = C[id];
      if (!o) return;
      o.cv.width = o.cv.height = 1;
      C[id] = null;
      free.push(id);
    },
    save(id) {
      C[id].x.save();
    },
    restore(id) {
      C[id].x.restore();
    },
    clip(id, p, n) {
      const x = C[id].x;
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.clip(path(p, n));
    },
    fillSolid(id, p, n, r, g, b, a) {
      if (a <= 0) return;
      const x = C[id].x;
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.globalAlpha = 1;
      x.fillStyle = col(r, g, b, a);
      x.fill(path(p, n));
    },
    fillLinear(id, p, n, x0, y0, x1, y1, st, ns, a) {
      const x = C[id].x,
        f = H();
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.globalAlpha = Math.max(0, Math.min(1, a));
      const g = x.createLinearGradient(x0, y0, x1, y1);
      for (let k = 0, i = st >> 3; k < ns; k++, i += 5)
        g.addColorStop(Math.max(0, Math.min(1, f[i])), col(f[i + 1], f[i + 2], f[i + 3], f[i + 4]));
      x.fillStyle = g;
      x.fill(path(p, n));
      x.globalAlpha = 1;
    },
    stroke(id, p, n, m, lw, cap, join, r, g, b, a) {
      if (a <= 0) return;
      const x = C[id].x;
      x.setTransform(...mat(m));
      x.globalAlpha = 1;
      x.lineWidth = lw;
      x.lineCap = ['butt', 'round', 'square'][cap];
      x.lineJoin = ['miter', 'round', 'bevel'][join];
      x.strokeStyle = col(r, g, b, a);
      x.stroke(path(p, n));
    },
    image(id, p, n, src, m, a, smooth) {
      const x = C[id].x,
        s = C[src];
      if (!s) return;
      x.save();
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.clip(path(p, n));
      x.setTransform(...mat(m));
      x.globalAlpha = Math.max(0, Math.min(1, a));
      x.imageSmoothingEnabled = !!smooth;
      if (smooth) x.imageSmoothingQuality = 'high';
      x.drawImage(s.cv, 0, 0);
      x.restore();
    },
    mask(id, mk2, dx, dy, r, g, b, a) {
      const s = C[mk2];
      if (!s) return;
      const t = LC.tmp(s.cv.width, s.cv.height);
      t.x.globalCompositeOperation = 'copy';
      t.x.fillStyle = col(r, g, b, a);
      t.x.fillRect(0, 0, s.cv.width, s.cv.height);
      t.x.globalCompositeOperation = 'destination-in';
      t.x.drawImage(s.cv, 0, 0);
      t.x.globalCompositeOperation = 'source-over';
      const x = C[id].x;
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.globalAlpha = 1;
      x.drawImage(t.cv, 0, 0, s.cv.width, s.cv.height, dx, dy, s.cv.width, s.cv.height);
    },
    tmp(w, h) {
      let t = LC._t;
      if (!t || t.cv.width < w || t.cv.height < h) {
        const cv = mk(Math.max(w, t ? t.cv.width : 0), Math.max(h, t ? t.cv.height : 0));
        t = LC._t = { cv, x: cv.getContext('2d') };
      }
      t.x.setTransform(1, 0, 0, 1, 0, 0);
      t.x.clearRect(0, 0, w, h);
      return t;
    },
    textPath(id, s, size, weight, m, r, g, b, a) {
      const x = C[id].x;
      x.setTransform(...mat(m));
      x.globalAlpha = 1;
      x.font = `${weight} ${size}px ${LC.fam('Pretendard')}`;
      x.fillStyle = col(r, g, b, a);
      x.textBaseline = 'alphabetic';
      x.fillText(s, 0, 0);
    },
    upload(id, d, w, h, stride, fmt) {
      const o = C[id],
        u = U8(),
        im = new ImageData(w, h),
        q = im.data;
      for (let y = 0; y < h; y++) {
        let si = d + y * stride,
          di = y * w * 4;
        if (fmt === 2)
          for (let k = 0; k < w; k++, di += 4) {
            q[di] = q[di + 1] = q[di + 2] = 0;
            q[di + 3] = u[si + k];
          }
        else
          for (let k = 0; k < w; k++, si += 4, di += 4) {
            const A = fmt === 1 ? 255 : u[si + 3];
            const f = A ? 255 / A : 0;
            q[di] = fmt === 1 ? u[si + 2] : u[si + 2] * f;
            q[di + 1] = fmt === 1 ? u[si + 1] : u[si + 1] * f;
            q[di + 2] = fmt === 1 ? u[si] : u[si] * f;
            q[di + 3] = A;
          }
      }
      o.x.save();
      o.x.setTransform(1, 0, 0, 1, 0, 0);
      o.x.putImageData(im, 0, 0);
      o.x.restore();
    },
    download(id, d, w, h, stride, fmt) {
      const o = C[id],
        u = U8(),
        q = o.x.getImageData(0, 0, w, h).data;
      for (let y = 0; y < h; y++) {
        let si = y * w * 4,
          di = d + y * stride;
        if (fmt === 2) for (let k = 0; k < w; k++, si += 4) u[di + k] = q[si + 3];
        else
          for (let k = 0; k < w; k++, si += 4, di += 4) {
            const A = fmt === 1 ? 255 : q[si + 3],
              f = A / 255;
            u[di] = q[si + 2] * f;
            u[di + 1] = q[si + 1] * f;
            u[di + 2] = q[si] * f;
            u[di + 3] = A;
          }
      }
    },
    // downscale to 1/4 and scale back up, twice (the browser upscales smoothly): gives the same result in browsers without a blur filter (Safari)
    blur(id, x0, y0, x1, y1, p, n, a) {
      const o = C[id],
        X = Math.max(0, Math.floor(x0)),
        Y = Math.max(0, Math.floor(y0)),
        W = Math.min(o.cv.width, Math.ceil(x1)) - X,
        Hh = Math.min(o.cv.height, Math.ceil(y1)) - Y;
      if (W < 8 || Hh < 8) return;
      const sw = Math.ceil(W / 8),
        sh = Math.ceil(Hh / 8),
        t = LC.tmp(W, Hh);
      t.x.imageSmoothingEnabled = true;
      t.x.imageSmoothingQuality = 'high';
      t.x.drawImage(o.cv, X, Y, W, Hh, 0, 0, sw * 2, sh * 2);
      t.x.drawImage(t.cv, 0, 0, sw * 2, sh * 2, 0, 0, sw, sh);
      t.x.drawImage(t.cv, 0, 0, sw, sh, 0, 0, sw * 2, sh * 2);
      const x = o.x;
      x.save();
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.clip(path(p, n));
      x.globalAlpha = Math.max(0, Math.min(1, a));
      x.imageSmoothingEnabled = true;
      x.imageSmoothingQuality = 'high';
      x.drawImage(t.cv, 0, 0, sw * 2, sh * 2, X, Y, W, Hh);
      x.restore();
    },

    // ---- text: line breaking (between words and between Hangul/Han characters, never at U+2060), ellipsis, alignment. Sizes in user space.
    L: new Map(),
    mx: null,
    fam(f) {
      return /mono/i.test(f)
        ? '"DejaVu Sans Mono", ui-monospace, monospace'
        : '"Pretendard Variable", Pretendard, system-ui, sans-serif';
    },
    font(size, weight, fam) {
      return `${weight} ${size}px ${LC.fam(fam)}`;
    },
    metrics(font) {
      const k = LC._fm || (LC._fm = new Map());
      let v = k.get(font);
      if (v) return v;
      const x = LC.mx;
      x.font = font;
      const m = x.measureText('Hg한');
      v = {
        a: m.fontBoundingBoxAscent ?? m.actualBoundingBoxAscent * 1.1,
        d: m.fontBoundingBoxDescent ?? m.actualBoundingBoxDescent * 1.3,
      };
      k.set(font, v);
      return v;
    },
    lay(id, s, fam, size, weight, ls, width, height, ell, align, spacing, tnum, out) {
      if (!LC.mx) LC.mx = mk(4, 4).getContext('2d');
      const x = LC.mx,
        font = LC.font(size, weight, fam);
      x.font = font;
      if ('letterSpacing' in x) x.letterSpacing = ls ? ls + 'px' : '0px';
      LC.want(font, s);
      const W = t => (t ? x.measureText(t).width - (ls && 'letterSpacing' in x ? ls : 0) : 0);
      const isWide = c => {
        const k = c.codePointAt(0);
        return (
          (k >= 0xac00 && k <= 0xd7a3) ||
          (k >= 0x3040 && k <= 0x30ff) ||
          (k >= 0x4e00 && k <= 0x9fff) ||
          (k >= 0x1100 && k <= 0x11ff) ||
          (k >= 0x3130 && k <= 0x318f)
        );
      };
      const lines = [],
        paras = s.split('\n'),
        maxL = height < 0 ? -height : height > 0 ? Math.max(1, Math.floor(height / 1024 / (size * 1.2))) : 0;
      let cut = false;
      for (let pi = 0; pi < paras.length; pi++) {
        const g = Array.from(paras[pi]);
        let start = 0;
        if (width < 0 || (ell && height === -1)) {
          lines.push(g.join(''));
          if (width >= 0 && ell && W(g.join('')) > width) lines[lines.length - 1] = { el: g.join('') };
          continue;
        }
        while (start < g.length || (start === 0 && g.length === 0)) {
          if (g.length === 0) {
            lines.push('');
            break;
          }
          let best = -1,
            end = start,
            lastFit = start;
          for (let i = start + 1; i <= g.length; i++) {
            const brk =
              i === g.length ||
              (g[i - 1] === ' ' && g[i] !== ' ') ||
              ((isWide(g[i - 1]) || isWide(g[i])) &&
                g[i] !== '\u2060' &&
                g[i - 1] !== '\u2060' &&
                g[i] !== ' ' &&
                !/[.,!?)\]}…%:;'"」』、。]/.test(g[i])) ||
              (g[i - 1] === '-' && g[i] !== ' ');
            const t = g.slice(start, i).join('').replace(/ +$/, '');
            if (W(t) <= width + 0.01) {
              lastFit = i;
              if (brk) best = i;
            } else break;
            end = i;
          }
          // a word longer than the box is broken between characters (WORD_CHAR)
          let stop = best > start ? best : lastFit > start ? lastFit : start + 1;
          if (stop >= g.length) stop = g.length;
          lines.push(g.slice(start, stop).join('').replace(/ +$/, ''));
          start = stop;
          while (g[start] === ' ') start++;
          if (start >= g.length) break;
        }
      }
      if (maxL && lines.length > maxL) {
        lines.length = maxL;
        cut = true;
      }
      const ellip = t => {
        if (ell === 0 || width < 0) return t;
        const gg = Array.from(t);
        if (W(t) <= width) return t;
        if (ell === 1) {
          let k = 0;
          while (k < gg.length && W('…' + gg.slice(k).join('')) > width) k++;
          return '…' + gg.slice(k).join('');
        }
        let k = gg.length;
        while (k > 0 && W(gg.slice(0, k).join('').replace(/ +$/, '') + '…') > width) k--;
        return gg.slice(0, k).join('').replace(/ +$/, '') + '…';
      };
      const L = lines.map((t, i) =>
        typeof t === 'object'
          ? ellip(t.el)
          : cut && i === lines.length - 1 && ell
            ? ellip(t + (W(t + '…') > width ? '' : '…'))
            : t
      );
      if (cut && ell && L.length) {
        const last = L[L.length - 1];
        if (!last.endsWith('…')) L[L.length - 1] = ellip(last + '…');
      }
      const fm = LC.metrics(font),
        lh = fm.a + fm.d,
        ws = L.map(W),
        maxW = Math.max(0, ...ws),
        box = width >= 0 ? width : maxW;
      const xs = ws.map(w => (align === 1 ? (box - w) / 2 : align === 2 ? box - w : 0)),
        n = Math.max(1, L.length),
        h = n * lh + (n - 1) * spacing;
      const lx = L.length ? Math.min(...xs) : 0,
        lw = L.length ? Math.max(...xs.map((v, i) => v + ws[i])) - lx : 0;
      LC.L.set(id, { L, xs, lh, sp: spacing, a: fm.a, font, ls });
      const f = H(),
        o = out >> 3;
      f[o] = lx;
      f[o + 1] = 0;
      f[o + 2] = lw;
      f[o + 3] = h;
      f[o + 4] = lx;
      f[o + 5] = 0;
      f[o + 6] = lw;
      f[o + 7] = h;
      f[o + 8] = n;
    },
    layFree(id) {
      LC.L.delete(id);
    },
    text(id, lid, m, ux, uy, r, g, b, a) {
      const l = LC.L.get(lid);
      if (!l || a <= 0) return;
      const x = C[id].x;
      x.setTransform(...mat(m));
      x.globalAlpha = 1;
      x.font = l.font;
      if ('letterSpacing' in x) x.letterSpacing = l.ls ? l.ls + 'px' : '0px';
      x.fillStyle = col(r, g, b, a);
      x.textBaseline = 'alphabetic';
      for (let i = 0; i < l.L.length; i++)
        x.fillText(l.L[i].replace(/\u2060/g, ''), ux + l.xs[i], uy + i * (l.lh + l.sp) + l.a);
      if ('letterSpacing' in x) x.letterSpacing = '0px';
    },

    // ---- glyphs whose font has not arrived: when loaded, tell C++ to remeasure all layouts and redraw the whole screen
    wantQ: new Set(),
    want(font, s) {
      if (!document.fonts || !s) return;
      try {
        if (document.fonts.check(font, s)) return;
      } catch {
        return;
      }
      const k = font + '\u0000' + s;
      if (LC.wantQ.has(k)) return;
      LC.wantQ.add(k);
      // several font pieces may arrive separately; remeasure once so text does not flicker on every piece
      document.fonts
        .load(font, s)
        .then(() => {
          if (!LC._fc)
            LC._fc = setTimeout(() => {
              LC._fc = 0;
              LC._fm = null;
              if (Module._webFontsChanged) Module._webFontsChanged();
            }, 120);
        })
        .catch(() => {});
    },
  });
})();
