/**
 * v5 sub-plan 2 — an outpost stands still on the ground while its world turns.
 */
import { describe, expect, it } from 'vitest';
import { Quaternion, Scene, Vector3 } from 'three';

import type { EngineContext } from '@/core/Engine';
import { SiteModels } from './SiteModels';

describe('SiteModels — the outpost on a turning world', () => {
  it('Given a day goes by, Then its heading against the ground never changes, and it stays upright', () => {
    const centre = new Vector3(1e6, 2e5, -3e5);
    const dir = new Vector3(0.6, 0.5, -0.62).normalize();
    const spin = new Quaternion();
    const place = (_id: string, out: Vector3): boolean => {
      out.copy(dir).applyQuaternion(spin).multiplyScalar(1000).add(centre);
      return true;
    };
    const ship = new Vector3();
    const scene = new Scene();
    const models = new SiteModels({
      universe: { system: null, orbitSeconds: 0, shipParent: { spec: { id: 'w' }, world: centre, spin }, flight: { worldPosition: ship } },
      sites: { all: { wrecks: [], outposts: [{ id: 'o', bodyId: 'w' }] }, siteWorld: place, padWorld: place } as never,
      worldState: { siteHas: () => false },
    });
    const ctx = { scene } as unknown as EngineContext;
    models.init(ctx);
    let first: Quaternion | null = null;
    for (let i = 0; i < 8; i++) {
      spin.setFromAxisAngle(new Vector3(0.2, 1, 0.1).normalize(), (i / 8) * Math.PI * 2);
      place('o', ship);
      models.update(0, ctx);
      const shown = scene.children.filter((c) => c.visible);
      expect(shown.length).toBe(2);
      for (const m of shown) {
        const up = new Vector3(0, 1, 0).applyQuaternion(m.quaternion);
        expect(up.dot(dir.clone().applyQuaternion(spin))).toBeCloseTo(1, 6);
        const ground = spin.clone().invert().multiply(m.quaternion);
        first ??= ground.clone();
        expect(ground.angleTo(first)).toBeLessThan(1e-5);
      }
    }
    models.dispose();
  });
});
