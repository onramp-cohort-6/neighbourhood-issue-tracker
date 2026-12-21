/**
 * TEXT AS A VECTOR
 *
 * An embedding places a text among others by meaning: two reports of the same broken
 * street light land close together, whatever words or language each used. The
 * backend stores one per issue and asks its database for the nearest ones when a new
 * report arrives.
 *
 * Vectors of different models cannot be compared. The model's name therefore
 * travels with every vector, and changing the model means embedding every stored
 * issue again.
 */
export interface Embedding {
  /** The model that produced the vector, as the provider names it. */
  model: string;
  vector: number[];
}

export interface Embedder {
  /** The model asked for, in the provider's own form. */
  readonly model: string;
  /** The length every vector has. A vector of another length is never returned. */
  readonly dimensions: number;
  /** Fails with a ProviderError. `deadline` is in epoch milliseconds. */
  embed(text: string, deadline: number): Promise<Embedding>;
}
