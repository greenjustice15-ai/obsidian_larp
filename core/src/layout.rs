//! Force layouts: an O(k^2) layout for the (small) cluster graph, and a grid-hashed
//! O(n) force layout for the full node graph (near-field repulsion + springs + gravity +
//! cluster-centroid separation).

use crate::graph::Graph;
use crate::rng::Rng;

pub type V3 = [f32; 3];

#[inline]
pub fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
#[inline]
pub fn len(a: V3) -> f32 {
    (a[0] * a[0] + a[1] * a[1] + a[2] * a[2]).sqrt()
}
#[inline]
pub fn dist2(a: V3, b: V3) -> f32 {
    let d = sub(a, b);
    d[0] * d[0] + d[1] * d[1] + d[2] * d[2]
}

/// Lay out `k` clusters (sizes + weighted inter-cluster edges) in the unit ball.
pub fn cluster_layout(k: usize, sizes: &[f32], edges: &[(u32, u32, f32)], seed: u64, dims: usize) -> Vec<V3> {
    let mut rng = Rng::new(seed ^ 0xC1C1);
    if k == 0 {
        return Vec::new();
    }
    if k == 1 {
        return vec![[0.0; 3]];
    }
    // Start on a Fibonacci sphere, biggest clusters first so they spread out.
    let mut p: Vec<V3> = (0..k)
        .map(|i| {
            let y = 1.0 - 2.0 * (i as f32 + 0.5) / k as f32;
            let r = (1.0 - y * y).max(0.0).sqrt();
            let th = i as f32 * 2.399_963;
            let mut v = [r * th.cos(), y, r * th.sin()];
            if dims == 2 {
                v = [th.cos() * (i as f32 / k as f32).sqrt(), th.sin() * (i as f32 / k as f32).sqrt(), 0.0];
            }
            [v[0] + rng.range(-0.05, 0.05), v[1] + rng.range(-0.05, 0.05), if dims == 2 { 0.0 } else { v[2] }]
        })
        .collect();
    let maxw = edges.iter().map(|e| e.2).fold(1e-9f32, f32::max);
    let total: f32 = sizes.iter().sum::<f32>().max(1.0);
    let rad: Vec<f32> = sizes.iter().map(|s| 0.15 + (s / total).sqrt()).collect();
    let mut temp = 0.15f32;
    let mut disp = vec![[0f32; 3]; k];
    for _ in 0..220 {
        for d in disp.iter_mut() {
            *d = [0.0; 3];
        }
        for i in 0..k {
            for j in (i + 1)..k {
                let d = sub(p[i], p[j]);
                let l2 = (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).max(1e-4);
                let f = 0.02 * (rad[i] + rad[j]) / l2;
                for a in 0..3 {
                    disp[i][a] += d[a] * f;
                    disp[j][a] -= d[a] * f;
                }
            }
        }
        for &(a, b, w) in edges {
            let (a, b) = (a as usize, b as usize);
            if a >= k || b >= k || a == b {
                continue;
            }
            let d = sub(p[a], p[b]);
            let l = len(d).max(1e-4);
            let f = 0.6 * (w / maxw).sqrt() * l;
            for c in 0..3 {
                disp[a][c] -= d[c] / l * f;
                disp[b][c] += d[c] / l * f;
            }
        }
        for i in 0..k {
            for a in 0..3 {
                disp[i][a] -= p[i][a] * 0.05; // gravity
            }
            let l = len(disp[i]).max(1e-9);
            let s = l.min(temp) / l;
            for a in 0..3 {
                p[i][a] += disp[i][a] * s;
            }
            if dims == 2 {
                p[i][2] = 0.0;
            }
        }
        temp *= 0.985;
    }
    normalize_ball(&mut p, 1.0);
    p
}

/// Scale positions so the 95th-percentile radius is `r` (centred on the mean).
pub fn normalize_ball(p: &mut [V3], r: f32) {
    if p.is_empty() {
        return;
    }
    let n = p.len() as f32;
    let mut c = [0f32; 3];
    for v in p.iter() {
        for a in 0..3 {
            c[a] += v[a] / n;
        }
    }
    let mut rs: Vec<f32> = p.iter().map(|v| len(sub(*v, c))).collect();
    rs.sort_unstable_by(|a, b| a.partial_cmp(b).unwrap_or(core::cmp::Ordering::Equal));
    let q = rs[((rs.len() as f32 * 0.95) as usize).min(rs.len() - 1)].max(1e-6);
    let s = r / q;
    for v in p.iter_mut() {
        for a in 0..3 {
            v[a] = (v[a] - c[a]) * s;
        }
    }
}

