//! Tokenizer + TF-IDF sparse vectors + top-k cosine neighbours via an inverted index.

use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

/// Small, fast non-cryptographic hasher (Fx-style) for the vocabulary table.
#[derive(Default, Clone, Copy)]
pub struct FxHasher(u64);
impl Hasher for FxHasher {
    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        for chunk in bytes.chunks(8) {
            let mut v = 0u64;
            for (i, b) in chunk.iter().enumerate() {
                v |= (*b as u64) << (i * 8);
            }
            self.0 = (self.0.rotate_left(5) ^ v).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
        }
    }
    #[inline]
    fn write_u8(&mut self, i: u8) {
        self.0 = (self.0.rotate_left(5) ^ i as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
    }
    #[inline]
    fn finish(&self) -> u64 {
        self.0
    }
}
type FxMap<K, V> = HashMap<K, V, BuildHasherDefault<FxHasher>>;

const STOP: &[&str] = &[
    // English
    "the", "and", "for", "are", "but", "not", "you", "all", "any", "can", "had", "her", "was", "one", "our", "out",
    "has", "him", "his", "how", "its", "may", "new", "now", "see", "two", "who", "did", "get", "use", "way", "she",
    "too", "this", "that", "with", "from", "they", "have", "will", "your", "what", "when", "were", "been", "into",
    "than", "then", "them", "these", "there", "their", "which", "would", "about", "could", "other", "some", "more",
    "also", "just", "only", "like", "very", "here", "over", "such", "each", "where", "while", "should", "because",
    "does", "done", "being", "make", "made", "much", "many", "most", "same", "used", "using", "after", "before",
    // German
    "der", "die", "das", "und", "ist", "ein", "eine", "einen", "einem", "einer", "nicht", "mit", "auf", "für", "fur",
    "von", "den", "dem", "des", "sich", "auch", "als", "aus", "bei", "nach", "wie", "wird", "werden", "wurde", "sind",
    "war", "noch", "nur", "oder", "aber", "wenn", "dann", "doch", "schon", "mehr", "sehr", "kann", "können", "muss",
    "hat", "haben", "hier", "dort", "dass", "diese", "dieser", "dieses", "zum", "zur", "über", "unter", "durch",
    "bis", "ohne", "gegen", "man", "mich", "mir", "dich", "dir", "uns", "euch", "ihr", "ihre", "sein", "seine", "was",
    "wer", "wir", "sie", "ich", "jetzt", "immer", "alle", "alles", "etwas", "ganz", "viel", "weil", "damit",
    // markdown / web noise
    "http", "https", "www", "com", "png", "jpg", "jpeg", "pdf", "md", "html", "tags", "tag", "aliases", "created",
    "modified", "date", "title", "true", "false", "null",
];

/// Calls `f` for every token (lowercase, 3..=32 chars, at least one letter), reusing `cur`.
/// Stop words are NOT filtered here (the caller does it with a hash lookup).
#[inline]
fn each_token(text: &str, cur: &mut String, mut f: impl FnMut(&str)) {
    cur.clear();
    let mut has_alpha = false;
    let mut len = 0usize;
    for ch in text.chars() {
        if ch.is_alphanumeric() {
            if ch.is_alphabetic() {
                has_alpha = true;
            }
            if ch.is_ascii() {
                cur.push(ch.to_ascii_lowercase());
            } else {
                for l in ch.to_lowercase() {
                    cur.push(l);
                }
            }
            len += 1;
        } else if len > 0 {
            if has_alpha && (3..=32).contains(&len) {
                f(cur);
            }
            cur.clear();
            has_alpha = false;
            len = 0;
        }
    }
    if len > 0 && has_alpha && (3..=32).contains(&len) {
        f(cur);
    }
}

pub fn tokenize(text: &str, out: &mut Vec<String>) {
    out.clear();
    let mut cur = String::new();
    let mut has_alpha = false;
    let flush = |cur: &mut String, has_alpha: &mut bool, out: &mut Vec<String>| {
        let len = cur.chars().count();
        if *has_alpha && (3..=32).contains(&len) && !STOP.contains(&cur.as_str()) {
            out.push(core::mem::take(cur));
        } else {
            cur.clear();
        }
        *has_alpha = false;
    };
    for ch in text.chars() {
        if ch.is_alphanumeric() {
            if ch.is_alphabetic() {
                has_alpha = true;
            }
            for l in ch.to_lowercase() {
                cur.push(l);
            }
        } else if !cur.is_empty() {
            flush(&mut cur, &mut has_alpha, out);
        }
    }
    if !cur.is_empty() {
        flush(&mut cur, &mut has_alpha, out);
    }
}

