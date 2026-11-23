export type Provider = 'deepai'

export const PROVIDERS: { name: Provider; base: string }[] = [{ name: 'deepai', base: 'https://api.deepai.org' }]

export const CHAT_ENDPOINT = `${PROVIDERS[0].base}/hacking_is_a_serious_crime`

export const DEFAULT_MODEL = 'standard'

export const MODELS: { id: string; label: string }[] = [
  { id: 'standard', label: 'Standard' },
  { id: 'gpt-6-luna', label: 'GPT-6 Luna' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
  { id: 'gemma-4', label: 'Gemma 4' },
  { id: 'glm-5.3-flash', label: 'GLM 5.3 Flash' },
  { id: 'qwen-3.8-flash', label: 'Qwen 3.8 Flash' },
  { id: 'tencent-hy3', label: 'Tencent Hy3' },
]

const knownModel = (id: string) => MODELS.some((item) => item.id === id)

const disabledModels = new Set<string>()
let activeDefaultModel = DEFAULT_MODEL

export const isModelEnabled = (id: string) => !disabledModels.has(id)

export const setModelEnabled = (id: string, enabled: boolean) => {
  if (!knownModel(id)) return false
  if (enabled) disabledModels.delete(id)
  else {
    disabledModels.add(id)
    if (activeDefaultModel === id) {
      const next = MODELS.find((item) => item.id !== id && !disabledModels.has(item.id))
      if (next) activeDefaultModel = next.id
    }
  }
  return true
}

export const getDefaultModel = () =>
  isModelEnabled(activeDefaultModel) ? activeDefaultModel : MODELS.find((item) => isModelEnabled(item.id))?.id ?? activeDefaultModel

export const setDefaultModel = (id: string) => {
  if (!knownModel(id)) return false
  disabledModels.delete(id)
  activeDefaultModel = id
  return true
}

const BACKUP_MODELS = ['standard']

const DOWN_MS = 5 * 60_000
const downUntil = new Map<string, number>()

export const isDown = (model: string) => (downUntil.get(model) ?? 0) > Date.now()

export const markDown = (model: string) => downUntil.set(model, Date.now() + DOWN_MS)

export const downModels = () => [...downUntil].filter(([, until]) => until > Date.now()).map(([model]) => model)

export const backupFor = (model: string) => BACKUP_MODELS.find((id) => id !== model && !isDown(id))
