//! Synapse core: graph build, community detection, text similarity, layout and shape fitting.
//!
//! The wasm ABI is deliberately raw (`extern "C"` + linear-memory pointers) instead of
//! wasm-bindgen: zero dependencies, a tiny binary, and nothing to link on the host.
//! JS side: `plugin/src/engine/core-abi.ts`.
// Index loops are the clearest form for this numeric code.
#![allow(clippy::needless_range_loop, clippy::too_many_arguments)]

pub mod assign;
pub mod community;
pub mod embed;
pub mod graph;
pub mod layout;
pub mod morph;
pub mod rng;
pub mod shapes;
pub mod text;

use assign::{place_on_shape, place_shells, Items, CLASS_AUX, CLASS_MAIN, CLASS_ORPHAN};
use graph::Graph;
use layout::{cluster_layout, force_layout, normalize_ball, ForceParams, V3};
use rng::Rng;
use shapes::{brain::Brain, brain::BrainParams, galaxy::Galaxy, sphere::Sphere};

// ---- parameter indices (mirror: plugin/src/engine/core-abi.ts) ----
pub const P_SEED: usize = 0;
pub const P_RESOLUTION: usize = 1;
pub const P_SIM_BLEND: usize = 2;
pub const P_SIM_K: usize = 3;
pub const P_DUST_PER_NODE: usize = 4;
pub const P_MAX_DUST: usize = 5;
pub const P_ORPHAN: usize = 6;
pub const P_GAP: usize = 7;
pub const P_FISSURE: usize = 8;
pub const P_SULCI: usize = 9;
pub const P_CEREBELLUM: usize = 10;
pub const P_STEM: usize = 11;
pub const P_SHELL_THICK: usize = 12;
pub const P_ARMS: usize = 13;
pub const P_SPREAD: usize = 14;
pub const P_THICK: usize = 15;
pub const P_REPULSION: usize = 16;
pub const P_LINK: usize = 17;
pub const P_GRAVITY: usize = 18;
pub const P_DAMPING: usize = 19;
pub const P_ITER: usize = 20;
pub const P_GROUP_MODE: usize = 21;
pub const P_DIM3: usize = 22;
pub const P_W_FRONTAL: usize = 23; // .. 28 (frontal, parietal, temporal, occipital, cerebellum, stem)
pub const P_MIN_CLUSTER: usize = 29;
pub const P_MAX_CLUSTERS: usize = 30;
pub const P_TWIST: usize = 31;
pub const P_SPHERE_JITTER: usize = 32;
pub const P_TAG_W: usize = 33;
pub const P_DUST_SPREAD: usize = 34;
pub const P_SHELL_SPACING: usize = 35;
pub const P_CLOUD_CORE: usize = 36;
pub const P_CLOUD_SPACING: usize = 37;
pub const P_COUNT: usize = 38;

pub const SHAPE_BRAIN: u32 = 0;
pub const SHAPE_SPHERE: u32 = 1;
pub const SHAPE_GALAXY: u32 = 2;
pub const SHAPE_FORCE: u32 = 3;
pub const SHAPE_SHELLS: u32 = 4;
pub const SHAPE_CLOUD: u32 = 5;

// node kinds (mirror in TS)
pub const KIND_NOTE: u8 = 0;
pub const KIND_CANVAS: u8 = 5;

// output ids
pub const OUT_LABELS: u32 = 0;
pub const OUT_PAGERANK: u32 = 1;
pub const OUT_SIM_PAIRS: u32 = 2;
pub const OUT_SIM_W: u32 = 3;
pub const OUT_DUST_OWNER: u32 = 4;
pub const OUT_NODES: u32 = 5;
pub const OUT_DUST: u32 = 6;
pub const OUT_STAGGER: u32 = 7;
pub const OUT_TIMINGS: u32 = 8;
pub const OUT_CLUSTER_POS: u32 = 9;
pub const OUT_DUST_KIND: u32 = 10;
pub const OUT_CLASS: u32 = 11;
pub const OUT_TERMS: u32 = 12;

#[cfg(target_arch = "wasm32")]
mod clock {
    #[link(wasm_import_module = "env")]
    extern "C" {
        fn sy_now() -> f64;
    }
    pub fn now() -> f64 {
        unsafe { sy_now() }
    }
}
#[cfg(not(target_arch = "wasm32"))]
mod clock {
    use std::sync::OnceLock;
    use std::time::Instant;
    static T0: OnceLock<Instant> = OnceLock::new();
    pub fn now() -> f64 {
        T0.get_or_init(Instant::now).elapsed().as_secs_f64() * 1000.0
    }
}

