/** POSIX single-quote escaping; every argument is quoted, never shell-interpolated. */
export function quotePosix(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** PowerShell single-quoted string; embedded quotes are doubled. */
export function quotePowerShell(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export function buildCommand(argv: readonly string[], platform: NodeJS.Platform = process.platform): string {
  const quote = platform === 'win32' ? quotePowerShell : quotePosix;
  if (!argv.length) return '';
  const command = argv.map(quote).join(' ');
  return platform === 'win32' ? `& ${command}` : command;
}
