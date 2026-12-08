//! Dotted sphere (Fibonacci lattice surface) with a small inner core.

use super::{fibonacci, ring, Region, Shape};
use crate::layout::V3;
use crate::rng::Rng;

pub struct Sphere {
    /// Radial jitter of the surface (0 = perfectly crisp lattice).
    pub jitter: f32,
}

impl Shape for Sphere {
    fn has(&self, r: Region) -> bool {
        !matches!(r, Region::Stem)
    }
    fn sample(&self, r: Region, count: usize, rng: &mut Rng) -> Vec<V3> {
        match r {
            Region::Main => fibonacci(count, 1.0, self.jitter, rng),
            Region::Side | Region::Stem => (0..count)
                .map(|_| {
                    let v = [rng.normal(), rng.normal(), rng.normal()];
                    let l = crate::layout::len(v).max(1e-6);
                    let r = 0.28 * rng.f32().cbrt();
                    [v[0] / l * r, v[1] / l * r, v[2] / l * r]
                })
                .collect(),
            Region::Ring => ring(count, 1.62, rng),
        }
    }
    fn decor_share(&self, r: Region) -> f32 {
        if r == Region::Side {
            0.03
        } else {
            0.0
        }
    }
    fn patch_dim(&self) -> f32 {
        2.0
    }
}
