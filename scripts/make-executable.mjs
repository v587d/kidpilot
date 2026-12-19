#!/usr/bin/env node
import { chmodSync } from 'node:fs'

// Ensure npm bin entrypoints are executable in packed tarballs on POSIX.
for (const file of process.argv.slice(2)) {
  chmodSync(file, 0o755)
}
