// Turns the vault (metadata cache + optional note text) into GraphData for the engine.
// Read-only: never writes to the vault. Sensitive files are skipped before anything is read.

import { App, TFile, getAllTags, CachedMetadata, requestUrl } from "obsidian";
import type { GraphData, NodeInfo, Scope } from "../engine/types";
import type { Settings } from "../engine/settings/schema";
import { KIND, EDGE } from "../engine/core-abi";
import { globToRegex } from "../engine/style";

const TEXT_CAP = 20000;

interface TextEntry {
  mtime: number;
  text: string;
}

export class VaultData {
  private texts = new Map<string, TextEntry>();

  constructor(private app: App) {}

  forget(path: string): void {
    this.texts.delete(path);
  }

  rename(oldPath: string, newPath: string): void {
    const t = this.texts.get(oldPath);
    if (t) {
      this.texts.delete(oldPath);
      this.texts.set(newPath, t);
    }
  }

  /** Paths of bookmarked files (core Bookmarks plugin), best effort. */
  private bookmarks(): Set<string> {
    const out = new Set<string>();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const inst = (this.app as any).internalPlugins?.getPluginById?.("bookmarks")?.instance;
    const walk = (items: unknown[]) => {
      for (const it of items as { type?: string; path?: string; items?: unknown[] }[]) {
        if (it.type === "file" && it.path) out.add(it.path);
        if (it.items) walk(it.items);
      }
    };
    if (inst?.items) walk(inst.items);
    return out;
  }

  isSensitive(path: string, s: Settings): boolean {
    const name = path.toLowerCase();
    return (s.sensitiveTerms as string[]).some((t) => t.trim() && name.includes(t.trim().toLowerCase()));
  }

