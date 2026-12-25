fn main() {
    silent_audio();
    tauri_build::build();
}
/// WebKitGTK s'arrête dès qu'une page joue un son si GStreamer n'a pas d'« autoaudiosink » (gst-plugins-good absent).
/// L'app en apporte un, muet, que prefs.rs ne branche que dans ce cas.
fn silent_audio() {
    use std::process::Command;
    println!("cargo:rerun-if-changed=native/silent-audio.c");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("linux") {
        return;
    }
    let out = std::path::Path::new(&std::env::var("OUT_DIR").expect("OUT_DIR")).join("libgstjcsaudio.so");
    let flags = Command::new("pkg-config").args(["--cflags", "--libs", "gstreamer-1.0"]).output().expect("pkg-config");
    let flags = String::from_utf8_lossy(&flags.stdout).into_owned();
    let done = Command::new("cc").args(["-shared", "-fPIC", "-O2", "-s", "-o"]).arg(&out).arg("native/silent-audio.c").args(flags.split_whitespace()).status();
    assert!(done.is_ok_and(|s| s.success()), "native/silent-audio.c needs cc and the GStreamer headers");
}