#[derive(Default)]
pub struct Core {
    pub n: usize,
    pub kinds: Vec<u8>,
    pub groups: Vec<i32>,
    pub birth: Vec<f32>,
    pub weight: Vec<f32>,
    pub subs: Vec<u16>,
    pub edges: Vec<(u32, u32, f32)>,
    pub edge_kind: Vec<u8>,
    pub text: Vec<u8>,
    pub text_off: Vec<u32>,
    pub dense: Vec<f32>,
    pub dense_dim: usize,
    pub params: Vec<f32>,
    // results
    pub graph: Option<Graph>,
    pub labels: Vec<u32>,
    pub k: u32,
    pub pagerank: Vec<f32>,
    pub class: Vec<u8>,
    pub sim: Vec<(u32, u32, f32)>,
    pub cluster_pos: Vec<V3>,
    pub dust_owner: Vec<u32>,
    pub dust_kind: Vec<u8>,
    pub out_nodes: Vec<f32>,
    pub out_dust: Vec<f32>,
    pub out_stagger: Vec<f32>,
    pub out_sim_pairs: Vec<u32>,
    pub out_sim_w: Vec<f32>,
    pub out_cpos: Vec<f32>,
    pub out_terms: Vec<u8>,
    /// [sim, cluster, layout, dust, shape]
    pub timings: Vec<f32>,
    last_nodes: Vec<V3>,
    last_dust: Vec<V3>,
}

impl Core {
    pub fn p(&self, i: usize) -> f32 {
        self.params.get(i).cloned().unwrap_or(0.0)
    }
    fn seed(&self) -> u64 {
        self.p(P_SEED).max(0.0) as u64
    }

    pub fn set_params(&mut self, p: &[f32]) {
        let mut v = default_params();
        for (i, x) in p.iter().enumerate().take(P_COUNT) {
            if x.is_finite() {
                v[i] = *x;
            }
        }
        self.params = v;
    }

