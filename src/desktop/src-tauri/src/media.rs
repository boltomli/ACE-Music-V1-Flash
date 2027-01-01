//! What plays songs and videos in the AppImage. WebKit plays through GStreamer, whose plugins are
//! files of their own; the AppImage brings those for sound (`bundleMediaFramework`).

#[cfg(target_os = "linux")]
const SYSTEM: &str = "/usr/lib/x86_64-linux-gnu";
#[cfg(target_os = "linux")]
const PLUGINS: &str = "GST_PLUGIN_SYSTEM_PATH_1_0";

/// Add the system's plugins to those in the AppImage, such as its decoder of H.264. Call it
/// before anything else runs: it changes the environment.
#[cfg(target_os = "linux")]
pub fn add_system_plugins() {
    let library = std::fs::canonicalize(format!("{SYSTEM}/libgstreamer-1.0.so.0"));
    let (Some(folder), Ok(own), Ok(library)) =
        (std::env::var_os("APPDIR"), std::env::var(PLUGINS), library)
    else {
        return;
    };
    let mine = own.starts_with(&*folder.to_string_lossy());
    if mine && fits(&library.to_string_lossy(), env!("GSTREAMER_LIBRARY")) {
        // SAFETY: the first thing `main` does, while there is one thread.
        unsafe { std::env::set_var(PLUGINS, format!("{own}:{SYSTEM}/gstreamer-1.0")) };
    }
}

/// Whether the plugins of one GStreamer load in another, by the names of the two libraries.
/// Those made for a later version miss functions and only fail, at every start again.
#[cfg(any(target_os = "linux", test))]
fn fits(system: &str, built: &str) -> bool {
    // 1.20.3 is libgstreamer-1.0.so.0.2003.0.
    let version = |name: &str| -> Option<u32> {
        let (_, version) = name.rsplit_once(".so.0.")?;
        version.split('.').next()?.parse().ok()
    };
    matches!((version(system), version(built)), (Some(system), Some(built)) if system <= built)
}

#[cfg(test)]
mod tests {
    use super::fits;

    #[test]
    fn plugins_of_a_later_gstreamer_are_left_out() {
        let built = "libgstreamer-1.0.so.0.2003.0";
        let system =
            |version: &str| format!("/usr/lib/x86_64-linux-gnu/libgstreamer-1.0.so.0.{version}");
        assert!(fits(&system("2003.0"), built));
        assert!(fits(&system("1804.0"), built));
        for later in ["2005.0", "2206.0", "2402.0"] {
            assert!(!fits(&system(later), built), "{later}");
        }
        // A name that says nothing is not trusted.
        assert!(!fits(
            "/usr/lib/x86_64-linux-gnu/libgstreamer-1.0.so.0",
            built
        ));
        assert!(!fits(&system("2003.0"), ""));
    }
}
