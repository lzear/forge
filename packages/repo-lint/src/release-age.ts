import {
  matchesPackage,
  MIN_RELEASE_AGE_DAYS,
  OWN_PACKAGES,
  type PackageManagerName,
} from './update.ts'

type ReleaseAgeSetting = {
  file: string
  key: string
  /**
  the key's units per day
  */
  perDay: number
  /**
  lists the packages that skip the gate
  */
  exemptKey: string
}

/**
Where each package manager sets its minimum release age.
*/
export const RELEASE_AGE: Record<PackageManagerName, ReleaseAgeSetting> = {
  bun: {
    file: 'bunfig.toml',
    key: 'minimumReleaseAge',
    perDay: 86_400,
    exemptKey: 'minimumReleaseAgeExcludes',
  },
  npm: {
    file: '.npmrc',
    key: 'min-release-age',
    perDay: 1,
    exemptKey: 'min-release-age-exclude',
  },
  pnpm: {
    file: 'pnpm-workspace.yaml',
    key: 'minimumReleaseAge',
    perDay: 1440,
    exemptKey: 'minimumReleaseAgeExclude',
  },
  yarn: {
    file: '.yarnrc.yml',
    key: 'npmMinimalAgeGate',
    perDay: 1440,
    exemptKey: 'npmPreapprovedPackages',
  },
}

// Bun takes exact names only
const SCOPE_PACKAGES = [
  '@lzear/configs',
  '@lzear/eslint-config',
  '@lzear/forge',
  '@lzear/repo-lint',
]

/**
The entries letting forge's own packages skip `pm`'s gate.
*/
export const ownExemptions = (pm: PackageManagerName): string[] =>
  pm === 'bun'
    ? [...SCOPE_PACKAGES, ...OWN_PACKAGES.filter((name) => !name.includes('*'))]
    : OWN_PACKAGES

/**
The `wanted` entries that `exempt` doesn't cover, each once.
*/
export const missingExemptions = (
  exempt: string[],
  wanted: string[],
  pm: PackageManagerName,
): string[] => {
  const covered = [...exempt]
  for (const name of wanted) {
    const isCovered = covered.some((entry) =>
      pm === 'bun' ? entry === name : matchesPackage(name, entry),
    )
    if (!isCovered) covered.push(name)
  }
  return covered.slice(exempt.length)
}

/**
The line setting forge's gate.
*/
export const releaseAgeLine = (pm: PackageManagerName): string => {
  const { key, perDay } = RELEASE_AGE[pm]
  if (pm === 'yarn') return `${key}: ${MIN_RELEASE_AGE_DAYS}d`
  const separator = { bun: ' = ', npm: '=', pnpm: ': ' }[pm]
  return `${key}${separator}${MIN_RELEASE_AGE_DAYS * perDay}`
}

/**
Whether `config` sets `key`.
*/
export const hasSetting = (config: string, key: string): boolean =>
  new RegExp(String.raw`^${key}(?:\[\])?\s*[=:]`, 'm').test(config)

/**
`config` with `pm`'s gate line replacing the key's, else added (to
bunfig.toml's `[install]`).
*/
export const withReleaseAge = (
  config: string,
  pm: PackageManagerName,
): string => {
  const { key } = RELEASE_AGE[pm]
  const line = releaseAgeLine(pm)
  const existing = new RegExp(String.raw`^${key}\s*[=:].*$`, 'm')
  if (existing.test(config)) return config.replace(existing, () => line)
  const install = /^\[install\][ \t]*$/m
  if (pm === 'bun' && install.test(config))
    return config.replace(install, (header) => `${header}\n${line}`)
  const block = pm === 'bun' ? `[install]\n${line}\n` : `${line}\n`
  if (config.trim() === '') return block
  return `${config.trimEnd()}\n${pm === 'bun' ? '\n' : ''}${block}`
}

const unquote = (entry: string): string =>
  entry.trim().replaceAll(/^['"]|['"]$/g, '')

/**
The packages `config` lets skip `pm`'s gate.
*/
export const exemptionsIn = (
  config: string,
  pm: PackageManagerName,
): string[] => {
  const { exemptKey } = RELEASE_AGE[pm]
  if (pm === 'npm')
    return config
      .split('\n')
      .filter((line) => hasSetting(line, exemptKey))
      .map((line) => unquote(line.slice(line.indexOf('=') + 1)))
  const list = config
    .replaceAll(/#.*/g, '')
    .split(new RegExp(String.raw`^${exemptKey}\s*[=:]`, 'm'))[1]
    ?.trimStart()
  if (!list) return []
  if (list.startsWith('['))
    return list
      .slice(1, list.indexOf(']'))
      .split(',')
      .map((entry) => unquote(entry))
      .filter(Boolean)
  const lines = list.split('\n').map((line) => line.trim())
  const end = lines.findIndex((line) => line && !line.startsWith('- '))
  return lines
    .slice(0, end === -1 ? undefined : end)
    .filter(Boolean)
    .map((line) => unquote(line.slice(2)))
}

/**
`config`, which sets `pm`'s gate, with `names` added to the packages that skip
it: to the list when there is one, else under the gate.
*/
export const withExemptions = (
  config: string,
  pm: PackageManagerName,
  names: string[],
): string => {
  if (names.length === 0) return config
  const { key, exemptKey } = RELEASE_AGE[pm]
  const quoted = names.map((name) => `"${name}"`)
  const gate = new RegExp(String.raw`^${key}\s*[=:].*$`, 'm')
  const addUnderGate = (block: string): string =>
    config.replace(gate, (line) => `${line}\n${block}`)
  // one line per entry, so more lines extend the list
  if (pm === 'npm')
    return addUnderGate(
      names.map((name) => `${exemptKey}[]=${name}`).join('\n'),
    )
  const inline = new RegExp(
    String.raw`^(${exemptKey}\s*[=:]\s*\[)(\s*)(\]?)`,
    'm',
  )
  if (inline.test(config))
    return config.replace(
      inline,
      (_, open: string, space: string, close: string) => {
        const separator = `,${space || ' '}`
        const end = close ? space + close : separator
        return open + space + quoted.join(separator) + end
      },
    )
  if (pm === 'bun') return addUnderGate(`${exemptKey} = [${quoted.join(', ')}]`)
  const block = new RegExp(`^${exemptKey}:.*$`, 'm')
  const indent =
    new RegExp(String.raw`^${exemptKey}:.*\n(?:\s*#.*\n)*([ \t]*)- `, 'm').exec(
      config,
    )?.[1] ?? '  '
  const items = quoted.map((name) => `${indent}- ${name}`).join('\n')
  return block.test(config)
    ? config.replace(block, (line) => `${line}\n${items}`)
    : addUnderGate(`${exemptKey}:\n${items}`)
}
