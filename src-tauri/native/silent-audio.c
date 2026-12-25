/* Un « autoaudiosink » muet : WebKitGTK plante si aucun n'existe. */
#include <gst/gst.h>
#define PACKAGE "jcs"
typedef struct { GstBin parent; } JcsSink;
typedef struct { GstBinClass parent; } JcsSinkClass;
G_DEFINE_TYPE(JcsSink, jcs_sink, GST_TYPE_BIN)
static GstStaticPadTemplate tpl = GST_STATIC_PAD_TEMPLATE("sink", GST_PAD_SINK, GST_PAD_ALWAYS, GST_STATIC_CAPS("audio/x-raw"));
static void jcs_sink_class_init(JcsSinkClass *c) {
  GstElementClass *e = GST_ELEMENT_CLASS(c);
  gst_element_class_add_static_pad_template(e, &tpl);
  gst_element_class_set_static_metadata(e, "Silent audio sink", "Sink/Audio", "Plays nothing", "Janitor Creator Studio");
}
static void jcs_sink_init(JcsSink *s) {
  GstElement *f = gst_element_factory_make("fakesink", NULL);
  g_object_set(f, "sync", TRUE, NULL);
  gst_bin_add(GST_BIN(s), f);
  GstPad *p = gst_element_get_static_pad(f, "sink");
  gst_element_add_pad(GST_ELEMENT(s), gst_ghost_pad_new_from_template("sink", p, gst_static_pad_template_get(&tpl)));
  gst_object_unref(p);
  GST_OBJECT_FLAG_SET(s, GST_ELEMENT_FLAG_SINK);
}
static gboolean init(GstPlugin *p) { return gst_element_register(p, "autoaudiosink", GST_RANK_NONE, jcs_sink_get_type()); }
GST_PLUGIN_DEFINE(GST_VERSION_MAJOR, GST_VERSION_MINOR, jcsaudio, "Silent audio sink", init, "1.0", "LGPL", "jcs", "https://janitorai.com")
