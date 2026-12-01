import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import type { Env } from '../types';
import type { Steps } from '../platform/types';
import { runReport } from './run-report';

// The Cloudflare host. Workflows' step has the same do and sleep as our Steps.
export class ReportRun extends WorkflowEntrypoint<Env, { runId: string }> {
  run(event: WorkflowEvent<{ runId: string }>, step: WorkflowStep) {
    return runReport(this.env, event.payload.runId, step as unknown as Steps);
  }
}
