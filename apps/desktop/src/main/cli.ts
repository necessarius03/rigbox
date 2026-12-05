import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface CliCommand {
  bin: 'claude' | 'codex' | 'npx';
  args: string[];
  /** Working folder: a project for project-scope commands. */
  cwd?: string;
}

export interface CliResult {
  ok: boolean;
  command: string;
  output: string;
}

/** Every argument must match this, so nothing can be interpreted by cmd.exe. */
export const SAFE_ARG = /^[A-Za-z0-9_.@/:=-]+$/;

export const commandLine = (c: CliCommand) => [c.bin, ...c.args].join(' ');

/** Finds a program on PATH the way a shell would, including Windows .cmd shims. */
export function resolveBin(bin: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const dirs = (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean);
  const exts = process.platform === 'win32' ? (env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').map((e) => e.toLowerCase()) : [''];
  for (const d of dirs) {
    for (const ext of exts) {
      const p = path.join(d, bin + ext);
      try {
        if (fs.statSync(p).isFile()) return p;
      } catch {
        /* next */
      }
    }
  }
  return null;
}

/**
 * Terminal output as plain text: spinners redraw a line with "cursor to column 1", so only the
 * last frame of such a line is kept; other escape codes are dropped.
 */
export function cleanOutput(raw: string): string {
  return raw
    .split(/\r?\n/)
    .map((line) => {
      const frames = line.split(/\x1b\[1G|\r/);
      return frames[frames.length - 1]!.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Runs an agent CLI without a shell. A Windows .cmd shim has to go through `cmd.exe /d /s /c`
 * (Node refuses to run .cmd directly); that is safe only because every argument is SAFE_ARG.
 */
export function runCli(cmd: CliCommand, timeoutMs = 5 * 60_000): Promise<CliResult> {
  const line = commandLine(cmd);
  const bad = cmd.args.find((a) => !SAFE_ARG.test(a));
  if (bad) return Promise.resolve({ ok: false, command: line, output: `refused unsafe argument: ${bad}` });
  const exe = resolveBin(cmd.bin);
  if (!exe) return Promise.resolve({ ok: false, command: line, output: `${cmd.bin}: not found on PATH` });
  const isShim = /\.(cmd|bat)$/i.test(exe);
  const file = isShim ? process.env.ComSpec ?? 'cmd.exe' : exe;
  // With /s, cmd strips the outer pair of quotes, so the whole line is wrapped once more.
  const args = isShim ? ['/d', '/s', '/c', `""${exe}" ${cmd.args.join(' ')}"`] : cmd.args;
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      {
        cwd: cmd.cwd,
        timeout: timeoutMs,
        windowsHide: true,
        windowsVerbatimArguments: isShim,
        maxBuffer: 4 * 1024 * 1024,
        env: { ...process.env, NO_COLOR: '1' },
      },
      (err, stdout, stderr) => {
        const output = cleanOutput(`${stdout}${stderr ? `\n${stderr}` : ''}`);
        resolve({ ok: !err, command: line, output: output.slice(-6000) || (err?.message ?? '') });
      },
    );
  });
}
