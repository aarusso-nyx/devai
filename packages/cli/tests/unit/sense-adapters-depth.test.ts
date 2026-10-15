import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTION_EFFECT_CONTRACTS } from '@devai-nyx/effects-check';
import type { SensorKind } from '@devai-nyx/sensors';
import type { withAuthorityHostTestScope as WithAuthorityHostTestScope } from '../../../authority/tests/unit/authority-host-test-scope.js';

const sensors = vi.hoisted(() => ({
  executeRuntimeProbe: vi.fn(),
  loadCharter: vi.fn(),
  senseActionEffectInference: vi.fn(),
  senseInventoryAdherence: vi.fn(),
  senseInventoryDeterminism: vi.fn(),
  senseJudge: vi.fn(),
  senseMigrateCheck: vi.fn(),
  senseSpecIdiomaticity: vi.fn(),
  senseTest: vi.fn(),
  senseTestCoverageDepth: vi.fn(),
  senseTypeCheck: vi.fn(),
}));

const runtime = vi.hoisted(() => ({
  archiveImmutability: vi.fn(),
  computeReverseAdherence: vi.fn(),
  createModelBridge: vi.fn(),
  decisionCitationResolution: vi.fn(),
  decisionRecordIntegrity: vi.fn(),
  loadDomains: vi.fn(),
  normalizeCoverage: vi.fn(),
  regenerateInventory: vi.fn(),
  roundRecordIntegrity: vi.fn(),
  validateInvariants: vi.fn(),
}));

const declaredProducers = vi.hoisted(() => ({
  senseDeclaredHarnessInvariantAlignment: vi.fn((input: unknown) => ({
    marker: 'senseDeclaredHarnessInvariantAlignment',
    input,
    reading: { marker: 'senseDeclaredHarnessInvariantAlignment' },
  })),
}));
vi.mock('../../src/commands/sense/declared-invariant-producers.js', () => declaredProducers);

const schemas = vi.hoisted(() => ({ runtimeCharter: vi.fn() }));
const local = vi.hoisted(() => ({ regenerateInventoryReadings: vi.fn() }));

const simpleSensors = vi.hoisted(() =>
  Object.fromEntries(
    [
      'senseBuild',
      'senseDocsDrift',
      'senseHarnessCoherence',
      'senseHarnessCoverage',
      'senseHarnessDepth',
      'senseHarnessGreenMain',
      'senseHarnessIdiomaticity',
      'senseHarnessInvariantAlignment',
      'senseHarnessPerformance',
      'senseHarnessRobustness',
      'senseHarnessSecurity',
      'senseInventoryApi',
      'senseInventoryCoverage',
      'senseInventoryDataHandling',
      'senseInventoryDataModel',
      'senseInventoryDepGraph',
      'senseInventoryPerformance',
      'senseInventoryRbac',
      'senseInventoryRoutes',
      'senseLint',
      'sensePerfTest',
      'sensePlantCoherence',
      'sensePlantCoverage',
      'sensePlantDepth',
      'senseSecurityScan',
      'senseSiteDrift',
      'senseSpecAlignment',
      'senseSpecDepth',
      'senseSpecFreshness',
      'senseSpecPerformanceTargets',
      'senseSpecRobustnessTargets',
      'senseSpecSecurityCoverage',
      'senseTestCoherence',
      'senseTestCoverageDepth',
      'senseTestIdiomaticity',
      'senseTestInvariantAlignment',
      'senseTestPerformanceCoverage',
      'senseTestRobustnessCoverage',
      'senseTestSecurityCoverage',
      'senseTestWeakening',
      'senseTraceResolve',
    ].map((name) => [
      name,
      vi.fn((input: unknown) => ({ marker: name, input, reading: { marker: name } })),
    ]),
  ),
);

vi.mock('@devai-nyx/sensors', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@devai-nyx/sensors')>()),
  ...simpleSensors,
  ...sensors,
}));

vi.mock('#runtime-core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/runtime-core.js')>()),
  ...runtime,
}));

vi.mock('@devai-nyx/schemas', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@devai-nyx/schemas')>();
  return {
    ...actual,
    validators: { ...actual.validators, runtimeCharter: schemas.runtimeCharter },
  };
});

vi.mock('../../src/commands/sense/readings-rebuild.js', () => local);

// ADR-SCR-0013: the F5:T4 adapter observes `audit scorecard` through this shared seam.
// Its git reads need the broker's authority boundary, so the seam is mocked here.
const scorecard = vi.hoisted(() => ({
  scorecardHead: vi.fn(),
  composeExactHeadScorecard: vi.fn(),
}));
vi.mock('../../src/commands/audit/scorecard.js', () => scorecard);

import { SENSOR_READING_KINDS } from '@devai-nyx/sensors';

let freshAdapters: typeof import('../../src/commands/sense/adapters.js');
let withAuthorityHostTestScope: typeof WithAuthorityHostTestScope;

function sensorAdapter(kind: SensorKind) {
  return freshAdapters.sensorAdapter(kind);
}

