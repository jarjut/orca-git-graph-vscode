/** A repository's own settings, and what follows from them. Shared by the worker and the frame. */

export type IssueLink = { regex: string; url: string }
export type PrConfig = {
  provider: string
  template: string
  hostRootUrl: string
  sourceRemote: string
  sourceOwner: string
  sourceRepo: string
  destOwner: string
  destRepo: string
  /** Only GitLab's custom templates use it. */
  destProjectId: string
  destBranch: string
}
/** A missing key inherits from the layer below; `false` for a link or PR setup switches it off. */
export type RepoConfig = {
  showTags?: boolean
  showStashes?: boolean
  includeReflogs?: boolean
  firstParent?: boolean
  issue?: IssueLink | false
  pr?: PrConfig | false
}

export const BUILTIN = {
  bitbucket: '$1/$2/$3/pull-requests/new?source=$2/$3::$4&dest=$5/$6::$8',
  github: '$1/$5/$6/compare/$8...$2:$4',
  gitlab: '$1/$2/$3/-/merge_requests/new?merge_request[source_branch]=$4&merge_request[target_branch]=$8'
}

/** A repeated group that repeats inside, such as `(a+)+`: the usual way to hang a browser. */
export const NESTED = /\([^()]*(?:[+*]|\{\d+,\d*\})[^()]*\)(?:[+*]|\{\d+,)/

/**
 * For a pattern anyone may have committed, run on every drawn row: no repeated group, no back
 * reference, and at most two open repeats. That rules out runs that take seconds on one line.
 */
function quick(regex: string): boolean {
  if (/\\[1-9]|\\k</.test(regex)) return false
  const bare = regex.replace(/\\./g, '_').replace(/\[[^\]]*\]/g, '_')
  return !/\)(?:[*+]|\{)/.test(bare) && (bare.match(/[*+]|\{\d*,/g)?.length ?? 0) <= 2
}

export function webUrl(value: string): boolean {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol)
  } catch {
    return false
  }
}

const text = (value: unknown, max = 500): value is string => typeof value === 'string' && value.length <= max && !/[\s\x00-\x1f]/.test(value)

function cleanIssue(value: any): IssueLink | undefined {
  const { regex, url } = value ?? {}
  if (typeof regex !== 'string' || !regex || regex.length > 200 || !quick(regex) || !text(url) || !webUrl(url)) return
  try {
    // A pattern that matches nothing at all would link every gap between letters.
    if (new RegExp(regex).test('')) return
  } catch {
    return
  }
  return { regex, url }
}

const PR_FIELDS = ['hostRootUrl', 'sourceRemote', 'sourceOwner', 'sourceRepo', 'destOwner', 'destRepo', 'destProjectId', 'destBranch'] as const

function cleanPr(value: any): PrConfig | undefined {
  const { provider, template } = value ?? {}
  if (typeof provider !== 'string' || !provider || provider.length > 100) return
  // Everything must go to the host the person can see: nothing may be glued onto it.
  if (!text(template, 1000) || !template.startsWith('$1/')) return
  if (!PR_FIELDS.every((field) => text(value[field])) || !webUrl(value.hostRootUrl)) return
  const host = new URL(value.hostRootUrl)
  if (host.username || host.password) return
  return Object.fromEntries([['provider', provider], ['template', template], ...PR_FIELDS.map((f) => [f, value[f]])]) as PrConfig
}

/** Keeps only known, well formed values. The input may come from a file anyone committed. */
export function cleanConfig(value: unknown): RepoConfig {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const out: RepoConfig = {}
  for (const key of ['showTags', 'showStashes', 'includeReflogs', 'firstParent'] as const) {
    if (typeof raw[key] === 'boolean') out[key] = raw[key] as boolean
  }
  const issue = raw.issue === false ? false : cleanIssue(raw.issue)
  if (issue !== undefined) out.issue = issue
  const pr = raw.pr === false ? false : cleanPr(raw.pr)
  if (pr !== undefined) out.pr = pr
  return out
}

export const mergeConfig = (...layers: RepoConfig[]): RepoConfig => Object.assign({}, ...layers)

/** `web` is where the repository's website is: a web remote's own address, else https on its host. */
export function parseRemote(url: string): { web: string; owner: string; repo: string } | null {
  const match = /^(?:(https?|ssh|git):\/\/(?:[^@/]*@)?([^/:]+)(:\d+)?\/|[^@/]+@([^/:]+):)(.+?)\/([^/]+?)(?:\.git)?\/?$/.exec(url)
  if (!match) return null
  const [, scheme, fromUrl, port, fromScp, owner, repo] = match
  // `ssh.` hosts and ssh ports serve git only; the website is the name without them.
  const web = scheme === 'http' || scheme === 'https'
    ? `${scheme}://${fromUrl}${port ?? ''}`
    : `https://${(fromUrl ?? fromScp).replace(/^ssh\./, '')}`
  return { web, owner, repo }
}

/** A lone half of a surrogate pair would make `encodeURIComponent` throw. */
export const component = (value: string) => encodeURIComponent(value.replace(/\p{Surrogate}/gu, '\uFFFD'))

const encode = (value: string) => component(value).replace(/%2F/gi, '/').replace(/%3A/gi, ':')

/** The page that opens a pull request for `branch`, or null when it would not be a web page. */
export function prUrl(pr: PrConfig, branch: string): string | null {
  const values = [
    pr.hostRootUrl.replace(/\/+$/, ''),
    ...[pr.sourceOwner, pr.sourceRepo, branch, pr.destOwner, pr.destRepo, pr.destProjectId, pr.destBranch].map(encode)
  ]
  const url = pr.template.replace(/\$([1-8])/g, (_, n) => values[Number(n) - 1])
  return webUrl(url) ? url : null
}
