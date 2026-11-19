/** Contract gate: the OpenAPI document and endpoint list must exist and stay in sync. */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const docs = resolve(process.cwd(), '../../docs/api');
const yamlPath = resolve(docs, 'openapi.yaml');
const endpointsPath = resolve(docs, 'endpoints.md');
let failures = 0;

if (!existsSync(yamlPath)) {
  console.error('missing docs/api/openapi.yaml');
  failures += 1;
} else {
  const yaml = readFileSync(yamlPath, 'utf8');
  if (!/^openapi: 3\./m.test(yaml)) {
    console.error('openapi.yaml must declare openapi 3.x');
    failures += 1;
  }
  const paths = (yaml.match(/^ {2}\/[^:]+:/gm) ?? []).length;
  if (paths < 40) {
    console.error(
      `openapi.yaml documents only ${paths} paths; endpoint documentation is incomplete`,
    );
    failures += 1;
  } else {
    console.log(`openapi.yaml documents ${paths} paths`);
  }
}

if (!existsSync(endpointsPath)) {
  console.error('missing docs/api/endpoints.md');
  failures += 1;
} else {
  const endpoints = readFileSync(endpointsPath, 'utf8');
  const required = [
    '/api/v1/auth/otp/request',
    '/api/v1/bookings',
    '/api/v1/payments',
    '/api/v1/staff/jobs',
    '/api/v1/admin/bookings',
  ];
  for (const route of required) {
    if (!endpoints.includes(route)) {
      console.error(`endpoints.md is missing ${route}`);
      failures += 1;
    }
  }
}

console.log(
  failures === 0 ? 'openapi check passed' : `openapi check failed with ${failures} error(s)`,
);
process.exit(failures === 0 ? 0 : 1);
