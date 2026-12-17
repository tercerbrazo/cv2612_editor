// The result every diagnostic shows: a measured title, the numbers, and what to do.
export type Verdict<
  Kind extends string = string,
  Remedy extends string = string,
> = {
  kind: Kind
  ok: boolean
  title: string
  // one line naming the most likely cause; empty when ok
  cause: string
  evidence: string[]
  todo: string[]
  remedies: Remedy[]
}

// where the expected error comes from, each part in cents
export type Budget = { label: string; cents: number }[]
