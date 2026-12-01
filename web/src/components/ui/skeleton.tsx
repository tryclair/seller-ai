import * as React from 'react';
import { cn } from '@/lib/utils';

export const Skeleton = ({ className, ...props }: React.ComponentProps<'div'>) => (
  <div className={cn('bg-muted animate-pulse rounded-md', className)} {...props} />
);
