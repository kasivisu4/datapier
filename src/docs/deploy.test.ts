// The blind review happens on dev, before a release (docs/sdlc.md, stage 4). A deploy only tests, builds and publishes main: it calls nobody.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parse } from 'yaml';

interface Step { name?: string; uses?: string; run?: string }
const text = readFileSync('.github/workflows/deploy.yml', 'utf8');
const { on, jobs } = parse(text) as { on: { push: { branches: string[] } }; jobs: Record<string, { needs?: string; steps: Step[] }> };

it('deploys only main, and only after typecheck, tests and build', () => {
  expect(on.push.branches).toEqual(['main']);
  expect(jobs.deploy.needs).toBe('build');
  const runs = jobs.build.steps.map((s) => s.run);
  expect(runs).toEqual(expect.arrayContaining(['pnpm typecheck', 'pnpm test', 'pnpm build']));
});
it('does nothing after publishing the site', () => {
  expect(Object.keys(jobs)).toEqual(['build', 'deploy']);
  expect(jobs.deploy.steps.map((s) => s.uses)).toEqual(['actions/deploy-pages@v4']);
});
it('has no webhook, and reads none of its secrets', () => {
  expect(text).not.toMatch(/DATAPIER_QA_WEBHOOK|webhook|curl/i);
});