    /// Clusters, pagerank, similarity edges, cluster layout, dust owners.
    pub fn run_base(&mut self) -> u32 {
        if self.params.is_empty() {
            self.params = default_params();
        }
        let n = self.n;
        let seed = self.seed();
        self.timings = vec![0.0; 5];
        let t0 = clock::now();
        // --- similarity
        let sim_k = self.p(P_SIM_K).max(0.0) as usize;
        let blend = self.p(P_SIM_BLEND).clamp(0.0, 1.0);
        self.sim.clear();
        self.out_terms.clear();
        let mut tf: Option<text::Tfidf> = None;
        if sim_k > 0 && self.dense_dim > 0 && self.dense.len() == n * self.dense_dim {
            let u = embed::project(&self.dense, n, self.dense_dim, 48, seed);
            let d = self.dense_dim.min(48);
            self.sim = embed::dense_knn(&u, n, d, sim_k, 0.2);
        } else if self.text_off.len() == n + 1 && !self.text.is_empty() {
            let texts: Vec<&str> = (0..n)
                .map(|i| {
                    let (a, b) = (self.text_off[i] as usize, self.text_off[i + 1] as usize);
                    core::str::from_utf8(self.text.get(a..b).unwrap_or(&[])).unwrap_or("")
                })
                .collect();
            let t = text::build_tfidf(&texts, 64);
            if sim_k > 0 {
                self.sim = text::knn(&t, sim_k, 0.06);
            }
            tf = Some(t);
        }
        let t1 = clock::now();
        // --- blended graph
        let tag_w = self.p(P_TAG_W).max(0.0);
        let mut e: Vec<(u32, u32, f32)> = Vec::with_capacity(self.edges.len() + self.sim.len());
        for (idx, &(a, b, w)) in self.edges.iter().enumerate() {
            let kind = self.edge_kind.get(idx).cloned().unwrap_or(0);
            let w = if kind == 0 { w } else { w * tag_w };
            e.push((a, b, w * (1.0 - blend)));
        }
        if blend > 0.0 {
            for &(a, b, s) in &self.sim {
                e.push((a, b, s * 2.0 * blend));
            }
        }
        let g = Graph::from_edges(n, &e);
        self.pagerank = graph::pagerank(&g, 24, 0.85);
        // --- classes
        self.class = (0..n)
            .map(|i| {
                let kd = self.kinds.get(i).cloned().unwrap_or(0);
                if kd != KIND_NOTE && kd != KIND_CANVAS {
                    CLASS_AUX
                } else if g.degree[i] == 0 {
                    CLASS_ORPHAN
                } else {
                    CLASS_MAIN
                }
            })
            .collect();
        // --- clusters
        let use_groups = self.p(P_GROUP_MODE) >= 0.5 && self.groups.len() == n;
        let mut labels: Vec<u32> = if use_groups {
            let maxg = self.groups.iter().cloned().max().unwrap_or(-1);
            self.groups.iter().map(|&x| if x < 0 { (maxg + 1) as u32 } else { x as u32 }).collect()
        } else {
            community::louvain(&g, self.p(P_RESOLUTION).max(0.01), seed)
        };
        if !use_groups {
            // all orphans share one label so they don't eat the cluster budget
            let fresh = labels.iter().cloned().max().unwrap_or(0) + 1;
            for i in 0..n {
                if self.class[i] == CLASS_ORPHAN {
                    labels[i] = fresh;
                }
            }
        }
        let min_size = if use_groups { 1 } else { self.p(P_MIN_CLUSTER).max(1.0) as usize };
        self.k = community::tidy(&g, &mut labels, min_size, self.p(P_MAX_CLUSTERS).max(1.0) as usize);
        self.labels = labels;
        let t2 = clock::now();
        // --- cluster layout (main nodes only)
        let k = self.k as usize;
        let mut sizes = vec![0f32; k];
        for i in 0..n {
            if self.class[i] == CLASS_MAIN {
                sizes[self.labels[i] as usize] += 1.0;
            }
        }
        let mut cmap: std::collections::HashMap<(u32, u32), f32> = std::collections::HashMap::new();
        for i in 0..n {
            let (nb, ws) = g.neighbors(i);
            for (j, w) in nb.iter().zip(ws) {
                let (a, b) = (self.labels[i], self.labels[*j as usize]);
                if a < b {
                    *cmap.entry((a, b)).or_insert(0.0) += w;
                }
            }
        }
        let mut cedges: Vec<(u32, u32, f32)> = cmap.into_iter().map(|((a, b), w)| (a, b, w)).collect();
        cedges.sort_unstable_by_key(|x| (x.0, x.1));
        let dims = if self.p(P_DIM3) >= 0.5 { 3 } else { 2 };
        self.cluster_pos = cluster_layout(k, &sizes, &cedges, seed, dims);
        self.out_cpos = self.cluster_pos.iter().flat_map(|v| v.iter().cloned()).collect();
        // --- cluster captions from text
        if let Some(t) = &tf {
            let mut members: Vec<Vec<u32>> = vec![Vec::new(); k];
            for i in 0..n {
                members[self.labels[i] as usize].push(i as u32);
            }
            let mut s = String::new();
            for m in &members {
                let terms = text::top_terms(t, m, 3);
                let words: Vec<&str> = terms.iter().map(|&x| t.vocab[x as usize].as_str()).collect();
                s.push_str(&words.join(" "));
                s.push('\n');
            }
            self.out_terms = s.into_bytes();
        }
        let t3 = clock::now();
        // --- dust owners
        let dpn = self.p(P_DUST_PER_NODE).max(0.0);
        let max_dust = self.p(P_MAX_DUST).max(0.0) as usize;
        let base: Vec<usize> = (0..n)
            .map(|i| (dpn * (0.5 + self.weight.get(i).cloned().unwrap_or(0.5).clamp(0.0, 1.0))).round() as usize)
            .collect();
        let subs: Vec<usize> = (0..n).map(|i| self.subs.get(i).cloned().unwrap_or(0) as usize).collect();
        let tot_base: usize = base.iter().sum();
        let tot_sub: usize = subs.iter().sum();
        let sub_scale = if tot_sub > max_dust { max_dust as f32 / tot_sub as f32 } else { 1.0 };
        let room = max_dust.saturating_sub((tot_sub as f32 * sub_scale) as usize);
        let base_scale = if tot_base > room { room as f32 / tot_base.max(1) as f32 } else { 1.0 };
        let mut rng = Rng::new(seed ^ 0xD057);
        let mut owner: Vec<(u32, u8)> = Vec::new();
        for i in 0..n {
            let b = base[i] as f32 * base_scale;
            let bc = b.floor() as usize + if rng.f32() < b.fract() { 1 } else { 0 };
            for _ in 0..bc {
                owner.push((i as u32, 0));
            }
            let s = subs[i] as f32 * sub_scale;
            let sc = s.floor() as usize + if rng.f32() < s.fract() { 1 } else { 0 };
            for _ in 0..sc {
                owner.push((i as u32, 1));
            }
        }
        // shuffled so any prefix is a uniform subsample (used for level-of-detail)
        rng.shuffle(&mut owner);
        self.dust_owner = owner.iter().map(|e| e.0).collect();
        self.dust_kind = owner.iter().map(|e| e.1).collect();
        let t4 = clock::now();
        self.out_sim_pairs = self.sim.iter().flat_map(|e| [e.0, e.1]).collect();
        self.out_sim_w = self.sim.iter().map(|e| e.2).collect();
        self.graph = Some(g);
        self.timings = vec![(t1 - t0) as f32, (t2 - t1) as f32, (t3 - t2) as f32, (t4 - t3) as f32, 0.0];
        self.k
    }

