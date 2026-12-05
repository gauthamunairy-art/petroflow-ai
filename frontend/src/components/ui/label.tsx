import * as React from "react"
import { cn } from "@/lib/utils"

const Label = React.forwardRef<
  HTMLLabelElement,
  React.LabelHTMLAttributes<HTMLLabelElement>
>(({ className, htmlFor, ...props }, ref) => (
  <label
    ref={ref}
    className={cn("text-[10px] font-medium text-muted leading-none", className)}
    htmlFor={htmlFor}
    {...props}
  />
))
Label.displayName = "Label"

export { Label }
