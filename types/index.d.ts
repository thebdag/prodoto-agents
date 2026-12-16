export type Size = 'small' | 'standard' | 'high-risk'

export type Stage = 'intent' | 'prd' | 'plan' | 'build' | 'verify' | 'ship' | 'done'

/** One of the seven readiness checks, as it stands now. */
export type CheckResult = {
  id: number
  title: string
  ok: boolean
  waived: boolean
  problems: string[]
}

/** What the advocate and adversary agents came back with. */
export type ReviewView = {
  gate: string
  ok: boolean
  problem: string
  proven: number
  found: number
  fixed: number
}

/** A check command and whether its last recorded run passed on the code as it is. */
export type ProofView = {
  command: string
  label: string
  state: 'passed' | 'stale' | 'failed' | 'not run' | 'by hand'
}

export type FeatureView = {
  name: string
  title: string
  size: Size
  stage: Stage
  isLocked: boolean
  lockReason: string
  checks: CheckResult[]
  ready: number
  reviews: ReviewView[]
  proofs: ProofView[]
  tasks: { id: string; title: string; isProven: boolean }[]
  stops: string[]
  surprises: string[]
  waiting: string
  next: string
}

export type Snapshot = {
  isProject: boolean
  isGated: boolean
  problem: string
  feature: FeatureView | null
  others: { name: string; stage: Stage; note: string }[]
}

declare module 'claude-code' {
  interface PluginState {
    prodoto: { snapshot: Shaped<Snapshot> }
  }
}
