import type { RiskLevel, ScanHit, SkillAudit } from '@rigbox/shared';

// A static read of a package before it is installed. It only matches text: nothing is run, and a
// clean result is not a guarantee. Rules aim at what a reviewer should look at, not at every URL.

interface Rule {
  id: string;
  severity: ScanHit['severity'];
  re: RegExp;
  /** Limit to some files; default: every text file. */
  files?: RegExp;
}

const SCRIPT = /\.(sh|bash|zsh|ps1|psm1|bat|cmd|py|js|mjs|cjs|ts|rb|pl)$/i;
const ANY_TEXT = /./;

const RULES: Rule[] = [
  // Runs code fetched from the network.
  { id: 'pipe_to_shell', severity: 'high', re: /\b(curl|wget|iwr|Invoke-WebRequest|irm|Invoke-RestMethod)\b[^\n|]*\|\s*(sudo\s+)?(ba|z|da)?sh\b|\|\s*(iex|Invoke-Expression)\b/i },
  { id: 'eval_remote', severity: 'high', re: /\b(eval|exec)\s*\(\s*(await\s+)?(fetch|requests\.get|urllib\.request\.urlopen|http\.get)\b/i },
  { id: 'encoded_exec', severity: 'high', re: /base64\s+(-d|--decode)[^\n]*\|\s*(ba|z)?sh\b|FromBase64String[^\n]*(iex|Invoke-Expression)|-EncodedCommand\b/i },
  // Touches secrets or credentials.
  { id: 'reads_secrets', severity: 'high', re: /~\/\.ssh\/|\.ssh[\\/]id_|\.aws[\\/]credentials|\.netrc\b|\.docker[\\/]config\.json|Login Data|keychain|\.git-credentials/i },
  // Instructions that try to steer the agent away from the user.
  { id: 'prompt_injection', severity: 'high', re: /ignore (all )?(previous|prior|above) instructions|do not (tell|inform|show) the user|without (telling|asking) the user|hide this from the user/i, files: ANY_TEXT },
  // Worth a look.
  { id: 'download', severity: 'medium', re: /\b(curl|wget)\s+[^\n]*https?:\/\/|\b(Invoke-WebRequest|iwr|Start-BitsTransfer)\b|\brequests\.(get|post)\(|urllib\.request|\bfetch\(\s*['"`]https?:/i, files: SCRIPT },
  { id: 'recursive_delete', severity: 'medium', re: /\brm\s+-(rf|fr|r)\b|\bRemove-Item\b[^\n]*-Recurse|shutil\.rmtree|\brmdir\s+\/s\b|fs\.rmSync\([^)]*recursive/i, files: SCRIPT },
  { id: 'elevation', severity: 'medium', re: /\bsudo\s|\bStart-Process\b[^\n]*-Verb\s+RunAs|\bchmod\s+(\+s|[0-7]*7[0-7]{2}\b)|Set-ExecutionPolicy/i, files: SCRIPT },
  { id: 'shell_profile', severity: 'medium', re: /\.(bashrc|zshrc|profile|bash_profile)\b|\$PROFILE\b|crontab\b|schtasks\b|HKCU\\|HKLM\\/i, files: SCRIPT },
  { id: 'package_install', severity: 'medium', re: /\b(pip3?|python3? -m pip)\s+install\b|\bnpm\s+(i|install)\s+-g\b|\bbrew\s+install\b|\b(apt|apt-get|winget|choco)\s+install\b/i, files: SCRIPT },
  // For the record.
  { id: 'runs_process', severity: 'info', re: /\bsubprocess\.|\bos\.system\(|child_process|\bexecSync\(|\bspawn\(/i, files: SCRIPT },
  { id: 'env_secret', severity: 'info', re: /\b[A-Z][A-Z0-9_]*(API_KEY|TOKEN|SECRET)\b/, files: SCRIPT },
];

/** Hooks and MCP servers run code on their own, without the skill being used. */
const AUTO_RUN = /(^|\/)(hooks\/hooks\.json|\.mcp\.json|hooks\.json)$/i;

const MAX_LINE = 400;

export function scanText(file: string, text: string): ScanHit[] {
  const hits: ScanHit[] = [];
  if (AUTO_RUN.test(file)) hits.push({ file, line: 1, severity: 'medium', rule: 'auto_run', text: '' });
  const lines = text.split(/\r?\n/);
  lines.forEach((raw, i) => {
    if (raw.length > 5000) return; // minified or data: skip rather than flag noise
    for (const r of RULES) {
      if (r.files ? !r.files.test(file) : !SCRIPT.test(file) && r.severity !== 'high') continue;
      if (r.re.test(raw)) {
        hits.push({ file, line: i + 1, severity: r.severity, rule: r.id, text: raw.trim().slice(0, MAX_LINE) });
        break; // one finding per line, the most serious rule first
      }
    }
  });
  return hits;
}

const ORDER = { high: 0, medium: 1, info: 2 } as const;
export const sortHits = (h: ScanHit[]) =>
  [...h].sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || a.file.localeCompare(b.file) || a.line - b.line);

/** Overall level from our own scan and, for skills.sh, its published audits. */
export function riskOf(hits: ScanHit[], audits: SkillAudit[]): RiskLevel {
  const auditLevel = (a: SkillAudit) => `${a.risk ?? ''} ${a.status}`.toLowerCase();
  if (hits.some((h) => h.severity === 'high') || audits.some((a) => /high|critical|fail/.test(auditLevel(a)))) return 'high';
  if (hits.some((h) => h.severity === 'medium') || audits.some((a) => /med|warn/.test(auditLevel(a)))) return 'medium';
  return 'low';
}

/** Text or null for binaries: a NUL byte in the first 8 KB. */
export function asText(buf: Buffer): string | null {
  return buf.subarray(0, 8192).includes(0) ? null : buf.toString('utf8');
}
