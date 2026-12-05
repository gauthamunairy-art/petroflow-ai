import * as React from "react"
import { cn } from "@/lib/utils"

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "ghost" | "icon" | "danger"
  size?:    "sm" | "md" | "lg"
}

const variantClasses: Record<NonNullable<ButtonProps["variant"]>, string> = {
  primary: "btn-primary",
  ghost:   "btn-ghost",
  icon:    "btn-icon",
  danger:  "btn-ghost",
}

const sizeClasses: Record<NonNullable<ButtonProps["size"]>, string> = {
  sm: "text-[9px]  min-h-[26px] px-2",
  md: "",
  lg: "large",
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "ghost", size = "md", ...props }, ref) => (
    <button
      ref={ref}
      className={cn(
        variantClasses[variant],
        size !== "md" ? sizeClasses[size] : "",
        variant === "danger" ? "text-danger border-danger/30" : "",
        className,
      )}
      {...props}
    />
  ),
)
Button.displayName = "Button"

export { Button }