const roots: string[] = [];
const originalBackend = process.env['DEVAI_LLM_BACKEND'];
const originalModel = process.env['DEVAI_LLM_MODEL'];

function repository(): string {
  const root = mkdtempSync(join(tmpdir(), 'devai-sense-adapters-'));
  roots.push(root);
  return root;
}

function put(root: string, path: string, value: unknown): string {
  const absolute = join(root, path);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, `${JSON.stringify(value)}\n`);
  return absolute;
}

/** Commit the fixture as it stands and return its HEAD. */
function commitFixture(root: string): string {
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=DEVAI Test',
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.hooksPath=/dev/null',
        ...args,
      ],
      { cwd: root, encoding: 'utf8' },
    ).trim();
  git('init', '--quiet');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'fixture');
  return git('rev-parse', 'HEAD');
}

/** A schema-valid combined inventory regenerated at `integrationHead`. */
function inventoryBody(integrationHead: string) {
  return {
    schemaVersion: '1.0.0',
    generated_at: '2026-10-05T00:00:00.000Z',
    integration_head: integrationHead,
    modules: [],
    routes: [],
    schemas: [],
    components: [],
    test_inventory: [],
    dependency_graph_hash: 'a'.repeat(64),
  };
}

beforeEach(async () => {
  vi.clearAllMocks();
  delete process.env['DEVAI_LLM_BACKEND'];
  delete process.env['DEVAI_LLM_MODEL'];
  // The adapter registry is initialized at module evaluation. Reload it after
  // a mutation runner activates its candidate so every static adapter remains
  // observable through the public dispatch boundary.
  vi.resetModules();
  freshAdapters = await (import(
    '../../src/commands/sense/adapters.js' + '?fresh-adapters'
  ) as Promise<typeof import('../../src/commands/sense/adapters.js')>);
  // The authority scope must come from the same reloaded module graph as the adapters.
  ({ withAuthorityHostTestScope } =
    await import('../../../authority/tests/unit/authority-host-test-scope.js'));
});

