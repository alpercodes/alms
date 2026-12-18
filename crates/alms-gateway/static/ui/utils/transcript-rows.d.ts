export interface TranscriptRow {
  readonly type: string;
  readonly runId?: string | null;
  readonly pending?: boolean;
  readonly queuedBehind?: number;
  readonly [key: string]: unknown;
}

export declare function visibleTranscriptRows<T extends TranscriptRow>(
  messages: readonly T[],
): readonly T[];
