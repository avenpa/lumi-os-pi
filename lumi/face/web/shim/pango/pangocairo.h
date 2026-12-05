// pango for the web (only what the device screen code uses): line breaking, measuring and drawing are done by canvas.js with browser fonts. Implementation in web/pango_web.cpp
#pragma once
#include <cairo.h>
#include <stddef.h>
#ifdef __cplusplus
extern "C" {
#endif
typedef void* gpointer; typedef int gboolean; typedef char gchar; typedef unsigned long gulong;
typedef struct _GError { int domain, code; char* message; } GError;
void g_error_free(GError* e);
gpointer g_object_ref(gpointer o);
void g_object_unref(gpointer o);

#define PANGO_SCALE 1024
#define PANGO_PIXELS(d) (((int)(d) + 512) >> 10)
typedef struct _PangoContext PangoContext;
typedef struct _PangoLayout PangoLayout;
typedef struct _PangoFontDescription PangoFontDescription;
typedef struct _PangoAttrList PangoAttrList;
typedef struct _PangoAttribute PangoAttribute;
typedef struct _PangoRectangle { int x, y, width, height; } PangoRectangle;
typedef struct _PangoMatrix { double xx, xy, yx, yy, x0, y0; } PangoMatrix;
#define PANGO_MATRIX_INIT {1., 0., 0., 1., 0., 0.}
typedef enum { PANGO_ALIGN_LEFT, PANGO_ALIGN_CENTER, PANGO_ALIGN_RIGHT } PangoAlignment;
typedef enum { PANGO_WRAP_WORD, PANGO_WRAP_CHAR, PANGO_WRAP_WORD_CHAR } PangoWrapMode;
typedef enum { PANGO_ELLIPSIZE_NONE, PANGO_ELLIPSIZE_START, PANGO_ELLIPSIZE_MIDDLE, PANGO_ELLIPSIZE_END } PangoEllipsizeMode;
typedef enum { PANGO_WEIGHT_THIN = 100, PANGO_WEIGHT_LIGHT = 300, PANGO_WEIGHT_NORMAL = 400, PANGO_WEIGHT_MEDIUM = 500, PANGO_WEIGHT_SEMIBOLD = 600, PANGO_WEIGHT_BOLD = 700, PANGO_WEIGHT_HEAVY = 900 } PangoWeight;

PangoContext* pango_cairo_create_context(cairo_t* c);
void pango_cairo_context_set_font_options(PangoContext* p, const cairo_font_options_t* o);
const PangoMatrix* pango_context_get_matrix(PangoContext* p);
void pango_context_set_matrix(PangoContext* p, const PangoMatrix* m);
PangoLayout* pango_layout_new(PangoContext* p);
PangoLayout* pango_cairo_create_layout(cairo_t* c);
PangoContext* pango_layout_get_context(PangoLayout* l);
void pango_cairo_update_layout(cairo_t* c, PangoLayout* l);
void pango_cairo_show_layout(cairo_t* c, PangoLayout* l);

PangoFontDescription* pango_font_description_new(void);
PangoFontDescription* pango_font_description_from_string(const char* s);
void pango_font_description_set_family(PangoFontDescription* d, const char* f);
void pango_font_description_set_absolute_size(PangoFontDescription* d, double size);
void pango_font_description_set_weight(PangoFontDescription* d, PangoWeight w);
void pango_font_description_free(PangoFontDescription* d);

void pango_layout_set_font_description(PangoLayout* l, const PangoFontDescription* d);
void pango_layout_set_text(PangoLayout* l, const char* s, int len);
const char* pango_layout_get_text(PangoLayout* l);
void pango_layout_set_width(PangoLayout* l, int w);
void pango_layout_set_height(PangoLayout* l, int h);
void pango_layout_set_wrap(PangoLayout* l, PangoWrapMode w);
void pango_layout_set_ellipsize(PangoLayout* l, PangoEllipsizeMode e);
void pango_layout_set_alignment(PangoLayout* l, PangoAlignment a);
void pango_layout_set_spacing(PangoLayout* l, int s);
void pango_layout_set_attributes(PangoLayout* l, PangoAttrList* a);
void pango_layout_get_extents(PangoLayout* l, PangoRectangle* ink, PangoRectangle* logical);
void pango_layout_get_pixel_size(PangoLayout* l, int* w, int* h);
int pango_layout_get_line_count(PangoLayout* l);

PangoAttrList* pango_attr_list_new(void);
void pango_attr_list_insert(PangoAttrList* a, PangoAttribute* x);
void pango_attr_list_unref(PangoAttrList* a);
PangoAttribute* pango_attr_letter_spacing_new(int s);
PangoAttribute* pango_attr_weight_new(PangoWeight w);
PangoAttribute* pango_attr_font_features_new(const char* f);
#ifdef __cplusplus
}
#endif
