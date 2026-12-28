//! Keeps web pages in the user's browser away from the local API.
//!
//! The service has no login because it listens on the loopback address only. A web page can
//! still reach it: through DNS rebinding (its own name resolving to 127.0.0.1, which makes the
//! API same-origin to it) or through cross-site requests that change state without reading the
//! reply. The first is refused by accepting only loopback names in `Host`; the second by
//! refusing state-changing requests whose `Origin` is not the service itself.
use std::{net::IpAddr, sync::OnceLock};

/// Extra `Host` names to accept, for a reverse proxy that passes its own name through.
pub const ALLOWED_HOSTS: &str = "ACEMUSIC_ALLOWED_HOSTS";

/// Origins of the desktop app's own pages, which are not web pages a browser can open.
const DESKTOP_ORIGINS: [&str; 3] = [
    "tauri://localhost",
    "http://tauri.localhost",
    "https://tauri.localhost",
];

fn allowed_hosts() -> &'static [String] {
    static HOSTS: OnceLock<Vec<String>> = OnceLock::new();
    HOSTS.get_or_init(|| {
        std::env::var(ALLOWED_HOSTS)
            .unwrap_or_default()
            .split(',')
            .map(|name| name.trim().to_ascii_lowercase())
            .filter(|name| !name.is_empty())
            .collect()
    })
}

/// The name part of a `Host` value: `[::1]:23765` gives `[::1]`, `localhost:23765` gives `localhost`.
fn host_name(host: &str) -> &str {
    if host.starts_with('[') {
        return host.find(']').map_or(host, |end| &host[..=end]);
    }
    host.rsplit_once(':').map_or(host, |(name, _)| name)
}

fn loopback(name: &str) -> bool {
    if name.eq_ignore_ascii_case("localhost") {
        return true;
    }
    let address = name.trim_start_matches('[').trim_end_matches(']');
    address.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

/// A 403 reply for a request that must not reach the API, or `None` to let it through.
pub fn check(parts: &axum::http::request::Parts) -> Option<axum::response::Response> {
    use axum::response::IntoResponse;
    let header = |name| {
        parts
            .headers
            .get(name)
            .map(|value| value.to_str().unwrap_or(""))
    };
    // HTTP/1.1 carries the name in Host; an absolute request target carries it in the URI.
    let host =
        header(axum::http::header::HOST).or_else(|| parts.uri.authority().map(|a| a.as_str()));
    let error = refuse_with(
        parts.method.as_str(),
        host,
        header(axum::http::header::ORIGIN),
        allowed_hosts(),
    )?;
    Some(
        (
            axum::http::StatusCode::FORBIDDEN,
            axum::Json(serde_json::json!({"error": error})),
        )
            .into_response(),
    )
}

fn refuse_with(
    method: &str,
    host: Option<&str>,
    origin: Option<&str>,
    extra: &[String],
) -> Option<&'static str> {
    let Some(host) = host.map(str::trim).filter(|host| !host.is_empty()) else {
        return Some("Host header required");
    };
    let name = host_name(host);
    if !loopback(name)
        && !extra
            .iter()
            .any(|allowed| allowed.eq_ignore_ascii_case(name))
    {
        return Some("Host not allowed");
    }
    if matches!(method, "GET" | "HEAD" | "OPTIONS") {
        return None;
    }
    let Some(origin) = origin else {
        // Command line clients, scripts and same-origin GET-style requests send no Origin.
        return None;
    };
    let origin = origin.trim().trim_end_matches('/');
    let own = origin.split_once("://").is_some_and(|(scheme, authority)| {
        matches!(scheme, "http" | "https") && authority.eq_ignore_ascii_case(host)
    });
    if own || DESKTOP_ORIGINS.contains(&origin) {
        None
    } else {
        Some("Cross-origin request refused")
    }
}

#[cfg(test)]
mod tests {
    use super::refuse_with;

    fn check(method: &str, host: Option<&str>, origin: Option<&str>) -> bool {
        refuse_with(method, host, origin, &[]).is_none()
    }

    #[test]
    fn accepts_loopback_hosts() {
        for host in [
            "127.0.0.1:23765",
            "127.0.0.1",
            "localhost:23765",
            "LOCALHOST:9000",
            "[::1]:23765",
            "[::1]",
            "127.0.0.2:23765",
        ] {
            assert!(check("GET", Some(host), None), "{host}");
            assert!(check("POST", Some(host), None), "{host}");
        }
    }

    #[test]
    fn refuses_other_hosts() {
        for host in [
            "evil.example:23765",
            "evil.example",
            "127.0.0.1.evil.example:23765",
            "localhost.evil.example",
            "192.168.1.5:23765",
            "[::2]:23765",
            "",
        ] {
            assert!(!check("GET", Some(host), None), "{host}");
        }
        assert!(!check("GET", None, None));
    }

    #[test]
    fn extra_hosts_are_opt_in() {
        let extra = ["music.example".to_string()];
        assert!(refuse_with("GET", Some("music.example"), None, &extra).is_none());
        assert!(refuse_with("GET", Some("Music.Example:8443"), None, &extra).is_none());
        assert!(refuse_with("GET", Some("other.example"), None, &extra).is_some());
        assert!(
            refuse_with(
                "POST",
                Some("music.example"),
                Some("https://music.example"),
                &extra
            )
            .is_none()
        );
    }

    #[test]
    fn state_changes_need_own_origin() {
        let host = Some("127.0.0.1:23765");
        assert!(check("POST", host, Some("http://127.0.0.1:23765")));
        assert!(check("POST", host, Some("http://127.0.0.1:23765/")));
        assert!(check(
            "POST",
            Some("localhost:9000"),
            Some("http://localhost:9000")
        ));
        assert!(check(
            "POST",
            Some("[::1]:23765"),
            Some("http://[::1]:23765")
        ));
        for origin in DESKTOP {
            assert!(check("POST", host, Some(origin)), "{origin}");
        }
        for origin in [
            "https://evil.example",
            "http://localhost:23765",
            "http://127.0.0.1:8080",
            "http://127.0.0.1:23765.evil.example",
            "null",
            "file://",
            "",
        ] {
            for method in ["POST", "PUT", "PATCH", "DELETE"] {
                assert!(!check(method, host, Some(origin)), "{method} {origin}");
            }
        }
    }

    const DESKTOP: [&str; 3] = super::DESKTOP_ORIGINS;

    #[test]
    fn reads_ignore_origin() {
        // Browsers keep cross-origin replies from the page; only the Host check applies.
        assert!(check(
            "GET",
            Some("127.0.0.1:23765"),
            Some("https://evil.example")
        ));
        assert!(!check(
            "GET",
            Some("evil.example"),
            Some("https://evil.example")
        ));
    }
}
