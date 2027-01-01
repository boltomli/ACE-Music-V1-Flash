//! One exclusive benchmark per service. The durable report is separate from the song library.
use super::{App, new_id, now, read_json, store::write_json, valid_id};
use crate::profile_report;
use anyhow::{Context, Result, bail};
use serde_json::{Value, json};
use std::io::Write;
use std::{fs, path::PathBuf, sync::Arc, sync::atomic::Ordering};

fn difference(current: &Value, baseline: &Value) -> Option<f64> {
    Some(current.as_f64()? - baseline.as_f64()?)
}

pub struct Profiles {
    root: PathBuf,
    current: Value,
}

impl Profiles {
    pub fn open(root: PathBuf) -> Result<Self> {
        let mut profiles = Self {
            root,
            current: Value::Null,
        };
        if profiles.root.exists() {
            let history = profiles.history()?;
            if let Some(id) = history.first().and_then(|r| r["id"].as_str()) {
                profiles.current = profiles.read(id)?;
                if profiles.active() {
                    profiles.finish(json!({"status":"interrupted","error":"Service exited during the benchmark"}))?;
                }
            }
        }
        Ok(profiles)
    }

    pub fn active(&self) -> bool {
        self.current["status"] == "running"
    }

    fn path(&self, id: &str) -> PathBuf {
        self.root.join(id).join("report.json")
    }

    fn read(&self, id: &str) -> Result<Value> {
        if !valid_id(id) || !self.path(id).is_file() {
            bail!("Not found");
        }
        read_json(&self.path(id))
    }

    fn save(&self) -> Result<()> {
        let id = self.current["id"].as_str().context("Missing profile ID")?;
        write_json(&self.path(id), &self.current)
    }

    /// `launch` is the service's `GET /api/launch` reply, kept so that the report says which
    /// computer and launch configuration it measured.
    fn begin(&mut self, launch: &Value) -> Result<String> {
        let id = new_id();
        fs::create_dir_all(self.root.join(&id))?;
        let report = json!({
            "schema":2, "id":id, "version":env!("CARGO_PKG_VERSION"), "started_at":now(),
            "status":"running", "progress":{"phase":"detect"}, "rows":[],
            "report_path":self.path(&id), "markdown_path":self.path(&id).with_extension("md"),
            "completed_samples":0, "resolved_samples":0, "total_samples":0, "launch":launch
        });
        write_json(&self.path(&id), &report)?;
        self.current = report;
        Ok(id)
    }

    pub fn fact(&mut self, fact: &Value) -> Result<()> {
        if !self.active() || fact["id"] != self.current["id"] {
            return Ok(());
        }
        let data = &fact["data"];
        match fact["event"].as_str() {
            Some("plan") => self
                .current
                .as_object_mut()
                .unwrap()
                .extend(data.as_object().context("Invalid profile plan")?.clone()),
            Some("row") => {
                let index = data["index"]
                    .as_u64()
                    .context("Missing profile group index")? as usize;
                let row = self.current["rows"]
                    .get_mut(index)
                    .context("Unknown profile group")?;
                row.as_object_mut()
                    .context("Invalid profile group")?
                    .extend(
                        data.as_object()
                            .context("Invalid profile measurements")?
                            .clone(),
                    );
                if data.get("samples").is_some() {
                    profile_report::measure_row(row);
                }
            }
            Some("progress") => {
                // Progress is ephemeral. Measurements and terminal states are written atomically.
                self.current["progress"] = data.clone();
                return Ok(());
            }
            _ => bail!("Unknown benchmark event"),
        }
        self.count();
        self.save()
    }

    fn count(&mut self) {
        let case_count = self.current["suite"]["samples"]
            .as_array()
            .map_or(0, Vec::len);
        let Some(rows) = self.current["rows"].as_array() else {
            return;
        };
        let mut completed = 0;
        let mut resolved = 0;
        for row in rows {
            let measured = row["samples"].as_array().map_or(0, Vec::len);
            completed += measured;
            resolved += if row["skip_kind"] == "user_stop"
                || matches!(
                    row["status"].as_str(),
                    Some("pending" | "running" | "stopped" | "interrupted")
                ) {
                measured
            } else {
                case_count
            };
        }
        self.current["total_samples"] = json!(rows.len() * case_count);
        self.current["completed_samples"] = json!(completed);
        self.current["resolved_samples"] = json!(resolved);
    }

    pub fn finish(&mut self, result: Value) -> Result<()> {
        if !self.active() {
            return Ok(());
        }
        for row in self.current["rows"].as_array_mut().into_iter().flatten() {
            if matches!(row["status"].as_str(), Some("running" | "pending")) {
                row["status"] = json!("interrupted");
            }
        }
        self.current.as_object_mut().unwrap().extend(
            result
                .as_object()
                .context("Invalid benchmark result")?
                .clone(),
        );
        self.current["finished_at"] = json!(now());
        self.current["progress"] = Value::Null;
        self.count();
        self.save()?;
        let id = self.current["id"].as_str().context("Missing profile ID")?;
        let path = self.path(id).with_extension("md");
        super::store::write_atomic(&path, |file| {
            file.write_all(profile_report::markdown(&self.current).as_bytes())?;
            Ok(())
        })
    }

