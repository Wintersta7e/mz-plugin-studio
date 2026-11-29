import { memo, useId, useState } from 'react'
import { Plus } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { GroupLabel, Label } from '../ui/label'
import { ScrollArea } from '../ui/scroll-area'
import { usePluginStore } from '../../stores'
import {
  createEmptyStruct,
  createEmptyParameter,
  type PluginStruct,
  type PluginParameter,
  type ParamType
} from '../../types/plugin'
import { RAW_MODE_HEADER_READ_ONLY_NOTICE, useIsHeaderReadOnly } from '../../lib/raw-mode'
import {
  ExpandableCard,
  FieldDefaultInput,
  FieldRowHeader,
  FieldTextInput,
  NumberLimitInputs,
  useFieldCallbacks,
  type FieldProps
} from './EditorParts'
import { GAME_DATA_TYPES } from './param-types'
import { TypeFields } from './TypeFields'

const PARAM_TYPES: { value: ParamType; label: string }[] = [
  { value: 'string', label: 'String' },
  { value: 'number', label: 'Number' },
  { value: 'boolean', label: 'Boolean' },
  { value: 'color', label: 'Color' },
  { value: 'hidden', label: 'Hidden' },
  { value: 'text', label: 'Text (Multiline)' },
  { value: 'note', label: 'Note (Multiline)' },
  { value: 'select', label: 'Select' },
  { value: 'combo', label: 'Combo' },
  ...GAME_DATA_TYPES,
  { value: 'map', label: 'Map' },
  { value: 'icon', label: 'Icon' },
  { value: 'file', label: 'File' },
  { value: 'struct', label: 'Struct' },
  { value: 'array', label: 'Array' }
]

export function StructBuilder() {
  const structs = usePluginStore((s) => s.plugin.structs)
  // Compared item by item: an edit inside a struct keeps the same array while no name changes,
  // so the field rows it reaches stay unrendered
  const structNames = usePluginStore(useShallow((s) => s.plugin.structs.map(({ name }) => name)))
  const addStruct = usePluginStore((s) => s.addStruct)

  const [expandedId, setExpandedId] = useState<string | null>(null)
  const isHeaderReadOnly = useIsHeaderReadOnly()

  const handleAddStruct = () => {
    const struct = createEmptyStruct(structs.map((s) => s.name))
    addStruct(struct)
    setExpandedId(struct.id)
  }

  return (
    <fieldset
      disabled={isHeaderReadOnly}
      title={isHeaderReadOnly ? RAW_MODE_HEADER_READ_ONLY_NOTICE : undefined}
      className="flex h-full min-w-0 flex-col"
    >
      <div className="flex items-center justify-between border-b border-border p-4">
        <h2 className="text-lg font-semibold">Structs</h2>
        <Button size="sm" onClick={handleAddStruct}>
          <Plus className="mr-1 h-4 w-4" />
          Add Struct
        </Button>
      </div>
      {isHeaderReadOnly && (
        <p className="px-4 pt-2 text-sm text-muted-foreground">
          {RAW_MODE_HEADER_READ_ONLY_NOTICE}
        </p>
      )}

      <ScrollArea className="flex-1">
        <div className="space-y-2 p-4">
          {structs.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center text-muted-foreground">
              <p>No structs defined</p>
              <p className="text-sm">Click &quot;Add Struct&quot; to create one</p>
            </div>
          ) : (
            structs.map((struct) => (
              <StructCard
                key={struct.id}
                struct={struct}
                expanded={expandedId === struct.id}
                onToggle={() => {
                  setExpandedId(expandedId === struct.id ? null : struct.id)
                }}
                structNames={structNames}
              />
            ))
          )}
        </div>
      </ScrollArea>
    </fieldset>
  )
}

interface StructCardProps {
  struct: PluginStruct
  expanded: boolean
  onToggle: () => void
  // The names of every struct of the plugin, for a field's struct type
  structNames: string[]
}

