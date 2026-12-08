// Generates a synthetic test vault folder (deterministic).
//   node dev/gen-vault.mjs <targetDir> [count=1500] [seed=7]
// Writes markdown notes with topic vocabularies (so TF-IDF finds clusters), wiki links
// (mostly inside a topic, preferential attachment), tags, frontmatter dates spread over
// ~2.5 years with growth, a few orphans, MOC hubs and two "sensitive" files that the
// plugin must skip. Also writes dev/out/dates.json; dev/set-dates.ps1 applies those as file
// creation/modification times so the growth replay has real history.
import { mkdirSync, writeFileSync, rmSync, existsSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";

const [, , target, countArg = "1500", seedArg = "7"] = process.argv;
if (!target) {
  console.error("usage: node dev/gen-vault.mjs <targetDir> [count] [seed]");
  process.exit(1);
}
const COUNT = +countArg;
let st = BigInt(+seedArg) * 0x9e3779b97f4a7c15n;
const rnd = () => {
  st = (st + 0x9e3779b97f4a7c15n) & 0xffffffffffffffffn;
  let z = st;
  z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & 0xffffffffffffffffn;
  z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & 0xffffffffffffffffn;
  z = z ^ (z >> 31n);
  return Number(z >> 11n) / 2 ** 53;
};
const pick = (a) => a[Math.floor(rnd() * a.length)];
const cap = (s) => s[0].toUpperCase() + s.slice(1);

const TOPICS = {
  "LARP/Charaktere": { tag: "larp/charakter", words: "held schurke magier kriegerin händler priesterin dieb barde ritter heilerin hintergrund motivation geheimnis familie schwur rivale mentor fraktion gesinnung narbe verbannt erbe adlig bauer söldner" },
  "LARP/Regeln": { tag: "larp/regeln", words: "trefferpunkte schaden rüstung zauber ritual mana fertigkeit regelwerk kampf waffe polsterwaffe sicherheit stopp zeitstopp heilung tod wiederbelebung punkte stufe erfahrung probe schwierigkeit" },
  "LARP/Kostüme": { tag: "larp/kostüm", words: "leder stoff naht gewandung umhang gürtel tasche schnittmuster leinen wolle färben schnalle stiefel kapuze mantel stickerei knopf saum nadel faden" },
  "LARP/Orte": { tag: "larp/orte", words: "burg taverne wald lager zeltplatz ruine dorf hafen sumpf turm kapelle markt grenze brücke höhle mine festung tor wachposten pfad" },
  Neurowissenschaft: { tag: "wissen/neuro", words: "neuron synapse dendrit axon kortex hippocampus amygdala dopamin serotonin plastizität gedächtnis aufmerksamkeit netzwerk signal membran potenzial rezeptor gliazelle myelin lernen" },
  Programmieren: { tag: "dev", words: "rust compiler speicher ownership borrow trait typ funktion modul webassembly shader buffer textur thread worker performance profiler benchmark test refactor algorithmus" },
  Astronomie: { tag: "wissen/astro", words: "galaxie stern nebel planet orbit teleskop spektrum rotverschiebung supernova pulsar schwarzesloch gravitation milchstraße komet asteroid mond sonne lichtjahr quasar sternbild" },
  Garten: { tag: "garten", words: "tomate beet kompost erde samen keimling gießen dünger schnecke hochbeet kräuter basilikum ernte saison frost mulch wurzel blüte bestäubung zucchini" },
  Kochen: { tag: "kochen", words: "rezept teig ofen pfanne zwiebel knoblauch brühe sauce gewürz pfeffer salz backen schmoren braten nudeln reis brot sauerteig hefe marinade" },
  Musik: { tag: "musik", words: "akkord tonleiter melodie rhythmus takt harmonie quinte terz gitarre klavier stimmung improvisation komposition notation tempo dur moll kadenz motiv groove" },
  Philosophie: { tag: "philo", words: "ethik erkenntnis bewusstsein freiheit wahrheit logik argument stoa sokrates kant moral tugend sinn existenz zweifel vernunft dialektik metaphysik ontologie paradox" },
  Reisen: { tag: "reisen", words: "zug rucksack route karte unterkunft wanderung grenze pass flughafen hostel küste gebirge stadt altstadt museum markt fähre zelt tagebuch fotos" },
  Fotografie: { tag: "foto", words: "blende belichtung iso objektiv brennweite fokus komposition licht schatten kontrast farbe raw entwickeln stativ portrait landschaft makro schärfe rauschen bokeh" },
};
const GENERAL = "idee notiz frage plan projekt woche gedanke beispiel quelle zusammenfassung später wichtig offen erledigt verbindung muster überblick detail versuch ergebnis".split(" ");
const topicNames = Object.keys(TOPICS);
// uneven topic sizes
const weights = topicNames.map((_, i) => 1 / (1 + i * 0.18));
const wsum = weights.reduce((a, b) => a + b, 0);
const pickTopic = () => {
  let r = rnd() * wsum;
  for (let i = 0; i < weights.length; i++) if ((r -= weights[i]) <= 0) return topicNames[i];
  return topicNames[0];
};

const root = target;
// safety: only ever wipe a folder this script created itself (marker file)
const MARK = ".synapse-testdata";
if (existsSync(root)) {
  if (!existsSync(join(root, MARK)) && readdirSync(root).length) {
    console.error(`refusing to overwrite ${root}: not a generated test folder (no ${MARK})`);
    process.exit(1);
  }
  rmSync(root, { recursive: true, force: true });
}
mkdirSync(root, { recursive: true });
writeFileSync(join(root, MARK), "generated by synapse/dev/gen-vault.mjs\n");

const start = Date.parse("2024-06-01T09:00:00Z");
const end = Date.parse("2026-12-01T18:00:00Z");
const notes = [];
const used = new Set();
for (let i = 0; i < COUNT; i++) {
  const topic = rnd() < 0.05 ? "Inbox" : pickTopic();
  const voc = topic === "Inbox" ? GENERAL : TOPICS[topic].words.split(" ");
  let title;
  do title = `${cap(pick(voc))} ${pick(voc)} ${Math.floor(rnd() * 90) + 10}`;
  while (used.has(title));
  used.add(title);
  // growth: more notes later (sqrt distribution)
  const t = start + Math.sqrt(rnd()) * (end - start);
  const sub = topic !== "Inbox" && rnd() < 0.25 ? "/" + cap(pick(voc)) : "";
  notes.push({ title, topic, folder: topic + sub, date: t, links: [], voc, orphan: rnd() < 0.05 });
}
notes.sort((a, b) => a.date - b.date);

// links: preferential attachment within topic, some cross-topic
const byTopic = new Map();
const degree = new Map();
for (const n of notes) {
  if (!n.orphan) {
    const pool = byTopic.get(n.topic) ?? [];
    const k = 1 + Math.floor(rnd() * 4);
    for (let j = 0; j < k && pool.length; j++) {
      // prefer high-degree older notes
      let best = pick(pool);
      for (let s = 0; s < 2; s++) {
        const c = pick(pool);
        if ((degree.get(c) ?? 0) > (degree.get(best) ?? 0)) best = c;
      }
      if (!n.links.includes(best)) {
        n.links.push(best);
        degree.set(best, (degree.get(best) ?? 0) + 1);
      }
    }
    if (rnd() < 0.12 && notes.length) {
      const other = notes[Math.floor(rnd() * notes.length)];
      if (other !== n && other.date < n.date && !other.orphan) n.links.push(other);
    }
    if (rnd() < 0.03) n.links.push({ title: `Noch nicht geschrieben ${Math.floor(rnd() * 40)}`, missing: true });
  }
  const pool = byTopic.get(n.topic) ?? [];
  pool.push(n);
  byTopic.set(n.topic, pool);
}

const dates = {};
const write = (rel, text, date) => {
  const p = join(root, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
  dates[rel.split("\\").join("/")] = Math.round(date);
};

for (const n of notes) {
  const sentences = [];
  const len = 3 + Math.floor(rnd() * 10);
  for (let s = 0; s < len; s++) {
    const words = [];
    const wl = 6 + Math.floor(rnd() * 10);
    for (let w = 0; w < wl; w++) words.push(rnd() < 0.72 ? pick(n.voc) : pick(GENERAL));
    sentences.push(cap(words.join(" ")) + ".");
  }
  const tags = n.topic === "Inbox" ? ["inbox"] : [TOPICS[n.topic].tag];
  if (rnd() < 0.15) tags.push(pick(["wichtig", "entwurf", "idee", "review"]));
  const body = [];
  const headings = Math.floor(rnd() * 4);
  for (let h = 0; h <= headings; h++) {
    if (h > 0) body.push(`\n## ${cap(pick(n.voc))} ${pick(n.voc)}\n`);
    body.push(sentences.slice(h * 3, h * 3 + 3).join(" "));
  }
  if (n.links.length) body.push("\nSiehe auch: " + n.links.map((l) => `[[${l.title}]]`).join(", "));
  const day = new Date(n.date).toISOString().slice(0, 10);
  const fm = ["---", `created: ${day}`, `tags: [${tags.join(", ")}]`];
  if (rnd() < 0.1) fm.push(`status: ${pick(["offen", "fertig", "entwurf"])}`);
  if (rnd() < 0.04) fm.push(`color: "${pick(["#ff6b6b", "#ffd166", "#06d6a0", "#4cc9f0"])}"`);
  fm.push("---");
  write(`${n.folder}/${n.title}.md`, `${fm.join("\n")}\n# ${n.title}\n\n${body.join("\n")}\n`, n.date);
}

// MOC hubs per topic
for (const [topic, pool] of byTopic) {
  const top = [...pool].sort((a, b) => (degree.get(b) ?? 0) - (degree.get(a) ?? 0)).slice(0, 25);
  const date = pool[0].date;
  write(`${topic}/${topic.split("/").pop()} – Übersicht.md`, `---\ncreated: ${new Date(date).toISOString().slice(0, 10)}\ntags: [moc]\n---\n# ${topic} – Übersicht\n\n${top.map((n) => `- [[${n.title}]]`).join("\n")}\n`, date);
}

// sensitive decoys: must never show up in the graph
write("Inbox/Passwort Liste.md", "---\ncreated: 2025-01-01\n---\nTESTDATEN – keine echten Zugangsdaten. Diese Datei muss von Synapse übersprungen werden.\n", Date.parse("2025-01-01"));
write("Programmieren/api-token notizen.md", "---\ncreated: 2025-02-01\n---\nTESTDATEN – Platzhalter. Muss von Synapse übersprungen werden.\n", Date.parse("2025-02-01"));

// creation dates go next to the generator, not into the vault
const outDir = join(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "out");
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "dates.json"), JSON.stringify({ root, dates }));
console.log(`wrote ${notes.length} notes + ${byTopic.size} MOCs + 2 decoys to ${root}`);