    pub fn run_shape(&mut self, shape: u32) -> u32 {
        if self.graph.is_none() {
            self.run_base();
        }
        let t0 = clock::now();
        let seed = self.seed();
        let n = self.n;
        let orphan_place = self.p(P_ORPHAN).max(0.0) as u32;
        let items = Items {
            cluster: &self.labels,
            class: &self.class,
            rank: &self.pagerank,
            birth: &self.birth,
            dust_owner: &self.dust_owner,
            cluster_pos: &self.cluster_pos,
            orphan_place,
        };
        let placed = match shape {
            SHAPE_BRAIN => {
                let b = Brain {
                    p: BrainParams {
                        gap: self.p(P_GAP),
                        fissure: self.p(P_FISSURE),
                        sulci: self.p(P_SULCI),
                        cerebellum: self.p(P_CEREBELLUM) >= 0.5,
                        stem: self.p(P_STEM) >= 0.5,
                        weights: [
                            self.p(P_W_FRONTAL),
                            self.p(P_W_FRONTAL + 1),
                            self.p(P_W_FRONTAL + 2),
                            self.p(P_W_FRONTAL + 3),
                            self.p(P_W_FRONTAL + 4),
                            self.p(P_W_FRONTAL + 5),
                        ],
                        thickness: self.p(P_SHELL_THICK),
                    },
                };
                place_on_shape(&b, &items, seed)
            }
            SHAPE_SPHERE => place_on_shape(&Sphere { jitter: self.p(P_SPHERE_JITTER) }, &items, seed),
            SHAPE_GALAXY => place_on_shape(
                &Galaxy {
                    arms: self.p(P_ARMS).max(1.0) as u32,
                    spread: self.p(P_SPREAD),
                    thickness: self.p(P_THICK),
                    twist: self.p(P_TWIST),
                },
                &items,
                seed,
            ),
            SHAPE_SHELLS => place_shells(&items, self.p(P_SHELL_SPACING), seed),
            SHAPE_CLOUD => self.place_cloud(),
            _ => self.place_force(),
        };
        self.last_nodes = placed.nodes;
        self.last_dust = placed.dust;
        self.out_nodes = self.last_nodes.iter().flat_map(|v| v.iter().cloned()).collect();
        self.out_dust = self.last_dust.iter().flat_map(|v| v.iter().cloned()).collect();
        if self.timings.len() == 5 {
            self.timings[4] = (clock::now() - t0) as f32;
        }
        let _ = n;
        0
    }

