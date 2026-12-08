//! Nodes (+ their dust particles) -> shape slots.
//!
//! Main region: each cluster grows a contiguous patch from a seed (seeds come from the
//! cluster-graph layout, so linked clusters end up next to each other). Inside a patch
//! hubs sit near the seed and nodes are spread evenly; dust fills the remaining slots
//! next to its owner. Other regions (cerebellum, stem, ring, core) are filled in a stable
//! sorted order so they show colour bands.

use crate::layout::{dist2, grid_knn, normalize_ball, V3};
use crate::rng::Rng;
use crate::shapes::{fibonacci, Region, Shape};
use std::cmp::Ordering;
use std::collections::BinaryHeap;

pub const CLASS_MAIN: u8 = 0;
pub const CLASS_ORPHAN: u8 = 1;
pub const CLASS_AUX: u8 = 2;

pub struct Items<'a> {
    pub cluster: &'a [u32],
    pub class: &'a [u8],
    /// Importance (pagerank), bigger = closer to the patch centre.
    pub rank: &'a [f32],
    pub birth: &'a [f32],
    pub dust_owner: &'a [u32],
    pub cluster_pos: &'a [V3],
    /// 0 cerebellum/side, 1 ring, 2 stem
    pub orphan_place: u32,
}

pub struct Placed {
    pub nodes: Vec<V3>,
    pub dust: Vec<V3>,
}

#[derive(PartialEq)]
struct Entry(f32, u32, u32);
impl Eq for Entry {}
impl PartialOrd for Entry {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}
impl Ord for Entry {
    fn cmp(&self, o: &Self) -> Ordering {
        // min-heap on key, deterministic tie-break
        o.0.partial_cmp(&self.0).unwrap_or(Ordering::Equal).then(o.1.cmp(&self.1)).then(o.2.cmp(&self.2))
    }
}

/// An item to place: node (is_dust = false) or dust particle.
#[derive(Clone, Copy)]
struct It {
    idx: u32,
    dust: bool,
}

fn region_of_node(shape: &dyn Shape, class: u8, orphan_place: u32) -> Region {
    match class {
        CLASS_ORPHAN => {
            let want = match orphan_place {
                0 => Region::Side,
                2 => Region::Stem,
                _ => Region::Ring,
            };
            if shape.has(want) {
                want
            } else {
                Region::Ring
            }
        }
        CLASS_AUX => {
            if shape.has(Region::Stem) {
                Region::Stem
            } else if shape.has(Region::Side) {
                Region::Side
            } else {
                Region::Main
            }
        }
        _ => Region::Main,
    }
}

