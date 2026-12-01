// Stands in for 'cloudflare:workers' on Node. The OAuth library only checks whether a handler
// extends WorkerEntrypoint; the engine never subclasses these on Node.
export class WorkerEntrypoint<E = unknown> {
  constructor(
    readonly ctx: unknown,
    readonly env: E,
  ) {}
}
export class WorkflowEntrypoint<E = unknown> {
  constructor(
    readonly ctx: unknown,
    readonly env: E,
  ) {}
}
export const env = {};
