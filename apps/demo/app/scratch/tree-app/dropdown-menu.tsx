'use client'

// The parts of the docs site's dropdown menu TreeApp's context menu uses, from pierrecomputer/pierre (Apache-2.0) at
// d302ea0: apps/docs/components/ui/dropdown-menu.tsx, with the same classes.

import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import { clsx, type ClassValue } from 'clsx'
import * as React from 'react'
import { twMerge } from 'tailwind-merge'

const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs))

export const DropdownMenu = DropdownMenuPrimitive.Root
export const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger

export function DropdownMenuContent({ className, sideOffset = 4, container, ...props }:
  React.ComponentProps<typeof DropdownMenuPrimitive.Content>
  & Pick<React.ComponentProps<typeof DropdownMenuPrimitive.Portal>, 'container'>) {
  return (
    <DropdownMenuPrimitive.Portal container={container}>
      <DropdownMenuPrimitive.Content sideOffset={sideOffset} className={cn(
        'bg-popover text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 min-w-[8rem] space-y-[1px] overflow-hidden rounded-lg border border-[rgb(0_0_0_/_0.1)] bg-clip-padding p-1 shadow-lg dark:border-[rgb(255_255_255_/_0.15)] dark:shadow-black/25',
        className)} {...props} />
    </DropdownMenuPrimitive.Portal>
  )
}

export function DropdownMenuItem({ className, inset = false, selected = false, variant = 'default', ...props }:
  React.ComponentProps<typeof DropdownMenuPrimitive.Item>
  & { inset?: boolean, selected?: boolean, variant?: 'default' | 'danger' }) {
  return (
    <DropdownMenuPrimitive.Item className={cn(
      'focus:bg-accent focus:text-accent-foreground relative flex cursor-default items-center rounded-md px-3 py-1.5 text-sm outline-none select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
      selected && 'bg-accent text-accent-foreground',
      variant === 'danger'
        && 'text-destructive focus:bg-destructive/15 focus:text-destructive dark:text-destructive dark:focus:bg-destructive/15 dark:focus:text-destructive',
      inset && 'pl-8',
      className)} data-selected={selected ? 'true' : undefined} {...props} />
  )
}

export function DropdownMenuSeparator({ className, ...props }:
  React.ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return <DropdownMenuPrimitive.Separator className={cn('bg-muted -mx-1 my-1 h-px', className)} {...props} />
}
