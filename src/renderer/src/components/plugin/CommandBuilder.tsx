import { memo, useCallback, useId, useMemo, useRef, useState, type RefObject } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { GroupLabel, Label } from '../ui/label'
import { ScrollArea } from '../ui/scroll-area'
import { usePluginStore } from '../../stores'
import {
  createEmptyCommand,
  createEmptyParameter,
  type PluginCommand,
  type PluginParameter
} from '../../types/plugin'
import { generateCommandSkeleton } from '../../lib/generator'
import { RAW_MODE_HEADER_READ_ONLY_NOTICE, useIsHeaderReadOnly } from '../../lib/raw-mode'
import {
  ExpandableCard,
  FieldDefaultInput,
  FieldRowHeader,
  FieldTextInput,
  NumberLimitInputs,
  rowElementProps,
  useFieldCallbacks,
  useFocusedRow,
  useListWindow,
  type FieldProps,
  type RowSizes,
  type WindowedRowProps
} from './EditorParts'
import { VIRTUALIZE_ABOVE } from '../../lib/list-window'
import { ARG_TYPES } from './param-types'
import { TypeFields } from './TypeFields'

/**
The parts of a command's skeleton that name it, escaped exactly as the skeleton writes them.
*/
function skeletonMarkers(command: PluginCommand): readonly [string, string, string] {
  const lines = generateCommandSkeleton(command).split('\n', 3)
  const register = lines.at(1) ?? ''
  const call = register.slice(
    register.indexOf('registerCommand('),
    register.lastIndexOf("', function(args) {") + 1
  )
  return [lines.at(0) ?? '', call, (lines.at(2) ?? '').trim()]
}

/**
The custom code with the command's skeleton renamed after `name`.
*/
function renameSkeleton(code: string, command: PluginCommand, name: string): string {
  const [header, call, todo] = skeletonMarkers(command)
  const [newHeader, newCall, newTodo] = skeletonMarkers({ ...command, name })
  // A function inserts the name literally: a string would expand $' $` $& in it
  return code
    .replace(header, () => newHeader)
    .replace(call, () => newCall)
    .replace(todo, () => newTodo)
}

/**
Adds an empty command and its skeleton at the end of the custom code; `onAdded` gets its id.
*/
function useAddCommand(onAdded: (id: string) => void): () => void {
  const addCommand = usePluginStore((s) => s.addCommand)
  const customCode = usePluginStore((s) => s.plugin.customCode)
  const setCustomCode = usePluginStore((s) => s.setCustomCode)
  return () => {
    const command = createEmptyCommand()
    addCommand(command)
    onAdded(command.id)
    const skeleton = generateCommandSkeleton(command)
    const current = customCode ?? ''
    setCustomCode(current ? `${current}\n\n${skeleton}` : skeleton)
  }
}

/**
Updates a command; a new name also renames its skeleton in the custom code.
*/
function useUpdateCommand(command: PluginCommand): (updates: Partial<PluginCommand>) => void {
  const updateCommand = usePluginStore((s) => s.updateCommand)
  const customCode = usePluginStore((s) => s.plugin.customCode)
  const setCustomCode = usePluginStore((s) => s.setCustomCode)
  return (updates) => {
    updateCommand(command.id, updates)
    if (updates.name === undefined || updates.name === command.name) return
    const current = customCode ?? ''
    const updated = renameSkeleton(current, command, updates.name)
    if (updated !== current) {
      setCustomCode(updated)
    }
  }
}

export function CommandBuilder() {
  const commands = usePluginStore((s) => s.plugin.commands)
  const structs = usePluginStore((s) => s.plugin.structs)
  const structNames = useMemo(() => structs.map((s) => s.name), [structs])

  const [expandedId, setExpandedId] = useState<string | null>(null)
  const isHeaderReadOnly = useIsHeaderReadOnly()
  const viewportRef = useRef<HTMLDivElement>(null)
  const handleAddCommand = useAddCommand(setExpandedId)
  // One callback for every card, so an edit leaves the cards it does not touch unrendered
  const toggleCommand = useCallback((id: string) => {
    setExpandedId((previous) => (previous === id ? null : id))
  }, [])

  return (
    <fieldset
      disabled={isHeaderReadOnly}
      title={isHeaderReadOnly ? RAW_MODE_HEADER_READ_ONLY_NOTICE : undefined}
      className="flex h-full min-w-0 flex-col"
    >
      <div className="flex items-center justify-between border-b border-border p-4">
        <h2 className="text-lg font-semibold">Plugin Commands</h2>
        <Button size="sm" data-testid="command-add" onClick={handleAddCommand}>
          <Plus className="mr-1 h-4 w-4" />
          Add Command
        </Button>
      </div>
      {isHeaderReadOnly && (
        <p className="px-4 pt-2 text-sm text-muted-foreground">
          {RAW_MODE_HEADER_READ_ONLY_NOTICE}
        </p>
      )}

      <ScrollArea className="flex-1" viewportRef={viewportRef}>
        <CommandList
          commands={commands}
          expandedId={expandedId}
          structNames={structNames}
          onToggle={toggleCommand}
          viewportRef={viewportRef}
        />
      </ScrollArea>
    </fieldset>
  )
}

