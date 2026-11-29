import type { ComponentProps } from "react"
import type { LinkProps } from "react-router"

import { TrailLink } from "@/components/shell/layout/TrailLink"
import {
  type ButtonVariantProps,
  buttonVariants,
} from "@/components/ui/button-variants"
import { cn } from "@/lib/utils"

type InternalProps = LinkProps & { href?: never }

type ExternalProps = ComponentProps<"a"> & { href: string; to?: never }

type ButtonLinkProps = ButtonVariantProps & (InternalProps | ExternalProps)

function ButtonLink({
  variant = "default",
  size = "md",
  className,
  ...props
}: ButtonLinkProps) {
  const classes = cn(buttonVariants({ variant, size }), className)

  if (isExternal(props)) {
    const target = props.target ?? "_blank"

    return (
      <a
        data-slot="button-link"
        data-variant={variant}
        {...props}
        rel={relOf(target, props.rel)}
        target={target}
        className={classes}
      />
    )
  }

  return (
    <TrailLink
      data-slot="button-link"
      data-variant={variant}
      {...props}
      className={classes}
    />
  )
}

function relOf(target: string, rel: string | undefined): string | undefined {
  if (target !== "_blank") {
    return rel
  }

  return [...new Set([...(rel?.split(/\s+/) ?? []), "noopener", "noreferrer"])]
    .filter(Boolean)
    .join(" ")
}

function isExternal(
  props: Omit<InternalProps, "className"> | Omit<ExternalProps, "className">
): props is Omit<ExternalProps, "className"> {
  return typeof props.href === "string"
}

export { ButtonLink }
