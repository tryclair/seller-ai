import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  CircleDashedIcon,
  ClockIcon,
  HourglassIcon,
  Loader2Icon,
  RotateCwIcon,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type { ChangeStatus, State } from '@/lib/api';

const LOOK = {
  ok: ['success', CheckCircle2Icon],
  running: ['info', Loader2Icon],
  syncing: ['info', Loader2Icon],
  queued: ['info', ClockIcon],
  retrying: ['warning', RotateCwIcon],
  waiting: ['warning', HourglassIcon],
  attention: ['destructive', AlertTriangleIcon],
  off: ['outline', CircleDashedIcon],
} as const;

export function StatusBadge({ state, label }: { state: State; label: string }) {
  const [variant, Icon] = LOOK[state] ?? LOOK.off;
  return (
    <Badge variant={variant} className="max-w-full whitespace-normal">
      <Icon className={state === 'running' || state === 'syncing' ? 'animate-spin' : ''} />
      {label}
    </Badge>
  );
}

const CHANGE: Record<ChangeStatus, [State, string]> = {
  proposed: ['waiting', 'Waiting for approval'],
  applying: ['running', 'Applying'],
  applied: ['ok', 'Applied'],
  partly_applied: ['attention', 'Partly applied'],
  failed: ['attention', 'Failed'],
  discarded: ['off', 'Discarded'],
};
export const ChangeBadge = ({ status }: { status: ChangeStatus }) => {
  const [state, label] = CHANGE[status] ?? ['off', status];
  return <StatusBadge state={state} label={label} />;
};