// A card's height before it is measured: a closed card, and the space `space-y-2` leaves
const COMMAND_SIZES: RowSizes = { estimate: 58, gap: 8 }

/**
The command cards; above `VIRTUALIZE_ABOVE` commands only those in view, the open one and the
one holding focus mount
*/
function CommandList({
  commands,
  expandedId,
  structNames,
  onToggle,
  viewportRef
}: Readonly<
  Pick<CommandCardProps, 'structNames' | 'onToggle'> & {
    commands: PluginCommand[]
    expandedId: string | null
    viewportRef: RefObject<HTMLDivElement | null>
  }
>) {
  const { focusedId, focusRow } = useFocusedRow()
  const listWindow = useListWindow(
    commands,
    viewportRef,
    [expandedId ?? undefined, focusedId],
    COMMAND_SIZES
  )
  // One element holds the cards in a short and a long list, so a list that grows past the
  // threshold keeps each card's element, and the focus in it
  if (commands.length <= VIRTUALIZE_ABOVE) {
    return (
      <div className="space-y-2 p-4">
        {commands.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center text-muted-foreground">
            <p>No commands defined</p>
            <p className="text-sm">Click &quot;Add Command&quot; to create one</p>
          </div>
        ) : (
          commands.map((command) => (
            <CommandCard
              key={command.id}
              command={command}
              expanded={expandedId === command.id}
              structNames={structNames}
              onToggle={onToggle}
              focusRow={focusRow}
            />
          ))
        )}
      </div>
    )
  }
  return (
    <div
      role="list"
      aria-label="Commands"
      className="relative m-4"
      style={{ height: listWindow.totalSize }}
    >
      {listWindow.rows.map(({ index, start }) => {
        const command = commands[index]
        return command === undefined ? null : (
          <CommandCard
            key={command.id}
            command={command}
            expanded={expandedId === command.id}
            structNames={structNames}
            onToggle={onToggle}
            position={index + 1}
            setSize={commands.length}
            offset={start}
            measureRef={listWindow.measureRef}
            focusRow={focusRow}
          />
        )
      })}
    </div>
  )
}

interface CommandCardProps extends WindowedRowProps {
  command: PluginCommand
  expanded: boolean
  structNames: string[]
  // Opens or closes the card with this id
  onToggle: (id: string) => void
}

const CommandCard = memo(function CommandCard({
  command,
  expanded,
  structNames,
  onToggle,
  ...place
}: Readonly<CommandCardProps>) {
  const removeCommand = usePluginStore((s) => s.removeCommand)
  const toggle = useCallback(() => {
    onToggle(command.id)
  }, [command.id, onToggle])
  const count = command.args.length
  return (
    <ExpandableCard
      name={command.text || command.name}
      summary={`(${String(count)} arg${count === 1 ? '' : 's'})`}
      expanded={expanded}
      onToggle={toggle}
      onDelete={() => {
        removeCommand(command.id)
      }}
      row={rowElementProps(command.id, place)}
    >
      <CommandDetails command={command} structNames={structNames} />
    </ExpandableCard>
  )
})

