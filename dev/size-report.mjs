import * as esbuild from "esbuild";
const root = process.argv[2];
const w = await esbuild.build({ entryPoints: [root+"/plugin/src/engine/worker.ts"], bundle: true, minify: true, write: false, format: "iife", target: "es2020" });
console.log("worker", w.outputFiles[0].text.length);
const r = await esbuild.build({ entryPoints: [root+"/plugin/src/obsidian/main.ts"], bundle: true, minify: true, write: false, format: "cjs", target: "es2020", external: ["obsidian"], loader: { ".glsl": "text" }, metafile: true, define: { __SYNAPSE_WORKER__: JSON.stringify(w.outputFiles[0].text) } });
const ins = r.metafile.outputs[Object.keys(r.metafile.outputs)[0]].inputs;
Object.entries(ins).sort((a,b)=>b[1].bytesInOutput-a[1].bytesInOutput).forEach(([k,v])=>console.log(v.bytesInOutput, k));