pub fn place_on_shape(shape: &dyn Shape, it: &Items, seed: u64) -> Placed {
    let n = it.cluster.len();
    let d = it.dust_owner.len();
    let mut rng = Rng::new(seed ^ 0xA551);
    let mut node_region = vec![Region::Main; n];
    for i in 0..n {
        node_region[i] = region_of_node(shape, it.class[i], it.orphan_place);
    }
    // --- decide the region of every dust particle
    let mut dust_region: Vec<Region> = it.dust_owner.iter().map(|&o| node_region[o as usize]).collect();
    let main_dust: Vec<usize> = (0..d).filter(|&j| dust_region[j] == Region::Main).collect();
    for r in [Region::Side, Region::Stem] {
        let share = shape.decor_share(r);
        if !shape.has(r) || share <= 0.0 || main_dust.is_empty() {
            continue;
        }
        let want = ((main_dust.len() as f32) * share) as usize;
        if want == 0 {
            continue;
        }
        let step = (main_dust.len() as f32 / want as f32).max(1.0);
        let offset = if r == Region::Side { 0.37 } else { 0.71 };
        let mut x = step * offset;
        while (x as usize) < main_dust.len() {
            let j = main_dust[x as usize];
            if dust_region[j] == Region::Main {
                dust_region[j] = r;
            }
            x += step;
        }
    }

    let mut nodes = vec![[0f32; 3]; n];
    let mut dust = vec![[0f32; 3]; d];

    // --- main region: cluster patches
    {
        let main_nodes: Vec<u32> = (0..n as u32).filter(|&i| node_region[i as usize] == Region::Main).collect();
        let main_dust: Vec<u32> = (0..d as u32).filter(|&j| dust_region[j as usize] == Region::Main).collect();
        let total = main_nodes.len() + main_dust.len();
        if total > 0 {
            let slots = shape.sample(Region::Main, total, &mut rng);
            place_patches(shape, it, &main_nodes, &main_dust, &slots, &mut nodes, &mut dust, &mut rng);
        }
    }
    // --- other regions: sorted bands
    for r in [Region::Side, Region::Stem, Region::Ring] {
        let mut items: Vec<It> = Vec::new();
        for i in 0..n {
            if node_region[i] == r {
                items.push(It { idx: i as u32, dust: false });
            }
        }
        for j in 0..d {
            if dust_region[j] == r {
                items.push(It { idx: j as u32, dust: true });
            }
        }
        if items.is_empty() {
            continue;
        }
        let owner = |t: &It| if t.dust { it.dust_owner[t.idx as usize] as usize } else { t.idx as usize };
        items.sort_by(|a, b| {
            let (oa, ob) = (owner(a), owner(b));
            it.cluster[oa]
                .cmp(&it.cluster[ob])
                .then(it.birth[oa].partial_cmp(&it.birth[ob]).unwrap_or(Ordering::Equal))
                .then(oa.cmp(&ob))
                .then(a.dust.cmp(&b.dust))
                .then(a.idx.cmp(&b.idx))
        });
        let mut slots = shape.sample(r, items.len(), &mut rng);
        slots.sort_by(|a, b| shape.order_key(r, a).partial_cmp(&shape.order_key(r, b)).unwrap_or(Ordering::Equal));
        for (t, p) in items.iter().zip(slots) {
            if t.dust {
                dust[t.idx as usize] = p;
            } else {
                nodes[t.idx as usize] = p;
            }
        }
    }
    Placed { nodes, dust }
}