function StructCard({ struct, expanded, onToggle, structNames }: Readonly<StructCardProps>) {
  const removeStruct = usePluginStore((s) => s.removeStruct)
  const count = struct.parameters.length
  return (
    <ExpandableCard
      name={struct.name}
      summary={`(${String(count)} field${count === 1 ? '' : 's'})`}
      expanded={expanded}
      onToggle={onToggle}
      onDelete={() => {
        removeStruct(struct.id)
      }}
    >
      <StructDetails struct={struct} structNames={structNames} />
    </ExpandableCard>
  )
}

function StructDetails({
  struct,
  structNames
}: Readonly<Pick<StructCardProps, 'struct' | 'structNames'>>) {
  const updateStruct = usePluginStore((s) => s.updateStruct)
  const addStructParam = usePluginStore((s) => s.addStructParam)
  const updateStructParam = usePluginStore((s) => s.updateStructParam)
  const removeStructParam = usePluginStore((s) => s.removeStructParam)
  const nameId = useId()
  return (
    <div className="border-t border-border p-4 space-y-4">
      <div className="space-y-2">
        <Label htmlFor={nameId}>Struct Name</Label>
        <Input
          id={nameId}
          value={struct.name}
          onChange={(event) => {
            updateStruct(struct.id, { name: event.target.value })
          }}
          placeholder="StructName"
        />
      </div>

      {/* Parameters */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <GroupLabel>Fields</GroupLabel>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              addStructParam(struct.id, createEmptyParameter())
            }}
          >
            <Plus className="mr-1 h-3 w-3" />
            Add Field
          </Button>
        </div>

        {struct.parameters.length === 0 ? (
          <p className="text-sm text-muted-foreground py-2">No fields defined</p>
        ) : (
          <div className="space-y-2">
            {struct.parameters.map((param) => (
              <StructParamRow
                key={param.id}
                structId={struct.id}
                param={param}
                structNames={structNames}
                updateStructParam={updateStructParam}
                removeStructParam={removeStructParam}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

interface StructParamRowProps extends Pick<StructCardProps, 'structNames'> {
  structId: string
  param: PluginParameter
  updateStructParam: (structId: string, paramId: string, param: Partial<PluginParameter>) => void
  removeStructParam: (structId: string, paramId: string) => void
}

const StructParamRow = memo(function StructParamRow({
  structId,
  param,
  structNames,
  updateStructParam,
  removeStructParam
}: Readonly<StructParamRowProps>) {
  const { onUpdate, onRemove } = useFieldCallbacks(
    structId,
    param.id,
    updateStructParam,
    removeStructParam
  )
  const [expanded, setExpanded] = useState(false)

  return (
    <div className="rounded border border-border bg-background p-2">
      <FieldRowHeader
        param={param}
        onUpdate={onUpdate}
        types={PARAM_TYPES}
        namePlaceholder="fieldName"
        expanded={expanded}
        onToggle={() => {
          setExpanded(!expanded)
        }}
        onRemove={onRemove}
      />

      {expanded && (
        <StructParamDetails param={param} onUpdate={onUpdate} structNames={structNames} />
      )}
    </div>
  )
})

function StructParamDetails({
  param,
  onUpdate,
  structNames
}: FieldProps & Readonly<Pick<StructParamRowProps, 'structNames'>>) {
  const defaultId = useId()
  return (
    <div className="mt-2 space-y-3 pl-8">
      <div className="grid grid-cols-2 gap-2">
        <FieldTextInput
          label="Display Label"
          value={param.text}
          placeholder="Field Label"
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
      </div>

      <FieldTextInput
        label="Description"
        value={param.desc}
        placeholder="Field description"
        onChange={(value) => {
          onUpdate({ desc: value })
        }}
      />

      {/* Number-specific fields */}
      {param.type === 'number' && (
        <div className="grid grid-cols-3 gap-2">
          <NumberLimitInputs param={param} onUpdate={onUpdate} />
        </div>
      )}

      <TypeFields param={param} onUpdate={onUpdate} structNames={structNames} compact />

      {/* File directory */}
      {param.type === 'file' && (
        <FieldTextInput
          label="Directory (relative to project)"
          value={param.dir ?? ''}
          placeholder="img/pictures"
          onChange={(value) => {
            onUpdate({ dir: value })
          }}
        />
      )}
    </div>
  )
}
