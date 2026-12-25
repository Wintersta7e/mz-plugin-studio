// The fields a code template is filled in by: the template dialog shows them to the user, and the MCP
// server lists them for a client

// One choice of a select field
interface TemplateFieldOption {
  value: string
  label: string
  group?: string // For grouped dropdowns
  description?: string
}

// Template field types for the form
export interface TemplateField {
  id: string
  label: string
  type: 'text' | 'select' | 'number' | 'boolean' | 'class-select' | 'method-select' | 'key-select'
  options?: readonly TemplateFieldOption[]
  default?: string | number | boolean
  dependsOn?: { field: string; value: unknown } // Conditional display
  required?: boolean
  placeholder?: string
  help?: string
  group?: string // For grouping fields visually
}