    fn place_force(&self) -> assign::Placed {
        let n = self.n;
        let seed = self.seed();
        let mut rng = Rng::new(seed ^ 0xF07C);
        let dims = if self.p(P_DIM3) >= 0.5 { 3 } else { 2 };
        let g = self.graph.as_ref().expect("graph");
        let init: Vec<V3> = (0..n)
            .map(|i| {
                let c = self.cluster_pos.get(self.labels[i] as usize).cloned().unwrap_or([0.0; 3]);
                let j = 0.12;
                [
                    c[0] * 0.8 + rng.normal() * j,
                    c[1] * 0.8 + rng.normal() * j,
                    if dims == 2 { 0.0 } else { c[2] * 0.8 + rng.normal() * j },
                ]
            })
            .collect();
        let fp = ForceParams {
            repulsion: self.p(P_REPULSION),
            link: self.p(P_LINK),
            gravity: self.p(P_GRAVITY),
            damping: self.p(P_DAMPING).clamp(0.05, 0.98),
            iterations: self.p(P_ITER).max(1.0) as usize,
            dims,
        };
        let mut p = force_layout(g, &init, &self.labels, &fp, seed);
        // normalise the connected part, put orphans on a ring
        let main: Vec<usize> = (0..n).filter(|&i| self.class[i] != CLASS_ORPHAN).collect();
        let mut mp: Vec<V3> = main.iter().map(|&i| p[i]).collect();
        normalize_ball(&mut mp, 1.0);
        for (q, &i) in main.iter().enumerate() {
            p[i] = mp[q];
        }
        let orph: Vec<usize> = (0..n).filter(|&i| self.class[i] == CLASS_ORPHAN).collect();
        let ring = shapes::ring(orph.len(), 1.35, &mut rng);
        for (q, &i) in orph.iter().enumerate() {
            p[i] = if dims == 2 { [ring[q][0], ring[q][2], 0.0] } else { ring[q] };
        }
        let sp = self.p(P_DUST_SPREAD).max(0.0);
        let dust: Vec<V3> = self
            .dust_owner
            .iter()
            .map(|&o| {
                let c = p[o as usize];
                let s = sp * (0.6 + 0.8 * self.pagerank.get(o as usize).cloned().unwrap_or(0.0).sqrt());
                [c[0] + rng.normal() * s, c[1] + rng.normal() * s, if dims == 2 { 0.0 } else { c[2] + rng.normal() * s }]
            })
            .collect();
        assign::Placed { nodes: p, dust }
    }

    /// Round, dense cloud: a force layout (all notes, orphans included) made isotropic and then
    /// remapped radially by rank, so the result fills a ball (or a disc in 2D) evenly or with a
    /// denser core. Directions and neighbourhoods of the force layout are kept.
    fn place_cloud(&self) -> assign::Placed {
        let n = self.n;
        let seed = self.seed();
        let mut rng = Rng::new(seed ^ 0xC10D);
        let dims = if self.p(P_DIM3) >= 0.5 { 3 } else { 2 };
        let g = self.graph.as_ref().expect("graph");
        let init: Vec<V3> = (0..n)
            .map(|i| {
                let c = self.cluster_pos.get(self.labels[i] as usize).cloned().unwrap_or([0.0; 3]);
                [c[0] * 0.8 + rng.normal() * 0.15, c[1] * 0.8 + rng.normal() * 0.15, if dims == 2 { 0.0 } else { c[2] * 0.8 + rng.normal() * 0.15 }]
            })
            .collect();
        let fp = ForceParams {
            repulsion: self.p(P_REPULSION) * self.p(P_CLOUD_SPACING).max(0.1),
            link: self.p(P_LINK),
            gravity: self.p(P_GRAVITY) * 1.5,
            damping: self.p(P_DAMPING).clamp(0.05, 0.98),
            iterations: (self.p(P_ITER).max(1.0) as usize).min(240),
            dims,
        };
        let mut p = force_layout(g, &init, &self.labels, &fp, seed);
        cloud_remap(&mut p, dims, self.p(P_CLOUD_CORE).clamp(0.0, 1.0));
        let sp = self.p(P_DUST_SPREAD).max(0.0) * 0.8;
        let dust: Vec<V3> = self
            .dust_owner
            .iter()
            .map(|&o| {
                let c = p[o as usize];
                [c[0] + rng.normal() * sp, c[1] + rng.normal() * sp, if dims == 2 { 0.0 } else { c[2] + rng.normal() * sp }]
            })
            .collect();
        assign::Placed { nodes: p, dust }
    }

    pub fn stagger(&mut self, mode: u32) {
        self.out_stagger = morph::stagger(
            mode,
            &self.labels,
            self.k,
            &self.birth,
            &self.last_nodes,
            &self.last_dust,
            &self.dust_owner,
            self.seed(),
        );
    }

    fn out(&self, id: u32) -> (*const u8, usize) {
        fn b<T>(v: &[T]) -> (*const u8, usize) {
            (v.as_ptr() as *const u8, core::mem::size_of_val(v))
        }
        match id {
            OUT_LABELS => b(&self.labels),
            OUT_PAGERANK => b(&self.pagerank),
            OUT_SIM_PAIRS => b(&self.out_sim_pairs),
            OUT_SIM_W => b(&self.out_sim_w),
            OUT_DUST_OWNER => b(&self.dust_owner),
            OUT_NODES => b(&self.out_nodes),
            OUT_DUST => b(&self.out_dust),
            OUT_STAGGER => b(&self.out_stagger),
            OUT_TIMINGS => b(&self.timings),
            OUT_CLUSTER_POS => b(&self.out_cpos),
            OUT_DUST_KIND => b(&self.dust_kind),
            OUT_CLASS => b(&self.class),
            OUT_TERMS => b(&self.out_terms),
            _ => (core::ptr::null(), 0),
        }
    }
}

