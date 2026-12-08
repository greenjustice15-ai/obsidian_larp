//! Community detection: multi-level Louvain with a resolution parameter,
//! followed by tiny-cluster merging and a cluster-count cap.

use crate::graph::Graph;
use crate::rng::Rng;

/// Returns compact labels 0..k, sorted so label 0 is the largest community.
pub fn louvain(g: &Graph, resolution: f32, seed: u64) -> Vec<u32> {
    let n = g.n;
    if n == 0 {
        return Vec::new();
    }
    let mut rng = Rng::new(seed ^ 0x10u64);
    // Current level graph as adjacency lists (small enough after level 1).
    let mut lvl_adj: Vec<Vec<(u32, f32)>> = (0..n)
        .map(|i| {
            let (nb, ws) = g.neighbors(i);
            nb.iter().cloned().zip(ws.iter().cloned()).collect()
        })
        .collect();
    let mut lvl_k: Vec<f64> = g.strength.iter().map(|&s| s as f64).collect();
    let m2: f64 = lvl_k.iter().sum::<f64>().max(1e-12);
    let gamma = resolution as f64;
    // membership of original nodes -> current level node
    let mut member: Vec<u32> = (0..n as u32).collect();

    for _level in 0..12 {
        let ln = lvl_adj.len();
        let mut comm: Vec<u32> = (0..ln as u32).collect();
        let mut tot: Vec<f64> = lvl_k.clone();
        let mut order: Vec<usize> = (0..ln).collect();
        rng.shuffle(&mut order);
        let mut neigh_w = vec![0f64; ln];
        let mut touched: Vec<u32> = Vec::new();
        let mut moved_any = false;
        for _pass in 0..16 {
            let mut moves = 0usize;
            for &i in &order {
                let ci = comm[i];
                let ki = lvl_k[i];
                for &(j, w) in &lvl_adj[i] {
                    let j = j as usize;
                    if j == i {
                        continue;
                    }
                    let cj = comm[j] as usize;
                    if neigh_w[cj] == 0.0 {
                        touched.push(cj as u32);
                    }
                    neigh_w[cj] += w as f64;
                }
                tot[ci as usize] -= ki;
                let mut best = ci;
                let mut best_gain = neigh_w[ci as usize] - gamma * tot[ci as usize] * ki / m2;
                for &c in &touched {
                    let gain = neigh_w[c as usize] - gamma * tot[c as usize] * ki / m2;
                    if gain > best_gain + 1e-12 {
                        best_gain = gain;
                        best = c;
                    }
                }
                tot[best as usize] += ki;
                if best != ci {
                    comm[i] = best;
                    moves += 1;
                }
                for &c in &touched {
                    neigh_w[c as usize] = 0.0;
                }
                touched.clear();
            }
            if moves == 0 {
                break;
            }
            moved_any = true;
        }
        // renumber
        let mut remap = vec![u32::MAX; ln];
        let mut k = 0u32;
        for i in 0..ln {
            let c = comm[i] as usize;
            if remap[c] == u32::MAX {
                remap[c] = k;
                k += 1;
            }
        }
        for m in member.iter_mut() {
            *m = remap[comm[*m as usize] as usize];
        }
        if !moved_any || k as usize == ln {
            break;
        }
        // aggregate
        let mut new_k = vec![0f64; k as usize];
        let mut acc: Vec<std::collections::HashMap<u32, f32>> =
            (0..k).map(|_| std::collections::HashMap::new()).collect();
        for i in 0..ln {
            let ci = remap[comm[i] as usize];
            new_k[ci as usize] += lvl_k[i];
            for &(j, w) in &lvl_adj[i] {
                let cj = remap[comm[j as usize] as usize];
                if cj != ci {
                    *acc[ci as usize].entry(cj).or_insert(0.0) += w;
                }
            }
        }
        lvl_adj = acc
            .into_iter()
            .map(|m| {
                let mut v: Vec<(u32, f32)> = m.into_iter().collect();
                v.sort_unstable_by_key(|e| e.0);
                v
            })
            .collect();
        lvl_k = new_k;
    }
    member
}

