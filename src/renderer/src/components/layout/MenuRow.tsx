import {
  ariaKeyShortcuts,
  COMMAND_CATEGORIES,
  keyLabel,
  menuCommands,
  type CommandContext,
  type CommandId
} from '../../lib/shortcuts'
import {
  Menubar,
  MenubarContent,
  MenubarItem,
  MenubarMenu,
  MenubarShortcut,
  MenubarTrigger
} from '../ui/menubar'

interface MenuRowProps {
  readonly onCommand: (id: CommandId) => void
  readonly context: CommandContext
}

/**
The app's menus: one per category of the command list, each item running what its key, if it has one, runs
*/
export function MenuRow({ onCommand, context }: MenuRowProps) {
  return (
    <Menubar aria-label="Application menu" className="titlebar-no-drag shrink-0">
      {COMMAND_CATEGORIES.map((category) => (
        <MenubarMenu key={category}>
          <MenubarTrigger>{category}</MenubarTrigger>
          <MenubarContent>
            {menuCommands(category).map(({ id, key, description, isEnabled }) => (
              <MenubarItem
                key={id}
                aria-keyshortcuts={key === null ? undefined : ariaKeyShortcuts(key)}
                disabled={isEnabled?.(context) === false}
                onSelect={() => {
                  onCommand(id)
                }}
              >
                {description}
                {key !== null && <MenubarShortcut>{keyLabel(key)}</MenubarShortcut>}
              </MenubarItem>
            ))}
          </MenubarContent>
        </MenubarMenu>
      ))}
    </Menubar>
  )
}
