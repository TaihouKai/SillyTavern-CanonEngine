// CT1–CT3: the public interface's contract. The golden request (tests/fixtures/kernel) must give the same answer, and
// the names the interface exports must be the ones listed here: changing either is a change of the public interface
// and goes with a new API_VERSION (semantic versioning: an answer that changes or a name that goes is breaking).
import { describe, expect, it, beforeAll } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers';
import * as api from '../../src/core/api';

const golden = JSON.parse(readFileSync(join(ROOT, 'tests/fixtures/kernel/contract-0.2.json'), 'utf8'));

describe('the public interface holds', () => {
  beforeAll(() => { execFileSync(process.execPath, ['scripts/build-cli.mjs'], { cwd: ROOT }); }, 120000);

  it('CT1 the golden request gives the golden answer (through the command line: JSON in, JSON out)', () => {
    const out = JSON.parse(execFileSync(process.execPath, ['dist/canon-kernel-cli.mjs'], { cwd: ROOT, input: JSON.stringify(golden.request), encoding: 'utf8' }));
    expect(out).toEqual(golden.answer);
    expect(out.api).toBe(api.API_VERSION);
  });

  it('CT2 the exported names are these', () => {
    expect(Object.keys(api).sort()).toEqual(['API_VERSION', 'EngineError', 'createWorld', 'query', 'read', 'reduce']);
    expect(Object.keys(api.query).sort()).toEqual(['due', 'entity', 'event', 'fact', 'grudges', 'history', 'knowledge', 'now', 'recall', 'who']);
    expect(Object.keys(api.read).sort()).toEqual(['accept', 'prepare']);
    expect(api.API_VERSION).toMatch(/^0[.]2[.]\d+$/);   // the fixture is contract-0.2: a new minor (0.x) or major brings a new fixture
  });

  it('CT3 a request that cannot be answered says why, as JSON, with a failing exit code', () => {
    const r = spawnSync(process.execPath, ['dist/canon-kernel-cli.mjs'], { cwd: ROOT, input: JSON.stringify({ world: { entities: [{ id: 'a', name: 'A' }, { id: 'a', name: 'B' }] } }), encoding: 'utf8' });
    expect(r.status).toBe(1);
    const out = JSON.parse(r.stdout);
    expect(out).toMatchObject({ ok: false, api: api.API_VERSION, error: { code: 'invalid_input' } });
    expect(out.error.message).toMatch(/a/);
  });
});