/// Whiten a point set (zero mean, unit spread per axis) and remap the radii by rank so the
/// points fill a ball of radius 1. `core` = 0 gives uniform volume density, 1 a dense centre.
pub fn cloud_remap(p: &mut [V3], dims: usize, core: f32) {
    let n = p.len();
    if n < 2 {
        return;
    }
    let mut mean = [0f32; 3];
    for v in p.iter() {
        for a in 0..3 {
            mean[a] += v[a] / n as f32;
        }
    }
    let mut sd = [0f32; 3];
    for v in p.iter() {
        for a in 0..3 {
            sd[a] += (v[a] - mean[a]).powi(2) / n as f32;
        }
    }
    for x in sd.iter_mut() {
        *x = x.sqrt().max(1e-6);
    }
    for v in p.iter_mut() {
        for a in 0..3 {
            v[a] = if a == 2 && dims == 2 { 0.0 } else { (v[a] - mean[a]) / sd[a] };
        }
    }
    let mut order: Vec<(f32, usize)> = p.iter().enumerate().map(|(i, v)| (v[0] * v[0] + v[1] * v[1] + v[2] * v[2], i)).collect();
    order.sort_unstable_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(core::cmp::Ordering::Equal).then(a.1.cmp(&b.1)));
    let base_exp = if dims == 2 { 0.5 } else { 1.0 / 3.0 };
    let exp = base_exp + (1.0 - base_exp) * core;
    for (rank, &(r2, i)) in order.iter().enumerate() {
        let r = r2.sqrt();
        let target = ((rank as f32 + 0.5) / n as f32).powf(exp);
        let k = if r > 1e-6 { target / r } else { 0.0 };
        for a in 0..3 {
            p[i][a] *= k;
        }
    }
}

pub fn default_params() -> Vec<f32> {
    let mut p = vec![0f32; P_COUNT];
    p[P_SEED] = 7.0;
    p[P_RESOLUTION] = 1.0;
    p[P_SIM_BLEND] = 0.0;
    p[P_SIM_K] = 5.0;
    p[P_DUST_PER_NODE] = 30.0;
    p[P_MAX_DUST] = 150_000.0;
    p[P_ORPHAN] = 0.0;
    p[P_GAP] = 0.06;
    p[P_FISSURE] = 0.6;
    p[P_SULCI] = 0.55;
    p[P_CEREBELLUM] = 1.0;
    p[P_STEM] = 1.0;
    p[P_SHELL_THICK] = 0.12;
    p[P_ARMS] = 4.0;
    p[P_SPREAD] = 0.35;
    p[P_THICK] = 0.5;
    p[P_REPULSION] = 1.0;
    p[P_LINK] = 1.0;
    p[P_GRAVITY] = 1.0;
    p[P_DAMPING] = 0.6;
    p[P_ITER] = 300.0;
    p[P_GROUP_MODE] = 0.0;
    p[P_DIM3] = 1.0;
    for i in 0..6 {
        p[P_W_FRONTAL + i] = 1.0;
    }
    p[P_MIN_CLUSTER] = 3.0;
    p[P_MAX_CLUSTERS] = 48.0;
    p[P_TWIST] = 0.55;
    p[P_SPHERE_JITTER] = 0.01;
    p[P_TAG_W] = 0.3;
    p[P_DUST_SPREAD] = 0.035;
    p[P_SHELL_SPACING] = 1.0;
    p[P_CLOUD_CORE] = 0.35;
    p[P_CLOUD_SPACING] = 1.0;
    p
}

// ======================= raw wasm ABI =======================

/// # Safety
/// Returns a buffer of `len` bytes owned by the caller (free with `sy_free`).
#[no_mangle]
pub extern "C" fn sy_alloc(len: usize) -> *mut u8 {
    let mut v: Vec<u8> = Vec::with_capacity(len.max(1));
    let p = v.as_mut_ptr();
    core::mem::forget(v);
    p
}