    pub fn stop(&self, id: &str) -> Result<Value> {
        if !self.active() || self.current["id"] != id {
            bail!("That profile is no longer running");
        }
        fs::write(self.root.join(id).join("cancel"), [])?;
        Ok(json!({"stopping":true, "id":id}))
    }

    pub fn snapshot(
        &self,
        id: Option<&str>,
        compact: bool,
        compare: Option<&str>,
    ) -> Result<Value> {
        let mut report = match id {
            Some("reference") => profile_report::reference(),
            Some(id) if self.current["id"] != id => self.read(id)?,
            _ => self.current.clone(),
        };
        if !report.is_null() {
            profile_report::enrich(&mut report);
        }
        if let Some(id) = compare
            && !report.is_null()
        {
            let baseline = self.read(id)?;
            let compatible = !report["suite"]["sha256"].is_null()
                && report["suite"]["sha256"] == baseline["suite"]["sha256"]
                && report["recipe"] == baseline["recipe"];
            report["comparison"] = json!({"id": id, "compatible": compatible, "version":baseline["version"],
                                          "revision":baseline["device"]["revision"]});
            if compatible {
                let same_device = ["name", "runtime", "uuid"]
                    .iter()
                    .all(|key| report["device"]["gpu"][key] == baseline["device"]["gpu"][key]);
                for row in report["rows"]
                    .as_array_mut()
                    .into_iter()
                    .flatten()
                    .filter(|r| r["status"] == "ok")
                {
                    let other = baseline["rows"].as_array().into_iter().flatten().find(|r| {
                        r["status"] == "ok"
                            && ["backend", "precision", "mode", "concurrency"]
                                .iter()
                                .all(|k| r[k] == row[k])
                    });
                    let Some(other) = other else { continue };
                    if let Some(base) = other["summary"]["realtime"].as_f64().filter(|n| *n > 0.)
                        && let Some(current) = row["summary"]["realtime"].as_f64()
                    {
                        row["delta_realtime_percent"] = json!(100. * (current / base - 1.));
                    }
                    for stage in ["plan", "abc", "music"] {
                        row["delta_stage_tok_s"][stage] = json!(difference(
                            &row["summary"]["stages"][stage]["tok_s"],
                            &other["summary"]["stages"][stage]["tok_s"]
                        ));
                    }
                    row["delta_worker_rss_mib"] = json!(difference(
                        &row["memory"]["worker_rss_mib"],
                        &other["memory"]["worker_rss_mib"]
                    ));
                    // Only compare device-wide readings from the same GPU and measurement source.
                    if same_device && row["memory"]["gpu_source"] == other["memory"]["gpu_source"] {
                        row["delta_device_peak_increase_mib"] = json!(difference(
                            &row["memory"]["device_peak_increase_mib"],
                            &other["memory"]["device_peak_increase_mib"]
                        ));
                        row["delta_device_used_mib"] = json!(difference(
                            &row["memory"]["device_used_mib"],
                            &other["memory"]["device_used_mib"]
                        ));
                    }
                }
            }
        }
        if !compact || report.is_null() {
            return Ok(report);
        }
        // Polls carry the comparison table. Detailed timings and the launch configuration
        // are fetched on demand.
        if let Some(fields) = report.as_object_mut() {
            fields.remove("launch");
        }
        if let Some(rows) = report["rows"].as_array_mut() {
            for row in rows {
                row["sample_count"] = json!(row["samples"].as_array().map_or(0, Vec::len));
                // Keep small per-song readings in live polls while omitting window and audio histories.
                row["song_rates"] = Value::Array(
                    row["samples"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .map(|s| {
                            let mut stages = json!({});
                            for key in ["plan", "abc", "music"] {
                                stages[key] = json!({"tok_s":s["stages"][key]["tok_s"]});
                            }
                            json!({"id":s["id"],"stages":stages})
                        })
                        .collect(),
                );
                if let Some(fields) = row.as_object_mut() {
                    fields.remove("samples");
                }
                if let Some(memory) = row["memory"].as_object_mut() {
                    memory.remove("series");
                }
                if let Some(settings) = row["configuration"].as_object_mut() {
                    settings.remove("load_memory");
                }
            }
        }
        Ok(report)
    }

    pub fn history(&self) -> Result<Vec<Value>> {
        let mut rows = Vec::new();
        if self.root.exists() {
            for entry in fs::read_dir(&self.root)? {
                let id = entry?.file_name();
                if let Some(id) = id.to_str().filter(|id| valid_id(id))
                    && let Ok(report) = self.read(id)
                {
                    rows.push(json!({"id":id,"started_at":report["started_at"],"status":report["status"],
                                     "version":report["version"],"revision":report["device"]["revision"],
                                     "groups":report["rows"].as_array().map(Vec::len),"device":report["device"]["gpu"]["name"]}));
                }
            }
        }
        rows.sort_by(|a, b| {
            b["started_at"]
                .as_f64()
                .partial_cmp(&a["started_at"].as_f64())
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        Ok(rows)
    }
}

impl App {
    pub fn start_profile(self: &Arc<Self>, full: bool, selection: Option<&Value>) -> Result<Value> {
        let _admission = self.admission.lock().unwrap();
        let mut profiles = self.profiles.lock().unwrap();
        if profiles.active() {
            return Ok(json!({"id":profiles.current["id"], "created":false}));
        }
        if self.closing.load(Ordering::Acquire)
            || self.info.lock().unwrap()["readiness"] == "warming"
        {
            bail!("Wait for the service to finish starting before profiling");
        }
        if self.assigned.load(Ordering::Acquire)
            || !self.current_group()?.is_empty()
            || self
                .store
                .lock()
                .unwrap()
                .jobs()?
                .iter()
                .any(|job| job.enqueued)
        {
            bail!("Wait for queued songs to finish before profiling");
        }
        let selection = match selection {
            Some(value) => Some(self.engine().call("profile_validate", value.clone())?),
            None => None,
        };
        let id = profiles.begin(&self.launch)?;
        let response = json!({"id":id, "created":true});
        let app = self.clone();
        let handle = std::thread::spawn(move || {
            app.make_way();
            app.clear_writers();
            let result = app
                .engine()
                .call(
                    "profile",
                    json!({"id":id, "full":full, "selection":selection}),
                )
                .unwrap_or_else(|error| json!({"status":"failed","error":error.to_string()}));
            if let Err(error) = app.profiles.lock().unwrap().finish(result) {
                eprintln!("Saving profile report: {error:#}");
            }
        });
        *self.profile_thread.lock().unwrap() = Some(handle);
        Ok(response)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restart_retains_partial_samples_and_releases_the_device() -> Result<()> {
        let root = std::env::temp_dir().join(format!("ace-profile-{}", new_id()));
        let mut service = Profiles::open(root.clone())?;
        let id = service.begin(&Value::Null)?;
        service.fact(&json!({"id":id, "event":"plan", "data":{
            "suite":{"samples":[{"id":"a"},{"id":"b"}]},
            "rows":[{"index":0,"status":"running","samples":[{"id":"a","status":"ok"}]}]
        }}))?;
        drop(service);

        let mut restarted = Profiles::open(root.clone())?;
        let saved = restarted.snapshot(Some(&id), false, None)?;
        assert_eq!(saved["status"], "interrupted");
        assert_eq!(saved["rows"][0]["samples"][0]["id"], "a");
        assert_eq!(saved["resolved_samples"], 1);
        let next = restarted.begin(&Value::Null)?;
        assert!(restarted.stop(&id).is_err());
        restarted.stop(&next)?;
        assert!(root.join(next).join("cancel").is_file());
        assert_eq!(restarted.history()?.len(), 2);
        fs::remove_dir_all(root)?;
        Ok(())
    }

    #[test]
    fn a_report_keeps_the_launch_it_measured() -> Result<()> {
        let root = std::env::temp_dir().join(format!("ace-profile-{}", new_id()));
        let mut service = Profiles::open(root.clone())?;
        let launch = json!({
            "hardware": {"os": "linux", "gpus": [{"name": "Test GPU", "total_bytes": 10_u64 << 30}]},
            "mode": "manual", "applied": {"precision": "int8", "compile_audio": true},
            "saved": {"mode": "manual", "compile_audio": true}, "loop_depth": 2,
        });
        let id = service.begin(&launch)?;
        // The plan the executor sends later does not replace it.
        service
            .fact(&json!({"id":id, "event":"plan", "data":{"suite":{"samples":[]}, "rows":[]}}))?;
        let report = service.snapshot(Some(&id), false, None)?;
        assert_eq!(report["launch"], launch);
        assert_eq!(read_json(&service.path(&id))?["launch"], launch);
        // Live polls stay small and leave it out.
        let poll = service.snapshot(Some(&id), true, None)?;
        assert!(poll.get("launch").is_none());
        assert!(poll["started_at"].as_f64().is_some());
        service.finish(json!({"status":"complete"}))?;
        let finished = Profiles::open(root.clone())?.snapshot(Some(&id), false, None)?;
        assert_eq!(finished["launch"], launch);
        assert!(finished["finished_at"].as_f64().is_some());
        fs::remove_dir_all(root)?;
        Ok(())
    }
}