#[allow(clippy::too_many_arguments)]
fn place_patches(
    shape: &dyn Shape,
    it: &Items,
    main_nodes: &[u32],
    main_dust: &[u32],
    slots: &[V3],
    nodes: &mut [V3],
    dust: &mut [V3],
    rng: &mut Rng,
) {
    let s = slots.len();
    let k = it.cluster_pos.len().max(1);
    // quotas
    let mut quota = vec![0usize; k];
    let mut members: Vec<Vec<u32>> = vec![Vec::new(); k];
    let mut cdust: Vec<Vec<u32>> = vec![Vec::new(); k];
    for &i in main_nodes {
        let c = (it.cluster[i as usize] as usize).min(k - 1);
        quota[c] += 1;
        members[c].push(i);
    }
    for &j in main_dust {
        let c = (it.cluster[it.dust_owner[j as usize] as usize] as usize).min(k - 1);
        quota[c] += 1;
        cdust[c].push(j);
    }
    // bounding box of slots -> seed targets
    let mut lo = [f32::MAX; 3];
    let mut hi = [f32::MIN; 3];
    for p in slots {
        for a in 0..3 {
            lo[a] = lo[a].min(p[a]);
            hi[a] = hi[a].max(p[a]);
        }
    }
    let ctr = [(lo[0] + hi[0]) * 0.5, (lo[1] + hi[1]) * 0.5, (lo[2] + hi[2]) * 0.5];
    let half = [(hi[0] - lo[0]) * 0.5, (hi[1] - lo[1]) * 0.5, (hi[2] - lo[2]) * 0.5];
    let probe_step = (s / 6000).max(1);
    let mut used_seed = vec![false; s];
    let mut seed_slot = vec![u32::MAX; k];
    let mut order: Vec<usize> = (0..k).filter(|&c| quota[c] > 0).collect();
    order.sort_by(|&a, &b| quota[b].cmp(&quota[a]).then(a.cmp(&b)));
    for &c in &order {
        let cp = it.cluster_pos.get(c).cloned().unwrap_or([0.0; 3]);
        let tgt = [ctr[0] + cp[0] * half[0] * 0.95, ctr[1] + cp[1] * half[1] * 0.95, ctr[2] + cp[2] * half[2] * 0.95];
        let mut best = (f32::MAX, usize::MAX);
        let mut idx = 0;
        while idx < s {
            if !used_seed[idx] {
                let dd = dist2(slots[idx], tgt);
                if dd < best.0 {
                    best = (dd, idx);
                }
            }
            idx += probe_step;
        }
        if best.1 == usize::MAX {
            best.1 = (0..s).find(|&x| !used_seed[x]).unwrap_or(0);
        }
        used_seed[best.1] = true;
        seed_slot[c] = best.1 as u32;
    }
    // slot neighbour graph
    const KN: usize = 8;
    let nn = grid_knn(slots, KN);
    // multi-source growth
    let dim = shape.patch_dim();
    let qmax = quota.iter().cloned().max().unwrap_or(1).max(1) as f32;
    let scale: Vec<f32> = quota.iter().map(|&q| 1.0 / ((q.max(1) as f32 / qmax).powf(1.0 / dim))).collect();
    let mut owner = vec![u32::MAX; s];
    let mut remaining = quota.clone();
    let mut heap = BinaryHeap::new();
    for &c in &order {
        heap.push(Entry(0.0, seed_slot[c], c as u32));
    }
    let mut patch: Vec<Vec<u32>> = vec![Vec::new(); k];
    while let Some(Entry(_, slot, c)) = heap.pop() {
        let (slot, cu) = (slot as usize, c as usize);
        if owner[slot] != u32::MAX || remaining[cu] == 0 {
            continue;
        }
        owner[slot] = c;
        remaining[cu] -= 1;
        patch[cu].push(slot as u32);
        let sp = slots[seed_slot[cu] as usize];
        for q in 0..KN {
            let nb = nn[slot * KN + q];
            if nb == u32::MAX || owner[nb as usize] != u32::MAX {
                continue;
            }
            let key = dist2(slots[nb as usize], sp).sqrt() * scale[cu];
            heap.push(Entry(key, nb, c));
        }
    }
    // leftovers: clusters that got blocked still need slots; give them the nearest free slots
    let free: Vec<u32> = (0..s as u32).filter(|&x| owner[x as usize] == u32::MAX).collect();
    if !free.is_empty() {
        let mut taken = vec![false; free.len()];
        for &c in &order {
            if remaining[c] == 0 {
                continue;
            }
            let sp = slots[seed_slot[c] as usize];
            let mut cand: Vec<(f32, usize)> =
                free.iter().enumerate().filter(|(fi, _)| !taken[*fi]).map(|(fi, &x)| (dist2(slots[x as usize], sp), fi)).collect();
            cand.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(Ordering::Equal));
            for &(_, fi) in cand.iter().take(remaining[c]) {
                taken[fi] = true;
                patch[c].push(free[fi]);
            }
            remaining[c] = 0;
        }
    }
    // place nodes (stride, hubs first) and dust (fill, ordered by owner rank)
    for c in 0..k {
        let pl = &patch[c];
        if pl.is_empty() {
            continue;
        }
        let mem = &mut members[c];
        mem.sort_by(|&a, &b| it.rank[b as usize].partial_cmp(&it.rank[a as usize]).unwrap_or(Ordering::Equal).then(a.cmp(&b)));
        let q = pl.len();
        let m = mem.len();
        let mut used = vec![false; q];
        let mut rank_of = std::collections::HashMap::with_capacity(m);
        for (r, &node) in mem.iter().enumerate() {
            let si = if m == 0 { 0 } else { ((r as f32 + 0.5) * q as f32 / m as f32) as usize }.min(q - 1);
            let mut si2 = si;
            while used[si2] {
                si2 = (si2 + 1) % q;
                if si2 == si {
                    break;
                }
            }
            used[si2] = true;
            nodes[node as usize] = slots[pl[si2] as usize];
            rank_of.insert(node, r);
        }
        let dl = &mut cdust[c];
        dl.sort_by_key(|&j| (rank_of.get(&it.dust_owner[j as usize]).cloned().unwrap_or(usize::MAX), j));
        let mut free_slots = (0..q).filter(|&x| !used[x]);
        for &j in dl.iter() {
            match free_slots.next() {
                Some(x) => dust[j as usize] = slots[pl[x] as usize],
                None => {
                    // more dust than slots: jitter around the owner
                    let o = nodes[it.dust_owner[j as usize] as usize];
                    dust[j as usize] = [o[0] + rng.normal() * 0.02, o[1] + rng.normal() * 0.02, o[2] + rng.normal() * 0.02];
                }
            }
        }
    }
}

