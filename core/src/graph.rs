//! Undirected weighted graph in CSR form + PageRank.

pub struct Graph {
    pub n: usize,
    pub off: Vec<u32>,
    pub adj: Vec<u32>,
    pub w: Vec<f32>,
    /// Weighted degree (strength).
    pub strength: Vec<f32>,
    /// Unweighted degree.
    pub degree: Vec<u32>,
}

impl Graph {
    /// Build from an edge list. Duplicate edges are merged (weights summed), self loops dropped.
    pub fn from_edges(n: usize, edges: &[(u32, u32, f32)]) -> Graph {
        let mut list: Vec<(u32, u32, f32)> = edges
            .iter()
            .filter(|e| e.0 != e.1 && (e.0 as usize) < n && (e.1 as usize) < n && e.2 > 0.0)
            .map(|&(a, b, w)| if a < b { (a, b, w) } else { (b, a, w) })
            .collect();
        list.sort_unstable_by_key(|x| (x.0, x.1));
        let mut merged: Vec<(u32, u32, f32)> = Vec::with_capacity(list.len());
        for e in list {
            match merged.last_mut() {
                Some(last) if last.0 == e.0 && last.1 == e.1 => last.2 += e.2,
                _ => merged.push(e),
            }
        }
        let mut degree = vec![0u32; n];
        for &(a, b, _) in &merged {
            degree[a as usize] += 1;
            degree[b as usize] += 1;
        }
        let mut off = vec![0u32; n + 1];
        for i in 0..n {
            off[i + 1] = off[i] + degree[i];
        }
        let mut fill = off.clone();
        let total = off[n] as usize;
        let mut adj = vec![0u32; total];
        let mut w = vec![0f32; total];
        let mut strength = vec![0f32; n];
        for &(a, b, wt) in &merged {
            let (ai, bi) = (a as usize, b as usize);
            adj[fill[ai] as usize] = b;
            w[fill[ai] as usize] = wt;
            fill[ai] += 1;
            adj[fill[bi] as usize] = a;
            w[fill[bi] as usize] = wt;
            fill[bi] += 1;
            strength[ai] += wt;
            strength[bi] += wt;
        }
        Graph { n, off, adj, w, strength, degree }
    }

    #[inline]
    pub fn neighbors(&self, i: usize) -> (&[u32], &[f32]) {
        let (a, b) = (self.off[i] as usize, self.off[i + 1] as usize);
        (&self.adj[a..b], &self.w[a..b])
    }

    pub fn total_weight(&self) -> f64 {
        self.strength.iter().map(|&s| s as f64).sum::<f64>() * 0.5
    }
}

/// PageRank on the undirected graph, normalised so the maximum is 1.
pub fn pagerank(g: &Graph, iters: usize, damping: f32) -> Vec<f32> {
    let n = g.n;
    if n == 0 {
        return Vec::new();
    }
    let base = (1.0 - damping) / n as f32;
    let mut pr = vec![1.0 / n as f32; n];
    let mut next = vec![0f32; n];
    for _ in 0..iters {
        let mut dangling = 0f32;
        for i in 0..n {
            if g.strength[i] <= 0.0 {
                dangling += pr[i];
            }
        }
        let dshare = damping * dangling / n as f32;
        for x in next.iter_mut() {
            *x = base + dshare;
        }
        for i in 0..n {
            let s = g.strength[i];
            if s <= 0.0 {
                continue;
            }
            let (nb, ws) = g.neighbors(i);
            let share = damping * pr[i] / s;
            for (j, wt) in nb.iter().zip(ws) {
                next[*j as usize] += share * wt;
            }
        }
        core::mem::swap(&mut pr, &mut next);
    }
    let max = pr.iter().cloned().fold(0f32, f32::max).max(1e-12);
    pr.iter().map(|x| x / max).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn csr_merges_duplicates() {
        let g = Graph::from_edges(3, &[(0, 1, 1.0), (1, 0, 2.0), (1, 2, 1.0), (2, 2, 5.0)]);
        assert_eq!(g.degree, vec![1, 2, 1]);
        assert_eq!(g.strength, vec![3.0, 4.0, 1.0]);
    }
    #[test]
    fn pagerank_hub_is_max() {
        let edges: Vec<_> = (1..10).map(|i| (0u32, i as u32, 1.0)).collect();
        let g = Graph::from_edges(10, &edges);
        let pr = pagerank(&g, 30, 0.85);
        assert!((pr[0] - 1.0).abs() < 1e-6);
        assert!(pr[1] < 0.5);
    }
}
