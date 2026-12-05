// cairo for the web (WebAssembly): only the functions the device screen code uses, drawn on a browser canvas (Canvas 2D). Implementation in web/cairo_web.cpp + web/canvas.js
#pragma once
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
typedef struct _cairo cairo_t;
typedef struct _cairo_surface cairo_surface_t;
typedef struct _cairo_pattern cairo_pattern_t;
typedef struct _cairo_font_options { int hint; } cairo_font_options_t;
typedef struct _cairo_path cairo_path_t;
typedef struct _cairo_matrix { double xx, yx, xy, yy, x0, y0; } cairo_matrix_t;
typedef struct _cairo_user_data_key { int unused; } cairo_user_data_key_t;
typedef void (*cairo_destroy_func_t)(void* data);
typedef enum { CAIRO_STATUS_SUCCESS = 0, CAIRO_STATUS_NO_MEMORY } cairo_status_t;
typedef enum { CAIRO_FORMAT_INVALID = -1, CAIRO_FORMAT_ARGB32 = 0, CAIRO_FORMAT_RGB24 = 1, CAIRO_FORMAT_A8 = 2 } cairo_format_t;
typedef enum { CAIRO_CONTENT_COLOR = 0x1000, CAIRO_CONTENT_ALPHA = 0x2000, CAIRO_CONTENT_COLOR_ALPHA = 0x3000 } cairo_content_t;
typedef enum { CAIRO_SURFACE_TYPE_IMAGE = 0, CAIRO_SURFACE_TYPE_RECORDING = 16 } cairo_surface_type_t;
typedef enum { CAIRO_LINE_CAP_BUTT, CAIRO_LINE_CAP_ROUND, CAIRO_LINE_CAP_SQUARE } cairo_line_cap_t;
typedef enum { CAIRO_LINE_JOIN_MITER, CAIRO_LINE_JOIN_ROUND, CAIRO_LINE_JOIN_BEVEL } cairo_line_join_t;
typedef enum { CAIRO_EXTEND_NONE, CAIRO_EXTEND_REPEAT, CAIRO_EXTEND_REFLECT, CAIRO_EXTEND_PAD } cairo_extend_t;
typedef enum { CAIRO_FILTER_FAST, CAIRO_FILTER_GOOD, CAIRO_FILTER_BEST, CAIRO_FILTER_NEAREST, CAIRO_FILTER_BILINEAR, CAIRO_FILTER_GAUSSIAN } cairo_filter_t;
typedef enum { CAIRO_FONT_SLANT_NORMAL, CAIRO_FONT_SLANT_ITALIC, CAIRO_FONT_SLANT_OBLIQUE } cairo_font_slant_t;
typedef enum { CAIRO_FONT_WEIGHT_NORMAL, CAIRO_FONT_WEIGHT_BOLD } cairo_font_weight_t;
typedef enum { CAIRO_HINT_METRICS_DEFAULT, CAIRO_HINT_METRICS_OFF, CAIRO_HINT_METRICS_ON } cairo_hint_metrics_t;
typedef struct _cairo_rectangle { double x, y, width, height; } cairo_rectangle_t;

cairo_t* cairo_create(cairo_surface_t* target);
void cairo_destroy(cairo_t* c);
void cairo_save(cairo_t* c);
void cairo_restore(cairo_t* c);
cairo_surface_t* cairo_get_target(cairo_t* c);
cairo_surface_t* cairo_get_group_target(cairo_t* c);

void cairo_translate(cairo_t* c, double tx, double ty);
void cairo_scale(cairo_t* c, double sx, double sy);
void cairo_rotate(cairo_t* c, double a);
void cairo_identity_matrix(cairo_t* c);
void cairo_get_matrix(cairo_t* c, cairo_matrix_t* m);
void cairo_set_matrix(cairo_t* c, const cairo_matrix_t* m);
void cairo_user_to_device(cairo_t* c, double* x, double* y);
void cairo_device_to_user(cairo_t* c, double* x, double* y);

void cairo_new_path(cairo_t* c);
void cairo_new_sub_path(cairo_t* c);
void cairo_move_to(cairo_t* c, double x, double y);
void cairo_line_to(cairo_t* c, double x, double y);
void cairo_curve_to(cairo_t* c, double x1, double y1, double x2, double y2, double x3, double y3);
void cairo_arc(cairo_t* c, double xc, double yc, double r, double a1, double a2);
void cairo_arc_negative(cairo_t* c, double xc, double yc, double r, double a1, double a2);
void cairo_rectangle(cairo_t* c, double x, double y, double w, double h);
void cairo_close_path(cairo_t* c);
cairo_path_t* cairo_copy_path(cairo_t* c);
void cairo_append_path(cairo_t* c, const cairo_path_t* p);
void cairo_path_destroy(cairo_path_t* p);
void cairo_text_path(cairo_t* c, const char* utf8);
void cairo_select_font_face(cairo_t* c, const char* family, cairo_font_slant_t slant, cairo_font_weight_t weight);
void cairo_set_font_size(cairo_t* c, double size);