function CommandDetails({
  command,
  structNames
}: Readonly<Pick<CommandCardProps, 'command' | 'structNames'>>) {
  const onUpdate = useUpdateCommand(command)
  const id = useId()
  return (
    <div className="border-t border-border p-4 space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor={`${id}-name`}>Command Name</Label>
          <Input
            id={`${id}-name`}
            value={command.name}
            onChange={(event) => {
              onUpdate({ name: event.target.value })
            }}
            placeholder="myCommand"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-text`}>Display Label</Label>
          <Input
            id={`${id}-text`}
            value={command.text}
            onChange={(event) => {
              onUpdate({ text: event.target.value })
            }}
            placeholder="My Command"
          />
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor={`${id}-desc`}>Description</Label>
        <Input
          id={`${id}-desc`}
          value={command.desc}
          onChange={(event) => {
            onUpdate({ desc: event.target.value })
          }}
          placeholder="What this command does"
        />
      </div>

      <CommandArguments command={command} structNames={structNames} />
    </div>
  )
}

function CommandArguments({
  command,
  structNames
}: Readonly<Pick<CommandCardProps, 'command' | 'structNames'>>) {
  const addCommandArg = usePluginStore((s) => s.addCommandArg)
  const updateCommandArg = usePluginStore((s) => s.updateCommandArg)
  const removeCommandArg = usePluginStore((s) => s.removeCommandArg)
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <GroupLabel>Arguments</GroupLabel>
        <Button
          variant="outline"
          size="sm"
          data-testid="command-arg-add"
          onClick={() => {
            addCommandArg(command.id, createEmptyParameter())
          }}
        >
          <Plus className="mr-1 h-3 w-3" />
          Add Argument
        </Button>
      </div>

      {command.args.length === 0 ? (
        <p className="text-sm text-muted-foreground py-2">No arguments defined</p>
      ) : (
        <div className="space-y-2">
          {command.args.map((arg) => (
            <ArgumentRow
              key={arg.id}
              commandId={command.id}
              arg={arg}
              structNames={structNames}
              updateCommandArg={updateCommandArg}
              removeCommandArg={removeCommandArg}
            />
          ))}
        </div>
      )}
    </div>
  )
}

interface ArgumentRowProps {
  commandId: string
  arg: PluginParameter
  structNames: string[]
  updateCommandArg: (commandId: string, argId: string, arg: Partial<PluginParameter>) => void
  removeCommandArg: (commandId: string, argId: string) => void
}

const ArgumentRow = memo(function ArgumentRow({
  commandId,
  arg,
  structNames,
  updateCommandArg,
  removeCommandArg
}: Readonly<ArgumentRowProps>) {
  const { onUpdate, onRemove } = useFieldCallbacks(
    commandId,
    arg.id,
    updateCommandArg,
    removeCommandArg
  )
  const [expanded, setExpanded] = useState(false)

  return (
    <div className="rounded border border-border bg-background p-2">
      <FieldRowHeader
        param={arg}
        onUpdate={onUpdate}
        types={ARG_TYPES}
        namePlaceholder="argName"
        expanded={expanded}
        onToggle={() => {
          setExpanded(!expanded)
        }}
        onRemove={onRemove}
      />

      {expanded && <ArgumentDetails param={arg} structNames={structNames} onUpdate={onUpdate} />}
    </div>
  )
})

function ArgumentDetails({
  param,
  structNames,
  onUpdate
}: FieldProps & Readonly<Pick<ArgumentRowProps, 'structNames'>>) {
  const defaultId = useId()
  return (
    <div className="mt-2 grid grid-cols-2 gap-2 pl-8">
      <FieldTextInput
        label="Display Label"
        value={param.text}
        placeholder="Argument Label"
        onChange={(value) => {
          onUpdate({ text: value })
        }}
      />
      <div className="space-y-1">
        <Label htmlFor={defaultId} className="text-xs">
          Default Value
        </Label>
        <FieldDefaultInput id={defaultId} param={param} onUpdate={onUpdate} />
      </div>
      <FieldTextInput
        label="Description"
        value={param.desc}
        placeholder="Argument description"
        className="col-span-2"
        onChange={(value) => {
          onUpdate({ desc: value })
        }}
      />

      <TypeFields
        param={param}
        onUpdate={onUpdate}
        structNames={structNames}
        compact
        className="col-span-2"
      />

      {/* Boolean-specific: @on/@off labels */}
      {param.type === 'boolean' && <BooleanLabelFields param={param} onUpdate={onUpdate} />}

      {/* Number-specific: min, max, decimals */}
      {param.type === 'number' && (
        <NumberLimitInputs
          param={param}
          onUpdate={onUpdate}
          decimalsClassName="col-span-2 space-y-1"
        />
      )}

      {/* File-specific: directory */}
      {param.type === 'file' && (
        <FieldTextInput
          label="Directory"
          value={param.dir ?? ''}
          placeholder="img/pictures"
          className="col-span-2"
          onChange={(value) => {
            onUpdate({ dir: value || undefined })
          }}
        />
      )}
    </div>
  )
}

function BooleanLabelFields({ param, onUpdate }: FieldProps) {
  return (
    <>
      <FieldTextInput
        label="On Label"
        value={param.onLabel ?? ''}
        placeholder="ON"
        onChange={(value) => {
          onUpdate({ onLabel: value || undefined })
        }}
      />
      <FieldTextInput
        label="Off Label"
        value={param.offLabel ?? ''}
        placeholder="OFF"
        onChange={(value) => {
          onUpdate({ offLabel: value || undefined })
        }}
      />
    </>
  )
}
