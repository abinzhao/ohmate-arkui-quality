export function attachConsole(sink: (level: string, text: string) => void): () => void;
export function attachOptionalConsole(sink: (level: string, text: string) => void,
  onUnavailable: (error: Error) => void): (() => void) | undefined;
