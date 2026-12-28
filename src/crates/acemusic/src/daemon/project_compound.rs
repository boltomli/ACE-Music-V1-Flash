//! Compound clips: some clips of a project as one, with tracks of its own, as in
//! `src/web/project-compound.js`. What is in it lies in its source. Copies have the same `id` and
//! change together; `stamp` is new with every change.
use super::*;

/// How deep compound clips can lie in each other.
pub(in super::super) const DEEPEST: usize = 5;

pub(in super::super) fn is_compound(source: &Value) -> bool {
    source["kind"] == "compound" || source["kind"] == "compoundsound"
}
fn short_id() -> String {
    new_id()[..12].to_owned()
}
fn list<'a>(project: &'a Value, name: &str) -> impl Iterator<Item = &'a Value> {
    project[name].as_array().into_iter().flatten()
}
fn length_of(project: &Value) -> u64 {
    list(project, "clips")
        .map(end)
        .max()
        .unwrap_or(0)
        .max(SHORTEST)
}
fn depth_of(source: &Value) -> usize {
    if !is_compound(source) {
        return 0;
    }
    1 + list(source, "clips")
        .map(|clip| depth_of(&clip["source"]))
        .max()
        .unwrap_or(0)
}
/// What is in a compound, as a project.
pub(in super::super) fn inside_of(source: &Value, fps: &Value) -> Value {
    let mut project = json!({"version": 1, "name": "", "width": source["width"], "height": source["height"], "fps": fps,
        "volume": 1, "tracks": source["tracks"], "clips": source["clips"]});
    if !source["marks"].is_null() {
        project["marks"] = source["marks"].clone();
    }
    project
}
fn has_sound(project: &Value) -> bool {
    let sounds: Vec<&Value> = list(project, "tracks")
        .filter(|track| track["kind"] == "sound")
        .map(|track| &track["id"])
        .collect();
    list(project, "clips").any(|clip| clip["own"] == true || sounds.contains(&&clip["track"]))
}

/// The clips in a compound as they are seen through its clip, at the times of its timeline.
fn pieces(clip: &Value) -> Vec<Value> {
    let run = Pace::of(clip);
    let from = clip["from"].as_f64().unwrap_or(0.0);
    let to = from + run.source_at(whole(clip, "length") as f64);
    let place = |at: f64| (whole(clip, "start") as f64 + run.played_at(at - from)).round();
    let mut out = Vec::new();
    for one in list(&clip["source"], "clips") {
        let start = whole(one, "start") as f64;
        let a = (from - start).ceil().max(0.0);
        let b = (whole(one, "length") as f64).min((to - start).floor());
        if b - a < 1.0 {
            continue;
        }
        let mut part = one.clone();
        Pace::of(one).cut(&mut part, a as i64, b as i64);
        shift_keys(&mut part, -(a as i64));
        let first = place(start + a);
        let length = (place(start + b) - first).max(1.0);
        let pace = (b - a) / length;
        if (pace - 1.0).abs() > 1e-6 {
            part["speed"] = json!(speed(&part) * pace);
            for key in part["keys"]
                .as_object_mut()
                .into_iter()
                .flat_map(|keys| keys.values_mut())
                .filter_map(Value::as_array_mut)
                .flatten()
            {
                key[0] = json!((key[0].as_f64().unwrap_or(0.0) / pace).round() as i64);
            }
        }
        part["start"] = json!(first as u64);
        part["length"] = json!(length as u64);
        out.push(part);
    }
    out
}

