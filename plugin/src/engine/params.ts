// Packs the settings into the core parameter vector (shared by the engine and dev/bench).
import { P } from "./core-abi";
import type { Settings } from "./settings/schema";

export function coreParams(s: Settings, hasText: boolean, maxPoints: number): Float32Array {
  const p = new Float32Array(P.COUNT);
  p[P.SEED] = s.seed;
  p[P.RESOLUTION] = s.resolution;
  p[P.SIM_BLEND] = hasText ? s.simBlend : 0;
  p[P.SIM_K] = s.simK;
  p[P.DUST_PER_NODE] = s.dustPerNode;
  p[P.MAX_DUST] = maxPoints;
  p[P.ORPHAN] = s.orphans === "ring" ? 1 : s.orphans === "stem" ? 2 : 0;
  p[P.GAP] = s.brainGap;
  p[P.FISSURE] = s.brainFissure;
  p[P.SULCI] = s.brainSulci;
  p[P.CEREBELLUM] = s.brainCerebellum ? 1 : 0;
  p[P.STEM] = s.brainStem ? 1 : 0;
  p[P.SHELL_THICK] = s.brainThickness;
  p[P.ARMS] = s.galaxyArms;
  p[P.SPREAD] = s.galaxySpread;
  p[P.THICK] = s.galaxyThickness;
  p[P.REPULSION] = s.repulsion;
  p[P.LINK] = s.linkStrength;
  p[P.GRAVITY] = s.gravity;
  p[P.DAMPING] = s.damping;
  p[P.ITER] = s.iterations;
  p[P.GROUP_MODE] = s.groupBy === "community" ? 0 : 1;
  p[P.DIM3] = s.dimension === "2d" ? 0 : 1;
  const w = [s.brainWFrontal, s.brainWParietal, s.brainWTemporal, s.brainWOccipital, s.brainWCerebellum, s.brainWStem];
  w.forEach((x, i) => (p[P.W_FRONTAL + i] = x));
  p[P.MIN_CLUSTER] = s.minCluster;
  p[P.MAX_CLUSTERS] = s.maxClusters;
  p[P.TWIST] = s.galaxyTwist;
  p[P.SPHERE_JITTER] = s.sphereJitter;
  p[P.TAG_W] = 0.3;
  p[P.DUST_SPREAD] = s.dustSpread;
  p[P.SHELL_SPACING] = s.shellSpacing;
  p[P.CLOUD_CORE] = s.cloudCore;
  p[P.CLOUD_SPACING] = s.cloudSpacing;
  return p;
}
