//! How a clip of a project runs through its source, as in `src/web/project-edit.js`: `speed` is
//! how much of the source passes in a sample over the whole clip, and with a `curve` it is the
//! mean of a speed that changes at the points of it.

use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::f64::consts::PI;

const STEPS: usize = 512;
/// The slowest and fastest a clip is played, and a point of a curve can be.
pub const SPEEDS: (f64, f64) = (0.1, 100.0);
pub const CURVED: (f64, f64) = (0.1, 10.0);
type Points = Vec<(f64, f64)>;

/// The curves with a name, as `PACES` of the page.
pub const PACES: [(&str, &[(f64, f64)]); 7] = [
    (
        "custom",
        &[(0.0, 1.0), (0.25, 1.0), (0.5, 1.0), (0.75, 1.0), (1.0, 1.0)],
    ),
    (
        "montage",
        &[
            (0.0, 0.9),
            (0.22, 0.9),
            (0.4, 6.0),
            (0.58, 0.5),
            (0.76, 5.0),
            (0.88, 0.9),
            (1.0, 0.9),
        ],
    ),
    (
        "hero",
        &[
            (0.0, 1.0),
            (0.2, 5.0),
            (0.4, 0.5),
            (0.6, 0.5),
            (0.8, 5.0),
            (1.0, 1.0),
        ],
    ),
    (
        "bullet",
        &[
            (0.0, 5.0),
            (0.3, 5.0),
            (0.42, 0.5),
            (0.58, 0.5),
            (0.7, 5.0),
            (1.0, 5.0),
        ],
    ),
    (
        "jump",
        &[(0.0, 0.9), (0.4, 0.9), (0.5, 8.0), (0.6, 0.9), (1.0, 0.9)],
    ),
    (
        "flashin",
        &[(0.0, 5.0), (0.35, 5.0), (0.6, 1.0), (1.0, 1.0)],
    ),
    (
        "flashout",
        &[(0.0, 1.0), (0.4, 1.0), (0.65, 5.0), (1.0, 5.0)],
    ),
];

/// How a clip runs: its mean speed, how much of its source it shows, and its curve.
pub struct Pace {
    speed: f64,
    length: f64,
    points: Points,
    table: Vec<f64>,
}

fn speed_at(points: &[(f64, f64)], x: f64) -> f64 {
    match points.iter().position(|(at, _)| *at > x) {
        None => points[points.len() - 1].1,
        Some(0) => points[0].1,
        Some(next) => {
            let ((a, from), (b, to)) = (points[next - 1], points[next]);
            from * (to / from).powf((1.0 - ((x - a) / (b - a) * PI).cos()) / 2.0)
        }
    }
}
fn table(points: &[(f64, f64)]) -> Vec<f64> {
    let slow = |x: f64| 1.0 / speed_at(points, x);
    let mut out = vec![0.0];
    for i in 1..=STEPS {
        let part =
            slow((i - 1) as f64 / STEPS as f64) + 4.0 * slow((i as f64 - 0.5) / STEPS as f64);
        let part = (part + slow(i as f64 / STEPS as f64)) / 6.0 / STEPS as f64;
        out.push(out[i - 1] + part);
    }
    out
}

impl Pace {
    pub fn of(clip: &Value) -> Self {
        let points: Points = clip["curve"]["points"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|point| Some((point[0].as_f64()?, point[1].as_f64()?)))
            .filter(|(x, speed)| x.is_finite() && *speed > 0.0)
            .collect();
        let table = if points.is_empty() {
            Vec::new()
        } else {
            table(&points)
        };
        Self {
            speed: clip["speed"].as_f64().unwrap_or(1.0),
            length: clip["length"].as_f64().unwrap_or(0.0).max(1.0),
            points,
            table,
        }
    }

    /// How far into what it shows a clip is `at` samples after its start.
    pub fn source_at(&self, at: f64) -> f64 {
        if self.points.is_empty() {
            return at * self.speed;
        }
        let (table, all, whole) = (&self.table, self.table[STEPS], self.length * self.speed);
        let time = at / self.length * all;
        if time <= 0.0 {
            return time * speed_at(&self.points, 0.0) * whole;
        }
        if time >= all {
            return whole + (time - all) * speed_at(&self.points, 1.0) * whole;
        }
        let low = table.partition_point(|passed| *passed <= time) - 1;
        (low as f64 + (time - table[low]) / (table[low + 1] - table[low])) / STEPS as f64 * whole
    }

    /// When a clip is `offset` samples into what it shows.
    pub fn played_at(&self, offset: f64) -> f64 {
        if self.points.is_empty() {
            return offset / self.speed;
        }
        let (table, all) = (&self.table, self.table[STEPS]);
        let (x, scale) = (offset / (self.length * self.speed), self.length / all);
        if x <= 0.0 {
            return x / speed_at(&self.points, 0.0) * scale;
        }
        if x >= 1.0 {
            return (all + (x - 1.0) / speed_at(&self.points, 1.0)) * scale;
        }
        let i = ((x * STEPS as f64) as usize).min(STEPS - 1);
        (table[i] + (table[i + 1] - table[i]) * (x * STEPS as f64 - i as f64)) * scale
    }

