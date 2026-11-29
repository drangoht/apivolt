import * as React from 'react'
import { cn } from '../../lib/utils.js'

// Repris de la v1 sans @radix-ui/react-label : un <label> natif suffit ici.
const Label = React.forwardRef<HTMLLabelElement, React.LabelHTMLAttributes<HTMLLabelElement>>(
  ({ className, ...props }, ref) => (
    <label
      ref={ref}
      className={cn('text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70', className)}
      {...props}
    />
  ),
)
Label.displayName = 'Label'

export { Label }
