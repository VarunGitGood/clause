// Builds the hosted tour as a static site (npm run deploy:tour serves it on Cloudflare).
// The app needs a server and SQLite; the tour needs neither. This copies the project to .tour-build/, keeps only the
// tour (at / and /tour), and runs a static export with DEMO_ONLY=1. The output is .tour-build/out/.
import { execFileSync } from 'node:child_process';
import { cpSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { credentialsSet } from '../src/lib/config';

if (credentialsSet().length) throw new Error(`The tour is built with no credentials set: unset ${credentialsSet().join(', ')}.`);

const B = '.tour-build';
rmSync(B, { recursive: true, force: true });
for (const f of ['src', 'fixtures', 'package.json', 'tsconfig.json', 'postcss.config.mjs']) cpSync(f, join(B, f), { recursive: true });
symlinkSync('../node_modules', join(B, 'node_modules'));

// Only the tour: no API, no proxy, and no other page. Components inside route folders stay, since the tour uses them.
const app = join(B, 'src/app');
rmSync(join(app, 'api'), { recursive: true });
rmSync(join(B, 'src/proxy.ts'));
for (const f of readdirSync(app, { recursive: true, encoding: 'utf8' })) {
  if (!f.startsWith('tour') && /(^|\/)page\.tsx$/.test(f)) rmSync(join(app, f));
}
writeFileSync(join(app, 'page.tsx'), "export { default, metadata } from './tour/page';\n");
writeFileSync(join(B, 'next.config.ts'), "export default { output: 'export', images: { unoptimized: true } };\n");

execFileSync('npx', ['next', 'build', '--webpack'], { cwd: B, stdio: 'inherit', env: { ...process.env, DEMO_ONLY: '1' } });

// Security headers on every response (Workers static assets read _headers). Next's static pages carry inline scripts,
// hence 'unsafe-inline'; nothing is loaded from another origin.
writeFileSync(join(B, 'out/_headers'), `/*
  Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'none'; object-src 'none'
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
`);
console.log(`Static tour in ${B}/out/`);