    /// Give `clip` the part from `a` to `b`, in samples after its start as it is: each moment that
    /// stays shows what it did.
    pub fn cut(&self, clip: &mut Value, a: i64, b: i64) {
        let first = self.source_at(a as f64);
        let from = clip["from"].as_f64().unwrap_or(0.0) + first;
        clip["from"] = json!(from.round().max(0.0) as u64);
        clip["length"] = json!(b - a);
        if self.points.is_empty() || (a == 0 && b as f64 == self.length) {
            return;
        }
        let (last, whole) = (self.source_at(b as f64), self.length * self.speed);
        let wide = last - first;
        // The next point on either side of the cut stays, so that no bend changes.
        let moved: Points = self
            .points
            .iter()
            .map(|(x, speed)| ((x * whole - first) / wide, *speed))
            .collect();
        let points: Vec<_> = (0..moved.len())
            .filter(|i| {
                moved.get(i + 1).is_none_or(|next| next.0 > 0.0)
                    && (*i == 0 || moved[i - 1].0 < 1.0)
            })
            .map(|i| json!([moved[i].0, moved[i].1]))
            .collect();
        clip["curve"]["points"] = json!(points);
        clip["speed"] = json!(wide / (b - a) as f64);
    }
}

/// Read a curve: the name of one, or its points of [part of what is shown, speed].
pub fn curve(value: &Value) -> Result<(Value, f64)> {
    let names = || {
        PACES
            .iter()
            .map(|(name, _)| *name)
            .collect::<Vec<_>>()
            .join(", ")
    };
    let (id, points) = if let Some(name) = value.as_str() {
        let (id, points) = PACES
            .iter()
            .find(|(id, _)| *id == name)
            .with_context(|| format!("'curve' is one of {}, or a list of points", names()))?;
        (*id, points.to_vec())
    } else {
        let list = value
            .as_array()
            .filter(|list| (2..=50).contains(&list.len()))
            .with_context(|| {
                format!(
                    "'curve' is one of {}, or 2 to 50 points of [part from 0 to 1, speed]",
                    names()
                )
            })?;
        let points = list
            .iter()
            .map(|point| Some((point[0].as_f64()?, point[1].as_f64()?)))
            .collect::<Option<Points>>()
            .context("A point of 'curve' is [part from 0 to 1, speed]")?;
        ("custom", points)
    };
    ensure!(
        points[0].0 == 0.0
            && points[points.len() - 1].0 == 1.0
            && points.windows(2).all(|pair| pair[0].0 < pair[1].0),
        "The points of 'curve' go from 0 to 1 in order"
    );
    ensure!(
        points
            .iter()
            .all(|(_, speed)| (CURVED.0..=CURVED.1).contains(speed)),
        "A speed of 'curve' is a number from {} to {}",
        CURVED.0,
        CURVED.1
    );
    let mean = 1.0 / table(&points)[STEPS];
    Ok((
        json!({"id": id, "points": points.iter().map(|(x, speed)| json!([x, speed])).collect::<Vec<_>>()}),
        mean,
    ))
}

/// A curve as it is told: its name while its points are those of the name, else the points.
pub fn name_of(clip: &Value) -> Value {
    let points = Pace::of(clip).points;
    if points.is_empty() {
        return Value::Null;
    }
    if let Some((id, _)) = PACES.iter().find(|(_, usual)| *usual == points) {
        return json!(id);
    }
    let mut out = vec![json!([0, speed_at(&points, 0.0)])];
    out.extend(
        points
            .iter()
            .filter(|(x, _)| *x > 0.001 && *x < 0.999)
            .map(|(x, speed)| json!([x, speed])),
    );
    out.push(json!([1, speed_at(&points, 1.0)]));
    json!(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_curve_shows_all_of_the_clip_and_can_be_cut() {
        for (name, _) in PACES {
            let (curve, mean) = curve(&json!(name)).unwrap();
            let clip = json!({"from": 48000, "length": 96000, "speed": mean, "curve": curve});
            let pace = Pace::of(&clip);
            assert!((pace.source_at(96000.0) - 96000.0 * mean).abs() < 1.0);
            let mut cut = clip.clone();
            pace.cut(&mut cut, 30000, 70000);
            let part = Pace::of(&cut);
            for at in (0..40000).step_by(977) {
                let was = 48000.0 + pace.source_at((30000 + at) as f64);
                let now = cut["from"].as_f64().unwrap() + part.source_at(at as f64);
                assert!((was - now).abs() < 96.0, "{name} {at}: {was} {now}");
                assert!((pace.played_at(pace.source_at(at as f64)) - at as f64).abs() < 0.5);
            }
        }
        assert!(super::curve(&json!("fast")).is_err());
        assert!(super::curve(&json!([[0, 1], [1, 99]])).is_err());
        assert!(super::curve(&json!([[0.2, 1], [1, 2]])).is_err());
    }

    #[test]
    fn the_curves_are_those_of_the_page() {
        let page = include_str!("../../../../web/project-edit.js");
        for (name, points) in PACES {
            let list: Vec<String> = points
                .iter()
                .map(|(x, speed)| format!("[{x}, {speed}]"))
                .collect();
            let line = format!("{name}: [{}]", list.join(", "));
            assert!(page.contains(&line), "{line}");
        }
    }
}