pub struct Tfidf {
    /// Per doc: (term, weight) sorted by term, L2 normalised.
    pub docs: Vec<Vec<(u32, f32)>>,
    pub vocab: Vec<String>,
    pub df: Vec<u32>,
}

pub fn build_tfidf(texts: &[&str], max_terms: usize) -> Tfidf {
    let n = texts.len();
    // vocabulary; stop words are pre-registered with id u32::MAX so one lookup filters them
    let mut dict: FxMap<String, u32> = FxMap::default();
    for w in STOP {
        dict.insert((*w).to_string(), u32::MAX);
    }
    let mut vocab: Vec<String> = Vec::new();
    let mut df: Vec<u32> = Vec::new();
    let mut raw: Vec<Vec<(u32, f32)>> = Vec::with_capacity(n);
    let mut cur = String::new();
    // dense per-doc counts with a touched list (cheaper than a HashMap per document)
    let mut counts: Vec<f32> = Vec::new();
    let mut touched: Vec<u32> = Vec::new();
    for t in texts {
        each_token(t, &mut cur, |tok| {
            let id = match dict.get(tok) {
                Some(&id) => id,
                None => {
                    let id = vocab.len() as u32;
                    vocab.push(tok.to_string());
                    df.push(0);
                    counts.push(0.0);
                    dict.insert(tok.to_string(), id);
                    id
                }
            };
            if id == u32::MAX {
                return;
            }
            let c = &mut counts[id as usize];
            if *c == 0.0 {
                touched.push(id);
            }
            *c += 1.0;
        });
        touched.sort_unstable();
        let mut v: Vec<(u32, f32)> = Vec::with_capacity(touched.len());
        for &k in &touched {
            v.push((k, counts[k as usize]));
            counts[k as usize] = 0.0;
            df[k as usize] += 1;
        }
        touched.clear();
        raw.push(v);
    }
    let nf = n.max(1) as f32;
    let docs = raw
        .into_iter()
        .map(|v| {
            let mut w: Vec<(u32, f32)> = v
                .into_iter()
                .map(|(k, c)| {
                    let idf = (nf / df[k as usize] as f32).ln() + 0.01;
                    (k, (1.0 + c.ln()) * idf)
                })
                .collect();
            if w.len() > max_terms {
                w.sort_unstable_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(core::cmp::Ordering::Equal));
                w.truncate(max_terms);
                w.sort_unstable_by_key(|e| e.0);
            }
            let norm = w.iter().map(|e| e.1 * e.1).sum::<f32>().sqrt().max(1e-9);
            for e in w.iter_mut() {
                e.1 /= norm;
            }
            w
        })
        .collect();
    Tfidf { docs, vocab, df }
}

/// Top-k most similar docs for every doc (cosine), returned as (i, j, sim) with i < j, deduplicated.
/// Strongest terms of a note used as the kNN query.
const QUERY_TERMS: usize = 24;
/// Posting lists keep only their strongest entries (impact-ordered truncation). Together with
/// QUERY_TERMS this bounds the work per note, so kNN stays ~linear in the number of notes.
const POSTING_CAP: usize = 320;

