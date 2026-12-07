import { runSourcePlugin } from '@antumi/plugin-sdk'
import manifest from '../manifest.json' with { type: 'json' }
import { planeSource } from './plane-source.js'

runSourcePlugin({ manifest, sources: [planeSource()] })
