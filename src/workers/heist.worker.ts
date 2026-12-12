/**
 * Generates heists off the main thread. Same code as the main thread (logic/generator.ts), so
 * the result is identical: generation is deterministic from (seed, tier).
 */
import { generateHeist } from '../logic/generator';
import type { WorkerRequest, WorkerResponse } from './heistPool';

addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const { id, seed, tier } = event.data;
  let response: WorkerResponse;
  try {
    response = { id, ok: true, heist: generateHeist(seed, tier) };
  } catch (error) {
    response = { id, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  postMessage(response);
});
