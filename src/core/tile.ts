import { OverscaledTileID } from './tile_id'
import Actor from '../data/message/actor'
import { createTexture2D } from '../util/glLib'
import { Cancelable } from '../data/types'
import { mat4 } from 'gl-matrix'
import ezStore from './store'

type TileStatus = 'ready' | 'loading' | 'loaded' | 'error' | 'aborted'
const EXTENT = 8192

export class Tile {
    status: TileStatus

    width: number
    height: number
    size: number
    overscaledTileID: OverscaledTileID
    // gpuTexture: GPUTexture | null
    textureIndex: number        // 记录tile在lru中的索引状态，不代表当前实际索引状态
    currentTextureIndex: number // 当前实际索引状态，纹理写入前是父亲的，写入后等于textureIndex（优化空间巨大）
    parentTile: Tile | null = null
    u_topLeft: [number, number]
    u_scale: number

    _cancel: Cancelable | null = null
    _actor: Actor | null = null
    gl: WebGL2RenderingContext | null = null
    gpuDevice: GPUDevice | null = null

    constructor(overscaledTileID: OverscaledTileID, size: number = 512) {
        this.overscaledTileID = overscaledTileID
        this.width = 1
        this.height = 1
        this.size = size
        this.u_topLeft = [0, 0]
        this.u_scale = 1
        this.textureIndex = -1
        this.currentTextureIndex = -1
        this.status = 'ready'
        this.gl = ezStore.get<WebGL2RenderingContext>('gl')
        this.gpuDevice = ezStore.get<GPUDevice>('gpuDevice')
    }

    injectParentTile(parentTextureIndex: number, tl: [number, number], scale: number) {
        // injectParentTile(parent: Tile, tl: [number, number], scale: number) {
        // if (parent.status === 'loaded') {
        this.textureIndex = parentTextureIndex
        this.currentTextureIndex = parentTextureIndex
        this.u_topLeft = tl
        this.u_scale = scale
        // }
    }

    get id() {
        return this.overscaledTileID.key.toString()
    }

    get actor(): Actor {
        if (!this._actor) throw new Error('Actor is null')
        return this._actor
    }

    set actor(actor: Actor) {
        this._actor = actor
    }

    get cancel() {
        if (!this._cancel) throw new Error('cancle is not found')
        return this._cancel
    }

    set cancel(cancel: Cancelable) {
        this._cancel = cancel
    }

    load(tileUrl: string, textureAtlas: GPUTexture, textureAtlas2: GPUTexture, textureIndex: number, cb?: () => void) {
        if (this.status === 'loaded') return
        if (this.status === 'loading') return
        if (this.status === 'aborted') return

        this.status = 'loading'
        this.textureIndex = textureIndex
        if (!this.gl) console.warn('tile gl is null')
        if (!this.gpuDevice) console.warn('tile WebGPU device is null')
        let device = this.gpuDevice!
        const url = this.overscaledTileID.canonical.url(tileUrl)
        this.cancel = this.actor.send(
            'loadTile',
            {
                uid: this.overscaledTileID.key,
                url: url,
                zoom: this.overscaledTileID.overscaledZ,
            },
            (err, bitmap: ImageBitmap) => {
                if (err) {
                    this.status = 'error'
                    return
                }

                this.width = bitmap.width
                this.height = bitmap.height

                // TODO: process tile size
                if (this.width !== this.size || this.height !== this.size) {
                    console.warn('tile size is invalid', this.width, this.height)
                    this.status = 'error'
                    return
                }

                let sampleTexture = textureIndex < 64 ? textureAtlas : textureAtlas2
                let localIndex = textureIndex % 64;
                
                const tilesPerRow = 4096 / 512;
                const offsetX = (localIndex % tilesPerRow) * 512;
                const offsetY = Math.floor(localIndex / tilesPerRow) * 512;
                device.queue.copyExternalImageToTexture(
                    { source: bitmap, flipY: false },
                    { texture: sampleTexture, origin: { x: offsetX, y: offsetY } },
                    { width: 512, height: 512 },
                );

                this.u_topLeft = [0.0, 0.0]
                this.u_scale = 1.0
                this.status = 'loaded'

                this.currentTextureIndex = this.textureIndex

                cb && cb()
            },
        )
    }

    unload() {
        if (this.status === 'loading') {
            this.cancel.cancel()
        } else if (this.status === 'loaded') {
            // this.gl!.deleteTexture(this.gpuTexture)
        }
        this.status = 'aborted'

        // this.gpuTexture = null
        this.parentTile = null
        // this._actor = null
        // this._cancel = null
    }

    abort() {
        if (this.status === 'loading') {
            this.cancel.cancel()
        }
    }

    tilePosMatrix(): mat4 {
        let scale, scaledX, scaledY
        const canonical = this.overscaledTileID.canonical
        const posMatrix = mat4.identity(new Float64Array(16) as unknown as mat4)
        const worldSize = ezStore.get<mapboxgl.Map>('map')!.transform.worldSize

        scale = worldSize / Math.pow(2, canonical.z)
        const unwrappedX = canonical.x + Math.pow(2, canonical.z) * this.overscaledTileID.wrap
        scaledX = unwrappedX * scale
        scaledY = canonical.y * scale

        mat4.translate(posMatrix, posMatrix, [scaledX, scaledY, 0])
        mat4.scale(posMatrix, posMatrix, [scale / EXTENT, scale / EXTENT, 1])

        return posMatrix
    }
}
