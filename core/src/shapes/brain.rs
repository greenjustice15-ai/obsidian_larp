//! Procedural brain: two hemispheres with a longitudinal fissure, temporal lobes,
//! sulci (low-frequency noise grooves), cerebellum with folia, brainstem + spine.
//! Axes: x = lateral (left/right), y = up, z = front.

use super::{ring, Region, Shape};
use crate::layout::V3;
use crate::rng::Rng;

pub struct BrainParams {
    /// Width of the longitudinal fissure (0..0.3).
    pub gap: f32,
    /// How far down the fissure cuts (0..1).
    pub fissure: f32,
    /// Sulci groove strength (0..1).
    pub sulci: f32,
    pub cerebellum: bool,
    pub stem: bool,
    /// Area weights: frontal, parietal, temporal, occipital, cerebellum, stem.
    pub weights: [f32; 6],
    /// Cortex shell thickness (surface vs volume).
    pub thickness: f32,
}

pub struct Brain {
    pub p: BrainParams,
}

#[inline]
fn sd_ellipsoid(p: V3, c: V3, r: V3) -> f32 {
    let q = [(p[0] - c[0]) / r[0], (p[1] - c[1]) / r[1], (p[2] - c[2]) / r[2]];
    let k0 = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2]).sqrt();
    let q1 = [q[0] / r[0], q[1] / r[1], q[2] / r[2]];
    let k1 = (q1[0] * q1[0] + q1[1] * q1[1] + q1[2] * q1[2]).sqrt().max(1e-6);
    k0 * (k0 - 1.0) / k1
}

#[inline]
fn smin(a: f32, b: f32, k: f32) -> f32 {
    let h = (0.5 + 0.5 * (b - a) / k).clamp(0.0, 1.0);
    b + (a - b) * h - k * h * (1.0 - h)
}

/// Smooth, cheap "gyri" noise in roughly [-1, 1].
#[inline]
pub fn gyri(p: V3) -> f32 {
    let a = (p[0] * 6.3 + (p[2] * 3.1).sin() * 1.3).sin();
    let b = (p[1] * 7.7 + (p[0] * 2.3).sin() * 1.1 + 0.7).sin();
    let c = (p[2] * 5.9 + (p[1] * 2.9).sin() * 1.2 + 1.9).sin();
    (a * b + b * c + c * a) * 0.6
}

impl Brain {
    pub fn cortex_sdf(&self, p: V3) -> f32 {
        let hx = 0.47 + self.p.gap * 0.5;
        let r = [0.56, 0.66, 1.08];
        let mut d = sd_ellipsoid(p, [-hx, 0.18, -0.02], r).min(sd_ellipsoid(p, [hx, 0.18, -0.02], r));
        for s in [-1.0f32, 1.0] {
            d = smin(d, sd_ellipsoid(p, [s * 0.6, -0.28, 0.18], [0.36, 0.3, 0.58]), 0.12);
        }
        // flatten the base
        d = d.max(-(p[1] + 0.6));
        // longitudinal fissure: remove a slab from the top down to `fissure`
        let top = 0.86;
        let floor = top - self.p.fissure * 1.15;
        let slab = (p[0].abs() - (self.p.gap * 0.5 + 0.012)).max(floor - p[1]);
        d.max(-slab)
    }

    fn lobe(p: V3) -> usize {
        if p[1] < -0.05 && p[0].abs() > 0.38 && p[2] > -0.45 {
            2 // temporal
        } else if p[2] > 0.32 {
            0 // frontal
        } else if p[2] < -0.58 {
            3 // occipital
        } else {
            1 // parietal
        }
    }

    fn sample_cortex(&self, count: usize, rng: &mut Rng) -> Vec<V3> {
        let mut out = Vec::with_capacity(count);
        let wmax = self.p.weights[..4].iter().cloned().fold(1e-6f32, f32::max);
        let th = self.p.thickness.max(0.02);
        let mut guard = 0usize;
        while out.len() < count && guard < count * 400 + 10_000 {
            guard += 1;
            let p = [rng.range(-1.12, 1.12), rng.range(-0.62, 0.88), rng.range(-1.14, 1.14)];
            let d = self.cortex_sdf(p);
            if d > 0.0 {
                continue;
            }
            let mut acc = if d > -th { 1.0 } else { 0.1 };
            acc *= self.p.weights[Self::lobe(p)].max(0.0) / wmax;
            let g = gyri(p).abs();
            let groove = ((g - 0.04) / 0.3).clamp(0.0, 1.0);
            acc *= 1.0 + (groove - 1.0) * self.p.sulci;
            if rng.f32() < acc {
                out.push(p);
            }
        }
        while out.len() < count {
            // extremely unlikely fallback (all weights zero)
            out.push([rng.range(-0.5, 0.5), rng.range(0.0, 0.5), rng.range(-0.8, 0.8)]);
        }
        out
    }

