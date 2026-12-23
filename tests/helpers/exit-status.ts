import type { SpawnSyncReturns } from 'node:child_process'

/**
How a child process ended, as Node reports it: its exit code, or none when a signal ended it
*/
export type ExitStatus = SpawnSyncReturns<string>['status']