pub struct ForceParams {
    pub repulsion: f32,
    pub link: f32,
    pub gravity: f32,
    pub damping: f32,
    pub iterations: usize,
    pub dims: usize,
}

/// Grid-hashed force layout. `init` gives start positions (usually cluster centre + jitter),
/// `cluster` lets far-apart groups push each other apart via their centroids.
pub fn force_layout(g: &Graph, init: &[V3], cluster: &[u32], fp: &ForceParams, seed: u64) -> Vec<V3> {
    let n = g.n;
    let mut p = init.to_vec();
    if n == 0 {
        return p;
    }
    let mut rng = Rng::new(seed ^ 0xF0CE);
    let mut vel = vec![[0f32; 3]; n];
    // ideal edge length for n points in a ball of radius ~1
    let kdist = (1.0 / n as f32).cbrt() * 1.6;
    // near-field cutoff; beyond it repulsion (1/r^2) is small and the cluster far-field term
    // below keeps groups apart. 2.2 instead of 3.0 cuts the pair count ~2.5x.
    let cut = kdist * 2.2;
    let cell = cut;
    let k = cluster.iter().cloned().max().map(|m| m as usize + 1).unwrap_or(1);
    let iters = fp.iterations.min((60_000_000 / n.max(1)).max(30));
    let mut keys: Vec<(u64, u32)> = Vec::with_capacity(n);
    let mut cells: Vec<(u64, usize, usize)> = Vec::new();
    let mut cell_of: std::collections::HashMap<u64, usize, std::hash::BuildHasherDefault<crate::text::FxHasher>> = Default::default();
    let mut temp = 0.08f32;
    for it in 0..iters {
        // --- grid hash
        keys.clear();
        for (i, v) in p.iter().enumerate() {
            keys.push((cell_key(v, cell), i as u32));
        }
        keys.sort_unstable_by_key(|e| e.0);
        let mut force = vec![[0f32; 3]; n];
        // near-field repulsion: cell list over the sorted keys; every cell visits itself and
        // its 13 "forward" neighbours, so each pair is evaluated exactly once
        let rep = fp.repulsion * kdist * kdist * 0.6;
        cells.clear();
        cell_of.clear();
        let mut st = 0usize;
        while st < keys.len() {
            let key = keys[st].0;
            let mut en = st + 1;
            while en < keys.len() && keys[en].0 == key {
                en += 1;
            }
            cell_of.insert(key, cells.len());
            cells.push((key, st, en));
            st = en;
        }
        let cut2 = cut * cut;
        let min2 = kdist * kdist * 0.01;
        let pair = |i: usize, j: usize, force: &mut Vec<V3>| {
            let d = sub(p[i], p[j]);
            let l2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
            if l2 > cut2 {
                return;
            }
            let f = rep / l2.max(min2);
            for a in 0..3 {
                force[i][a] += d[a] * f;
                force[j][a] -= d[a] * f;
            }
        };
        for &(key, s0, e0) in cells.iter() {
            for x in s0..e0 {
                for y in (x + 1)..e0 {
                    pair(keys[x].1 as usize, keys[y].1 as usize, &mut force);
                }
            }
            let (cx, cy, cz) = unpack(key);
            for &(dx, dy, dz) in FORWARD.iter() {
                if fp.dims == 2 && dz != 0 {
                    continue;
                }
                if let Some(&ci) = cell_of.get(&pack(cx + dx, cy + dy, cz + dz)) {
                    let (_, s1, e1) = cells[ci];
                    for x in s0..e0 {
                        for y in s1..e1 {
                            pair(keys[x].1 as usize, keys[y].1 as usize, &mut force);
                        }
                    }
                }
            }
        }
        // springs
        for i in 0..n {
            let (nb, ws) = g.neighbors(i);
            for (j, w) in nb.iter().zip(ws) {
                let j = *j as usize;
                if j <= i {
                    continue;
                }
                let d = sub(p[j], p[i]);
                let l = len(d).max(1e-6);
                let deg = (g.degree[i].min(g.degree[j]) as f32).max(1.0);
                let f = fp.link * (l - kdist) / l * w.min(4.0) / deg.sqrt() * 0.25;
                for a in 0..3 {
                    force[i][a] += d[a] * f;
                    force[j][a] -= d[a] * f;
                }
            }
        }
        // cluster centroid separation (far field approximation)
        if k > 1 && it % 2 == 0 {
            let mut cen = vec![[0f32; 3]; k];
            let mut cnt = vec![0f32; k];
            for i in 0..n {
                let c = cluster[i] as usize;
                cnt[c] += 1.0;
                for a in 0..3 {
                    cen[c][a] += p[i][a];
                }
            }
            for c in 0..k {
                if cnt[c] > 0.0 {
                    for a in 0..3 {
                        cen[c][a] /= cnt[c];
                    }
                }
            }
            let mut push = vec![[0f32; 3]; k];
            for a in 0..k {
                for b in (a + 1)..k {
                    if cnt[a] == 0.0 || cnt[b] == 0.0 {
                        continue;
                    }
                    let d = sub(cen[a], cen[b]);
                    let l2 = (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).max(1e-3);
                    let f = fp.repulsion * 0.0008 * (cnt[a] * cnt[b]).sqrt() / l2;
                    for x in 0..3 {
                        push[a][x] += d[x] * f / cnt[a].sqrt();
                        push[b][x] -= d[x] * f / cnt[b].sqrt();
                    }
                }
            }
            for i in 0..n {
                let c = cluster[i] as usize;
                for a in 0..3 {
                    force[i][a] += push[c][a] * 2.0;
                }
            }
        }
        // gravity + integrate
        for i in 0..n {
            for a in 0..3 {
                force[i][a] -= p[i][a] * fp.gravity * 0.02;
                vel[i][a] = (vel[i][a] + force[i][a]) * fp.damping;
            }
            let l = len(vel[i]).max(1e-12);
            let s = (l.min(temp)) / l;
            for a in 0..3 {
                p[i][a] += vel[i][a] * s;
            }
            if fp.dims == 2 {
                p[i][2] = 0.0;
            }
            if !p[i][0].is_finite() || !p[i][1].is_finite() || !p[i][2].is_finite() {
                p[i] = [rng.range(-0.1, 0.1), rng.range(-0.1, 0.1), 0.0];
            }
        }
        temp = (temp * 0.992).max(0.002);
    }
    p
}

