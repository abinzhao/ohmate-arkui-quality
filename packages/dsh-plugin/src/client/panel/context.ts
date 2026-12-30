/** The narrow surface every panel section receives from the shell. */
import type { SessionCards } from '../store.js';
import type { DispatchResult } from '../dispatch.js';
import type { Translate } from '../locale.js';

export interface PanelApi {
  /** Newest result per QualLens operation for this session. */
  readonly cards: SessionCards;
  /** Translate in the language DSH is showing. */
  readonly t: Translate;
  /** Instruction language for composed prompts. */
  readonly lang: 'zh' | 'en';
  /** Session whose model should run the dispatched tool. */
  readonly sessionId: string | undefined;
  /** Hand one instruction to the model, or copy it when that is impossible. */
  readonly send: (text: string, localAction?: 'status' | 'scan') => Promise<DispatchResult>;
  /** Open a project-relative artifact in the file preview. */
  readonly openPath: (path: string) => void;
  /** Open a report as rendered: a Browser tab for HTML and images, else the file preview. */
  readonly openReport: (path: string) => void;
  /** A thumbnail URL for an image artifact, when the host origin is known. */
  readonly thumb: (path: string) => string | undefined;
  /** Report a dispatch outcome back to the section so the button can explain itself. */
  readonly note: (result: DispatchResult) => void;
}
