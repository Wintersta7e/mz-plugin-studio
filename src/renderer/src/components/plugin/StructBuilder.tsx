import { memo, useCallback, useId, useRef, useState, type RefObject } from 'react'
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
  rowElementProps,
  useFieldCallbacks,
  useFocusedRow,
  useListWindow,
  type FieldProps,
  type RowSizes,
  type WindowedRowProps
} from './EditorParts'
import { VIRTUALIZE_ABOVE } from '../../lib/list-window'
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
  const viewportRef = useRef<HTMLDivElement>(null)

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

      <ScrollArea className="flex-1" viewportRef={viewportRef}>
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
                viewportRef={viewportRef}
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
  // The viewport the struct list scrolls in, which a long field list reads
  viewportRef: RefObject<HTMLDivElement | null>
}

function StructCard({
  struct,
  expanded,
  onToggle,
  structNames,
  viewportRef
}: Readonly<StructCardProps>) {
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
      <StructDetails struct={struct} structNames={structNames} viewportRef={viewportRef} />
    </ExpandableCard>
  )
}

function StructDetails({
  struct,
  structNames,
  viewportRef
}: Readonly<Pick<StructCardProps, 'struct' | 'structNames' | 'viewportRef'>>) {
  const updateStruct = usePluginStore((s) => s.updateStruct)
  const addStructParam = usePluginStore((s) => s.addStructParam)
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

        <FieldList struct={struct} structNames={structNames} viewportRef={viewportRef} />
      </div>
    </div>
  )
}

// A field row's height before it is measured: a closed row, and the space `space-y-2` leaves
const FIELD_SIZES: RowSizes = { estimate: 50, gap: 8 }

/**
The fields open in a struct, newest last. A set the list holds rather than each row, so a row
that leaves a long list's window and comes back is still open
*/
function useOpenFields() {
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(() => new Set())
  const toggleField = useCallback((id: string) => {
    setOpenIds((previous) => {
      const next = new Set(previous)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }, [])
  return { openIds, toggleField }
}

/**
A struct's field rows; above `VIRTUALIZE_ABOVE` fields only those in view, the most recently
opened ones and the one holding focus mount
*/
function FieldList({
  struct,
  structNames,
  viewportRef
}: Readonly<Pick<StructCardProps, 'struct' | 'structNames' | 'viewportRef'>>) {
  const updateStructParam = usePluginStore((s) => s.updateStructParam)
  const removeStructParam = usePluginStore((s) => s.removeStructParam)
  const { openIds, toggleField } = useOpenFields()
  const { focusedId, focusRow } = useFocusedRow()
  const listRef = useRef<HTMLDivElement>(null)
  const fields = struct.parameters
  const listWindow = useListWindow(
    fields,
    viewportRef,
    [focusedId, ...[...openIds].toReversed()],
    FIELD_SIZES,
    listRef
  )
  if (fields.length === 0) {
    return <p className="text-sm text-muted-foreground py-2">No fields defined</p>
  }
  const rowProps = (param: PluginParameter): StructParamRowProps => ({
    structId: struct.id,
    param,
    structNames,
    isExpanded: openIds.has(param.id),
    toggleField,
    updateStructParam,
    removeStructParam,
    focusRow
  })
  if (fields.length <= VIRTUALIZE_ABOVE) {
    return (
      <div className="space-y-2">
        {fields.map((param) => (
          <StructParamRow key={param.id} {...rowProps(param)} />
        ))}
      </div>
    )
  }
  return (
    <div
      ref={listRef}
      role="list"
      aria-label="Fields"
      className="relative"
      style={{ height: listWindow.totalSize }}
    >
      {listWindow.rows.map(({ index, start }) => {
        const param = fields[index]
        return param === undefined ? null : (
          <StructParamRow
            key={param.id}
            {...rowProps(param)}
            position={index + 1}
            setSize={fields.length}
            offset={start}
            measureRef={listWindow.measureRef}
          />
        )
      })}
    </div>
  )
}

interface StructParamRowProps extends WindowedRowProps, Pick<StructCardProps, 'structNames'> {
  structId: string
  param: PluginParameter
  isExpanded: boolean
  // Opens or closes the field row with this id
  toggleField: (id: string) => void
  updateStructParam: (structId: string, paramId: string, param: Partial<PluginParameter>) => void
  removeStructParam: (structId: string, paramId: string) => void
}

const StructParamRow = memo(function StructParamRow({
  structId,
  param,
  structNames,
  isExpanded,
  toggleField,
  updateStructParam,
  removeStructParam,
  ...place
}: Readonly<StructParamRowProps>) {
  const { onUpdate, onRemove } = useFieldCallbacks(
    structId,
    param.id,
    updateStructParam,
    removeStructParam
  )

  return (
    <div
      className="rounded border border-border bg-background p-2"
      {...rowElementProps(param.id, place)}
    >
      <FieldRowHeader
        param={param}
        onUpdate={onUpdate}
        types={PARAM_TYPES}
        namePlaceholder="fieldName"
        expanded={isExpanded}
        onToggle={() => {
          toggleField(param.id)
        }}
        onRemove={onRemove}
      />

      {isExpanded && (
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