#[inline]
fn cell_coords(v: &V3, cell: f32) -> (i32, i32, i32) {
    ((v[0] / cell).floor() as i32, (v[1] / cell).floor() as i32, (v[2] / cell).floor() as i32)
}
#[inline]
fn pack(x: i32, y: i32, z: i32) -> u64 {
    let f = |a: i32| ((a + (1 << 20)) as u64) & 0x1F_FFFF;
    (f(x) << 42) | (f(y) << 21) | f(z)
}
/// The 13 neighbour offsets that are lexicographically after (0,0,0).
const FORWARD: [(i32, i32, i32); 13] = [
    (0, 0, 1), (0, 1, -1), (0, 1, 0), (0, 1, 1), (1, -1, -1), (1, -1, 0), (1, -1, 1),
    (1, 0, -1), (1, 0, 0), (1, 0, 1), (1, 1, -1), (1, 1, 0), (1, 1, 1),
];
#[inline]
fn unpack(k: u64) -> (i32, i32, i32) {
    let g = |v: u64| (v & 0x1F_FFFF) as i32 - (1 << 20);
    (g(k >> 42), g(k >> 21), g(k))
}
#[inline]
fn cell_key(v: &V3, cell: f32) -> u64 {
    let (x, y, z) = cell_coords(v, cell);
    pack(x, y, z)
}

