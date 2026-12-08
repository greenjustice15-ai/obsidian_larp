//! Per-point stagger values for morph transitions (0..1, used as a delay in the shader).

use crate::layout::V3;
use crate::rng::Rng;

pub const STAGGER_NONE: u32 = 0;
pub const STAGGER_CLUSTER: u32 = 1;
pub const STAGGER_BIRTH: u32 = 2;
pub const STAGGER_DISTANCE: u32 = 3;
pub const STAGGER_RANDOM: u32 = 4;

pub fn stagger(
    mode: u32,
    labels: &[u32],
    k: u32,
    birth: &[f32],
    nodes: &[V3],
    dust: &[V3],
    dust_owner: &[u32],
    seed: u64,
) -> Vec<f32> {
    let n = labels.len();
    let mut rng = Rng::new(seed ^ 0x57A6);
    let dist = |p: &V3| (p[0] * p[0] + p[1] * p[1] + p[2] * p[2]).sqrt();
    let maxd = nodes.iter().chain(dust.iter()).map(dist).fold(1e-6f32, f32::max);
    let node_val = |i: usize, rng: &mut Rng| -> f32 {
        match mode {
            STAGGER_CLUSTER => labels[i] as f32 / (k.max(2) - 1) as f32,
            STAGGER_BIRTH => birth[i].clamp(0.0, 1.0),
            STAGGER_DISTANCE => dist(&nodes[i]) / maxd,
            STAGGER_RANDOM => rng.f32(),
            _ => 0.0,
        }
    };
    let mut out: Vec<f32> = (0..n).map(|i| node_val(i, &mut rng)).collect();
    for (j, &o) in dust_owner.iter().enumerate() {
        let v = match mode {
            STAGGER_NONE => 0.0,
            STAGGER_DISTANCE => dist(&dust[j]) / maxd,
            STAGGER_RANDOM => rng.f32(),
            _ => (out[o as usize] + rng.normal() * 0.02).clamp(0.0, 1.0),
        };
        out.push(v);
    }
    out
}
