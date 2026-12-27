// The review after a deploy is blind (docs/sdlc.md, stage 5): what the workflow sends it says which commit is live, not what changed.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parse } from 'yaml';

interface Step { name?: string; run?: string; env?: Record<string, string> }
const text = readFileSync('.github/workflows/deploy.yml', 'utf8');
const { jobs } = parse(text) as { jobs: Record<string, { needs?: string; outputs?: unknown; steps: Step[] }> };
const webhook = jobs.deploy.steps.find((s) => s.env?.WEBHOOK_URL)!;

it('tells the QA webhook only the commit, the branch and the address', () => {
  // The step itself, with curl standing in as cat.
  const sent = JSON.parse(execFileSync('bash', ['-c', `curl() { cat; }\n${webhook.run}`], { encoding: 'utf8', env: { ...process.env, WEBHOOK_URL: 'https://qa.example', WEBHOOK_KEY: 'key', SHA: 'abc123', BRANCH: 'main', LIVE_URL: 'https://live.example/' } }));
  expect(sent).toEqual({ commit_sha: 'abc123', sha: 'abc123', branch: 'main', live_url: 'https://live.example/' });
});
it('reads nothing about what changed', () => {
  expect(text).not.toMatch(/commit_message|changed_files|git (log|diff)|head_commit/);
  expect(Object.keys(webhook.env!).sort()).toEqual(['BRANCH', 'LIVE_URL', 'SHA', 'WEBHOOK_KEY', 'WEBHOOK_URL']);
  expect(jobs.build.outputs).toBeUndefined();
  expect(jobs.deploy.needs).toBe('build');
});