/// Merge clusters smaller than `min_size` into their best-connected neighbour cluster
/// (nodes without any connection keep their own label), cap the number of clusters at
/// `max_clusters` (extra ones collapse into one "misc" cluster) and relabel by size.
pub fn tidy(g: &Graph, labels: &mut [u32], min_size: usize, max_clusters: usize) -> u32 {
    let n = labels.len();
    if n == 0 {
        return 0;
    }
    let k = labels.iter().cloned().max().unwrap_or(0) as usize + 1;
    let mut size = vec![0usize; k];
    for &l in labels.iter() {
        size[l as usize] += 1;
    }
    if min_size > 1 {
        // connection weights from small clusters to others
        let mut link: Vec<std::collections::HashMap<u32, f32>> =
            (0..k).map(|_| std::collections::HashMap::new()).collect();
        for i in 0..n {
            let li = labels[i];
            if size[li as usize] >= min_size {
                continue;
            }
            let (nb, ws) = g.neighbors(i);
            for (j, w) in nb.iter().zip(ws) {
                let lj = labels[*j as usize];
                if lj != li {
                    *link[li as usize].entry(lj).or_insert(0.0) += w;
                }
            }
        }
        let mut target: Vec<u32> = (0..k as u32).collect();
        for c in 0..k {
            if size[c] >= min_size || size[c] == 0 {
                continue;
            }
            let best = link[c]
                .iter()
                .filter(|(o, _)| size[**o as usize] >= min_size)
                .max_by(|a, b| a.1.partial_cmp(b.1).unwrap_or(core::cmp::Ordering::Equal).then(b.0.cmp(a.0)))
                .map(|(o, _)| *o);
            if let Some(b) = best {
                target[c] = b;
            }
        }
        for l in labels.iter_mut() {
            *l = target[*l as usize];
        }
    }
    relabel_by_size(labels, max_clusters)
}

/// Relabel so the biggest cluster is 0. Clusters beyond `max_clusters - 1` share the last label.
pub fn relabel_by_size(labels: &mut [u32], max_clusters: usize) -> u32 {
    let k = labels.iter().cloned().max().map(|m| m as usize + 1).unwrap_or(0);
    let mut size = vec![0usize; k];
    let mut first = vec![usize::MAX; k];
    for (i, &l) in labels.iter().enumerate() {
        size[l as usize] += 1;
        if first[l as usize] == usize::MAX {
            first[l as usize] = i;
        }
    }
    let mut ids: Vec<usize> = (0..k).filter(|&c| size[c] > 0).collect();
    ids.sort_by(|&a, &b| size[b].cmp(&size[a]).then(first[a].cmp(&first[b])));
    let cap = max_clusters.max(1);
    let mut remap = vec![0u32; k];
    for (rank, &c) in ids.iter().enumerate() {
        remap[c] = rank.min(cap - 1) as u32;
    }
    for l in labels.iter_mut() {
        *l = remap[*l as usize];
    }
    ids.len().min(cap) as u32
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn two_cliques_two_communities() {
        let mut e = Vec::new();
        for a in 0..6u32 {
            for b in (a + 1)..6 {
                e.push((a, b, 1.0));
                e.push((a + 6, b + 6, 1.0));
            }
        }
        e.push((0, 6, 1.0));
        let g = Graph::from_edges(12, &e);
        let mut l = louvain(&g, 1.0, 1);
        let k = tidy(&g, &mut l, 2, 64);
        assert_eq!(k, 2);
        assert!(l[..6].iter().all(|&x| x == l[0]));
        assert!(l[6..].iter().all(|&x| x == l[6]));
        assert_ne!(l[0], l[6]);
    }
}
