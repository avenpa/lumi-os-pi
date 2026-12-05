// pango for the web: a PangoLayout only holds settings; line breaking and measuring are done by canvas.js (LC.lay) with browser fonts (redone only when something changed)
#include <pango/pangocairo.h>
#include <emscripten.h>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <string>

EM_JS(void, lc_lay, (int id, const char* s, const char* fam, double size, int weight, double ls, double width, int height, int ell, int align, double spacing, int tnum, double* out),
      { LC.lay(id, UTF8ToString(s), UTF8ToString(fam), size, weight, ls, width, height, ell, align, spacing, tnum, out); });
EM_JS(void, lc_lay_free, (int id), { LC.layFree(id); });
void webShowLayout(cairo_t* c, int lid, const double ext[4]);

enum { G_CTX = 1, G_LAYOUT };
struct GObj { int kind, ref = 1; };
struct _PangoContext : GObj { PangoMatrix m = PANGO_MATRIX_INIT; bool hasM = false; };
struct _PangoFontDescription { std::string fam = "Pretendard"; double size = 12 * PANGO_SCALE; int weight = 400; };
struct _PangoAttribute { int kind; int v; std::string s; };
struct _PangoAttrList { int ls = 0, weight = -1; bool tnum = false; };
struct _PangoLayout : GObj {
  int id; PangoContext* ctx; std::string text, fam = "Pretendard"; double size = 12; int weight = 400; double ls = 0; int width = -1, height = -1, ell = 0, align = 0, spacing = 0; bool tnum = false, dirty = true;
  // logical x y w h, ink x y w h, line count (user space)
  double ext[9] = {};
};
static int nextId = 1;
static void lay(PangoLayout* l) {
  if (!l->dirty) return;
  lc_lay(l->id, l->text.c_str(), l->fam.c_str(), l->size, l->weight, l->ls, l->width < 0 ? -1 : l->width / double(PANGO_SCALE), l->height, l->ell, l->align, l->spacing / double(PANGO_SCALE), l->tnum, l->ext);
  l->dirty = false;
}
// a late-arriving font changes sizes (canvas.js): remeasure all layouts
static _PangoLayout* all[1 << 16]; static int allN = 0;
extern "C" EMSCRIPTEN_KEEPALIVE void webRelayoutAll() { for (int i = 0; i < allN; i++) if (all[i]) all[i]->dirty = true; }

