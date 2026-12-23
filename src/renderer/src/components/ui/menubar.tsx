import type * as React from 'react'
import * as MenubarPrimitive from '@radix-ui/react-menubar'
import { cn } from '@/lib/utilities'
import { MENU_CONTENT_CLASS, MENU_ITEM_CLASS } from './dropdown-menu'

function Menubar({
  className,
  ...props
}: Readonly<React.ComponentProps<typeof MenubarPrimitive.Root>>) {
  return <MenubarPrimitive.Root className={cn('flex items-center', className)} {...props} />
}

const MenubarMenu = MenubarPrimitive.Menu

function MenubarTrigger({
  className,
  ...props
}: Readonly<React.ComponentProps<typeof MenubarPrimitive.Trigger>>) {
  return (
    <MenubarPrimitive.Trigger
      className={cn(
        'cursor-default select-none rounded-sm px-2 py-1 text-sm text-foreground outline-hidden transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent data-[state=open]:text-accent-foreground',
        className
      )}
      {...props}
    />
  )
}

function MenubarContent({
  className,
  ...props
}: Readonly<React.ComponentProps<typeof MenubarPrimitive.Content>>) {
  return (
    <MenubarPrimitive.Portal>
      <MenubarPrimitive.Content
        sideOffset={6}
        className={cn(MENU_CONTENT_CLASS, className)}
        {...props}
      />
    </MenubarPrimitive.Portal>
  )
}

function MenubarItem({
  className,
  ...props
}: Readonly<React.ComponentProps<typeof MenubarPrimitive.Item>>) {
  return <MenubarPrimitive.Item className={cn(MENU_ITEM_CLASS, className)} {...props} />
}

// The key beside an item, for the eye only: the item itself says it as `aria-keyshortcuts`
function MenubarShortcut({ className, ...props }: Readonly<React.ComponentProps<'span'>>) {
  return (
    <span
      aria-hidden="true"
      className={cn('ml-auto pl-8 text-xs tracking-wide', className)}
      {...props}
    />
  )
}

export { Menubar, MenubarMenu, MenubarTrigger, MenubarContent, MenubarItem, MenubarShortcut }
