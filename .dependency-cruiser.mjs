// Module boundaries between the Electron processes, the shared code and the tooling trees.
export default {
  forbidden: [
    {
      // A cycle closed only by a type import is erased at build time and never runs.
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true, viaOnly: { dependencyTypesNot: ['type-only'] } }
    },
    {
      name: 'renderer-not-to-main',
      severity: 'error',
      from: { path: '^src/renderer/' },
      to: { path: '^src/main/' }
    },
    {
      name: 'renderer-not-to-preload',
      severity: 'error',
      from: { path: '^src/renderer/' },
      to: { path: '^src/preload/' }
    },
    {
      name: 'main-not-to-renderer',
      severity: 'error',
      from: { path: '^src/main/' },
      to: { path: '^src/renderer/' }
    },
    {
      name: 'main-not-to-preload',
      severity: 'error',
      from: { path: '^src/main/' },
      to: { path: '^src/preload/' }
    },
    {
      name: 'shared-is-leaf',
      severity: 'error',
      from: { path: '^src/shared/' },
      to: { path: '^src/(main|renderer|preload)/' }
    },
    {
      name: 'preload-not-to-renderer-or-main',
      severity: 'error',
      from: { path: '^src/preload/' },
      to: { path: '^src/(renderer|main)/' }
    },
    {
      name: 'src-not-to-tests-tools-scripts-e2e',
      severity: 'error',
      from: { path: '^src/' },
      to: { path: '^(tests|tools|scripts|e2e)/' }
    },
    {
      // A category module's templates are read through the registry, which lists each id once.
      name: 'templates-through-registry',
      severity: 'error',
      from: { pathNot: String.raw`^src/renderer/src/lib/generator/templates/index\.ts$` },
      to: {
        path: String.raw`^src/renderer/src/lib/generator/templates/(?!index|types|values)[^/]+\.ts$`
      }
    },
    {
      // Generated output depends only on its input, so the generator reads no store, component,
      // Electron or logging module, and runs the same in either process and under node.
      name: 'generator-is-process-neutral',
      severity: 'error',
      from: { path: '^src/renderer/src/lib/generator/' },
      to: {
        pathNot: [
          '^src/renderer/src/lib/generator/',
          '^src/shared/',
          '^src/renderer/src/types/',
          String.raw`^src/renderer/src/data/mz-classes\.json$`,
          'node_modules/acorn/'
        ]
      }
    },
    {
      // A client on this computer reaches files only as the app's own page does, through the checked
      // IPC channels, so nothing the MCP endpoint imports, however far away, may touch the disk.
      name: 'mcp-through-wrapper',
      severity: 'error',
      from: { path: '^src/main/mcp/' },
      to: {
        reachable: true,
        path: [
          '^src/main/ipc/',
          String.raw`^src/main/(?:file-access|atomic-write)\.ts$`,
          '^src/main/services/',
          '^(?:node:)?(?:fs|fs/promises|child_process)$'
        ]
      }
    },
    {
      name: 'no-orphans',
      severity: 'error',
      from: { orphan: true, pathNot: String.raw`\.d\.ts$` },
      to: {}
    },
    {
      name: 'not-to-unresolvable',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true }
    },
    {
      name: 'no-undeclared-package',
      severity: 'error',
      from: {},
      to: { dependencyTypes: ['npm-no-pkg', 'npm-unknown'] }
    }
  ],
  options: {
    // The data allow-list: fixtures, goldens and screenshots are read as data, never as modules.
    exclude: { path: ['^tests/fixtures/', '^tests/golden/__golden__/', '^e2e/__screenshots__/'] },
    doNotFollow: { path: ['node_modules'] },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.test.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      mainFields: ['module', 'main', 'types', 'typings']
    }
  }
}
