//! Spiral galaxy: logarithmic arms in the xz plane, a central bulge and a faint halo ring.

use super::{ring, Region, Shape};
use crate::layout::V3;
use crate::rng::Rng;

pub struct Galaxy {
    pub arms: u32,
    /// Angular spread of each arm (0..1).
    pub spread: f32,
    /// Disc thickness (0..1).
    pub thickness: f32,
    /// How many turns the arms make.
    pub twist: f32,
}

impl Shape for Galaxy {
    fn has(&self, r: Region) -> bool {
        !matches!(r, Region::Stem)
    }
    fn sample(&self, r: Region, count: usize, rng: &mut Rng) -> Vec<V3> {
        let arms = self.arms.max(1) as f32;
        match r {
            Region::Main => (0..count)
                .map(|_| {
                    let arm = (rng.f32() * arms).floor();
                    let t = rng.f32().powf(0.7);
                    let rad = 0.18 + 1.05 * t;
                    let ang = arm / arms * core::f32::consts::TAU
                        + t * self.twist * core::f32::consts::TAU
                        + rng.normal() * self.spread * (0.35 + 0.4 * (1.0 - t));
                    let rr = rad + rng.normal() * 0.04;
                    let h = rng.normal() * self.thickness * 0.12 * (1.0 - 0.6 * t);
                    [rr * ang.cos(), h, rr * ang.sin()]
                })
                .collect(),
            Region::Side | Region::Stem => (0..count)
                .map(|_| {
                    
                    [rng.normal() * 0.16, rng.normal() * 0.1 * self.thickness.max(0.2), rng.normal() * 0.16]
                })
                .collect(),
            Region::Ring => ring(count, 1.55, rng),
        }
    }
    fn decor_share(&self, r: Region) -> f32 {
        if r == Region::Side {
            0.08
        } else {
            0.0
        }
    }
    fn patch_dim(&self) -> f32 {
        2.0
    }
}