/// Folder shells: every cluster becomes its own dotted sphere, arranged by the cluster layout.
pub fn place_shells(it: &Items, spacing: f32, seed: u64) -> Placed {
    let n = it.cluster.len();
    let d = it.dust_owner.len();
    let mut rng = Rng::new(seed ^ 0x5E11);
    let k = it.cluster_pos.len().max(1);
    let mut groups: Vec<Vec<It>> = vec![Vec::new(); k + 1];
    let ringk = k; // orphans live in the ring group
    for i in 0..n {
        let g = if it.class[i] == CLASS_ORPHAN { ringk } else { (it.cluster[i] as usize).min(k - 1) };
        groups[g].push(It { idx: i as u32, dust: false });
    }
    for j in 0..d {
        let o = it.dust_owner[j] as usize;
        let g = if it.class[o] == CLASS_ORPHAN { ringk } else { (it.cluster[o] as usize).min(k - 1) };
        groups[g].push(It { idx: j as u32, dust: true });
    }
    let total: usize = groups.iter().map(|g| g.len()).sum::<usize>().max(1);
    let mut nodes = vec![[0f32; 3]; n];
    let mut dust = vec![[0f32; 3]; d];
    // shell radius by group size, centres from the cluster layout, then pushed apart so
    // shells never overlap (k is small: O(k^2) relaxation is negligible)
    let gap = 0.08 * spacing.max(0.3);
    let radii: Vec<f32> = (0..k).map(|g| 0.06 + 0.42 * (groups[g].len() as f32 / total as f32).sqrt()).collect();
    let mut centres: Vec<V3> = (0..k)
        .map(|g| {
            let c = it.cluster_pos.get(g).cloned().unwrap_or([0.0; 3]);
            [c[0] * spacing * 1.4, c[1] * spacing * 1.4, c[2] * spacing * 1.4]
        })
        .collect();
    separate_spheres(&mut centres, &radii, gap, &groups[..k].iter().map(|g| !g.is_empty()).collect::<Vec<_>>());
    let extent = (0..k).filter(|g| !groups[*g].is_empty()).map(|g| norm(centres[g]) + radii[g]).fold(0.0f32, f32::max);
    let ring_r = extent + 0.35 * spacing.max(0.3);
    for (g, items) in groups.iter_mut().enumerate() {
        if items.is_empty() {
            continue;
        }
        // nodes first so they get the evenly spread lattice positions
        items.sort_by_key(|t| (t.dust, t.idx));
        let pts: Vec<V3> = if g == ringk {
            crate::shapes::ring(items.len(), ring_r, &mut rng)
        } else {
            let r = radii[g];
            let cc = centres[g];
            let mut lat = fibonacci(items.len(), r, 0.02, &mut rng);
            // interleave nodes across the lattice: node r takes lattice index r*stride
            let nn = items.iter().filter(|t| !t.dust).count().max(1);
            let stride = (items.len() / nn).max(1);
            let mut order: Vec<usize> = Vec::with_capacity(items.len());
            let mut used = vec![false; items.len()];
            for q in 0..nn {
                let x = (q * stride).min(items.len() - 1);
                order.push(x);
                used[x] = true;
            }
            for x in 0..items.len() {
                if !used[x] {
                    order.push(x);
                }
            }
            for p in lat.iter_mut() {
                for a in 0..3 {
                    p[a] += cc[a];
                }
            }
            order.into_iter().map(|x| lat[x]).collect()
        };
        for (t, p) in items.iter().zip(pts) {
            if t.dust {
                dust[t.idx as usize] = p;
            } else {
                nodes[t.idx as usize] = p;
            }
        }
    }
    // normalise everything together
    let mut all: Vec<V3> = nodes.iter().chain(dust.iter()).cloned().collect();
    normalize_ball(&mut all, 1.15);
    let (a, b) = all.split_at(n);
    Placed { nodes: a.to_vec(), dust: b.to_vec() }
}