    fn sample_cerebellum(&self, count: usize, rng: &mut Rng) -> Vec<V3> {
        let c = [0.0, -0.5, -0.72];
        let r = [0.62, 0.3, 0.38];
        let mut out = Vec::with_capacity(count);
        let mut guard = 0usize;
        while out.len() < count && guard < count * 200 + 1000 {
            guard += 1;
            let p = [
                c[0] + rng.range(-r[0], r[0]),
                c[1] + rng.range(-r[1], r[1]),
                c[2] + rng.range(-r[2], r[2]),
            ];
            let d = sd_ellipsoid(p, c, r);
            if d > 0.0 {
                continue;
            }
            // folia: thin horizontal stripes, stronger towards the surface
            let stripe = ((p[1] * 52.0 + p[2] * 18.0).sin() + 1.0) * 0.5;
            let acc = if d > -0.07 { 0.35 + 0.65 * stripe } else { 0.12 };
            if rng.f32() < acc {
                out.push(p);
            }
        }
        while out.len() < count {
            out.push(c);
        }
        out
    }

    fn sample_stem(&self, count: usize, rng: &mut Rng) -> Vec<V3> {
        // (start, end, r_start, r_end)
        let segs: [(V3, V3, f32, f32); 2] = [
            ([0.0, -0.12, -0.24], [0.0, -0.98, -0.42], 0.13, 0.09),
            ([0.0, -0.98, -0.42], [0.0, -2.05, -0.48], 0.06, 0.03),
        ];
        let wts: Vec<f32> = segs
            .iter()
            .map(|s| crate::layout::len(crate::layout::sub(s.1, s.0)) * (s.2 + s.3))
            .collect();
        let tot: f32 = wts.iter().sum();
        (0..count)
            .map(|_| {
                let s = if rng.f32() * tot < wts[0] { &segs[0] } else { &segs[1] };
                let t = rng.f32();
                let rad = (s.2 + (s.3 - s.2) * t) * rng.f32().sqrt();
                let a = rng.f32() * core::f32::consts::TAU;
                [
                    s.0[0] + (s.1[0] - s.0[0]) * t + rad * a.cos(),
                    s.0[1] + (s.1[1] - s.0[1]) * t,
                    s.0[2] + (s.1[2] - s.0[2]) * t + rad * a.sin(),
                ]
            })
            .collect()
    }
}

impl Shape for Brain {
    fn has(&self, r: Region) -> bool {
        match r {
            Region::Main | Region::Ring => true,
            Region::Side => self.p.cerebellum,
            Region::Stem => self.p.stem,
        }
    }
    fn sample(&self, r: Region, count: usize, rng: &mut Rng) -> Vec<V3> {
        match r {
            Region::Main => self.sample_cortex(count, rng),
            Region::Side => self.sample_cerebellum(count, rng),
            Region::Stem => self.sample_stem(count, rng),
            Region::Ring => ring(count, 1.45, rng),
        }
    }
    fn decor_share(&self, r: Region) -> f32 {
        match r {
            Region::Side => 0.07 * self.p.weights[4].max(0.0),
            Region::Stem => 0.06 * self.p.weights[5].max(0.0),
            _ => 0.0,
        }
    }
    fn order_key(&self, r: Region, p: &V3) -> f32 {
        match r {
            Region::Stem => p[1],
            Region::Side => p[0],
            Region::Ring => p[2].atan2(p[0]),
            Region::Main => 0.0,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn brain() -> Brain {
        Brain {
            p: BrainParams {
                gap: 0.06,
                fissure: 0.6,
                sulci: 0.5,
                cerebellum: true,
                stem: true,
                weights: [1.0; 6],
                thickness: 0.12,
            },
        }
    }
    #[test]
    fn fissure_is_empty_at_the_top() {
        let b = brain();
        assert!(b.cortex_sdf([0.0, 0.75, 0.0]) > 0.0, "top midline must be outside (fissure)");
        assert!(b.cortex_sdf([0.45, 0.3, 0.0]) < 0.0, "inside a hemisphere");
    }
    #[test]
    fn samples_have_exact_count_and_stay_in_bounds() {
        let b = brain();
        let mut r = Rng::new(1);
        let s = b.sample(Region::Main, 5000, &mut r);
        assert_eq!(s.len(), 5000);
        assert!(s.iter().all(|p| p[0].abs() <= 1.12 && p[1] <= 0.88 && p[1] >= -0.62));
        let st = b.sample(Region::Stem, 500, &mut r);
        assert!(st.iter().all(|p| p[1] <= -0.1 && p[1] >= -2.06));
    }
}
