import * as React from 'react';
import { cn } from '@/lib/utils';

export const Card = ({ className, ...props }: React.ComponentProps<'div'>) => (
  <div
    className={cn(
      'bg-card text-card-foreground flex flex-col rounded-xl border shadow-xs',
      className,
    )}
    {...props}
  />
);
export const CardHeader = ({ className, ...props }: React.ComponentProps<'div'>) => (
  <div className={cn('flex flex-col gap-1.5 px-5 pt-5', className)} {...props} />
);
export const CardTitle = ({ className, ...props }: React.ComponentProps<'div'>) => (
  <div className={cn('leading-none font-semibold', className)} {...props} />
);
export const CardDescription = ({ className, ...props }: React.ComponentProps<'div'>) => (
  <div className={cn('text-muted-foreground text-sm', className)} {...props} />
);
export const CardContent = ({ className, ...props }: React.ComponentProps<'div'>) => (
  <div className={cn('px-5 py-5', className)} {...props} />
);
export const CardFooter = ({ className, ...props }: React.ComponentProps<'div'>) => (
  <div className={cn('flex items-center gap-2 border-t px-5 py-3', className)} {...props} />
);
