/**
 * CI gate: every HTTP route must declare @RequirePermission or @Public.
 * The runtime guard fails closed; this check fails the build earlier.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(process.cwd(), 'src');
const routeDecorator = /@(Get|Post|Patch|Put|Delete|Head|Options)\(/;
const allowedDecorator = /@(Public|RequirePermission)\(/;

function walk(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else if (entry.endsWith('.controller.ts')) files.push(full);
  }
  return files;
}

let failures = 0;
let routes = 0;
for (const file of walk(root)) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, index) => {
    if (!routeDecorator.test(line)) return;
    routes += 1;
    // Decorators may sit above or below the @Get/@Post line; scan both sides.
    const window = lines.slice(Math.max(0, index - 14), index + 10).join('\n');
    if (!allowedDecorator.test(window)) {
      console.error(`${file}:${index + 1} route has no @RequirePermission or @Public decorator`);
      failures += 1;
    }
  });
}

if (routes === 0) {
  console.error('No routes found; check the scanner.');
  process.exit(1);
}
console.log(`route permission check: ${routes} routes inspected, ${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