/// Put `fresh` into every copy of the compound `id`. A clip that showed all of it goes on doing so.
fn share(clips: &mut [Value], id: &Value, fresh: &Value, stamp: &str) -> bool {
    let mut changed = false;
    let rows: Vec<(Value, u64)> = clips
        .iter()
        .map(|clip| (clip["track"].clone(), whole(clip, "start")))
        .collect();
    for clip in clips.iter_mut() {
        if !is_compound(&clip["source"]) {
            continue;
        }
        let was = whole(&clip["source"], "length") as f64;
        let source = &mut clip["source"];
        if source["id"] == *id {
            for name in ["tracks", "clips", "marks", "length", "sound"] {
                source[name] = fresh[name].clone();
            }
            source.as_object_mut().unwrap().retain(|_, v| !v.is_null());
        } else {
            let inner = source["clips"].as_array_mut();
            if !inner.is_some_and(|inner| share(inner, id, fresh, stamp)) {
                continue;
            }
            source["length"] = json!(length_of(source));
        }
        source["stamp"] = json!(stamp);
        changed = true;
        let (now, pace) = (whole(source, "length") as f64, speed(clip));
        let (mut from, length) = (whole(clip, "from") as f64, whole(clip, "length") as f64);
        let all = from == 0.0 && (length * pace - was).abs() <= pace.max(1.0);
        if from + SHORTEST as f64 * pace > now {
            from = 0.0;
        }
        let lasts = if all {
            (now / pace).round()
        } else {
            length.min(((now - from) / pace).floor())
        };
        let start = whole(clip, "start");
        let room = rows
            .iter()
            .filter(|(track, at)| *track == clip["track"] && *at > start)
            .map(|(_, at)| at - start)
            .min()
            .unwrap_or(u64::MAX);
        clip["from"] = json!(from as u64);
        clip["length"] = json!((lasts as u64).min(room).max(SHORTEST));
        fit_fades(clip);
        if clip["source"]["sound"] == false {
            clip.as_object_mut().unwrap().remove("own");
        } else if clip["source"]["kind"] == "compound" && clip["link"].is_null() {
            clip["own"] = json!(true);
        }
    }
    changed
}

