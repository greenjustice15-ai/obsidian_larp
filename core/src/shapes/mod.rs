//! Procedural target shapes. Each shape can sample points in a few semantic regions;
//! `assign` turns those samples into stable, cluster-aware slots.

pub mod brain;
pub mod galaxy;
pub mod sphere;

use crate::layout::V3;
use crate::rng::Rng;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Region {
    /// The main body: cortex, sphere surface, galaxy arms.
    Main = 0,
    /// Secondary body: cerebellum, sphere core, galaxy bulge.
    Side = 1,
    /// Brainstem + spine (raw material / non-note nodes).
    Stem = 2,
    /// Ring around the shape (orphans).
    Ring = 3,
}

pub trait Shape {
    fn has(&self, r: Region) -> bool;
    fn sample(&self, r: Region, count: usize, rng: &mut Rng) -> Vec<V3>;
    /// Fraction of the dust budget that should decorate a region even when no node lives there.
    fn decor_share(&self, _r: Region) -> f32 {
        0.0
    }
    /// How items are ordered inside a non-main region (sort key of a slot).
    fn order_key(&self, r: Region, p: &V3) -> f32 {
        match r {
            Region::Stem => p[1],
            Region::Ring => p[2].atan2(p[0]),
            _ => p[0] * 3.0 + p[1],
        }
    }
    /// Growth exponent for cluster patches (2 = surface-like, 3 = volume-like).
    fn patch_dim(&self) -> f32 {
        2.5
    }
}

/// Points on a ring of radius `r` in the xz plane with a little jitter.
pub fn ring(count: usize, r: f32, rng: &mut Rng) -> Vec<V3> {
    (0..count)
        .map(|i| {
            let a = (i as f32 + rng.f32() * 0.5) / count.max(1) as f32 * core::f32::consts::TAU;
            let rr = r + rng.normal() * 0.025;
            [rr * a.cos(), rng.normal() * 0.02, rr * a.sin()]
        })
        .collect()
}

/// Fibonacci lattice on a sphere of radius `r`.
pub fn fibonacci(count: usize, r: f32, jitter: f32, rng: &mut Rng) -> Vec<V3> {
    let n = count.max(1) as f32;
    (0..count)
        .map(|i| {
            let y = 1.0 - 2.0 * (i as f32 + 0.5) / n;
            let rad = (1.0 - y * y).max(0.0).sqrt();
            let th = i as f32 * 2.399_963_2;
            let rr = r * (1.0 + rng.normal() * jitter);
            [rr * rad * th.cos(), rr * y, rr * rad * th.sin()]
        })
        .collect()
}
