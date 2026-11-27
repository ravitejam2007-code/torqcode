import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?$/;

function readJson(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(raw);
}

function readCargoTomlVersion(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const lines = raw.split(/\r?\n/);
  let inPackage = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('[')) {
      inPackage = trimmed === '[package]';
      continue;
    }
    if (inPackage) {
      const match = trimmed.match(/^version\s*=\s*"([^"]+)"/);
      if (match) {
        return match[1];
      }
    }
  }
  return null;
}

function readCargoLockTorqcodeVersion(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const blocks = raw.split(/\r?\n\[\[package\]\]\r?\n/);
  for (const block of blocks) {
    const nameMatch = block.match(/^name\s*=\s*"([^"]+)"/m);
    if (nameMatch?.[1] === 'torqcode') {
      const versionMatch = block.match(/^version\s*=\s*"([^"]+)"/m);
      return versionMatch?.[1] ?? null;
    }
  }
  return null;
}

function parseExpectedArg(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--expect') {
      const next = argv[i + 1];
      if (!next) {
        throw new Error('Missing value after --expect');
      }
      return next.trim();
    }
    if (arg.startsWith('--expect=')) {
      return arg.slice('--expect='.length).trim();
    }
  }
  return null;
}

function main() {
  const root = process.cwd();
  const expectedArg = parseExpectedArg(process.argv.slice(2));

  if (expectedArg !== null && !SEMVER_RE.test(expectedArg)) {
    console.error(`Invalid expected SemVer "${expectedArg}".`);
    process.exit(1);
  }

  const pkg = readJson(path.join(root, 'package.json'));
  const pkgLock = readJson(path.join(root, 'package-lock.json'));
  const tauriConf = readJson(path.join(root, 'src-tauri', 'tauri.conf.json'));
  const cargoTomlVersion = readCargoTomlVersion(path.join(root, 'src-tauri', 'Cargo.toml'));
  const cargoLockVersion = readCargoLockTorqcodeVersion(path.join(root, 'src-tauri', 'Cargo.lock'));

  const entries = [
    ['package.json', pkg.version],
    ['package-lock.json (root)', pkgLock.version],
    ['package-lock.json (packages[""])', pkgLock.packages?.['']?.version],
    ['src-tauri/tauri.conf.json', tauriConf.version],
    ['src-tauri/Cargo.toml', cargoTomlVersion],
    ['src-tauri/Cargo.lock (torqcode)', cargoLockVersion],
  ];

  let hasError = false;
  for (const [label, value] of entries) {
    if (typeof value !== 'string' || !SEMVER_RE.test(value)) {
      console.error(`Invalid or missing SemVer in ${label}: ${String(value)}`);
      hasError = true;
    }
  }

  const canonical = pkg.version;
  for (const [label, value] of entries) {
    if (value !== canonical) {
      console.error(`Version mismatch: ${label} has "${value}", expected "${canonical}".`);
      hasError = true;
    }
  }

  if (expectedArg !== null && canonical !== expectedArg) {
    console.error(
      `Expected release version "${expectedArg}" does not match manifests ("${canonical}").`,
    );
    hasError = true;
  }

  if (hasError) {
    process.exit(1);
  }

  for (const [label, value] of entries) {
    console.log(`${label}: ${value}`);
  }
  console.log(`Version check passed (${canonical}).`);
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
