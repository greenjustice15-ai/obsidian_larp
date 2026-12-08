// Query language for the search box: plain words (fuzzy title), path:, folder:, tag:,
// prop:key[=value], date:YYYY[-MM[-DD]][..YYYY[-MM[-DD]]], date:>X, date:<X. All terms AND.
import type { NodeInfo } from "./types";
import { parseDay } from "./style";

type Test = (n: NodeInfo) => number; // 0 = no match, >0 = score

function tokens(q: string): string[] {
  const out: string[] = [];
  const re = /(\w+:)?"([^"]*)"|\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(q))) out.push(m[1] ? m[1] + m[2] : m[2] !== undefined ? m[2] : m[0]);
  return out;
}

/** Subsequence fuzzy score (higher is better, 0 = no match). */
export function fuzzy(hay: string, needle: string): number {
  const h = hay.toLowerCase(), n = needle.toLowerCase();
  if (!n) return 1;
  const idx = h.indexOf(n);
  if (idx >= 0) return 100 - Math.min(idx, 50) + (idx === 0 ? 50 : 0) + (h.length === n.length ? 100 : 0);
  let j = 0, score = 0, run = 0;
  for (let i = 0; i < h.length && j < n.length; i++) {
    if (h[i] === n[j]) {
      j++;
      run++;
      score += run;
    } else run = 0;
  }
  return j === n.length ? Math.max(1, score) : 0;
}

function dateTest(v: string): Test | null {
  const cmp = /^([<>]=?)(.+)$/.exec(v);
  if (cmp) {
    const d = parseDay(cmp[2], cmp[1].startsWith(">") ? false : true);
    if (!isFinite(d)) return null;
    return cmp[1].startsWith(">") ? (n) => (n.date >= d ? 1 : 0) : (n) => (n.date > 0 && n.date <= d ? 1 : 0);
  }
  const [a, b] = v.split("..");
  const from = parseDay(a, false);
  const to = parseDay(b ?? a, true);
  if (!isFinite(from) || !isFinite(to)) return null;
  return (n) => (n.date >= from && n.date <= to ? 1 : 0);
}

export function compile(q: string): Test | null {
  const tests: Test[] = [];
  for (const t of tokens(q.trim())) {
    const m = /^(path|folder|tag|prop|date|file):(.*)$/i.exec(t);
    if (!m) {
      tests.push((n) => fuzzy(n.title, t));
      continue;
    }
    const v = m[2];
    if (!v) continue;
    switch (m[1].toLowerCase()) {
      case "path":
      case "file":
        tests.push((n) => (n.id.toLowerCase().includes(v.toLowerCase()) ? 1 : 0));
        break;
      case "folder": {
        const f = v.replace(/^\/+|\/+$/g, "").toLowerCase();
        tests.push((n) => ((n.folder.toLowerCase() + "/").startsWith(f + "/") ? 1 : 0));
        break;
      }
      case "tag": {
        const tg = v.replace(/^#/, "").toLowerCase();
        tests.push((n) => (n.tags.some((x) => x.toLowerCase() === tg || x.toLowerCase().startsWith(tg + "/")) ? 1 : 0));
        break;
      }
      case "prop": {
        const [k, val] = v.split("=");
        tests.push((n) => {
          const pv = n.props[k];
          if (pv === undefined || pv === null) return 0;
          if (val === undefined) return 1;
          const vals = Array.isArray(pv) ? pv.map(String) : [String(pv)];
          return vals.some((x) => x.toLowerCase().includes(val.toLowerCase())) ? 1 : 0;
        });
        break;
      }
      case "date": {
        const dt = dateTest(v);
        if (dt) tests.push(dt);
        break;
      }
    }
  }
  if (!tests.length) return null;
  return (n) => {
    let s = 0;
    for (const t of tests) {
      const r = t(n);
      if (r <= 0) return 0;
      s += r;
    }
    return s;
  };
}

/** Returns scores per node (0 = no match) or null when the query is empty. */
export function runQuery(q: string, nodes: NodeInfo[]): Float32Array | null {
  const t = compile(q);
  if (!t) return null;
  const out = new Float32Array(nodes.length);
  for (let i = 0; i < nodes.length; i++) out[i] = t(nodes[i]);
  return out;
}
