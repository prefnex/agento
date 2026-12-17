import env from '#start/env'

/*
|--------------------------------------------------------------------------
| Keys configuration
|--------------------------------------------------------------------------
|
| Where the master key lives is chosen at install time (ENC-02): `file`
| (the default) reads it from MASTER_KEY_PATH, `env` reads the base64
| MASTER_KEY. The chosen provider's setting is required and validated at
| boot by KeysProvider (OPS-05); the unused provider's setting may be unset.
|
*/

const keysConfig = {
  provider: env.get('KEY_PROVIDER') ?? 'file',
  masterKeyPath: env.get('MASTER_KEY_PATH'),
  masterKey: env.get('MASTER_KEY')?.release(),
}

export type KeysConfig = typeof keysConfig

export default keysConfig
