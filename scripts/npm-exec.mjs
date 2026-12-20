#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

/**
 * Resolve the Node command and prefix arguments that run npm's CLI without a
 * shell, avoiding the Windows `.cmd` spawn restriction in current Node versions.
 */
export function npmInvocation(env = process.env, execPath = process.execPath) {
  const npmExecPath = env.npm_execpath?.trim()
  if (npmExecPath && /(^|[\\/])npm-cli\.js$/i.test(npmExecPath) && existsSync(npmExecPath)) {
    return { command: execPath, args: [npmExecPath] }
  }
  if (process.platform === 'win32') {
    const bundled = resolve(dirname(execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
    if (existsSync(bundled)) {
      return { command: execPath, args: [bundled] }
    }
  }
  return { command: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: [] }
}

/** Run npm synchronously on every supported platform and return the spawn result. */
export function spawnNpmSync(args, options = {}) {
  const invocation = npmInvocation()
  const baseOptions = { env: process.env, ...options }
  if (invocation.args.length > 0) {
    return spawnSync(invocation.command, [...invocation.args, ...args], baseOptions)
  }
  if (process.platform === 'win32') {
    return spawnSync(invocation.command, args, { ...baseOptions, shell: true })
  }
  return spawnSync(invocation.command, args, baseOptions)
}