fn norm(p: V3) -> f32 {
    (p[0] * p[0] + p[1] * p[1] + p[2] * p[2]).sqrt()
}

/// Pushes spheres apart until no two active ones overlap (plus `gap`), then re-centres.
fn separate_spheres(c: &mut [V3], r: &[f32], gap: f32, active: &[bool]) {
    let k = c.len();
    for _ in 0..300 {
        let mut moved = false;
        for i in 0..k {
            if !active[i] {
                continue;
            }
            for j in (i + 1)..k {
                if !active[j] {
                    continue;
                }
                let mut d = [c[j][0] - c[i][0], c[j][1] - c[i][1], c[j][2] - c[i][2]];
                let mut l = norm(d);
                let want = r[i] + r[j] + gap;
                if l >= want {
                    continue;
                }
                if l < 1e-5 {
                    // coincident centres: separate along a deterministic direction
                    let a = (i * 7 + j * 13) as f32;
                    d = [a.cos(), (a * 0.7).sin(), a.sin()];
                    l = norm(d);
                }
                let push = (want - l) * 0.5 / l;
                for a in 0..3 {
                    c[i][a] -= d[a] * push;
                    c[j][a] += d[a] * push;
                }
                moved = true;
            }
        }
        if !moved {
            break;
        }
    }
    let cnt = active.iter().filter(|x| **x).count().max(1) as f32;
    let mut m = [0f32; 3];
    for i in 0..k {
        if active[i] {
            for a in 0..3 {
                m[a] += c[i][a] / cnt;
            }
        }
    }
    for i in 0..k {
        for a in 0..3 {
            c[i][a] -= m[a];
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn shells_do_not_overlap() {
        let mut c = vec![[0.0f32; 3]; 6];
        let r = vec![0.3f32; 6];
        super::separate_spheres(&mut c, &r, 0.05, &[true; 6]);
        for i in 0..6 {
            for j in (i + 1)..6 {
                assert!(super::norm([c[j][0] - c[i][0], c[j][1] - c[i][1], c[j][2] - c[i][2]]) >= 0.649, "{} {}", i, j);
            }
        }
    }
    use super::*;
    use crate::shapes::sphere::Sphere;
    #[test]
    fn patches_place_everything_and_keep_clusters_together() {
        let n = 400;
        let cluster: Vec<u32> = (0..n).map(|i| (i % 4) as u32).collect();
        let class = vec![CLASS_MAIN; n];
        let rank: Vec<f32> = (0..n).map(|i| i as f32).collect();
        let birth = vec![0.0; n];
        let dust_owner: Vec<u32> = (0..n as u32 * 3).map(|j| j % n as u32).collect();
        let cpos = vec![[1.0, 0.0, 0.0], [-1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, -1.0, 0.0]];
        let items = Items {
            cluster: &cluster,
            class: &class,
            rank: &rank,
            birth: &birth,
            dust_owner: &dust_owner,
            cluster_pos: &cpos,
            orphan_place: 1,
        };
        let pl = place_on_shape(&Sphere { jitter: 0.0 }, &items, 5);
        assert_eq!(pl.nodes.len(), n);
        assert_eq!(pl.dust.len(), n * 3);
        // cluster 0 should be on the +x side on average
        let mx: f32 = (0..n).filter(|i| cluster[*i] == 0).map(|i| pl.nodes[i][0]).sum::<f32>() / 100.0;
        assert!(mx > 0.3, "cluster 0 centroid x = {mx}");
    }
}