/// # Safety
/// `ptr` must come from `sy_alloc(len)`.
#[no_mangle]
pub unsafe extern "C" fn sy_free(ptr: *mut u8, len: usize) {
    if !ptr.is_null() {
        drop(Vec::from_raw_parts(ptr, 0, len.max(1)));
    }
}

#[no_mangle]
pub extern "C" fn sy_new() -> *mut Core {
    Box::into_raw(Box::default())
}

/// # Safety
/// `h` must come from `sy_new`.
#[no_mangle]
pub unsafe extern "C" fn sy_drop(h: *mut Core) {
    if !h.is_null() {
        drop(Box::from_raw(h));
    }
}

unsafe fn slice<'a, T>(ptr: *const T, len: usize) -> &'a [T] {
    if ptr.is_null() || len == 0 {
        &[]
    } else {
        core::slice::from_raw_parts(ptr, len)
    }
}

/// # Safety
/// All pointers must reference `n` valid elements.
#[no_mangle]
pub unsafe extern "C" fn sy_set_nodes(
    h: *mut Core,
    n: usize,
    kinds: *const u8,
    groups: *const i32,
    birth: *const f32,
    weight: *const f32,
    subs: *const u16,
) {
    let c = &mut *h;
    c.n = n;
    c.kinds = slice(kinds, n).to_vec();
    c.groups = slice(groups, n).to_vec();
    c.birth = slice(birth, n).to_vec();
    c.weight = slice(weight, n).to_vec();
    c.subs = slice(subs, n).to_vec();
    c.text.clear();
    c.text_off.clear();
    c.dense.clear();
    c.dense_dim = 0;
    c.graph = None;
}

/// # Safety
/// `pairs` has 2*m u32, `weights` and `kinds` m entries.
#[no_mangle]
pub unsafe extern "C" fn sy_set_edges(h: *mut Core, m: usize, pairs: *const u32, weights: *const f32, kinds: *const u8) {
    let c = &mut *h;
    let p = slice(pairs, m * 2);
    let w = slice(weights, m);
    c.edges = (0..m).map(|i| (p[2 * i], p[2 * i + 1], w.get(i).cloned().unwrap_or(1.0))).collect();
    c.edge_kind = slice(kinds, m).to_vec();
    c.graph = None;
}

/// # Safety
/// `bytes` has `len` bytes of UTF-8, `offsets` has n+1 entries.
#[no_mangle]
pub unsafe extern "C" fn sy_set_text(h: *mut Core, bytes: *const u8, len: usize, offsets: *const u32) {
    let c = &mut *h;
    c.text = slice(bytes, len).to_vec();
    c.text_off = slice(offsets, c.n + 1).to_vec();
}

/// # Safety
/// `data` has n*dim floats.
#[no_mangle]
pub unsafe extern "C" fn sy_set_dense(h: *mut Core, dim: usize, data: *const f32) {
    let c = &mut *h;
    c.dense_dim = dim;
    c.dense = slice(data, c.n * dim).to_vec();
}

/// # Safety
/// `p` has `len` floats.
#[no_mangle]
pub unsafe extern "C" fn sy_set_params(h: *mut Core, p: *const f32, len: usize) {
    (*h).set_params(slice(p, len));
}

/// # Safety
/// `h` must be valid.
#[no_mangle]
pub unsafe extern "C" fn sy_run_base(h: *mut Core) -> u32 {
    (*h).run_base()
}

/// # Safety
/// `h` must be valid.
#[no_mangle]
pub unsafe extern "C" fn sy_run_shape(h: *mut Core, shape: u32) -> u32 {
    (*h).run_shape(shape)
}

/// # Safety
/// `h` must be valid.
#[no_mangle]
pub unsafe extern "C" fn sy_stagger(h: *mut Core, mode: u32) {
    (*h).stagger(mode)
}

/// # Safety
/// `h` must be valid.
#[no_mangle]
pub unsafe extern "C" fn sy_out_ptr(h: *mut Core, id: u32) -> *const u8 {
    (*h).out(id).0
}

/// # Safety
/// `h` must be valid. Length in bytes.
#[no_mangle]
pub unsafe extern "C" fn sy_out_len(h: *mut Core, id: u32) -> usize {
    (*h).out(id).1
}

#[cfg(test)]
mod tests {
    use super::*;

