import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const alertVariants = cva(
  'relative grid w-full grid-cols-[0_1fr] items-start gap-y-0.5 rounded-lg border px-4 py-3 text-sm has-[>svg]:grid-cols-[calc(var(--spacing)*4)_1fr] has-[>svg]:gap-x-3 [&>svg]:size-4 [&>svg]:translate-y-0.5',
  {
    variants: {
      variant: {
        default: 'bg-card text-card-foreground',
        info: 'border-info/25 bg-info/8 [&>svg]:text-info',
        success: 'border-success/25 bg-success/8 [&>svg]:text-success',
        warning: 'border-warning/30 bg-warning/10 [&>svg]:text-warning',
        destructive:
          'border-destructive/25 bg-destructive/8 text-destructive [&>svg]:text-destructive',
      },
    },
    defaultVariants: { variant: 'default' },
  },
);

export const Alert = ({
  className,
  variant,
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof alertVariants>) => (
  <div role="alert" className={cn(alertVariants({ variant }), className)} {...props} />
);
export const AlertTitle = ({ className, ...props }: React.ComponentProps<'div'>) => (
  <div className={cn('col-start-2 font-medium', className)} {...props} />
);
export const AlertDescription = ({ className, ...props }: React.ComponentProps<'div'>) => (
  <div
    className={cn('col-start-2 grid justify-items-start gap-1 text-sm opacity-90', className)}
    {...props}
  />
);
