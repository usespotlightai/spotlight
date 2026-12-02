import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip"

import { cn } from "@/lib/utils"

/**
 * Escape closes the tooltip and also reaches the dialog or menu around it, so
 * one Escape closes both. The tooltip marks the key as handled, so the app's
 * own Escape shortcuts still ignore it.
 */
function Tooltip({ onOpenChange, ...props }: TooltipPrimitive.Root.Props) {
  return (
    <TooltipPrimitive.Root
      data-slot="tooltip"
      onOpenChange={(open, details) => {
        if (details.reason === "escape-key") {
          details.allowPropagation()
        }
        onOpenChange?.(open, details)
      }}
      {...props}
    />
  )
}

const NAME_DELAY = 150
const DETAIL_DELAY = 700

function TooltipProvider(props: TooltipPrimitive.Provider.Props) {
  return <TooltipPrimitive.Provider {...props} />
}

function TooltipTrigger({
  iconOnly = false,
  delay = iconOnly ? NAME_DELAY : DETAIL_DELAY,
  ...props
}: TooltipPrimitive.Trigger.Props & { iconOnly?: boolean }) {
  return (
    <TooltipPrimitive.Trigger
      data-slot="tooltip-trigger"
      delay={delay}
      {...props}
    />
  )
}

function TooltipContent({
  align = "start",
  side = "bottom",
  sideOffset = 6,
  className,
  ...props
}: TooltipPrimitive.Popup.Props &
  Pick<
    TooltipPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset"
  >) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner
        className="isolate z-50 outline-none"
        align={align}
        side={side}
        sideOffset={sideOffset}
      >
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          className={cn(
            "z-50 max-w-xs origin-(--transform-origin) rounded-md bg-popover px-2 py-1 text-popover-foreground text-xs leading-4 shadow-md ring-1 ring-foreground/10 duration-100 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
            className
          )}
          {...props}
        />
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  )
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger }
