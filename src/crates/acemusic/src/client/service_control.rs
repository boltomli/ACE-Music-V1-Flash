//! `ps`, `service start` and `service stop`.
use super::*;

impl Client<'_> {
    pub(super) fn ps(&self) -> Result<()> {
        let Some(info) = self.service.reachable()? else {
            return self.emit(
                &json!({"running":false,"host":self.service.host}),
                format!("No ACE Music service answers at {}.", self.service.host),
            );
        };
        let cover = self.get("/api/cover")?;
        let mut running = info["running"].as_array().cloned().unwrap_or_else(|| {
            info["current"]
                .as_str()
                .map(|k| vec![json!(k)])
                .unwrap_or_default()
        });
        if let Some(queued) = info["queued"].as_array() {
            running.extend_from_slice(queued);
        }
        let mut seen = HashSet::new();
        let mut active = Vec::new();
        for key in running.iter().filter_map(Value::as_str) {
            if seen.insert(key) {
                let song = self.get(&format!("/api/sessions/{key}"))?;
                active
                    .push(json!({"id":key,"title":song["song"]["title"],"status":song["status"]}));
            }
        }
        let mut value = json!({
            "running": true,
            "host": self.service.host,
            "readiness": info["readiness"],
            "language_model": info["lm_backend"],
            "precision": info["flash_precision"],
            "audio": info["audio_backend"],
            "device": info["audio_device"],
            "sheetsage2": cover["ready"].as_bool().unwrap_or(false),
            "busy": info["busy"],
            "generating": active,
        });
        // Why there are no models, or why they run with less than recommended.
        for key in ["failure", "smaller"] {
            if info[key].is_object() {
                value[key] = json!({"cause": info[key]["cause"], "kind": info[key]["kind"]});
            }
        }
        // Made by the ACE Music API: each song costs the user money.
        if let Some(model) = info["api_model"].as_str() {
            value["online"] = json!(model);
            value["billed"] = json!(true);
        }
        let now = if active.is_empty() {
            "idle".into()
        } else {
            active
                .iter()
                .map(|r| format!("{} {}", short(string(&r["id"])), string(&r["status"])))
                .collect::<Vec<_>>()
                .join(", ")
        };
        self.emit(
            &value,
            table(
                &[
                    "HOST",
                    "STATE",
                    "LANGUAGE MODEL",
                    "AUDIO",
                    "SHEETSAGE2",
                    "NOW",
                ],
                vec![vec![
                    self.service.host.clone(),
                    string(&info["readiness"]).into(),
                    format!(
                        "{} {}",
                        string(&info["lm_backend"]),
                        info["flash_precision"]
                            .as_u64()
                            .map(|n| n.to_string())
                            .unwrap_or_default()
                    )
                    .trim()
                    .into(),
                    format!(
                        "{} {}",
                        string(&info["audio_backend"]),
                        string(&info["audio_device"])
                    )
                    .trim()
                    .into(),
                    if cover["ready"] == true {
                        "ready"
                    } else {
                        "not installed"
                    }
                    .into(),
                    now,
                ]],
            ),
        )
    }

    pub(super) fn start_service(&self) -> Result<()> {
        let service = if let Some(port) = self.args.get_one::<u16>("port") {
            Service::local(*port)?
        } else {
            Service::new()?
        };
        let options = crate::args::launch_options(self.args)?;
        service.start(self.quiet, &options)?;
        self.emit(
            &json!({"running": true, "readiness": "ready", "host": service.host}),
            format!("Service ready at {}.", service.host),
        )
    }

    pub(super) fn shutdown(&self) -> Result<()> {
        // Unlike generation, shutdown must never auto-start an absent service.
        let result = json!({"running":false,"host":self.service.host});
        if !self
            .service
            .request_shutdown()
            .context("Could not request service shutdown")?
        {
            return self.emit(
                &result,
                format!("No ACE Music service answers at {}.", self.service.host),
            );
        }
        self.say("Shutting down the service; waiting for model processes to exit…");
        // The server keeps listening until the existing engine shutdown path
        // finishes (up to 30 seconds). An accepted request alone is not completion.
        let deadline = Instant::now() + Duration::from_secs(45);
        while Instant::now() < deadline {
            if interrupted() {
                bail!(Interrupted);
            }
            if self.service.shutdown_complete()? {
                return self.emit(
                    &result,
                    format!("Service stopped at {}.", self.service.host),
                );
            }
            thread::sleep(Duration::from_millis(200));
        }
        bail!(
            "Shutdown was requested, but the service still answers at {} after 45 seconds",
            self.service.host
        )
    }
}
