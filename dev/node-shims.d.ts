// Minimal Node declarations for the dev scripts (the project deliberately ships without @types/node).
declare module "node:fs" {
  export function readFileSync(p: string): Uint8Array;
}
declare const process: { argv: string[]; version: string };
