// Obsidian settings tab, generated from the same schema as the in-view drawer.

import { App, PluginSettingTab, Setting } from "obsidian";
import { SCHEMA, SECTIONS, SettingDef, sectionDefaults } from "../engine/settings/schema";
import { fmtValue } from "../engine/ui/drawer";
import type SynapsePlugin from "./main";

export class SynapseSettingTab extends PluginSettingTab {
  private filter = "";
  private open = new Set<string>(["shape"]);

  constructor(app: App, private plugin: SynapsePlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    const scroll = containerEl.scrollTop;
    containerEl.empty();
    containerEl.addClass("synapse-settings");
    const s = this.plugin.store.settings;

    new Setting(containerEl)
      .setName("Synapse")
      .setDesc("Everything here is also available live in the graph view (gear button). This plugin makes no network requests unless “Ollama embeddings” is selected as similarity method, and then only to a localhost address.")
      .setHeading();

    new Setting(containerEl).setName("Search settings").addSearch((c) =>
      c
        .setPlaceholder("Filter settings…")
        .setValue(this.filter)
        .onChange((v) => {
          this.filter = v.toLowerCase();
          this.display();
        }),
    );

    for (const sec of SECTIONS) {
      const defs = SCHEMA.filter((d) => d.section === sec.id && (!d.showIf || d.showIf(s)) && this.matches(d));
      if (!defs.length) continue;
      const details = containerEl.createEl("details", { cls: "synapse-settings-section" });
      if (this.filter || this.open.has(sec.id)) details.open = true;
      details.addEventListener("toggle", () => (details.open ? this.open.add(sec.id) : this.open.delete(sec.id)));
      const sum = details.createEl("summary");
      sum.createSpan({ text: sec.label, cls: "synapse-settings-title" });
      sum.createSpan({ text: sec.help, cls: "synapse-settings-help" });
      let group = "";
      for (const d of defs) {
        if (d.group && d.group !== group) {
          group = d.group;
          details.createEl("h4", { text: group, cls: "synapse-settings-group" });
        }
        this.control(details, d);
      }
      new Setting(details).addButton((b) =>
        b.setButtonText(`Reset “${sec.label}”`).onClick(() => {
          const def = sectionDefaults(sec.id);
          for (const k in def) this.plugin.setSetting(k, def[k]);
          this.display();
        }),
      );
    }
    containerEl.scrollTop = scroll;
  }

  private matches(d: SettingDef): boolean {
    if (!this.filter) return true;
    return (d.label + " " + d.help + " " + d.key).toLowerCase().includes(this.filter);
  }

  private control(parent: HTMLElement, d: SettingDef): void {
    const s = this.plugin.store.settings;
    const set = (v: unknown, redraw = false) => {
      this.plugin.setSetting(d.key, v);
      if (redraw) this.display();
    };
    const hasDependents = SCHEMA.some((x) => x.showIf && x.section === d.section);
    const st = new Setting(parent).setName(d.label).setDesc(d.help);
    switch (d.type) {
      case "slider": {
        const val = st.controlEl.createSpan({ cls: "synapse-settings-val", text: fmtValue(d, s[d.key]) });
        st.addSlider((c) =>
          c
            .setLimits(d.min, d.max, d.step)
            .setValue(s[d.key])
            .onChange((v) => {
              val.setText(fmtValue(d, v));
              set(v);
            }),
        );
        break;
      }
      case "toggle":
        st.addToggle((c) => c.setValue(s[d.key]).onChange((v) => set(v, hasDependents)));
        break;
      case "select":
        st.addDropdown((c) => {
          for (const [v, l] of d.options) c.addOption(v, l);
          c.setValue(s[d.key]).onChange((v) => set(v, hasDependents));
        });
        break;
      case "color":
        st.addColorPicker((c) => c.setValue(s[d.key]).onChange((v) => set(v)));
        break;
      case "text":
        st.addText((c) => c.setPlaceholder(d.placeholder ?? "").setValue(s[d.key]).onChange((v) => set(v)));
        break;
      case "list":
        st.addTextArea((c) =>
          c
            .setPlaceholder(d.placeholder ?? "")
            .setValue((s[d.key] as string[]).join("\n"))
            .onChange((v) => set(v.split("\n").map((x) => x.trim()).filter(Boolean))),
        );
        break;
      case "checklist":
        for (const [v, l] of d.options) {
          const cur = s[d.key] as string[];
          new Setting(parent)
            .setName(l)
            .setClass("synapse-settings-sub")
            .addToggle((c) =>
              c.setValue(cur.includes(v)).onChange((on) => {
                const now = (this.plugin.store.settings[d.key] as string[]).filter((x) => x !== v);
                if (on) now.push(v);
                set(now);
              }),
            );
        }
        st.settingEl.addClass("synapse-settings-parent");
        break;
      default:
        st.setDesc(d.help + " (Edit this in the graph view's settings drawer.)");
    }
  }
}
