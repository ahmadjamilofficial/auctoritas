import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAuctoritasToolProposal } from '../src/agent/tool-factory.ts';

test('accepts a composed workflow using an allowlisted app', () => {
  const proposal = validateAuctoritasToolProposal({
    name: 'Morning setup',
    description: 'Open the editor and inspect the machine.',
    steps: [
      { type: 'open_app', label: 'Open editor', app: 'vscode' },
      { type: 'system_info', label: 'Inspect system' },
    ],
  });
  assert.equal(proposal.steps.length, 2);
  assert.deepEqual(proposal.steps[0], { type: 'open_app', label: 'Open editor', app: 'vscode' });
});

test('rejects applications outside the allowlist', () => {
  assert.throws(() => validateAuctoritasToolProposal({
    name: 'Unknown app',
    description: 'Try an unapproved executable.',
    steps: [{ type: 'open_app', label: 'Launch', app: 'untrusted-binary' }],
  }), /allowlist/);
});

test('rejects path traversal in file listing steps', () => {
  assert.throws(() => validateAuctoritasToolProposal({
    name: 'Escape home',
    description: 'Attempt a path traversal.',
    steps: [{ type: 'list_files', label: 'List', path: '../' }],
  }), /relative to the home directory/);
});

test('rejects unsupported executable step types', () => {
  assert.throws(() => validateAuctoritasToolProposal({
    name: 'Arbitrary code',
    description: 'Attempt to run generated code.',
    steps: [{ type: 'shell', label: 'Run command', command: 'echo unsafe' }],
  }), /Unsupported tool step/);
});