void cairo_set_source_rgb(cairo_t* c, double r, double g, double b);
void cairo_set_source_rgba(cairo_t* c, double r, double g, double b, double a);
void cairo_set_source(cairo_t* c, cairo_pattern_t* p);
void cairo_set_source_surface(cairo_t* c, cairo_surface_t* s, double x, double y);
cairo_pattern_t* cairo_get_source(cairo_t* c);
void cairo_set_line_width(cairo_t* c, double w);
double cairo_get_line_width(cairo_t* c);
void cairo_set_line_cap(cairo_t* c, cairo_line_cap_t cap);
cairo_line_cap_t cairo_get_line_cap(cairo_t* c);
void cairo_set_line_join(cairo_t* c, cairo_line_join_t join);
cairo_line_join_t cairo_get_line_join(cairo_t* c);

void cairo_fill(cairo_t* c);
void cairo_fill_preserve(cairo_t* c);
void cairo_stroke(cairo_t* c);
void cairo_stroke_preserve(cairo_t* c);
void cairo_paint(cairo_t* c);
void cairo_paint_with_alpha(cairo_t* c, double a);
void cairo_clip(cairo_t* c);
void cairo_clip_preserve(cairo_t* c);
void cairo_reset_clip(cairo_t* c);
void cairo_mask_surface(cairo_t* c, cairo_surface_t* s, double x, double y);
void cairo_fill_extents(cairo_t* c, double* x1, double* y1, double* x2, double* y2);
void cairo_stroke_extents(cairo_t* c, double* x1, double* y1, double* x2, double* y2);
void cairo_clip_extents(cairo_t* c, double* x1, double* y1, double* x2, double* y2);

cairo_pattern_t* cairo_pattern_create_linear(double x0, double y0, double x1, double y1);
cairo_pattern_t* cairo_pattern_create_radial(double cx0, double cy0, double r0, double cx1, double cy1, double r1);
cairo_pattern_t* cairo_pattern_reference(cairo_pattern_t* p);
void cairo_pattern_add_color_stop_rgb(cairo_pattern_t* p, double o, double r, double g, double b);
void cairo_pattern_add_color_stop_rgba(cairo_pattern_t* p, double o, double r, double g, double b, double a);
void cairo_pattern_set_extend(cairo_pattern_t* p, cairo_extend_t e);
void cairo_pattern_set_filter(cairo_pattern_t* p, cairo_filter_t f);
void cairo_pattern_destroy(cairo_pattern_t* p);

cairo_surface_t* cairo_image_surface_create(cairo_format_t f, int w, int h);
cairo_surface_t* cairo_recording_surface_create(cairo_content_t content, const cairo_rectangle_t* extents);
void cairo_recording_surface_ink_extents(cairo_surface_t* s, double* x, double* y, double* w, double* h);
cairo_surface_t* cairo_surface_reference(cairo_surface_t* s);
void cairo_surface_destroy(cairo_surface_t* s);
cairo_surface_type_t cairo_surface_get_type(cairo_surface_t* s);
void cairo_surface_flush(cairo_surface_t* s);
void cairo_surface_mark_dirty(cairo_surface_t* s);
unsigned char* cairo_image_surface_get_data(cairo_surface_t* s);
int cairo_image_surface_get_width(cairo_surface_t* s);
int cairo_image_surface_get_height(cairo_surface_t* s);
int cairo_image_surface_get_stride(cairo_surface_t* s);
cairo_format_t cairo_image_surface_get_format(cairo_surface_t* s);
void* cairo_surface_get_user_data(cairo_surface_t* s, const cairo_user_data_key_t* key);
cairo_status_t cairo_surface_set_user_data(cairo_surface_t* s, const cairo_user_data_key_t* key, void* data, cairo_destroy_func_t destroy);
cairo_status_t cairo_surface_status(cairo_surface_t* s);

cairo_font_options_t* cairo_font_options_create(void);
void cairo_font_options_destroy(cairo_font_options_t* o);
void cairo_font_options_set_hint_metrics(cairo_font_options_t* o, cairo_hint_metrics_t h);

// ---- web-only additions
// canvas id of that surface (canvas.js)
int cairo_web_canvas_id(cairo_surface_t* s);
// the visible canvas as a surface
cairo_surface_t* cairo_web_screen_surface(int canvasId, int w, int h);
// blur behind (instead of blurBehind)
void cairo_web_blur(cairo_t* c, double x, double y, double w, double h, double r, double a);
#ifdef __cplusplus
}
#endif