/// k nearest neighbours of a point set using a uniform grid (used for slot graphs).
pub fn grid_knn(p: &[V3], k: usize) -> Vec<u32> {
    let n = p.len();
    let mut out = vec![u32::MAX; n * k];
    if n < 2 {
        return out;
    }
    let mut lo = [f32::MAX; 3];
    let mut hi = [f32::MIN; 3];
    for v in p {
        for a in 0..3 {
            lo[a] = lo[a].min(v[a]);
            hi[a] = hi[a].max(v[a]);
        }
    }
    let vol = ((hi[0] - lo[0]).max(1e-3) * (hi[1] - lo[1]).max(1e-3) * (hi[2] - lo[2]).max(1e-3)).max(1e-9);
    let ext = (hi[0] - lo[0]).max(hi[1] - lo[1]).max(hi[2] - lo[2]).max(1e-3);
    let mut cell = (vol * (k as f32 * 0.5) / n as f32).cbrt().max(ext / n as f32);
    // shells are much sparser than their bbox suggests; grow the cell until occupancy is reasonable
    let mut keys: Vec<(u64, u32)> = Vec::with_capacity(n);
    for _ in 0..40 {
        keys.clear();
        for (i, v) in p.iter().enumerate() {
            keys.push((cell_key(v, cell), i as u32));
        }
        keys.sort_unstable_by_key(|e| e.0);
        let mut distinct = 1usize;
        for w in keys.windows(2) {
            if w[0].0 != w[1].0 {
                distinct += 1;
            }
        }
        if (n as f32 / distinct as f32) >= (k as f32 * 0.25).max(1.5) {
            break;
        }
        cell *= 1.5;
    }
    // cell table: neighbour cells are resolved once per cell, points are visited cell by cell
    let mut cells: Vec<(u64, usize, usize)> = Vec::new();
    let mut cell_of: std::collections::HashMap<u64, usize, std::hash::BuildHasherDefault<crate::text::FxHasher>> = Default::default();
    let mut st = 0usize;
    while st < n {
        let key = keys[st].0;
        let mut en = st + 1;
        while en < n && keys[en].0 == key {
            en += 1;
        }
        cell_of.insert(key, cells.len());
        cells.push((key, st, en));
        st = en;
    }
    let mut best: Vec<(f32, u32)> = Vec::with_capacity(k + 1);
    let mut ranges: Vec<(usize, usize)> = Vec::with_capacity(27);
    for &(key, s0, e0) in &cells {
        ranges.clear();
        let (cx, cy, cz) = unpack(key);
        for dx in -1i32..=1 {
            for dy in -1i32..=1 {
                for dz in -1i32..=1 {
                    if let Some(&ci) = cell_of.get(&pack(cx + dx, cy + dy, cz + dz)) {
                        ranges.push((cells[ci].1, cells[ci].2));
                    }
                }
            }
        }
        for x in s0..e0 {
            let i = keys[x].1 as usize;
            let v = p[i];
            best.clear();
            for &(r0, r1) in &ranges {
                for y in r0..r1 {
                    let j = keys[y].1;
                    if j as usize == i {
                        continue;
                    }
                    let d = dist2(v, p[j as usize]);
                    if best.len() < k || d < best[best.len() - 1].0 {
                        let pos = best.iter().position(|e| e.0 > d).unwrap_or(best.len());
                        best.insert(pos, (d, j));
                        if best.len() > k {
                            best.pop();
                        }
                    }
                }
            }
            for (s, e) in best.iter().enumerate() {
                out[i * k + s] = e.1;
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn knn_finds_neighbours_on_a_line() {
        let p: Vec<V3> = (0..50).map(|i| [i as f32 * 0.1, 0.0, 0.0]).collect();
        let nn = grid_knn(&p, 2);
        let mut a = [nn[40], nn[41]];
        a.sort();
        assert_eq!(a, [19, 21]);
    }
    #[test]
    fn force_layout_stays_finite() {
        let e: Vec<_> = (0..99u32).map(|i| (i, i + 1, 1.0)).collect();
        let g = Graph::from_edges(100, &e);
        let mut r = Rng::new(3);
        let init: Vec<V3> = (0..100).map(|_| [r.range(-0.5, 0.5), r.range(-0.5, 0.5), r.range(-0.5, 0.5)]).collect();
        let cl = vec![0u32; 100];
        let fp = ForceParams { repulsion: 1.0, link: 1.0, gravity: 1.0, damping: 0.6, iterations: 100, dims: 3 };
        let p = force_layout(&g, &init, &cl, &fp, 1);
        assert!(p.iter().all(|v| v.iter().all(|x| x.is_finite())));
    }
}
