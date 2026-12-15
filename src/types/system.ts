/** 'missing': the server runs but does not have the model. 'mismatch': the two engines are set to different models. */
export type EmbeddingState = 'builtin' | 'ready' | 'indexing' | 'missing' | 'offline' | 'mismatch';

/** What the Configuration screen shows about the server. Holds no addresses, keys or passwords. */
export interface SystemStatusDto {
  engine: 'dotnet' | 'node';
  database: boolean;
  embedding: { model: string; state: EmbeddingState; pending: number };
  passwordProtected: boolean;
}
