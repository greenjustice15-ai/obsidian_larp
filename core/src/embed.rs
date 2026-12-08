//! Dense-vector neighbours (e.g. imported Ollama embeddings): random projection to a small
//! dimension, then brute-force cosine top-k.

use crate::rng::Rng;

pub fn project(vectors: &[f32], n: usize, dim: usize, out_dim: usize, seed: u64) -> Vec<f32> {
    if dim <= out_dim {
        return normalize(vectors.to_vec(), n, dim);
    }
    let mut rng = Rng::new(seed ^ 0xE4BE_D000);
    let scale = 1.0 / (out_dim as f32).sqrt();
    let proj: Vec<f32> = (0..dim * out_dim).map(|_| if rng.f32() < 0.5 { -scale } else { scale }).collect();
    let mut out = vec![0f32; n * out_dim];
    for i in 0..n {
        let v = &vectors[i * dim..(i + 1) * dim];
        let o = &mut out[i * out_dim..(i + 1) * out_dim];
        for (d, &x) in v.iter().enumerate() {
            if x == 0.0 {
                continue;
            }
            let row = &proj[d * out_dim..(d + 1) * out_dim];
            for (k, r) in row.iter().enumerate() {
                o[k] += x * r;
            }
        }
    }
    normalize(out, n, out_dim)
}

fn normalize(mut v: Vec<f32>, n: usize, dim: usize) -> Vec<f32> {
    for i in 0..n {
        let s = &mut v[i * dim..(i + 1) * dim];
        let norm = s.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-9);
        for x in s.iter_mut() {
            *x /= norm;
        }
    }
    v
}

pub fn dense_knn(unit: &[f32], n: usize, dim: usize, k: usize, min_sim: f32) -> Vec<(u32, u32, f32)> {
    let mut out = Vec::new();
    let mut best: Vec<(u32, f32)> = Vec::with_capacity(k + 1);
    for i in 0..n {
        best.clear();
        let a = &unit[i * dim..(i + 1) * dim];
        for j in 0..n {
            if i == j {
                continue;
            }
            let b = &unit[j * dim..(j + 1) * dim];
            let s: f32 = a.iter().zip(b).map(|(x, y)| x * y).sum();
            if s < min_sim {
                continue;
            }
            if best.len() < k || s > best[best.len() - 1].1 {
                let pos = best.iter().position(|e| e.1 < s).unwrap_or(best.len());
                best.insert(pos, (j as u32, s));
                if best.len() > k {
                    best.pop();
                }
            }
        }
        for &(j, s) in &best {
            let (x, y) = if (i as u32) < j { (i as u32, j) } else { (j, i as u32) };
            out.push((x, y, s));
        }
    }
    out.sort_unstable_by_key(|x| (x.0, x.1));
    out.dedup_by(|x, y| x.0 == y.0 && x.1 == y.1);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn finds_parallel_vectors() {
        let v = vec![1.0, 0.0, 0.0, 0.9, 0.1, 0.0, 0.0, 0.0, 1.0];
        let u = project(&v, 3, 3, 8, 1);
        let e = dense_knn(&u, 3, 3, 1, 0.5);
        assert!(e.contains(&(0, 1, e.iter().find(|x| x.0 == 0 && x.1 == 1).unwrap().2)));
    }
}