    pub fn synthetic(n: usize, seed: u64) -> Core {
        let mut r = Rng::new(seed);
        let mut c = Core { n, ..Default::default() };
        c.kinds = vec![KIND_NOTE; n];
        c.groups = vec![-1; n];
        c.birth = (0..n).map(|i| i as f32 / n as f32).collect();
        c.weight = (0..n).map(|_| r.f32()).collect();
        c.subs = vec![0; n];
        let k = 12;
        for i in 0..n {
            let ci = i % k;
            for _ in 0..3 {
                let j = if r.f32() < 0.85 { (r.below(n / k) * k + ci) % n } else { r.below(n) };
                if j != i && i % 50 != 7 {
                    c.edges.push((i as u32, j as u32, 1.0));
                }
            }
        }
        c.edge_kind = vec![0; c.edges.len()];
        c.set_params(&default_params());
        c
    }

    #[test]
    fn full_pipeline_all_shapes() {
        let mut c = synthetic(2000, 3);
        let k = c.run_base();
        assert!(k >= 6, "clusters: {k}");
        let d = c.dust_owner.len();
        assert!(d > 2000 * 20);
        for s in 0..5 {
            c.run_shape(s);
            assert_eq!(c.out_nodes.len(), 2000 * 3);
            assert_eq!(c.out_dust.len(), d * 3);
            assert!(c.out_nodes.iter().chain(c.out_dust.iter()).all(|x| x.is_finite()), "shape {s}");
        }
        c.stagger(morph::STAGGER_CLUSTER);
        assert_eq!(c.out_stagger.len(), 2000 + d);
    }

    #[test]
    fn cloud_is_round_and_bounded() {
        let mut c = synthetic(1500, 5);
        c.run_base();
        c.run_shape(SHAPE_CLOUD);
        let pts: Vec<V3> = c.out_nodes.chunks(3).map(|v| [v[0], v[1], v[2]]).collect();
        let mut ext = [0f32; 3];
        for v in &pts {
            let r = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
            assert!(r <= 1.0001, "outside the unit ball: {r}");
            for a in 0..3 {
                ext[a] = ext[a].max(v[a].abs());
            }
        }
        // isotropic: every axis reaches most of the radius
        assert!(ext.iter().all(|&e| e > 0.8), "extent {ext:?}");
    }

    #[test]
    fn deterministic() {
        let mut a = synthetic(500, 9);
        let mut b = synthetic(500, 9);
        a.run_base();
        b.run_base();
        a.run_shape(SHAPE_BRAIN);
        b.run_shape(SHAPE_BRAIN);
        assert_eq!(a.out_nodes, b.out_nodes);
    }
}

#[cfg(test)]
mod perf {
    use super::*;
    use crate::shapes::{Region, Shape};
    /// Native timing split of the brain placement (cargo test --release shape_split -- --ignored --nocapture).
    #[test]
    #[ignore]
    fn shape_split() {
        let mut c = tests::synthetic(8000, 3);
        let mut p = default_params();
        p[P_MAX_DUST] = 200_000.0;
        c.set_params(&p);
        c.run_base();
        let b = Brain { p: BrainParams { gap: 0.04, fissure: 0.5, sulci: 0.5, cerebellum: true, stem: true, weights: [1.0; 6], thickness: 0.12 } };
        let mut rng = Rng::new(1);
        let t0 = std::time::Instant::now();
        let slots = b.sample(Region::Main, 200_000, &mut rng);
        let t1 = std::time::Instant::now();
        let nn = crate::layout::grid_knn(&slots, 8);
        let t2 = std::time::Instant::now();
        for s in 0..5 {
            let t = std::time::Instant::now();
            c.run_shape(s);
            println!("shape {} total {:?}", s, t.elapsed());
        }
        let t3 = std::time::Instant::now();
        let g = c.graph.as_ref().unwrap();
        let init: Vec<V3> = (0..c.n).map(|i| [((i * 7919) % 1000) as f32 / 1000.0 - 0.5, ((i * 104729) % 1000) as f32 / 1000.0 - 0.5, ((i * 1299709) % 1000) as f32 / 1000.0 - 0.5]).collect();
        let fp = ForceParams { repulsion: 1.0, link: 1.0, gravity: 0.1, damping: 0.6, iterations: 300, dims: 3 };
        let _ = force_layout(g, &init, &c.labels, &fp, 1);
        println!("force_layout alone {:?}, n {}, edges {}", t3.elapsed(), c.n, g.adj.len());
        println!("dust {} | brain sample {:?} | grid_knn {:?} ({})", c.dust_owner.len(), t1 - t0, t2 - t1, nn.len());
    }
}