  private excluded(f: TFile, tags: string[], s: Settings, globs: RegExp[]): boolean {
    if (this.isSensitive(f.path, s)) return true;
    for (const raw of s.excludeFolders as string[]) {
      const d = raw.trim().replace(/^\/+|\/+$/g, "");
      if (d && (f.path === d || f.path.startsWith(d + "/"))) return true;
    }
    const ex = (s.excludeTags as string[]).map((t) => t.trim().replace(/^#/, "").toLowerCase()).filter(Boolean);
    if (ex.length && tags.some((t) => ex.includes(t.toLowerCase()) || ex.some((e) => t.toLowerCase().startsWith(e + "/")))) return true;
    return globs.some((g) => g.test(f.path));
  }

  async getData(s: Settings, scope: Scope, onStage: (st: string) => void): Promise<GraphData> {
    onStage("reading vault");
    const app = this.app;
    const mc = app.metadataCache;
    const globs = (s.excludeGlobs as string[]).filter((g) => g.trim()).map((g) => globToRegex(g.trim()));
    const marks = s.satelliteSource === "pinnedFolders" ? this.bookmarks() : new Set<string>();
    const nodes: NodeInfo[] = [];
    const index = new Map<string, number>();
    const caches = new Map<number, CachedMetadata | null>();
    const files: (TFile | null)[] = [];

    const add = (nd: NodeInfo, f: TFile | null): number => {
      const i = nodes.length;
      nodes.push(nd);
      index.set(nd.id, i);
      files.push(f);
      return i;
    };

    const dateOf = (f: TFile, cache: CachedMetadata | null): number => {
      if (s.dateField === "modified") return f.stat.mtime;
      if (s.dateField === "frontmatter") {
        const v = cache?.frontmatter?.[s.dateKey];
        const t = typeof v === "string" || typeof v === "number" ? Date.parse(String(v)) : NaN;
        if (isFinite(t)) return t;
      }
      return f.stat.ctime;
    };

    // ---- files ----
    for (const f of app.vault.getFiles()) {
      const ext = f.extension.toLowerCase();
      const isNote = ext === "md";
      const isCanvas = ext === "canvas";
      if (!isNote && !(isCanvas && s.includeCanvas)) continue;
      const cache = isNote ? mc.getFileCache(f) : null;
      const tags = cache ? (getAllTags(cache) ?? []).map((t) => t.replace(/^#/, "")) : [];
      if (this.excluded(f, tags, s, globs)) continue;
      const fm = (cache?.frontmatter ?? {}) as Record<string, unknown>;
      const props: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(fm)) if (k !== "position") props[k] = v;
      const i = add(
        {
          id: f.path,
          title: f.basename,
          kind: isCanvas ? KIND.CANVAS : KIND.NOTE,
          folder: f.parent?.path === "/" ? "" : f.parent?.path ?? "",
          tags: [...new Set(tags)],
          props,
          ctime: f.stat.ctime,
          mtime: f.stat.mtime,
          date: dateOf(f, cache),
          words: Math.round(f.stat.size / 6),
          headings: cache?.headings?.length ?? 0,
          links: 0,
          backlinks: 0,
          bookmarked: marks.has(f.path),
        },
        f,
      );
      caches.set(i, cache);
    }

    // ---- links ----
    const ea: number[] = [], eb: number[] = [], ek: number[] = [];
    const seen = new Map<string, number>();
    const link = (a: number, b: number, kind: number) => {
      if (a === b) return;
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      const e = seen.get(key);
      if (e !== undefined) {
        if (kind === EDGE.LINK && ek[e] === EDGE.LINK && ea[e] === b) ek[e] = EDGE.MUTUAL;
        return;
      }
      seen.set(key, ea.length);
      ea.push(a);
      eb.push(b);
      ek.push(kind);
    };
    const resolved = mc.resolvedLinks;
    const nNotes = nodes.length;
    for (let i = 0; i < nNotes; i++) {
      const src = nodes[i].id;
      const targets = resolved[src];
      if (targets) {
        for (const dst of Object.keys(targets)) {
          let j = index.get(dst);
          if (j === undefined) {
            if (!s.includeAttachments) continue;
            const af = app.vault.getAbstractFileByPath(dst);
            if (!(af instanceof TFile) || af.extension === "md" || this.isSensitive(dst, s) || globs.some((g) => g.test(dst))) continue;
            j = add(
              { id: dst, title: af.name, kind: KIND.ATTACHMENT, folder: af.parent?.path === "/" ? "" : af.parent?.path ?? "", tags: [], props: {}, ctime: af.stat.ctime, mtime: af.stat.mtime, date: af.stat.ctime, words: 0, headings: 0, links: 0, backlinks: 0 },
              af,
            );
          }
          link(i, j, EDGE.LINK);
        }
      }
      if (s.includeUnresolved) {
        const un = mc.unresolvedLinks[src];
        if (un) {
          for (const name of Object.keys(un)) {
            if (this.isSensitive(name, s)) continue;
            const id = "?" + name;
            let j = index.get(id);
            if (j === undefined) j = add({ id, title: name, kind: KIND.UNRESOLVED, folder: "", tags: [], props: {}, ctime: nodes[i].ctime, mtime: nodes[i].mtime, date: nodes[i].date, words: 0, headings: 0, links: 0, backlinks: 0 }, null);
            link(i, j, EDGE.LINK);
          }
        }
      }
    }
    if (s.includeTags) {
      for (let i = 0; i < nNotes; i++) {
        for (const t of nodes[i].tags) {
          const id = "#" + t;
          let j = index.get(id);
          if (j === undefined) j = add({ id, title: "#" + t, kind: KIND.TAG, folder: "", tags: [t], props: {}, ctime: nodes[i].ctime, mtime: nodes[i].mtime, date: nodes[i].date, words: 0, headings: 0, links: 0, backlinks: 0 }, null);
          else nodes[j].date = Math.min(nodes[j].date, nodes[i].date);
          link(i, j, EDGE.TAG);
        }
      }
    }
    if (s.includeFolders) {
      for (let i = 0; i < nNotes; i++) {
        const d = nodes[i].folder;
        if (!d) continue;
        const id = d + "/";
        let j = index.get(id);
        if (j === undefined) j = add({ id, title: d.split("/").pop() ?? d, kind: KIND.FOLDER, folder: d.split("/").slice(0, -1).join("/"), tags: [], props: {}, ctime: nodes[i].ctime, mtime: nodes[i].mtime, date: nodes[i].date, words: 0, headings: 0, links: 0, backlinks: 0 }, null);
        else nodes[j].date = Math.min(nodes[j].date, nodes[i].date);
        link(i, j, EDGE.FOLDER);
      }
    }

    // degree counts
    for (let e = 0; e < ea.length; e++) {
      if (ek[e] !== EDGE.LINK && ek[e] !== EDGE.MUTUAL) continue;
      nodes[ea[e]].links++;
      nodes[eb[e]].backlinks++;
      if (ek[e] === EDGE.MUTUAL) {
        nodes[eb[e]].links++;
        nodes[ea[e]].backlinks++;
      }
    }

    // ---- node filters (orphans, min links, local scope) ----
    let keep: boolean[] = nodes.map(() => true);
    if (s.hideOrphans || s.minLinks > 0) {
      const deg = new Uint32Array(nodes.length);
      for (let e = 0; e < ea.length; e++) {
        deg[ea[e]]++;
        deg[eb[e]]++;
      }
      keep = keep.map((_, i) => (s.hideOrphans ? deg[i] > 0 : true) && deg[i] >= s.minLinks);
    }
    if (scope.mode === "local") {
      const c = scope.center ? index.get(scope.center) : undefined;
      if (c === undefined) keep = keep.map(() => false);
      else {
        const nb: number[][] = nodes.map(() => []);
        for (let e = 0; e < ea.length; e++) {
          nb[ea[e]].push(eb[e]);
          nb[eb[e]].push(ea[e]);
        }
        const dist = new Int32Array(nodes.length).fill(-1);
        dist[c] = 0;
        const q = [c];
        for (let h = 0; h < q.length; h++) {
          const v = q[h];
          if (dist[v] >= s.localDepth) continue;
          for (const w of nb[v]) if (dist[w] < 0) {
            dist[w] = dist[v] + 1;
            q.push(w);
          }
        }
        keep = keep.map((k, i) => (i === c ? true : k && dist[i] >= 0));
      }
    }
    const remap = new Int32Array(nodes.length).fill(-1);
    const outNodes: NodeInfo[] = [];
    const outFiles: (TFile | null)[] = [];
    nodes.forEach((nd, i) => {
      if (!keep[i]) return;
      remap[i] = outNodes.length;
      outNodes.push(nd);
      outFiles.push(files[i]);
    });
    const A: number[] = [], B: number[] = [], K: number[] = [];
    for (let e = 0; e < ea.length; e++) {
      const a = remap[ea[e]], b = remap[eb[e]];
      if (a < 0 || b < 0) continue;
      A.push(a);
      B.push(b);
      K.push(ek[e]);
    }
    const W = new Float32Array(A.length).fill(1);

    // ---- text for similarity (local only, cached by mtime) ----
    let texts: string[] | undefined;
    if (s.simBlend > 0 && s.simK > 0) {
      onStage("reading vault");
      texts = await Promise.all(
        outNodes.map(async (nd, i) => {
          const f = outFiles[i];
          if (!f || nd.kind !== KIND.NOTE) return nd.kind === KIND.TAG ? nd.title : "";
          const c = this.texts.get(f.path);
          if (c && c.mtime === f.stat.mtime) return c.text;
          const raw = await app.vault.cachedRead(f).catch(() => "");
          const text = nd.title + "\n" + stripFrontmatter(raw).slice(0, TEXT_CAP);
          this.texts.set(f.path, { mtime: f.stat.mtime, text });
          return text;
        }),
      );
      outNodes.forEach((nd, i) => {
        if (nd.kind === KIND.NOTE && texts) nd.words = countWords(texts[i]);
      });
    }

    // structural signature (ids + edges), cheap FNV over the strings
    let h = 2166136261 >>> 0;
    const mix = (str: string) => {
      for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619) >>> 0;
    };
    for (const nd of outNodes) mix(nd.id + "\0");
    for (let e = 0; e < A.length; e++) mix(`${A[e]},${B[e]},${K[e]};`);
    const textKey = texts ? outNodes.reduce((acc, nd) => acc + nd.mtime, 0) : 0;

    return {
      nodes: outNodes,
      edgeA: Uint32Array.from(A),
      edgeB: Uint32Array.from(B),
      edgeW: W,
      edgeKind: Uint8Array.from(K),
      texts,
      signature: `${outNodes.length}:${A.length}:${h.toString(36)}:${textKey.toString(36)}`,
    };
  }

  /** Folder of every Markdown note (duplicates kept), the basis of the shared folder colours. */
  vaultFolders(): string[] {
    return this.app.vault.getMarkdownFiles().map((f) => (f.parent && f.parent.path !== "/" ? f.parent.path : ""));
  }

  /** All tags used in the vault, without the leading #. */
  vaultTags(): string[] {
    const mc = this.app.metadataCache as unknown as { getTags?: () => Record<string, number> };
    const tags = mc.getTags ? Object.keys(mc.getTags()) : [];
    return [...new Set(tags.map((t) => t.replace(/^#/, "")))];
  }

  /** Local Ollama embeddings. Only localhost endpoints are allowed. */
  async embed(texts: string[], s: Settings, onProgress: (d: number, t: number) => void): Promise<{ data: Float32Array; dim: number } | null> {
    const ep = String(s.ollamaEndpoint || "").replace(/\/+$/, "");
    if (!isLocalUrl(ep)) return null;
    let dim = 0;
    let out: Float32Array | null = null;
    const batch = 32;
    for (let i = 0; i < texts.length; i += batch) {
      const chunk = texts.slice(i, i + batch).map((t) => t.slice(0, 4000) || " ");
      const r = await requestUrl({
        url: ep + "/api/embed",
        method: "POST",
        contentType: "application/json",
        body: JSON.stringify({ model: s.ollamaModel, input: chunk }),
        throw: false,
      });
      if (r.status !== 200) return null;
      const embs = (r.json?.embeddings ?? []) as number[][];
      if (embs.length !== chunk.length) return null;
      if (!out) {
        dim = embs[0].length;
        out = new Float32Array(texts.length * dim);
      }
      embs.forEach((v, j) => out!.set(v.slice(0, dim), (i + j) * dim));
      onProgress(Math.min(texts.length, i + batch), texts.length);
    }
    return out ? { data: out, dim } : null;
  }
}

export function isLocalUrl(u: string): boolean {
  try {
    const h = new URL(u).hostname;
    return h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h === "::1";
  } catch {
    return false;
  }
}

function stripFrontmatter(t: string): string {
  if (!t.startsWith("---")) return t;
  const e = t.indexOf("\n---", 3);
  return e < 0 ? t : t.slice(e + 4);
}

function countWords(t: string): number {
  let n = 0, inWord = false;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    const ws = c <= 32;
    if (!ws && !inWord) n++;
    inWord = !ws;
  }
  return n;
}