extern "C" {
void g_error_free(GError* e) { if (e) { free(e->message); delete e; } }
gpointer g_object_ref(gpointer o) { if (o) ((GObj*)o)->ref++; return o; }
void g_object_unref(gpointer o) {
  GObj* g = (GObj*)o; if (!g || --g->ref > 0) return;
  if (g->kind == G_LAYOUT) { auto* l = (PangoLayout*)g; lc_lay_free(l->id); for (int i = 0; i < allN; i++) if (all[i] == l) { all[i] = all[--allN]; all[allN] = nullptr; break; } g_object_unref(l->ctx); delete l; }
  else if (g->kind == G_CTX) delete (PangoContext*)g;
}
PangoContext* pango_cairo_create_context(cairo_t*) { auto* p = new _PangoContext; p->kind = G_CTX; return p; }
void pango_cairo_context_set_font_options(PangoContext*, const cairo_font_options_t*) {}
const PangoMatrix* pango_context_get_matrix(PangoContext* p) { return p->hasM ? &p->m : nullptr; }
void pango_context_set_matrix(PangoContext* p, const PangoMatrix* m) { if (m) { p->m = *m; p->hasM = true; } else p->hasM = false; }
PangoLayout* pango_layout_new(PangoContext* p) {
  auto* l = new _PangoLayout; l->kind = G_LAYOUT; l->id = nextId++; l->ctx = (PangoContext*)g_object_ref(p);
  if (allN < (1 << 16)) all[allN++] = l; return l;
}
PangoLayout* pango_cairo_create_layout(cairo_t* c) { PangoContext* p = pango_cairo_create_context(c); PangoLayout* l = pango_layout_new(p); g_object_unref(p); return l; }
PangoContext* pango_layout_get_context(PangoLayout* l) { return l->ctx; }
// no hinting: the user-space size is the same even if the transform changes
void pango_cairo_update_layout(cairo_t*, PangoLayout*) {}
void pango_cairo_show_layout(cairo_t* c, PangoLayout* l) { lay(l); webShowLayout(c, l->id, l->ext); }

PangoFontDescription* pango_font_description_new(void) { return new _PangoFontDescription; }
PangoFontDescription* pango_font_description_from_string(const char* s) { // "Family, Family2 12px" | "Family 12"
  auto* d = new _PangoFontDescription; std::string t = s; size_t sp = t.rfind(' ');
  if (sp != std::string::npos) { std::string n = t.substr(sp + 1); bool px = n.size() > 2 && n.compare(n.size() - 2, 2, "px") == 0; double v = atof(n.c_str()); if (v > 0) { d->size = v * PANGO_SCALE * (px ? 1 : 96.0 / 72); d->fam = t.substr(0, sp); } }
  return d;
}
void pango_font_description_set_family(PangoFontDescription* d, const char* f) { d->fam = f; }
void pango_font_description_set_absolute_size(PangoFontDescription* d, double size) { d->size = size; }
void pango_font_description_set_weight(PangoFontDescription* d, PangoWeight w) { d->weight = w; }
void pango_font_description_free(PangoFontDescription* d) { delete d; }

void pango_layout_set_font_description(PangoLayout* l, const PangoFontDescription* d) { l->fam = d->fam; l->size = d->size / PANGO_SCALE; l->weight = d->weight; l->dirty = true; }
void pango_layout_set_text(PangoLayout* l, const char* s, int len) { l->text = len < 0 ? std::string(s) : std::string(s, len); l->dirty = true; }
const char* pango_layout_get_text(PangoLayout* l) { return l->text.c_str(); }
void pango_layout_set_width(PangoLayout* l, int w) { if (w != l->width) { l->width = w; l->dirty = true; } }
void pango_layout_set_height(PangoLayout* l, int h) { if (h != l->height) { l->height = h; l->dirty = true; } }
void pango_layout_set_wrap(PangoLayout* l, PangoWrapMode) {}
void pango_layout_set_ellipsize(PangoLayout* l, PangoEllipsizeMode e) { if (e != l->ell) { l->ell = e; l->dirty = true; } }
void pango_layout_set_alignment(PangoLayout* l, PangoAlignment a) { if (a != l->align) { l->align = a; l->dirty = true; } }
void pango_layout_set_spacing(PangoLayout* l, int s) { if (s != l->spacing) { l->spacing = s; l->dirty = true; } }
void pango_layout_set_attributes(PangoLayout* l, PangoAttrList* a) {
  l->ls = a ? a->ls / double(PANGO_SCALE) : 0; l->tnum = a && a->tnum; if (a && a->weight > 0) l->weight = a->weight; l->dirty = true;
}
void pango_layout_get_extents(PangoLayout* l, PangoRectangle* ink, PangoRectangle* lg) {
  lay(l); auto P = [](double v) { return int(std::lround(v * PANGO_SCALE)); };
  if (lg) *lg = {P(l->ext[0]), P(l->ext[1]), P(l->ext[2]), P(l->ext[3])};
  if (ink) *ink = {P(l->ext[4]), P(l->ext[5]), P(l->ext[6]), P(l->ext[7])};
}
void pango_layout_get_pixel_size(PangoLayout* l, int* w, int* h) { lay(l); if (w) *w = int(std::ceil(l->ext[0] + l->ext[2]) - std::floor(l->ext[0])); if (h) *h = int(std::ceil(l->ext[3])); }
int pango_layout_get_line_count(PangoLayout* l) { lay(l); return int(l->ext[8]); }

PangoAttrList* pango_attr_list_new(void) { return new _PangoAttrList; }
void pango_attr_list_insert(PangoAttrList* a, PangoAttribute* x) {
  if (x->kind == 1) a->ls = x->v; else if (x->kind == 2) a->weight = x->v; else if (x->kind == 3 && x->s.find("tnum") != std::string::npos) a->tnum = true; delete x;
}
void pango_attr_list_unref(PangoAttrList* a) { delete a; }
PangoAttribute* pango_attr_letter_spacing_new(int s) { return new _PangoAttribute{1, s, ""}; }
PangoAttribute* pango_attr_weight_new(PangoWeight w) { return new _PangoAttribute{2, int(w), ""}; }
PangoAttribute* pango_attr_font_features_new(const char* f) { return new _PangoAttribute{3, 0, f}; }
}