afterEach(() => {
  if (originalBackend === undefined) delete process.env['DEVAI_LLM_BACKEND'];
  else process.env['DEVAI_LLM_BACKEND'] = originalBackend;
  if (originalModel === undefined) delete process.env['DEVAI_LLM_MODEL'];
  else process.env['DEVAI_LLM_MODEL'] = originalModel;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('sense adapter deterministic boundaries', () => {
  it('retains exact adapter population and refuses an unregistered kind', () => {
    expect(Object.keys(freshAdapters.SENSE_SENSOR_ADAPTERS).sort()).toEqual(
      [...SENSOR_READING_KINDS].sort(),
    );
    expect(() => sensorAdapter('absent' as SensorKind)).toThrow('SENSE_ADAPTER_MISSING:absent');
  });

  it('binds type, test, and migration inputs without widening persistence', async () => {
    const typeReading = { id: 'type-reading' };
    sensors.senseTypeCheck.mockReturnValue({ aggregate: typeReading });
    expect(await sensorAdapter('type_check')({ repoRoot: '/repo' })).toBe(typeReading);
    expect(sensors.senseTypeCheck).toHaveBeenCalledWith({ cwd: '/repo' });

    for (const [kind, suite] of [
      ['unit_test', 'unit'],
      ['integration_test', 'integration'],
      ['e2e_test', 'e2e'],
    ] as const) {
      const marker = { kind };
      sensors.senseTest.mockReturnValueOnce(marker);
      expect(await sensorAdapter(kind)({ repoRoot: '/repo' })).toBe(marker);
      expect(sensors.senseTest).toHaveBeenLastCalledWith({ cwd: '/repo', suite });
    }

    sensors.senseMigrateCheck.mockReturnValue({ id: 'migration' });
    await sensorAdapter('migration_check')({ repoRoot: '/repo' });
    expect(sensors.senseMigrateCheck.mock.calls[0]?.[0]).toStrictEqual({
      cwd: '/repo',
      persistBody: false,
    });
    await sensorAdapter('migration_check')({
      repoRoot: '/repo',
      inputs: { databaseUrl: 'postgres://fixture' },
    });
    expect(sensors.senseMigrateCheck).toHaveBeenLastCalledWith({
      cwd: '/repo',
      persistBody: false,
      databaseUrl: 'postgres://fixture',
    });
    expect(() =>
      sensorAdapter('migration_check')({ repoRoot: '/repo', inputs: { databaseUrl: 1 } }),
    ).toThrow('SENSE_INPUT_REQUIRED:databaseUrl');
    expect(() =>
      sensorAdapter('migration_check')({ repoRoot: '/repo', inputs: { databaseUrl: '' } }),
    ).toThrow('SENSE_INPUT_REQUIRED:databaseUrl');
  });

  it('delegates the complete simple read-sensor surface with exact repository inputs', async () => {
    // ADR-SCR-0010: the CI harness adapters receive DEVAI's declared population.
    const devaiPopulation = (minimumSample: number) => ({
      workflow: 'pull-request-checks.yml',
      event: 'pull_request',
      headBranch: '*',
      baseBranch: 'main',
      attempts: 'last' as const,
      includeCancelled: false,
      lookbackDays: 30,
      minimumSample,
      excludedJobs: [
        { workflow: 'release.yml', job: 'verify-ledger' },
        { workflow: 'release.yml', job: 'build-release' },
        { workflow: 'release.yml', job: 'finalize-release' },
        { workflow: 'release.yml', job: 'deploy-pages' },
      ],
    });
    const declaredInputs: Readonly<Record<string, ReturnType<typeof devaiPopulation>>> = {
      harness_green_main: devaiPopulation(20),
      harness_performance: devaiPopulation(10),
      harness_robustness: devaiPopulation(20),
    };
    const cases = [
      ['lint', 'senseLint', { cwd: '/repo' }, false],
      ['build', 'senseBuild', { cwd: '/repo' }, false],
      ['test_weakening_review', 'senseTestWeakening', { cwd: '/repo' }, false],
      ['trace_resolution', 'senseTraceResolve', { repoRoot: '/repo' }, false],
      ['security_scan', 'senseSecurityScan', { repoRoot: '/repo' }, false],
      ['perf_test', 'sensePerfTest', { repoRoot: '/repo' }, false],
      ['inventory_api', 'senseInventoryApi', { repoRoot: '/repo', persistBody: false }, true],
      ['inventory_routes', 'senseInventoryRoutes', { repoRoot: '/repo', persistBody: false }, true],
      [
        'inventory_data_model',
        'senseInventoryDataModel',
        { repoRoot: '/repo', persistBody: false },
        true,
      ],
      // #382: the body consumers may also receive resolved input paths; persistence stays off.
      [
        'inventory_rbac',
        'senseInventoryRbac',
        expect.objectContaining({ repoRoot: '/repo', persistBody: false }),
        true,
      ],
      [
        'inventory_data_handling',
        'senseInventoryDataHandling',
        expect.objectContaining({ repoRoot: '/repo', persistBody: false }),
        true,
      ],
      [
        'inventory_dep_graph',
        'senseInventoryDepGraph',
        { repoRoot: '/repo', persistBody: false },
        true,
      ],
      [
        'inventory_coverage',
        'senseInventoryCoverage',
        expect.objectContaining({ repoRoot: '/repo', persistBody: false }),
        true,
      ],
      ['spec_depth', 'senseSpecDepth', { repoRoot: '/repo' }, true],
      ['spec_freshness', 'senseSpecFreshness', { repoRoot: '/repo' }, true],
      [
        'plant_coverage',
        'sensePlantCoverage',
        expect.objectContaining({ repoRoot: '/repo' }),
        false,
      ],
      ['test_invariant_alignment', 'senseTestInvariantAlignment', { repoRoot: '/repo' }, false],
      ['harness_security', 'senseHarnessSecurity', { repoRoot: '/repo' }, true],
      [
        'harness_green_main',
        'senseHarnessGreenMain',
        { repoRoot: '/repo', ...devaiPopulation(20) },
        false,
      ],
      ['spec_alignment', 'senseSpecAlignment', { repoRoot: '/repo' }, false],
      ['spec_security_coverage', 'senseSpecSecurityCoverage', { repoRoot: '/repo' }, false],
      ['spec_performance_targets', 'senseSpecPerformanceTargets', { repoRoot: '/repo' }, false],
      ['spec_robustness_targets', 'senseSpecRobustnessTargets', { repoRoot: '/repo' }, false],
      ['plant_depth', 'sensePlantDepth', { repoRoot: '/repo' }, false],
      ['plant_coherence', 'sensePlantCoherence', { repoRoot: '/repo' }, false],
      ['test_coherence', 'senseTestCoherence', { repoRoot: '/repo' }, false],
      ['test_idiomaticity', 'senseTestIdiomaticity', { repoRoot: '/repo' }, false],
      ['test_security_coverage', 'senseTestSecurityCoverage', { repoRoot: '/repo' }, false],
      ['test_performance_coverage', 'senseTestPerformanceCoverage', { repoRoot: '/repo' }, false],
      ['test_robustness_coverage', 'senseTestRobustnessCoverage', { repoRoot: '/repo' }, false],
      ['harness_coverage', 'senseHarnessCoverage', { repoRoot: '/repo' }, false],
      ['harness_depth', 'senseHarnessDepth', { repoRoot: '/repo' }, false],
      ['harness_coherence', 'senseHarnessCoherence', { repoRoot: '/repo' }, false],
      // '/repo' is not a repository, so no gate producer is observed; the two scoped
      // producers of #235 are always declared.
      [
        'harness_invariant_alignment',
        'senseDeclaredHarnessInvariantAlignment',
        {
          repoRoot: '/repo',
          observations: [],
          scopedProducers: [
            expect.objectContaining({ invariant_id: 'INV-DEVAI-010', action: 'check' }),
            expect.objectContaining({ invariant_id: 'INV-HARNESS-010', action: 'sense inventory' }),
          ],
        },
        false,
      ],
      ['harness_idiomaticity', 'senseHarnessIdiomaticity', { repoRoot: '/repo' }, false],
      [
        'harness_performance',
        'senseHarnessPerformance',
        { repoRoot: '/repo', ...devaiPopulation(10) },
        false,
      ],
      [
        'harness_robustness',
        'senseHarnessRobustness',
        { repoRoot: '/repo', ...devaiPopulation(20) },
        false,
      ],
      ['inventory_performance', 'senseInventoryPerformance', { repoRoot: '/repo' }, false],
      ['docs_drift', 'senseDocsDrift', { repoRoot: '/repo' }, false],
      ['site_drift', 'senseSiteDrift', { repoRoot: '/repo' }, false],
    ] as const;

    for (const [kind, delegateName, expectedInput, returnsReading] of cases) {
      const delegate =
        delegateName === 'senseDeclaredHarnessInvariantAlignment'
          ? declaredProducers.senseDeclaredHarnessInvariantAlignment
          : simpleSensors[delegateName];
      if (delegate === undefined) throw new Error(`missing test delegate: ${delegateName}`);
      const inputs = declaredInputs[kind];
      const result = await sensorAdapter(kind)({
        repoRoot: '/repo',
        ...(inputs !== undefined && { inputs }),
      });
      expect(delegate).toHaveBeenCalledWith(expectedInput);
      expect(result).toEqual(
        returnsReading
          ? { marker: delegateName }
          : { marker: delegateName, input: expectedInput, reading: { marker: delegateName } },
      );
    }
    expect(simpleSensors['senseHarnessInvariantAlignment']).not.toHaveBeenCalled();
  });

  it('keeps every inventory sweep member read-only whatever bodies are present (#382)', async () => {
    const root = repository();
    // Regenerated state bodies and proof defaults present: the sweep may read, never write.
    for (const path of [
      '.devai/state/sensors/inventory_api/api-map.json',
      '.devai/state/sensors/inventory_routes/routes-react.json',
      '.devai/state/sensors/inventory_data_model/data-model.json',
      'record/proofs/sensors/inventory_routes/routes-react.json',
    ]) {
      put(root, path, {});
    }
    const surfaces = { http: true, database: true, rbac: true, actions: true };
    const members = [
      ['inventory_api', 'senseInventoryApi'],
      ['inventory_routes', 'senseInventoryRoutes'],
      ['inventory_data_model', 'senseInventoryDataModel'],
      ['inventory_rbac', 'senseInventoryRbac'],
      ['inventory_data_handling', 'senseInventoryDataHandling'],
      ['inventory_dep_graph', 'senseInventoryDepGraph'],
      ['inventory_coverage', 'senseInventoryCoverage'],
    ] as const;
    for (const [kind, delegateName] of members) {
      const delegate = simpleSensors[delegateName];
      if (delegate === undefined) throw new Error(`missing test delegate: ${delegateName}`);
      delegate.mockClear();
      await sensorAdapter(kind)({ repoRoot: root, inputs: { surfaces } });
      expect(delegate, kind).toHaveBeenCalledTimes(1);
      const options = delegate.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(options, kind).toMatchObject({ repoRoot: root, persistBody: false });
      // No sweep member is told where to write a body.
      expect(options['bodyPath'], kind).toBeUndefined();
    }
    const plant = simpleSensors['sensePlantCoverage'];
    if (plant === undefined) throw new Error('missing test delegate: sensePlantCoverage');
    plant.mockClear();
    await sensorAdapter('plant_coverage')({ repoRoot: root, inputs: { surfaces } });
    const plantOptions = plant.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(plantOptions).toMatchObject({ repoRoot: root });
    expect(plantOptions['persistBody']).not.toBe(true);
    expect(plantOptions['bodyPath']).toBeUndefined();
    // The regeneration writer is not reached by any sweep member.
    expect(local.regenerateInventoryReadings).not.toHaveBeenCalled();
  });

  it('reports the precise missing inventory input and computes adherence when complete', async () => {
    const root = repository();
    const missingInventory = await sensorAdapter('inventory_adherence')({ repoRoot: root });
    expect(missingInventory).toMatchObject({
      status: 'unknown',
      findings: [
        {
          code: 'INVENTORY_ADHERENCE_INPUT_MISSING',
          message: expect.stringContaining(join(root, '.devai/state/inventory/inventory.json')),
        },
      ],
    });

    put(root, '.devai/state/inventory/inventory.json', { modules: [] });
    const missingTrace = await sensorAdapter('inventory_adherence')({ repoRoot: root });
    expect(missingTrace.findings?.[0]?.message).toContain(join(root, 'law/trace.json'));

    put(root, 'law/trace.json', { links: [] });
    // ADR-SCR-0012 IA-006: a malformed or schema-invalid body is a diagnostic.
    expect(await sensorAdapter('inventory_adherence')({ repoRoot: root })).toMatchObject({
      status: 'unknown',
      findings: [{ code: 'INVENTORY_ADHERENCE_INPUT_INVALID' }],
    });
    writeFileSync(join(root, '.devai/state/inventory/inventory.json'), '{not json');
    expect(await sensorAdapter('inventory_adherence')({ repoRoot: root })).toMatchObject({
      status: 'unknown',
      findings: [{ code: 'INVENTORY_ADHERENCE_INPUT_INVALID' }],
    });
    expect(runtime.computeReverseAdherence).not.toHaveBeenCalled();

    // A body regenerated at another commit, or with no commit to compare, is stale.
    const head = commitFixture(root);
    put(root, '.devai/state/inventory/inventory.json', inventoryBody('b'.repeat(40)));
    const outsideGit = await sensorAdapter('inventory_adherence')({ repoRoot: root });
    expect(outsideGit).toMatchObject({
      status: 'unknown',
      findings: [{ code: 'INVENTORY_ADHERENCE_INPUT_STALE' }],
    });
    expect(outsideGit.findings?.[0]?.message).toContain('(unresolved)');
    const stale = await withAuthorityHostTestScope(() =>
      sensorAdapter('inventory_adherence')({ repoRoot: root }),
    );
    expect(stale).toMatchObject({
      status: 'unknown',
      findings: [{ code: 'INVENTORY_ADHERENCE_INPUT_STALE' }],
    });
    expect(stale.findings?.[0]?.message).toContain(`not HEAD ${head}`);
    expect(runtime.computeReverseAdherence).not.toHaveBeenCalled();

    put(root, '.devai/state/inventory/inventory.json', inventoryBody(head));
    const report = { ok: true, matches: [] };
    const reading = { id: 'adherence-reading' };
    runtime.computeReverseAdherence.mockReturnValue(report);
    sensors.senseInventoryAdherence.mockReturnValue(reading);
    expect(
      await withAuthorityHostTestScope(() =>
        sensorAdapter('inventory_adherence')({ repoRoot: root }),
      ),
    ).toBe(reading);
    expect(runtime.computeReverseAdherence).toHaveBeenCalledWith({
      inventory: inventoryBody(head),
      trace: { links: [] },
    });
    expect(sensors.senseInventoryAdherence).toHaveBeenCalledWith({ report });

    const explicit = { ...inventoryBody(head), modules: [{ id: 'MOD-explicit', file: 'a.ts' }] };
    const explicitInventory = put(root, 'custom/inventory.json', explicit);
    const explicitTrace = put(root, 'custom/trace.json', { links: ['explicit'] });
    await withAuthorityHostTestScope(() =>
      sensorAdapter('inventory_adherence')({
        repoRoot: root,
        inputs: { inventoryPath: explicitInventory, tracePath: explicitTrace },
      }),
    );
    expect(runtime.computeReverseAdherence).toHaveBeenLastCalledWith({
      inventory: explicit,
      trace: { links: ['explicit'] },
    });
  });

  it('runs deterministic inventory generation twice with identical fixed identity inputs', async () => {
    runtime.regenerateInventory
      .mockResolvedValueOnce({ order: 1 })
      .mockResolvedValueOnce({ order: 1 });
    sensors.senseInventoryDeterminism.mockReturnValue({ id: 'determinism' });
    expect(await sensorAdapter('inventory_determinism')({ repoRoot: '/repo' })).toEqual({
      id: 'determinism',
    });
    expect(runtime.regenerateInventory).toHaveBeenCalledTimes(2);
    expect(runtime.regenerateInventory).toHaveBeenNthCalledWith(1, {
      repoRoot: '/repo',
      timestamp: '2026-01-01T00:00:00.000Z',
      integrationHead: '0'.repeat(40),
    });
    expect(sensors.senseInventoryDeterminism).toHaveBeenCalledWith({
      canonicalA: '{"order":1}',
      canonicalB: '{"order":1}',
    });
  });

  it('returns the persisted reading from inventory regeneration under the declared surfaces', async () => {
    const reading = { id: 'regenerated-reading' };
    local.regenerateInventoryReadings.mockResolvedValue({ reading });
    expect(await sensorAdapter('inventory_regeneration')({ repoRoot: '/repo' })).toBe(reading);
    expect(local.regenerateInventoryReadings).toHaveBeenCalledWith('/repo', {});

    const surfaces = { http: false, database: false, rbac: false, actions: true };
    await sensorAdapter('inventory_regeneration')({ repoRoot: '/repo', inputs: { surfaces } });
    expect(local.regenerateInventoryReadings).toHaveBeenLastCalledWith('/repo', { surfaces });
    await expect(
      sensorAdapter('inventory_regeneration')({
        repoRoot: '/repo',
        inputs: { surfaces: { http: false } },
      }),
    ).rejects.toThrow('SENSE_INPUT_INVALID:surfaces');
  });

  it('uses an explicit domains path and reports all attempted defaults when absent', async () => {
    const root = repository();
    const absent = await sensorAdapter('spec_idiomaticity')({ repoRoot: root });
    expect(absent).toMatchObject({
      status: 'unknown',
      command: 'devai sense run spec_idiomaticity',
      deterministic: true,
      findings: [
        { code: 'DOMAINS_FILE_NOT_FOUND', message: expect.stringContaining('domains.json') },
      ],
    });
    expect(absent.findings?.[0]?.message).toContain(
      `${join(root, 'law/glossary/domains.json')}, ${join(root, '.devai/config/domains.json')}`,
    );

    const domainsPath = put(root, 'custom/domains.json', { domains: ['core'] });
    runtime.loadDomains.mockReturnValue({ core: true });
    runtime.validateInvariants.mockReturnValue({ ok: true });
    sensors.senseSpecIdiomaticity.mockReturnValue({ id: 'idiomaticity' });
    expect(
      await sensorAdapter('spec_idiomaticity')({
        repoRoot: root,
        inputs: { domainsPath, invariantsDir: 'custom/invariants' },
      }),
    ).toEqual({ id: 'idiomaticity' });
    expect(runtime.loadDomains).toHaveBeenCalledWith(domainsPath);
    expect(runtime.validateInvariants).toHaveBeenCalledWith({
      invariantsDir: join(root, 'custom/invariants'),
      domains: { core: true },
      repoRoot: root,
      strictCnl: true,
    });
  });

  it('validates runtime-probe charter identity and forwards only boolean dry-run consent', async () => {
    const root = repository();
    const charterPath = put(root, 'charter.json', { kind: 'api' });
    sensors.loadCharter.mockReturnValue({ kind: 'api', id: 'charter' });
    schemas.runtimeCharter.mockReturnValue(false);
    await expect(
      sensorAdapter('runtime_probe_api')({ repoRoot: root, inputs: { charterPath } }),
    ).rejects.toThrow('SENSE_RUNTIME_CHARTER_INVALID');

    schemas.runtimeCharter.mockReturnValue(true);
    await expect(
      sensorAdapter('runtime_probe_auth')({ repoRoot: root, inputs: { charterPath } }),
    ).rejects.toThrow('SENSE_RUNTIME_CHARTER_KIND_MISMATCH:auth');

    const probeReading = { id: 'probe-reading' };
    sensors.executeRuntimeProbe.mockResolvedValue({ reading: probeReading });
    expect(
      await sensorAdapter('runtime_probe_api')({
        repoRoot: root,
        inputs: { charterPath: 'charter.json', dryRun: true },
      }),
    ).toBe(probeReading);
    expect(sensors.executeRuntimeProbe).toHaveBeenCalledWith({
      charter: { kind: 'api', id: 'charter' },
      dryRun: true,
    });
    await expect(
      sensorAdapter('runtime_probe_api')({
        repoRoot: root,
        inputs: { charterPath, dryRun: 'yes' },
      }),
    ).rejects.toThrow('SENSE_INPUT_INVALID:dryRun');

    sensors.loadCharter.mockReturnValue({ kind: 'data', id: 'data-charter' });
    expect(
      await sensorAdapter('runtime_probe_data')({ repoRoot: root, inputs: { charterPath } }),
    ).toBe(probeReading);
    expect(sensors.executeRuntimeProbe).toHaveBeenLastCalledWith({
      charter: { kind: 'data', id: 'data-charter' },
    });
  });

  it('normalizes governance reports into exact pass/fail readings and file findings', async () => {
    runtime.decisionRecordIntegrity.mockReturnValue({
      ok: false,
      findings: [
        { code: 'DECISION_INVALID', message: 'invalid decision', path: 'law/decisions/D-1.md' },
        { code: 'DECISION_MISSING', message: 'missing decision' },
      ],
    });
    const failed = await sensorAdapter('decision_record_integrity')({ repoRoot: '/repo' });
    expect(failed).toMatchObject({
      status: 'fail',
      command: 'devai sense run decision_record_integrity',
      deterministic: true,
      metrics: { finding_count: 2 },
      findings: [
        { severity: 'error', code: 'DECISION_INVALID', file: 'law/decisions/D-1.md' },
        { severity: 'error', code: 'DECISION_MISSING' },
      ],
    });
    expect(failed.findings?.[1]).toStrictEqual({
      severity: 'error',
      code: 'DECISION_MISSING',
      message: 'missing decision',
    });

    runtime.archiveImmutability.mockReturnValue({ ok: true, findings: [] });
    const passed = await sensorAdapter('archive_immutability')({ repoRoot: '/repo' });
    expect(passed).toMatchObject({ status: 'pass', metrics: { finding_count: 0 }, findings: [] });

    runtime.decisionCitationResolution.mockReturnValue({ ok: true, findings: [] });
    expect(
      await sensorAdapter('decision_citation_resolution')({ repoRoot: '/repo' }),
    ).toMatchObject({ status: 'pass', sensor: { kind: 'decision_citation_resolution' } });
    runtime.roundRecordIntegrity.mockReturnValue({ ok: true, findings: [] });
    expect(await sensorAdapter('round_record_integrity')({ repoRoot: '/repo' })).toMatchObject({
      status: 'pass',
      sensor: { kind: 'round_record_integrity' },
    });
  });

  it('binds LLM judge inputs to the selected model bridge and rejects incomplete selection', async () => {
    expect(() => sensorAdapter('llm_judge')({ repoRoot: '/repo' })).toThrow(
      'SENSE_MODEL_PROVIDER_REQUIRED',
    );
    expect(() =>
      sensorAdapter('llm_judge')({ repoRoot: '/repo', inputs: { family: 'claude' } }),
    ).toThrow('SENSE_MODEL_NAME_REQUIRED');
    expect(() =>
      sensorAdapter('llm_judge')({ repoRoot: '/repo', inputs: { family: 'claude-cli' } }),
    ).toThrow('SENSE_MODEL_NAME_REQUIRED');

    const bridge = { id: 'bridge' };
    const reading = { id: 'judge-reading' };
    runtime.createModelBridge.mockReturnValue(bridge);
    sensors.senseJudge.mockReturnValue(reading);
    expect(
      await sensorAdapter('llm_judge')({
        repoRoot: '/repo',
        inputs: {
          family: 'codex-cli',
          model: 'gpt-test',
          aspect: 'correctness',
          rubric: 'exact',
          evidence: 'E-1',
        },
      }),
    ).toBe(reading);
    expect(runtime.createModelBridge).toHaveBeenCalledWith({
      provider: 'codex-cli',
      model: 'gpt-test',
    });
    expect(sensors.senseJudge).toHaveBeenCalledWith(
      { aspect: 'correctness', rubric: 'exact', evidence: 'E-1' },
      bridge,
    );
    for (const missing of ['aspect', 'rubric', 'evidence'] as const) {
      const complete = { aspect: 'a', rubric: 'r', evidence: 'e' };
      const inputs = Object.fromEntries(
        Object.entries({ family: 'codex', model: 'm', ...complete }).filter(
          ([name]) => name !== missing,
        ),
      );
      expect(() => sensorAdapter('llm_judge')({ repoRoot: '/repo', inputs })).toThrow(
        `SENSE_INPUT_REQUIRED:${missing}`,
      );
    }
  });

  it('asks a Claude API judge for display updates only when its campaign turns them on', async () => {
    const root = repository();
    const policy = JSON.parse(
      readFileSync(
        new URL('../../../../law/policy/campaign-execution.json', import.meta.url),
        'utf8',
      ),
    ) as { harness: { campaigns: Record<string, unknown> } };
    policy.harness.campaigns['CMP-0042'] = { progress_updates: true };
    put(root, 'law/policy/campaign-execution.json', policy);
    put(
      root,
      'law/policy/model-runtime-registry.json',
      JSON.parse(
        readFileSync(
          new URL('../../../../law/policy/model-runtime-registry.json', import.meta.url),
          'utf8',
        ),
      ),
    );
    runtime.createModelBridge.mockReturnValue({ id: 'bridge' });
    sensors.senseJudge.mockReturnValue({ id: 'judge-reading' });
    const judge = (inputs: Record<string, unknown>) =>
      sensorAdapter('llm_judge')({
        repoRoot: root,
        inputs: { model: 'claude-opus-5-5', aspect: 'a', rubric: 'r', evidence: 'e', ...inputs },
      });

    await judge({ family: 'claude', campaign: 'CMP-0042' });
    expect(runtime.createModelBridge).toHaveBeenLastCalledWith({
      provider: 'claude',
      model: 'claude-opus-5-5',
      thinking_display: 'updates',
      refusal_fallback_model: 'claude-opus-4-8',
    });
    for (const inputs of [{ family: 'claude' }, { family: 'claude', campaign: 'CMP-0043' }]) {
      await judge(inputs);
      expect(runtime.createModelBridge).toHaveBeenLastCalledWith({
        provider: 'claude',
        model: 'claude-opus-5-5',
        refusal_fallback_model: 'claude-opus-4-8',
      });
    }
    await judge({ family: 'claude-cli', campaign: 'CMP-0042' });
    expect(runtime.createModelBridge).toHaveBeenLastCalledWith({
      provider: 'claude-cli',
      model: 'claude-opus-5-5',
    });
  });

  it('reads UNKNOWN for action-effect inference in a clean adopter (#254)', async () => {
    const root = repository();
    const clean = await sensorAdapter('action_effect_inference')({ repoRoot: root });
    expect(clean).toMatchObject({
      status: 'unknown',
      findings: [
        {
          code: 'ACTION_EFFECT_INFERENCE_INPUT_MISSING',
          message: expect.stringContaining(join(root, 'law/policy/subprocess-effects.json')),
        },
      ],
    });
    put(root, 'law/policy/subprocess-effects.json', { templates: [] });
    const noProgram = await sensorAdapter('action_effect_inference')({ repoRoot: root });
    expect(noProgram.findings?.[0]?.message).toContain(join(root, 'tsconfig.effects.json'));
    expect(sensors.senseActionEffectInference).not.toHaveBeenCalled();
  });

  it('loads action-effect and coverage inputs from exact resolved paths', async () => {
    const root = repository();
    put(root, 'policy/subprocess.json', { templates: [] });
    put(root, 'tsconfig.x.json', {});
    put(root, 'tsconfig.effects.json', {});
    const effectReading = { id: 'effect-reading' };
    sensors.senseActionEffectInference.mockResolvedValue({ reading: effectReading });
    expect(
      await sensorAdapter('action_effect_inference')({
        repoRoot: root,
        inputs: { subprocessRegistry: 'policy/subprocess.json', tsconfigPath: 'tsconfig.x.json' },
      }),
    ).toBe(effectReading);
    expect(sensors.senseActionEffectInference).toHaveBeenCalledWith(
      expect.objectContaining({
        tsconfigPath: join(root, 'tsconfig.x.json'),
        catalog: ACTION_EFFECT_CONTRACTS.map((entry) => entry.action_id),
        contracts: ACTION_EFFECT_CONTRACTS,
        subprocessRegistry: { templates: [] },
      }),
    );

    put(root, 'law/policy/subprocess-effects.json', { templates: [] });
    await sensorAdapter('action_effect_inference')({ repoRoot: root });
    expect(sensors.senseActionEffectInference).toHaveBeenLastCalledWith(
      expect.objectContaining({
        tsconfigPath: join(root, 'tsconfig.effects.json'),
        subprocessRegistry: { templates: [] },
      }),
    );

    runtime.normalizeCoverage.mockReturnValue({
      summary: { lines_total: 10, lines_covered: 8, branches_total: 2 },
    });
    sensors.senseTestCoverageDepth.mockReturnValue({ id: 'coverage-reading' });
    expect(
      await sensorAdapter('test_coverage_depth')({
        repoRoot: root,
        inputs: { coveragePath: '/absolute/coverage.json' },
      }),
    ).toEqual({ id: 'coverage-reading' });
    expect(runtime.normalizeCoverage).toHaveBeenCalledWith({
      coveragePath: '/absolute/coverage.json',
    });
    expect(sensors.senseTestCoverageDepth).toHaveBeenCalledWith({
      summary: { lines_total: 10, lines_covered: 8 },
      coveragePath: '/absolute/coverage.json',
    });

    runtime.normalizeCoverage.mockReturnValue({ summary: null });
    await sensorAdapter('test_coverage_depth')({ repoRoot: root });
    expect(runtime.normalizeCoverage).toHaveBeenLastCalledWith({
      coveragePath: join(root, 'coverage/coverage-final.json'),
    });
    expect(sensors.senseTestCoverageDepth).toHaveBeenLastCalledWith({
      summary: null,
      coveragePath: join(root, 'coverage/coverage-final.json'),
    });
  });
});

describe('exact-head scorecard observation for F5:T4 (ADR-SCR-0013)', () => {
  const HEAD = 'a'.repeat(40);

  beforeEach(() => {
    scorecard.scorecardHead.mockReset();
    scorecard.composeExactHeadScorecard.mockReset();
  });

  async function observe(root: string) {
    const { observeExactHeadScorecard } =
      await import('../../src/commands/sense/adapter-readers.js');
    return observeExactHeadScorecard(root);
  }

  it('binds a passing composition to the head it ran at', async () => {
    scorecard.scorecardHead.mockReturnValue(HEAD);
    scorecard.composeExactHeadScorecard.mockReturnValue({ cells: [] });
    expect(await observe('/repo')).toEqual([
      {
        command: `devai audit scorecard --repo-root . --at ${HEAD}`,
        status: 'pass',
        candidate_sha: HEAD,
        completed_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/u),
      },
    ]);
    expect(scorecard.composeExactHeadScorecard).toHaveBeenCalledWith('/repo', HEAD);
  });

  it('reads fail when the composition throws, keeping the head binding', async () => {
    scorecard.scorecardHead.mockReturnValue(HEAD);
    scorecard.composeExactHeadScorecard.mockImplementation(() => {
      throw new Error('SCORECARD_READING_UNPARSEABLE:build/SR-0000000000000000.json');
    });
    expect(await observe('/repo')).toMatchObject([{ status: 'fail', candidate_sha: HEAD }]);
  });

  it('observes nothing without a readable full head', async () => {
    scorecard.scorecardHead.mockImplementation(() => {
      throw new Error('AUDIT_SCORECARD_HEAD_UNAVAILABLE:not a repository');
    });
    expect(await observe('/repo')).toEqual([]);
    scorecard.scorecardHead.mockReturnValue('HEAD');
    expect(await observe('/repo')).toEqual([]);
    expect(scorecard.composeExactHeadScorecard).not.toHaveBeenCalled();
  });
});
