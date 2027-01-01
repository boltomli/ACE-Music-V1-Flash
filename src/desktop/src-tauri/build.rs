fn main() {
    // The GStreamer that an AppImage made here takes along (src/media.rs); empty elsewhere.
    let library = std::fs::canonicalize("/usr/lib/x86_64-linux-gnu/libgstreamer-1.0.so.0");
    let name = library.unwrap_or_default();
    println!(
        "cargo:rustc-env=GSTREAMER_LIBRARY={}",
        name.file_name().unwrap_or_default().to_string_lossy()
    );
    tauri_build::build();
}