impl Desk<'_> {
    /// Make one clip of some: `{"op": "compound", "clips": [...], "name": "Opening"}`.
    pub(super) fn compound(&mut self, op: &Value) -> Result<()> {
        let ids = self.chosen(op)?;
        let mut chosen: Vec<Value> = ids.iter().map(|id| self.clip(id).clone()).collect();
        for clip in &chosen {
            ensure!(
                clip["source"]["kind"] != "pending",
                "Clip {} is still being made; it can go into a compound when it is there",
                clip["id"]
            );
            ensure!(
                depth_of(&clip["source"]) < DEEPEST,
                "Compound clips can lie at most {DEEPEST} deep in each other"
            );
        }
        let start = chosen
            .iter()
            .map(|clip| whole(clip, "start"))
            .min()
            .unwrap();
        let length = chosen.iter().map(end).max().unwrap() - start;
        let all = self.tracks().clone();
        let rows: Vec<usize> = (0..all.len())
            .filter(|i| chosen.iter().any(|clip| clip["track"] == all[*i]["id"]))
            .collect();
        let seen = rows.iter().any(|i| all[*i]["kind"] != "sound");
        for clip in &mut chosen {
            clip["start"] = json!(whole(clip, "start") - start);
        }
        let mut tracks: Vec<Value> = rows.iter().map(|i| all[*i].clone()).collect();
        for track in tracks.iter_mut().filter(|track| track["kind"] == "sound") {
            track["solo"] = json!(false);
        }
        let mut inner = json!({"tracks": tracks, "clips": chosen});
        let mut desk = Desk {
            project: &mut inner,
            resolve: self.resolve,
            done: Done::default(),
        };
        for kind in ["picture", "sound"] {
            if !desk.tracks().iter().any(|track| track["kind"] == kind) {
                desk.new_track(kind, "");
            }
        }
        desk.tidy();
        let kind = if seen { "picture" } else { "sound" };
        let sound = has_sound(&inner);
        let name = op["name"].as_str().unwrap_or("Compound clip");
        let mut source = json!({"kind": if seen { "compound" } else { "compoundsound" }, "id": short_id(), "stamp": short_id(), "name": name,
            "length": length, "width": self.project["width"], "height": self.project["height"], "tracks": inner["tracks"], "clips": inner["clips"]});
        if !sound {
            source["sound"] = json!(false);
        }
        self.clips_mut()
            .retain(|clip| !ids.iter().any(|id| clip["id"] == id.as_str()));
        // On the lowest track of pictures it was made of, or the topmost of sounds; with something
        // in the way there it goes to the next, or gets a new one.
        let own: Vec<usize> = rows
            .iter()
            .copied()
            .filter(|i| all[*i]["kind"] == kind)
            .collect();
        let reach: Vec<usize> = match (own.first(), own.last()) {
            (Some(_), Some(last)) if seen => (0..=*last).rev().collect(),
            (Some(first), _) => (*first..all.len()).collect(),
            _ => Vec::new(),
        };
        let free = |i: &usize| {
            all[*i]["kind"] == kind
                && all[*i]["locked"] != true
                && self
                    .row(all[*i]["id"].as_str().unwrap_or(""))
                    .iter()
                    .all(|clip| whole(clip, "start") >= start + length || end(clip) <= start)
        };
        let track = match reach.iter().find(|i| free(i)) {
            Some(i) => all[*i]["id"].as_str().unwrap_or("").to_owned(),
            None => {
                let track = self.new_track(kind, "");
                if seen {
                    let tracks = self.project["tracks"].as_array_mut().unwrap();
                    let at = tracks.iter().position(|one| one["id"] == *track).unwrap();
                    let made = tracks.remove(at);
                    tracks.insert(rows[0], made);
                }
                track
            }
        };
        let id = short_id();
        let mut clip = json!({"id": id, "track": track, "start": start, "length": length, "from": 0, "source": source});
        if seen && sound {
            clip["own"] = json!(true);
        }
        self.clips_mut().push(clip);
        self.name(op, vec![id])
    }

    /// Put what is in a compound back on the tracks, as far as its clip shows it.
    pub(super) fn dissolve(&mut self, op: &Value) -> Result<()> {
        let name = &op["clip"];
        let id = self.one("clips", name)?;
        let clip = self.clip(&id).clone();
        let home = clip["track"].as_str().unwrap_or("").to_owned();
        self.open_track(&home)?;
        let source = &clip["source"];
        ensure!(is_compound(source), "Clip {id} is not a compound clip");
        let only = source["kind"] == "compoundsound";
        self.clips_mut().retain(|other| {
            other["id"] != clip["id"]
                && (clip["link"].is_null()
                    || other["link"] != clip["link"]
                    || other["source"]["id"] != source["id"])
        });
        let taken: BTreeSet<String> = self
            .clips()
            .iter()
            .filter_map(|clip| clip["id"].as_str().map(str::to_owned))
            .collect();
        let renamed = list(source, "clips")
            .any(|one| one["id"].as_str().is_some_and(|id| taken.contains(id)));
        let mut names: HashMap<String, String> = HashMap::new();
        let mut fresh = |value: &Value| match value.as_str() {
            Some(name) if renamed => {
                json!(names.entry(name.to_owned()).or_insert_with(short_id))
            }
            _ => value.clone(),
        };
        let mut at = self
            .tracks()
            .iter()
            .position(|track| track["id"] == home.as_str())
            .unwrap_or(0);
        let all = pieces(&clip);
        let mut back = Vec::new();
        for track in list(source, "tracks") {
            let mut row: Vec<Value> = all
                .iter()
                .filter(|one| one["track"] == track["id"] && whole(one, "length") >= SHORTEST)
                .cloned()
                .collect();
            let (mut kind, mut settings) = (track["kind"].as_str().unwrap_or("").to_owned(), track);
            let plain = json!({});
            if only && kind != "sound" {
                // The sound that was taken out of a compound: its videos come back as their sound.
                row.retain(|one| one["own"] == true);
                for one in &mut row {
                    one["source"]["kind"] = json!(heard_kind(&one["source"]));
                    one["fadeIn"] = one["soundIn"].clone();
                    one["fadeOut"] = one["soundOut"].clone();
                    one.as_object_mut().unwrap().retain(|name, value| {
                        !value.is_null()
                            && !matches!(name.as_str(), "own" | "soundIn" | "soundOut" | "join")
                    });
                }
                (kind, settings) = ("sound".into(), &plain);
            }
            if row.is_empty() {
                continue;
            }
            let id = settings["id"].as_str().unwrap_or("");
            let there = self.tracks().iter().any(|track| {
                track["id"] == id && track["kind"] == *kind && track["locked"] != true
            }) && row.iter().all(|one| {
                self.row(id).iter().all(|other| {
                    whole(other, "start") >= end(one) || end(other) <= whole(one, "start")
                })
            });
            let to = if there {
                id.to_owned()
            } else {
                let made = self.new_track(&kind, "");
                let tracks = self.project["tracks"].as_array_mut().unwrap();
                let place = tracks.iter().position(|one| one["id"] == *made).unwrap();
                for (name, value) in settings.as_object().into_iter().flatten() {
                    if name != "id" {
                        tracks[place][name] = value.clone();
                    }
                }
                if kind != "sound" {
                    let track = tracks.remove(place);
                    tracks.insert(at, track);
                    at += 1;
                }
                made
            };
            for mut one in row {
                one["track"] = json!(to);
                for name in ["id", "link", "group"] {
                    if !one[name].is_null() {
                        one[name] = fresh(&one[name]);
                    }
                }
                back.push(one["id"].as_str().unwrap_or("").to_owned());
                self.clips_mut().push(one);
            }
        }
        self.name(op, back)
    }

    /// Changes inside of a compound: `{"op": "inside", "clip": ID, "ops": [...]}`.
    pub(super) fn inside(&mut self, op: &Value) -> Result<()> {
        let id = self.one("clips", &op["clip"])?;
        let clip = self.clip(&id);
        self.open_track(clip["track"].as_str().unwrap_or(""))?;
        let source = clip["source"].clone();
        ensure!(is_compound(&source), "Clip {id} is not a compound clip");
        ensure!(
            list(op, "ops").all(|op| op["op"] != "project"),
            "The settings of a project are those of the whole film; change them outside of the compound"
        );
        let mut inner = inside_of(&source, &self.project["fps"]);
        let done = run(&mut inner, &op["ops"], self.resolve)
            .with_context(|| format!("Inside of clip {id}"))?;
        ensure!(
            list(&inner, "clips").all(|clip| depth_of(&clip["source"]) < DEEPEST),
            "Compound clips can lie at most {DEEPEST} deep in each other"
        );
        let sound = has_sound(&inner);
        let mut fresh = json!({"tracks": inner["tracks"], "clips": inner["clips"], "marks": inner["marks"], "length": length_of(&inner)});
        if !sound {
            fresh["sound"] = json!(false);
        }
        share(self.clips_mut(), &source["id"], &fresh, &short_id());
        for (name, ids) in done.made {
            self.done.made.entry(name).or_insert(ids);
        }
        self.done.notes.extend(
            done.notes
                .into_iter()
                .map(|note| format!("Inside of {id}: {note}")),
        );
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn start() -> Value {
        let clip = |id: &str, track: &str, start: f64, length: f64, source: Value| json!({"id": id, "track": track, "start": samples(start), "length": samples(length), "from": 0, "source": source});
        let film = json!({"kind": "video", "url": "/api/projects/x/a.mp4", "length": 4_800_000});
        let mut project = json!({"version": 1, "name": "", "width": 1920, "height": 1080, "fps": 30, "volume": 1,
            "tracks": [{"id": "txt", "kind": "text"}, {"id": "pic", "kind": "picture"}, {"id": "snd", "kind": "sound"}],
            "clips": [clip("aa", "pic", 0.0, 4.0, film.clone()), clip("bb", "pic", 4.0, 4.0, film), clip("tt", "txt", 1.0, 4.0, json!({"kind": "text", "text": "Hi"})),
                clip("ss", "snd", 0.0, 8.0, json!({"kind": "audio", "url": "/api/projects/x/a.wav", "length": 4_800_000}))]});
        project["clips"][0]["own"] = json!(true);
        project
    }
    fn go(project: &mut Value, ops: Value) -> Result<Done> {
        run(project, &ops, &|source| Ok(source.clone()))
    }
    fn times(project: &Value) -> Vec<(String, String, f64, f64)> {
        let mut out: Vec<_> = list(project, "clips")
            .map(|clip| {
                let text = |name: &str| clip[name].as_str().unwrap().to_owned();
                (
                    text("id"),
                    text("track"),
                    seconds(whole(clip, "start")),
                    seconds(whole(clip, "length")),
                )
            })
            .collect();
        out.sort_by(|a, b| a.0.cmp(&b.0));
        out
    }

    #[test]
    fn clips_become_one_and_come_back_as_they_were() {
        let mut project = start();
        let before = times(&project);
        let done = go(&mut project, json!([{"op": "compound", "clips": ["aa", "bb", "tt"], "name": "Opening", "as": "one"}])).unwrap();
        let id = &done.made["one"][0];
        let clip = list(&project, "clips")
            .find(|clip| clip["id"] == *id)
            .unwrap();
        assert_eq!(
            (clip["track"].as_str(), whole(clip, "length"), &clip["own"]),
            (Some("pic"), samples(8.0), &json!(true))
        );
        assert_eq!(list(&clip["source"], "tracks").count(), 3);
        assert_eq!(row(clip)["inside"][0]["clips"][0]["id"], "tt");
        go(&mut project, json!([{"op": "dissolve", "clip": id}])).unwrap();
        assert_eq!(times(&project), before);
    }

    #[test]
    fn a_change_inside_reaches_every_copy() {
        let mut project = start();
        let done = go(
            &mut project,
            json!([{"op": "compound", "clips": ["bb"], "as": "one"}]),
        )
        .unwrap();
        let id = done.made["one"][0].clone();
        let mut copy = list(&project, "clips")
            .find(|clip| clip["id"] == *id)
            .unwrap()
            .clone();
        copy["id"] = json!("copy");
        copy["start"] = json!(samples(20.0));
        project["clips"].as_array_mut().unwrap().push(copy);
        go(
            &mut project,
            json!([{"op": "inside", "clip": id, "ops": [{"op": "trim", "clip": "bb", "end": 2}]}]),
        )
        .unwrap();
        let lengths: Vec<_> = list(&project, "clips")
            .filter(|clip| is_compound(&clip["source"]))
            .map(|clip| (whole(clip, "length"), whole(&clip["source"], "length")))
            .collect();
        assert_eq!(lengths, [(samples(2.0), samples(2.0)); 2]);
        let error = go(
            &mut project,
            json!([{"op": "inside", "clip": id, "ops": [{"op": "project", "ratio": "9:16"}]}]),
        )
        .unwrap_err();
        assert!(error.to_string().contains("whole film"));
        assert!(
            go(
                &mut project,
                json!([{"op": "inside", "clip": "aa", "ops": []}])
            )
            .is_err()
        );
        // What was made inside is not on this timeline.
        let error = go(&mut project, json!([{"op": "inside", "clip": id, "ops": [{"op": "split", "clip": "bb", "at": 1, "as": "x"}]}, {"op": "remove", "clip": "$x"}])).unwrap_err();
        assert!(
            error.to_string().contains("not on this timeline"),
            "{error}"
        );
    }

    #[test]
    fn compounds_have_a_deepest_place() {
        let mut project = start();
        for i in 0..DEEPEST {
            let id = list(&project, "clips")
                .find(|clip| clip["track"] == "txt" || depth_of(&clip["source"]) == i && i > 0)
                .unwrap()["id"]
                .clone();
            go(&mut project, json!([{"op": "compound", "clip": id}])).unwrap();
        }
        let id = list(&project, "clips")
            .find(|clip| depth_of(&clip["source"]) == DEEPEST)
            .unwrap()["id"]
            .clone();
        assert!(go(&mut project, json!([{"op": "compound", "clip": id}])).is_err());
    }
}