/// Approximate cosine kNN over the TF-IDF vectors via a pruned inverted index.
pub fn knn(t: &Tfidf, k: usize, min_sim: f32) -> Vec<(u32, u32, f32)> {
    let n = t.docs.len();
    if n < 2 || k == 0 {
        return Vec::new();
    }
    let max_df = ((n as f32 * 0.25) as u32).max(5);
    let mut post: Vec<Vec<(u32, f32)>> = vec![Vec::new(); t.vocab.len()];
    for (d, v) in t.docs.iter().enumerate() {
        for &(term, w) in v {
            let df = t.df[term as usize];
            if df >= 2 && df <= max_df {
                post[term as usize].push((d as u32, w));
            }
        }
    }
    for pl in post.iter_mut() {
        if pl.len() > POSTING_CAP {
            pl.sort_unstable_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(core::cmp::Ordering::Equal).then(a.0.cmp(&b.0)));
            pl.truncate(POSTING_CAP);
        }
    }
    let mut score = vec![0f32; n];
    let mut query: Vec<(u32, f32)> = Vec::new();
    let mut touched: Vec<u32> = Vec::new();
    let mut out: Vec<(u32, u32, f32)> = Vec::new();
    for (d, v) in t.docs.iter().enumerate() {
        query.clear();
        query.extend_from_slice(v);
        if query.len() > QUERY_TERMS {
            query.select_nth_unstable_by(QUERY_TERMS - 1, |a, b| b.1.partial_cmp(&a.1).unwrap_or(core::cmp::Ordering::Equal).then(a.0.cmp(&b.0)));
            query.truncate(QUERY_TERMS);
        }
        for &(term, w) in &query {
            for &(o, ow) in &post[term as usize] {
                if o as usize == d {
                    continue;
                }
                if score[o as usize] == 0.0 {
                    touched.push(o);
                }
                score[o as usize] += w * ow;
            }
        }
        let mut cand: Vec<(u32, f32)> = touched.iter().map(|&o| (o, score[o as usize])).collect();
        for &o in &touched {
            score[o as usize] = 0.0;
        }
        touched.clear();
        let by = |a: &(u32, f32), b: &(u32, f32)| b.1.partial_cmp(&a.1).unwrap_or(core::cmp::Ordering::Equal).then(a.0.cmp(&b.0));
        if cand.len() > k {
            cand.select_nth_unstable_by(k - 1, by);
            cand.truncate(k);
        }
        cand.sort_unstable_by(by);
        for &(o, s) in cand.iter().take(k) {
            if s < min_sim {
                break;
            }
            let (a, b) = if (d as u32) < o { (d as u32, o) } else { (o, d as u32) };
            out.push((a, b, s));
        }
    }
    out.sort_unstable_by_key(|x| (x.0, x.1));
    out.dedup_by(|x, y| x.0 == y.0 && x.1 == y.1);
    out
}

/// Top terms of a group of docs (summed weights), used for cluster captions.
pub fn top_terms(t: &Tfidf, members: &[u32], count: usize) -> Vec<u32> {
    let mut acc: HashMap<u32, f32> = HashMap::new();
    for &m in members {
        for &(term, w) in &t.docs[m as usize] {
            *acc.entry(term).or_insert(0.0) += w;
        }
    }
    let mut v: Vec<(u32, f32)> = acc.into_iter().collect();
    v.sort_unstable_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(core::cmp::Ordering::Equal).then(a.0.cmp(&b.0)));
    v.into_iter().take(count).map(|e| e.0).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tokenizer_lowercases_and_drops_stopwords() {
        let mut v = Vec::new();
        tokenize("Die Rakete und the ROCKET-engine 42 ab", &mut v);
        assert_eq!(v, vec!["rakete", "rocket", "engine"]);
    }
    #[test]
    fn similar_docs_are_neighbours() {
        let docs = [
            "rust wasm webgl shader rendering",
            "rust wasm compiler speed",
            "garden tomato plants water",
            "tomato garden soil sun",
            "shader webgl bloom glow",
            "unrelated words entirely here",
        ];
        let t = build_tfidf(&docs, 64);
        let e = knn(&t, 1, 0.01);
        assert!(e.iter().any(|&(a, b, _)| (a, b) == (2, 3)));
        assert!(e.iter().any(|&(a, b, _)| (a, b) == (0, 1) || (a, b) == (0, 4)));
    }
}

#[cfg(test)]
mod perf {
    /// Rough native timing split (run with: cargo test --release perf_split -- --ignored --nocapture).
    #[test]
    #[ignore]
    fn perf_split() {
        let mut s = 7u64;
        let mut r = || {
            s = s.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (s >> 33) as usize
        };
        let n = 8000;
        let texts: Vec<String> = (0..n)
            .map(|_| {
                let t = r() % 24;
                (0..(80 + r() % 300)).map(|_| if r() % 10 < 7 { format!("t{}w{}", t, r() % 60) } else { format!("g{}", r() % 200) }).collect::<Vec<_>>().join(" ")
            })
            .collect();
        let refs: Vec<&str> = texts.iter().map(|x| x.as_str()).collect();
        let t0 = std::time::Instant::now();
        let tf = super::build_tfidf(&refs, 64);
        let t1 = std::time::Instant::now();
        let nn = super::knn(&tf, 8, 0.06);
        let t2 = std::time::Instant::now();
        println!("build {:?}  knn {:?}  pairs {}", t1 - t0, t2 - t1, nn.len());
    }
}
