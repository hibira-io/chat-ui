#!/usr/bin/env node
// Runs the conformance suite against a backend: set CHAT_BASE_URL and
// CHAT_TOKEN_A/B/C (see conformance.test.mjs), then
//   npx -y @hibira-io/chat-ui hibira-chat-conformance
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(new URL('./conformance.test.mjs', import.meta.url));
const r = spawnSync(process.execPath, ['--test', '--test-reporter=spec', file], { stdio: 'inherit', env: process.env });
process.exit(r.status ?? 1);
