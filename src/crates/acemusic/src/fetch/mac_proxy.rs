//! Finder does not inherit a terminal's proxy variables. Read the active
//! macOS network settings for downloads, including changes made before Retry.
use std::{env, process::Command};
use system_configuration::{
    core_foundation::{
        array::CFArray,
        base::{CFType, TCFType},
        dictionary::CFDictionary,
        number::CFNumber,
        string::CFString,
    },
    dynamic_store::SCDynamicStoreBuilder,
};
use ureq::{Proxy, ProxyProtocol};

struct Settings {
    host: String,
    port: u16,
    exceptions: Vec<String>,
}

impl Settings {
    fn read(settings: &CFDictionary<CFString, CFType>, scheme: &str) -> Option<Self> {
        let get =
            |suffix: &str| settings.find(CFString::from(format!("{scheme}{suffix}").as_str()));
        let number = |suffix| get(suffix)?.downcast::<CFNumber>()?.to_i32();
        if number("Enable") != Some(1) {
            return None;
        }
        let host = get("Proxy")?.downcast::<CFString>()?.to_string();
        let host = host.trim();
        let port = u16::try_from(number("Port")?).ok()?;
        if port == 0 || host.is_empty() || host.contains(['@', '/', '?', '#', '\\']) {
            return None;
        }
        let host = if host.parse::<std::net::Ipv6Addr>().is_ok() {
            format!("[{host}]")
        } else {
            host.to_owned()
        };
        // Keep loopback mirrors direct even if the active network has no exceptions.
        let mut exceptions = vec!["localhost".into(), "127.0.0.1".into(), "[::1]".into()];
        if let Some(entries) = settings
            .find(CFString::from("ExceptionsList"))
            .and_then(|v| v.downcast::<CFArray>())
        {
            for raw in entries.get_all_values() {
                // SAFETY: SystemConfiguration returns a property-list array of
                // CF objects. Retain each element and check its type before use.
                let value = unsafe { CFType::wrap_under_get_rule(raw) };
                if let Some(name) = value.downcast::<CFString>() {
                    exceptions.push(name.to_string());
                }
            }
        }
        for name in ["NO_PROXY", "no_proxy"] {
            if let Ok(list) = env::var(name) {
                exceptions.extend(list.split(',').map(|item| item.trim().to_owned()));
            }
        }
        Some(Self {
            host,
            port,
            exceptions,
        })
    }

    fn proxy(&self) -> Option<Proxy> {
        // macOS "Secure Web Proxy" uses HTTP CONNECT for an HTTPS destination.
        let mut builder = Proxy::builder(ProxyProtocol::Http)
            .host(&self.host)
            .port(self.port)
            .resolve_target(false);
        for entry in &self.exceptions {
            builder = builder.no_proxy(entry);
        }
        builder.build().ok()
    }
}

fn current(scheme: &str) -> Option<Settings> {
    let store = SCDynamicStoreBuilder::new("ACE Music downloads").build()?;
    Settings::read(&store.get_proxies()?, scheme)
}

pub(super) fn proxy(scheme: &str) -> Option<Proxy> {
    // Keep an explicit shell configuration ahead of the macOS fallback.
    Proxy::try_from_env().or_else(|| current(scheme)?.proxy())
}

/// Only pass the fallback to the installer and uv. In particular, never
/// configure a global proxy for the service, the UI or the inference workers.
pub(crate) fn installer(command: &mut Command) {
    if Proxy::try_from_env().is_some() {
        return;
    }
    if let Some(settings) = current("HTTPS").filter(|s| s.proxy().is_some()) {
        command.env(
            "HTTPS_PROXY",
            format!("http://{}:{}", settings.host, settings.port),
        );
        command.env("NO_PROXY", settings.exceptions.join(","));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finder_uses_enabled_https_proxy_and_keeps_exceptions_direct() {
        let values = CFDictionary::from_CFType_pairs(&[
            (CFString::from("HTTPSEnable"), CFNumber::from(1).as_CFType()),
            (
                CFString::from("HTTPSProxy"),
                CFString::from("127.0.0.1").as_CFType(),
            ),
            (
                CFString::from("HTTPSPort"),
                CFNumber::from(8080).as_CFType(),
            ),
            (
                CFString::from("ExceptionsList"),
                CFArray::from_CFTypes(&[CFString::from("*.local")]).as_CFType(),
            ),
        ]);
        assert!(Settings::read(&values, "HTTP").is_none());
        let proxy = Settings::read(&values, "HTTPS").unwrap().proxy().unwrap();
        assert_eq!((proxy.host(), proxy.port()), ("127.0.0.1", 8080));
        assert!(!proxy.resolve_target());
        for url in [
            "http://localhost:9000",
            "http://127.0.0.1",
            "https://mirror.local",
        ] {
            assert!(proxy.is_no_proxy(&url.parse().unwrap()));
        }
    }

    #[test]
    fn stale_or_invalid_settings_do_not_force_a_proxy() {
        for (enabled, port) in [(0, 8080), (1, 0), (1, -1), (1, 65536)] {
            let values = CFDictionary::from_CFType_pairs(&[
                (
                    CFString::from("HTTPSEnable"),
                    CFNumber::from(enabled).as_CFType(),
                ),
                (
                    CFString::from("HTTPSProxy"),
                    CFString::from("proxy.local").as_CFType(),
                ),
                (
                    CFString::from("HTTPSPort"),
                    CFNumber::from(port).as_CFType(),
                ),
            ]);
            assert!(Settings::read(&values, "HTTPS").is_none());
        }
    }
}
