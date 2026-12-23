import * as React from 'react';
import { cn } from '@/lib/utils';

/** Tables scroll horizontally inside their own container on small screens. */
function Table({ className, ...props }: React.ComponentProps<'table'>) {
  return (
    <div className="w-full overflow-x-auto rounded-lg border bg-card">
      <table className={cn('w-full caption-bottom text-sm', className)} {...props} />
    </div>
  );
}
const THead = ({ className, ...p }: React.ComponentProps<'thead'>) => <thead className={cn('bg-muted/60 [&_tr]:border-b', className)} {...p} />;
const TBody = ({ className, ...p }: React.ComponentProps<'tbody'>) => <tbody className={cn('[&_tr:last-child]:border-0', className)} {...p} />;
const TR = ({ className, ...p }: React.ComponentProps<'tr'>) => <tr className={cn('border-b transition-colors hover:bg-muted/40', className)} {...p} />;
const TH = ({ className, ...p }: React.ComponentProps<'th'>) => (
  <th scope="col" className={cn('h-10 px-3 text-left align-middle text-xs font-semibold whitespace-nowrap text-muted-foreground', className)} {...p} />
);
const TD = ({ className, ...p }: React.ComponentProps<'td'>) => <td className={cn('px-3 py-2.5 align-middle', className)} {...p} />;

export { Table, TBody, TD, TH, THead, TR };
